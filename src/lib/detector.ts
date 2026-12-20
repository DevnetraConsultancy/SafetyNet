// Detection engines. The page asks for "the best engine available":
// 1. If a trained PPE model exists at /models/ppe/config.json -> RF-DETR (ONNX, runs in the browser, sees PPE).
// 2. Otherwise -> COCO-SSD person detector (sees people only; PPE status shows as "unknown").
import type { Detection } from "../../shared/ppe";

export type Frame = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

export interface Engine {
  name: string;
  classes?: string[];
  ppeAware: boolean;           // true when the model can see helmets, shoes, etc.
  backend?: string;            // "webgpu" (graphics card) or "wasm" (processor)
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

/** Loading progress, shown on the Live monitoring page. bytes are undefined while the model is read from this device. */
export interface LoadProgress { stage: "download" | "prepare"; loaded?: number; total?: number }
const listeners = new Set<(p: LoadProgress) => void>();
export function onLoadProgress(fn: (p: LoadProgress) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
const report = (p: LoadProgress) => listeners.forEach((fn) => fn(p));

/**
 * RF-DETR runs in a Web Worker (see ppeWorker.ts): the page only shrinks the frame to the model's input
 * size and sends the pixels. The heavy work never blocks the page or the camera preview.
 */
async function loadRfDetr(cfg: RfDetrConfig, base: string): Promise<Engine> {
  const worker = new Worker(new URL("./ppeWorker.ts", import.meta.url), { type: "module" });
  const S = cfg.inputSize;
  const pending = new Map<number, { resolve: (d: Detection[]) => void; reject: (e: Error) => void }>();
  let nextId = 1;
  const ready = new Promise<string>((resolve, reject) => {
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") report(m);
      else if (m.type === "ready") resolve(m.backend);
      else if (m.type === "result") { pending.get(m.id)?.resolve(m.dets); pending.delete(m.id); }
      else if (m.type === "error") {
        if (m.id && pending.has(m.id)) { pending.get(m.id)!.reject(new Error(m.message)); pending.delete(m.id); }
        else reject(new Error(m.message));
      }
    };
    worker.onerror = (e) => reject(new Error(e.message || "The detection worker could not start."));
  });
  worker.postMessage({ type: "load", url: new URL(base + (cfg.model ?? "model.onnx"), location.href).href, cfg });
  const backend = await ready;
  void navigator.storage?.persist?.();

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  return {
    name: cfg.name ?? "RF-DETR PPE model",
    classes: cfg.classes,
    ppeAware: true,
    backend,
    detect(frame) {
      const { w, h } = frameSize(frame);
      if (!w || !h) return Promise.resolve([]);
      ctx.drawImage(frame, 0, 0, S, S);
      const px = ctx.getImageData(0, 0, S, S).data;
      const id = nextId++;
      return new Promise<Detection[]>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage({ type: "detect", id, pixels: px.buffer, w, h }, [px.buffer]);
      });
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
