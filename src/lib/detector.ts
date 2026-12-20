// Detection engines. The page asks for "the best engine available":
// 1. If a trained PPE model exists at /models/ppe/config.json -> RF-DETR (ONNX, runs in the browser, sees PPE).
// 2. Otherwise -> COCO-SSD person detector (sees people only; PPE status shows as "unknown").
import type { Detection } from "../../shared/ppe";

export type Frame = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

export interface Engine {
  name: string;
  classes?: string[];
  ppeAware: boolean;           // true when the model can see helmets, shoes, etc.
  detect(frame: Frame): Promise<Detection[]>;
}

function frameSize(f: Frame): { w: number; h: number } {
  if (f instanceof HTMLVideoElement) return { w: f.videoWidth, h: f.videoHeight };
  if (f instanceof HTMLImageElement) return { w: f.naturalWidth, h: f.naturalHeight };
  return { w: f.width, h: f.height };
}

// ---------- COCO-SSD (people only) ----------

async function loadCoco(): Promise<Engine> {
  await import("@tensorflow/tfjs");
  const coco = await import("@tensorflow-models/coco-ssd");
  const model = await coco.load({ base: "lite_mobilenet_v2" });
  // TF.js reads <img> at its on-screen size, so copy every frame to a canvas at its real pixel size first.
  const buf = document.createElement("canvas");
  const bctx = buf.getContext("2d", { willReadFrequently: true })!;
  return {
    name: "Person detector (COCO-SSD)",
    ppeAware: false,
    async detect(frame) {
      const { w, h } = frameSize(frame);
      if (!w || !h) return [];
      if (buf.width !== w || buf.height !== h) { buf.width = w; buf.height = h; }
      bctx.drawImage(frame, 0, 0, w, h);
      const preds = await model.detect(buf, 30, 0.35);
      return preds
        .filter((p) => p.class === "person")
        .map((p) => ({ label: "person", score: p.score, x: p.bbox[0], y: p.bbox[1], w: p.bbox[2], h: p.bbox[3] }));
    },
  };
}

// ---------- RF-DETR exported to ONNX ----------

interface RfDetrConfig {
  name?: string;
  model?: string;            // file name next to config.json, default model.onnx
  classes: string[];         // index -> class name, e.g. ["person","helmet","no_helmet",...]
  inputSize: number;         // square input, e.g. 560
  mean?: number[];
  std?: number[];
  boxesOutput?: string;      // default "dets"
  logitsOutput?: string;     // default "labels"
  scoreThreshold?: number;
}

const BASE = "/models/ppe/";
const MODEL_CACHE = "sn-models-v1";

/** Loading progress, shown on the Live monitoring page. bytes are undefined while the model is read from this device. */
export interface LoadProgress { stage: "download" | "prepare"; loaded?: number; total?: number }
const listeners = new Set<(p: LoadProgress) => void>();
export function onLoadProgress(fn: (p: LoadProgress) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
const report = (p: LoadProgress) => listeners.forEach((fn) => fn(p));

/**
 * Model bytes, kept on this device after the first download (Cache Storage survives browser restarts,
 * unlike the normal HTTP cache, which may drop a file this large). Only the newest model is kept.
 */
async function modelBytes(url: string): Promise<Uint8Array> {
  const abs = new URL(url, location.href).href;
  const cache = "caches" in self ? await caches.open(MODEL_CACHE).catch(() => null) : null;
  const hit = await cache?.match(abs);
  if (hit) {
    report({ stage: "prepare" });
    return new Uint8Array(await hit.arrayBuffer());
  }
  const res = await fetch(abs, { credentials: "same-origin" });
  if (!res.ok || !res.body) throw new Error(`Model download failed (error ${res.status}).`);
  const total = Number(res.headers.get("content-length")) || undefined;
  const buf = new Uint8Array(total ?? 0);
  const chunks: Uint8Array[] = [];
  let loaded = 0, last = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total && loaded + value.length <= total) buf.set(value, loaded); else chunks.push(value);
    loaded += value.length;
    if (loaded - last > 512 * 1024) { last = loaded; report({ stage: "download", loaded, total }); }
  }
  let bytes = buf;
  if (!total || chunks.length) {
    bytes = new Uint8Array(loaded);
    let o = 0;
    if (total) { bytes.set(buf.subarray(0, Math.min(total, loaded)), 0); o = Math.min(total, loaded); }
    for (const c of chunks) { bytes.set(c, o); o += c.length; }
  }
  report({ stage: "prepare" });
  if (cache) {
    try {
      for (const k of await cache.keys()) if (k.url !== abs) await cache.delete(k);
      await cache.put(abs, new Response(bytes, { headers: { "content-type": "application/octet-stream" } }));
      void navigator.storage?.persist?.();
    } catch { /* storage full or private mode: the model still works, it just downloads again next time */ }
  }
  return bytes;
}

