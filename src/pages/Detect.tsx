import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { PPE_BY_ID, PPE_ITEMS, evaluateCompliance, type PersonResult, type PpeId } from "../../shared/ppe";
import { PpeSign } from "../components/PpeSign";
import { IconCamera, IconImage, IconVideo } from "../components/Icons";
import { getEngine, type Engine, type Frame } from "../lib/detector";
import { drawResults } from "../lib/draw";
import { api } from "../lib/api";

type Source = "camera" | "image" | "video";
type EngineState = { status: "idle" | "loading" | "ready" | "error"; engine?: Engine; error?: string };

const SAVE_GAP_MS = 15_000; // at most one saved red event per 15 s while a camera or video runs
const STORE_KEY = "sn.requiredPpe";

function loadRequired(): PpeId[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null");
    if (Array.isArray(v)) return v.filter((x) => x in PPE_BY_ID);
  } catch { /* ignore */ }
  return ["helmet", "shoes"];
}

export default function Detect() {
  const [source, setSource] = useState<Source>("camera");
  const [required, setRequired] = useState<PpeId[]>(loadRequired);
  const [eng, setEng] = useState<EngineState>({ status: "idle" });
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<PersonResult[]>([]);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const loopRef = useRef(0);
  const lastSaveRef = useRef(0);
  const requiredRef = useRef(required);
  requiredRef.current = required;

  useEffect(() => { localStorage.setItem(STORE_KEY, JSON.stringify(required)); }, [required]);

  const ensureEngine = useCallback(async () => {
    if (eng.engine) return eng.engine;
    setEng({ status: "loading" });
    try {
      const engine = await getEngine();
      setEng({ status: "ready", engine });
      return engine;
    } catch (e) {
      setEng({ status: "error", error: "The detection model could not load. Check the internet connection and try again." });
      throw e;
    }
  }, [eng.engine]);

  const stopAll = useCallback(() => {
    loopRef.current++;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) { videoRef.current.pause(); videoRef.current.srcObject = null; }
    setRunning(false);
  }, []);

  useEffect(() => stopAll, [stopAll]);

  /** Save a red moment: screenshot (frame + boxes) and details go to the event log. */
  const saveEvent = useCallback(async (frame: Frame, res: PersonResult[], src: Source) => {
    const red = res.filter((r) => r.status === "missing");
    if (!red.length || !canvasRef.current) return;
    const overlay = canvasRef.current;
    const shot = document.createElement("canvas");
    const scale = Math.min(1, 1280 / overlay.width);
    shot.width = Math.round(overlay.width * scale);
    shot.height = Math.round(overlay.height * scale);
    const ctx = shot.getContext("2d")!;
    ctx.drawImage(frame, 0, 0, shot.width, shot.height);
    ctx.drawImage(overlay, 0, 0, shot.width, shot.height);
    const blob = await new Promise<Blob | null>((r) => shot.toBlob(r, "image/jpeg", 0.82));
    const missing = [...new Set(red.flatMap((r) => r.missing))];
    const fd = new FormData();
    fd.set("meta", JSON.stringify({
      source: src, required: requiredRef.current, missing,
      peopleTotal: res.length, peopleRed: red.length,
      detections: res.map((r) => ({ ...r.box, status: r.status, missing: r.missing, score: +r.score.toFixed(3) })),
    }));
    if (blob) fd.set("screenshot", blob, "frame.jpg");
    try {
      await api("/events", { method: "POST", body: fd });
      setSavedAt(Date.now());
    } catch (e) {
      setError(`Could not log the violation: ${(e as Error).message}`);
    }
  }, []);

  const analyse = useCallback(async (engine: Engine, frame: Frame, w: number, h: number) => {
    const canvas = canvasRef.current!;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const dets = await engine.detect(frame);
    const res = evaluateCompliance(dets, requiredRef.current, { ppeAware: engine.ppeAware });
    drawResults(canvas.getContext("2d")!, res);
    setResults(res);
    return res;
  }, []);

  const runVideoLoop = useCallback(async (engine: Engine, src: Source) => {
    const id = ++loopRef.current;
    const video = videoRef.current!;
    setRunning(true);
    while (loopRef.current === id) {
      if (video.readyState >= 2 && !video.paused && !video.ended) {
        const res = await analyse(engine, video, video.videoWidth, video.videoHeight);
        if (res.some((r) => r.status === "missing") && Date.now() - lastSaveRef.current > SAVE_GAP_MS) {
          lastSaveRef.current = Date.now();
          void saveEvent(video, res, src);
        }
      }
      if (video.ended) break;
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    }
    if (loopRef.current === id) setRunning(false);
  }, [analyse, saveEvent]);

  async function startCamera() {
    setError(null);
    stopAll();
    setMediaUrl(null);
    try {
      const [engine, stream] = await Promise.all([
        ensureEngine(),
        navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false }),
      ]);
      streamRef.current = stream;
      const v = videoRef.current!;
      v.srcObject = stream;
      await v.play();
      void runVideoLoop(engine, "camera");
    } catch (e) {
      const name = (e as DOMException).name;
      setError(name === "NotAllowedError"
        ? "Camera permission was blocked. Allow camera access in the browser's address bar, then press Start camera again."
        : name === "NotFoundError" ? "No camera was found on this device." : (e as Error).message);
    }
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    stopAll();
    setResults([]);
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    setMediaUrl(URL.createObjectURL(file));
  }

  async function onImageLoad() {
    const img = imgRef.current!;
    try {
      const engine = await ensureEngine();
      const res = await analyse(engine, img, img.naturalWidth, img.naturalHeight);
      void saveEvent(img, res, "image");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function onVideoReady() {
    try {
      const engine = await ensureEngine();
      await videoRef.current!.play();
      lastSaveRef.current = 0;
      void runVideoLoop(engine, "video");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function switchSource(s: Source) {
    stopAll();
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    setMediaUrl(null);
    setResults([]);
    setError(null);
    canvasRef.current?.getContext("2d")?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    setSource(s);
  }

  function toggle(id: PpeId) {
    setRequired((r) => (r.includes(id) ? r.filter((x) => x !== id) : PPE_ITEMS.map((p) => p.id).filter((x) => x === id || r.includes(x))));
  }

  const ok = results.filter((r) => r.status === "ok").length;
  const red = results.filter((r) => r.status === "missing").length;
  const showVideo = source === "camera" || (source === "video" && mediaUrl);
  const showImage = source === "image" && mediaUrl;
  const hasMedia = (source === "camera" && running) || !!mediaUrl;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Live monitoring</h1>
          <p>Set the required PPE for this work area, then start a camera or upload a photo or video.</p>
        </div>
      </div>

      <div className="detect">
        <div>
          <div className="stage">
            <div className="stage__media" style={{ visibility: hasMedia ? "visible" : "hidden" }}>
              <div className="stage__layer">
                {showVideo && (
                  <video ref={videoRef} muted playsInline src={source === "video" ? mediaUrl ?? undefined : undefined}
                    onLoadedData={source === "video" ? onVideoReady : undefined} controls={source === "video"} />
                )}
                {showImage && <img ref={imgRef} src={mediaUrl!} alt="Uploaded site photo" onLoad={onImageLoad} />}
                <canvas ref={canvasRef} />
              </div>
            </div>

            {hasMedia && (
              <div className="stage__status" aria-live="polite">
                {eng.status === "loading" && <span className="pill">Loading model…</span>}
                {results.length > 0 && <span className="pill num">{results.length} {results.length === 1 ? "person" : "people"}</span>}
                {red > 0 && <span className="pill pill--stop num">{red} non-compliant</span>}
                {savedAt && Date.now() - savedAt < 4000 && <span className="pill pill--amber">Violation logged</span>}
              </div>
            )}

            {!hasMedia && (
              <div className="stage__empty">
                {source === "camera" && (
                  <>
                    <h2>Live camera</h2>
                    <p>The browser will request camera permission. Inference runs on this device; video is not uploaded.</p>
                    <button className="btn btn--primary" onClick={startCamera} disabled={eng.status === "loading"}>
                      <IconCamera /> {eng.status === "loading" ? "Loading model…" : "Start camera"}
                    </button>
                  </>
                )}
                {source !== "camera" && (
                  <>
                    <h2>{source === "image" ? "Upload a photo" : "Upload a video"}</h2>
                    <p>{source === "image" ? "JPG or PNG from a site camera or phone." : "MP4 or WebM. Violations are logged during playback."}</p>
                    <label className="btn btn--primary">
                      {source === "image" ? <IconImage /> : <IconVideo />} Choose file
                      <input type="file" className="sr-only" accept={source === "image" ? "image/*" : "video/*"} onChange={onFile} />
                    </label>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="stage-bar">
            <div className="seg" role="group" aria-label="Input">
              <button aria-pressed={source === "camera"} onClick={() => switchSource("camera")}><IconCamera /> Camera</button>
              <button aria-pressed={source === "image"} onClick={() => switchSource("image")}><IconImage /> Photo</button>
              <button aria-pressed={source === "video"} onClick={() => switchSource("video")}><IconVideo /> Video</button>
            </div>
            {source === "camera" && running && <button className="btn btn--ghost btn--sm" onClick={stopAll}>Stop camera</button>}
            {source !== "camera" && mediaUrl && (
              <label className="btn btn--ghost btn--sm">
                Choose another file
                <input type="file" className="sr-only" accept={source === "image" ? "image/*" : "video/*"} onChange={onFile} />
              </label>
            )}
          </div>
          {error && <div className="notice notice--error" role="alert" style={{ marginTop: 12 }}>{error}</div>}
        </div>

        <aside>
          <section className="panel">
            <h2>Required PPE</h2>
            <p className="panel__hint">Any worker without all selected items is flagged non-compliant.</p>
            <div className="gear-list">
              {PPE_ITEMS.map((p) => {
                const on = required.includes(p.id);
                return (
                  <label key={p.id} className="gear-toggle">
                    <input type="checkbox" checked={on} onChange={() => toggle(p.id)} />
                    <PpeSign id={p.id} size={36} tone={on ? "default" : "muted"} />
                    <span className="gear-toggle__text">{p.label}<small>{p.bn}</small></span>
                  </label>
                );
              })}
            </div>
          </section>

          <section className="panel">
            <h2>Current frame</h2>
            <div className="tally" style={{ marginTop: 10 }}>
              <div><b className="num">{results.length}</b><span>People</span></div>
              <div className="is-ok"><b className="num">{ok}</b><span>Compliant</span></div>
              <div className="is-stop"><b className="num">{red}</b><span>Non-compliant</span></div>
            </div>
            {eng.engine && (
              <p className="engine-line">
                Model: {eng.engine.name}.
                {!eng.engine.ppeAware && " This baseline detects persons only; PPE status shows amber until the trained PPE model is deployed."}
              </p>
            )}
            {eng.status === "error" && <p className="engine-line" style={{ color: "var(--stop)" }}>{eng.error}</p>}
          </section>
        </aside>
      </div>
    </>
  );
}
