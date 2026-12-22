// Runs the RF-DETR model off the page's main thread, so the page, camera preview and the rest of the
// computer stay responsive while the model works. One frame at a time: the page waits for each answer.
/// <reference lib="webworker" />
import * as ort from "onnxruntime-web";

// The WebAssembly runtime is too big for a Cloudflare static file, so it comes from a CDN. The browser checks it
// against this SHA-384 and refuses a changed file. After updating onnxruntime-web, update the version and the hash:
// openssl dgst -sha384 -binary node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm | base64 -w0
const RUNTIME_URL = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.jsep.wasm";
const RUNTIME_HASH = "sha384-cC8lCsOPhO3o7TfuSiDBGgGLZ+OOd+0PUZdJzjQDu5dQ4HrlrSOcYc6Gk6qfYM4e";
async function runtimeBytes(): Promise<ArrayBuffer> {
  const res = await fetch(RUNTIME_URL, { integrity: RUNTIME_HASH, mode: "cors", credentials: "omit" });
  if (!res.ok) throw new Error(`Detection runtime download failed (error ${res.status}).`);
  return res.arrayBuffer();
}
// Leave CPU cores free for the camera, the browser and other programs.
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(2, Math.floor((navigator.hardwareConcurrency || 2) / 2))) : 1;

const MODEL_CACHE = "sn-models-v1";
type Cfg = { classes: string[]; inputSize: number; mean?: number[]; std?: number[]; boxesOutput?: string; logitsOutput?: string; scoreThreshold?: number };

let session: ort.InferenceSession | null = null;
let cfg: Cfg;
let input: Float32Array;

const post = (m: unknown, t: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, t);

/** Model bytes, kept on this device after the first download. Only the newest model is kept. */
async function modelBytes(url: string): Promise<Uint8Array> {
  const cache = await caches.open(MODEL_CACHE).catch(() => null);
  const hit = await cache?.match(url);
  if (hit) {
    post({ type: "progress", stage: "prepare" });
    return new Uint8Array(await hit.arrayBuffer());
  }
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok || !res.body) throw new Error(`Model download failed (error ${res.status}).`);
  const total = Number(res.headers.get("content-length")) || 0;
  const chunks: Uint8Array[] = [];
  let loaded = 0, last = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (loaded - last > 512 * 1024) { last = loaded; post({ type: "progress", stage: "download", loaded, total: total || undefined }); }
  }
  const bytes = new Uint8Array(loaded);
  let o = 0;
  for (const c of chunks) { bytes.set(c, o); o += c.length; }
  chunks.length = 0;
  post({ type: "progress", stage: "prepare" });
  if (cache) {
    try {
      for (const k of await cache.keys()) if (k.url !== url) await cache.delete(k);
      await cache.put(url, new Response(bytes, { headers: { "content-type": "application/octet-stream" } }));
    } catch { /* storage full or private mode: works, but downloads again next time */ }
  }
  return bytes;
}

async function load(url: string, c: Cfg) {
  cfg = c;
  const S = cfg.inputSize;
  input = new Float32Array(3 * S * S);
  const [bytes, runtime] = await Promise.all([modelBytes(url), runtimeBytes()]);
  ort.env.wasm.wasmBinary = runtime;
  const hasGpu = "gpu" in navigator && !!(await (navigator as unknown as { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter().catch(() => null));
  session = await ort.InferenceSession.create(bytes, {
    executionProviders: hasGpu ? ["webgpu", "wasm"] : ["wasm"],
    graphOptimizationLevel: "all",
  });
  // Warm-up: the first run compiles GPU programs; do it now rather than on the first camera frame.
  try { await run(new Uint8ClampedArray(S * S * 4), 1, 1); } catch { /* the first real frame reports problems */ }
  post({ type: "ready", backend: hasGpu ? "webgpu" : "wasm" });
}

async function run(px: Uint8ClampedArray, w: number, h: number) {
  const S = cfg.inputSize, N = S * S;
  const mean = cfg.mean ?? [0.485, 0.456, 0.406], std = cfg.std ?? [0.229, 0.224, 0.225];
  for (let i = 0; i < N; i++) {
    input[i] = (px[i * 4] / 255 - mean[0]) / std[0];
    input[N + i] = (px[i * 4 + 1] / 255 - mean[1]) / std[1];
    input[2 * N + i] = (px[i * 4 + 2] / 255 - mean[2]) / std[2];
  }
  const out = await session!.run({ [session!.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, S, S]) });
  const boxes = out[cfg.boxesOutput ?? "dets"].data as Float32Array;   // [1, Q, 4] cx,cy,w,h (0..1)
  const logits = out[cfg.logitsOutput ?? "labels"];                    // [1, Q, C]
  const C = logits.dims[2], L = logits.data as Float32Array, Q = boxes.length / 4;
  const thr = cfg.scoreThreshold ?? 0.4, logitThr = Math.log(thr / (1 - thr));
  // Each (query, class) pair has its own sigmoid score; an extra last slot ("no object") is skipped.
  const nC = Math.min(C, cfg.classes.length);
  const dets: { label: string; score: number; x: number; y: number; w: number; h: number }[] = [];
  for (let q = 0; q < Q; q++) {
    for (let c = 0; c < nC; c++) {
      const v = L[q * C + c];
      if (v <= logitThr) continue;
      const cx = boxes[q * 4], cy = boxes[q * 4 + 1], bw = boxes[q * 4 + 2], bh = boxes[q * 4 + 3];
      dets.push({ label: cfg.classes[c], score: 1 / (1 + Math.exp(-v)), x: (cx - bw / 2) * w, y: (cy - bh / 2) * h, w: bw * w, h: bh * h });
    }
  }
  for (const t of Object.values(out)) (t as ort.Tensor).dispose?.();
  dets.sort((a, b) => b.score - a.score);
  return dets;
}

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === "load") await load(m.url, m.cfg);
    else if (m.type === "detect") post({ type: "result", id: m.id, dets: await run(new Uint8ClampedArray(m.pixels), m.w, m.h) });
  } catch (err) {
    post({ type: "error", id: m.id, message: (err as Error).message });
  }
};