async function loadRfDetr(cfg: RfDetrConfig, base: string): Promise<Engine> {
  const ort = await import("onnxruntime-web");
  ort.env.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";
  const bytes = await modelBytes(base + (cfg.model ?? "model.onnx"));
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ["webgpu", "wasm"] });
  const S = cfg.inputSize;
  // Warm-up run: the GPU compiles its programs on the first run, so do it now instead of on the first camera frame.
  try {
    await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", new Float32Array(3 * S * S), [1, 3, S, S]) });
  } catch { /* the real first frame will report any problem */ }
  const mean = cfg.mean ?? [0.485, 0.456, 0.406];
  const std = cfg.std ?? [0.229, 0.224, 0.225];
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const input = new Float32Array(3 * S * S);

  return {
    name: cfg.name ?? "RF-DETR PPE model",
    classes: cfg.classes,
    ppeAware: true,
    async detect(frame) {
      const { w, h } = frameSize(frame);
      if (!w || !h) return [];
      ctx.drawImage(frame, 0, 0, S, S);
      const px = ctx.getImageData(0, 0, S, S).data;
      for (let i = 0; i < S * S; i++) {
        input[i] = (px[i * 4] / 255 - mean[0]) / std[0];
        input[S * S + i] = (px[i * 4 + 1] / 255 - mean[1]) / std[1];
        input[2 * S * S + i] = (px[i * 4 + 2] / 255 - mean[2]) / std[2];
      }
      const feeds = { [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, S, S]) };
      const out = await session.run(feeds);
      const boxes = out[cfg.boxesOutput ?? "dets"].data as Float32Array;     // [1, Q, 4] cx,cy,w,h (0..1)
      const logits = out[cfg.logitsOutput ?? "labels"];                      // [1, Q, C]
      const C = logits.dims[2];
      const L = logits.data as Float32Array;
      const Q = boxes.length / 4;
      const thr = cfg.scoreThreshold ?? 0.4;
      // RF-DETR scores every (query, class) pair with its own sigmoid. The last slot is "no object" when the
      // model has one more slot than classes, so it is skipped.
      const nC = Math.min(C, cfg.classes.length);
      const logitThr = Math.log(thr / (1 - thr));
      const dets: Detection[] = [];
      for (let q = 0; q < Q; q++) {
        for (let c = 0; c < nC; c++) {
          const v = L[q * C + c];
          if (v <= logitThr) continue;
          const [cx, cy, bw, bh] = [boxes[q * 4], boxes[q * 4 + 1], boxes[q * 4 + 2], boxes[q * 4 + 3]];
          dets.push({ label: cfg.classes[c], score: 1 / (1 + Math.exp(-v)), x: (cx - bw / 2) * w, y: (cy - bh / 2) * h, w: bw * w, h: bh * h });
        }
      }
      dets.sort((a, b) => b.score - a.score);
      return dets;
    },
  };
}

let cached: Promise<Engine> | null = null;

/** Order: model activated in the Training Lab -> model file shipped with the site -> person-only baseline. */
export function getEngine(): Promise<Engine> {
  if (!cached) {
    cached = (async () => {
      try {
        const res = await fetch("/api/models/active", { credentials: "same-origin" });
        if (res.ok) {
          const { model } = (await res.json()) as { model: { config: RfDetrConfig; fileBase: string; name: string } | null };
          if (model) return await loadRfDetr({ ...model.config, name: model.name }, model.fileBase);
        }
      } catch (e) {
        console.warn("Active model could not be loaded.", e);
      }
      try {
        const res = await fetch(BASE + "config.json", { cache: "no-store" });
        if (res.ok && res.headers.get("content-type")?.includes("json")) {
          return await loadRfDetr((await res.json()) as RfDetrConfig, BASE);
        }
      } catch (e) {
        console.warn("PPE model not available, falling back to person detector.", e);
      }
      return loadCoco();
    })();
    cached.catch(() => { cached = null; });
  }
  return cached;
}

/** Forget the loaded model so the next getEngine() picks up a newly activated one. */
export function resetEngine() {
  cached = null;
}
