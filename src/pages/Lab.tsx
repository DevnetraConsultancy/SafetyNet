import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { unzipSync, zipSync, strToU8, strFromU8 } from "fflate";
import { Annotator, classLabel, type Ann } from "../components/Annotator";
import { api, NETWORK_ERROR } from "../lib/api";
import { resetEngine } from "../lib/detector";

interface LabImage { id: string; url: string; width: number; height: number; source: "upload" | "event"; annotations: Ann[]; status: "new" | "labeled"; created_at: string }
interface ModelRow {
  id: string; name: string; map50_95: number | null; map50: number | null; size_bytes: number | null;
  status: "uploading" | "ready"; active: boolean; created_at: string; activated_at: string | null;
  config: { classes: string[]; inputSize: number; metrics?: { per_class?: Record<string, number>; test_images?: number }; previous?: { model_id?: string; map50_95: number; map50: number; per_class?: Record<string, number> } | null };
}

const COLAB_URL = "https://colab.research.google.com/github/DevnetraConsultancy/SafetyNet/blob/main/notebooks/SafetyNet_Train_PPE_Model.ipynb";
const pct = (v: number | null | undefined) => (v == null ? "–" : `${(v * 100).toFixed(1)}%`);
const mb = (b: number | null) => (b == null ? "–" : `${(b / 1024 / 1024).toFixed(0)} MB`);
const day = (s: string) => { const d = new Date(s.replace(" ", "T") + "Z"); return `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`; };

function imageSize(file: File): Promise<{ w: number; h: number }> {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { res({ w: img.naturalWidth, h: img.naturalHeight }); URL.revokeObjectURL(url); };
    img.onerror = () => { rej(new Error(`${file.name} is not a readable image.`)); URL.revokeObjectURL(url); };
    img.src = url;
  });
}

function download(data: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/zip" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

type Tab = "images" | "models" | "export";

export default function Lab() {
  const [tab, setTab] = useState<Tab>("images");
  const [images, setImages] = useState<LabImage[] | null>(null);
  const [classes, setClasses] = useState<string[]>([]);
  const [models, setModels] = useState<ModelRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadImages() {
    const r = await api<{ images: LabImage[]; classes: string[] }>("/lab/images");
    setImages(r.images);
    setClasses(r.classes);
  }
  async function loadModels() {
    const r = await api<{ models: ModelRow[] }>("/models");
    setModels(r.models);
  }
  useEffect(() => {
    Promise.all([loadImages(), loadModels()]).catch((e: Error) => setError(e.message));
  }, []);

  const labeled = images?.filter((i) => i.status === "labeled").length ?? 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Training Lab</h1>
          <p>Improve the detection model with your own site images: annotate, export, retrain in Google Colab, then deploy the better model.</p>
        </div>
      </div>

      <div className="seg lab-tabs" role="tablist" aria-label="Training Lab Sections">
        <button role="tab" aria-selected={tab === "images"} aria-pressed={tab === "images"} onClick={() => setTab("images")}>
          Images <span className="count num">{images?.length ?? 0}</span>
        </button>
        <button role="tab" aria-selected={tab === "export"} aria-pressed={tab === "export"} onClick={() => setTab("export")}>
          Export and Train
        </button>
        <button role="tab" aria-selected={tab === "models"} aria-pressed={tab === "models"} onClick={() => setTab("models")}>
          Models <span className="count num">{models?.length ?? 0}</span>
        </button>
      </div>

      {error && <div className="notice notice--error" role="alert" style={{ margin: "14px 0" }}>{error}</div>}

      {tab === "images" && images && <ImagesTab images={images} classes={classes} reload={loadImages} setError={setError} />}
      {tab === "export" && images && <ExportTab images={images} labeled={labeled} />}
      {tab === "models" && models && <ModelsTab models={models} reload={loadModels} setError={setError} />}
    </>
  );
}

// ---------------- Images ----------------

function ImagesTab({ images, classes, reload, setError }: { images: LabImage[]; classes: string[]; reload: () => Promise<void>; setError: (s: string | null) => void }) {
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  // The list as it was when the first image was opened, so saving (which can take an image out of the filter) skips nothing.
  const [open, setOpen] = useState<{ ids: string[]; i: number } | null>(null);
  const [filter, setFilter] = useState<"all" | "new" | "labeled">("all");
  const list = useMemo(() => images.filter((i) => filter === "all" || i.status === filter), [images, filter]);

  async function onFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (!files.length) return;
    setError(null);
    setUploading({ done: 0, total: files.length });
    const failed: string[] = [];
    for (const [n, f] of files.entries()) {
      try {
        const { w, h } = await imageSize(f);
        const fd = new FormData();
        fd.set("image", f);
        fd.set("width", String(w));
        fd.set("height", String(h));
        await api("/lab/images", { method: "POST", body: fd });
      } catch (err) {
        failed.push(`${f.name}: ${(err as Error).message}`);
      }
      setUploading({ done: n + 1, total: files.length });
    }
    setUploading(null);
    if (failed.length) setError(`${failed.length} file(s) were not uploaded. ${failed.slice(0, 3).join(" ")}`);
    await reload();
  }

  async function remove(id: string) {
    await api(`/lab/images/${id}`, { method: "DELETE" });
    await reload();
  }

  const current = open ? images.find((im) => im.id === open.ids[open.i]) : undefined;
  const go = (step: number) => (open && open.ids[open.i + step] ? () => setOpen({ ids: open.ids, i: open.i + step }) : undefined);

  return (
    <section className="lab-section">
      <div className="lab-toolbar">
        <label className="btn btn--primary">
          {uploading ? `Uploading ${uploading.done} of ${uploading.total}…` : "Upload Images"}
          <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" multiple onChange={onFiles} disabled={!!uploading} />
        </label>
        <div className="seg seg--sm" role="group" aria-label="Filter">
          {(["all", "new", "labeled"] as const).map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === "all" ? "All" : f === "new" ? "To Annotate" : "Annotated"}
            </button>
          ))}
        </div>
        <p className="panel__hint" style={{ margin: 0 }}>Add images the model gets wrong: low light, distance, partial view. Add workers in full PPE too: violation snapshots mostly show missing PPE.</p>
      </div>

      {list.length === 0 ? (
        <div className="table-wrap"><div className="empty">
          <h2>{images.length ? "Nothing in This Filter" : "No Training Images Yet"}</h2>
          <p>Upload site images, or add violation snapshots from the Training Data page.</p>
        </div></div>
      ) : (
        <ul className="lab-grid">
          {list.map((im, i) => (
            <li key={im.id} className="lab-card">
              <button className="lab-card__img" onClick={() => setOpen({ ids: list.map((x) => x.id), i })} aria-label="Annotate Image">
                <img src={im.url} alt="" loading="lazy" />
              </button>
              <div className="lab-card__meta">
                <span className={`status-chip ${im.status === "labeled" ? "is-done" : ""}`}>{im.status === "labeled" ? `${im.annotations.length} ${im.annotations.length === 1 ? "box" : "boxes"}` : im.annotations.length ? `${im.annotations.length} suggested` : "To annotate"}</span>
                <span className="lab-card__src">{im.source === "event" ? "From Violation" : "Upload"}</span>
                <button className="link-btn" onClick={() => remove(im.id)} aria-label="Delete Image">Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {current && (
        <Annotator
          src={current.url} width={current.width} height={current.height} classes={classes} initial={current.annotations} checked={current.status === "labeled"}
          onClose={() => setOpen(null)}
          onPrev={go(-1)}
          onNext={go(1)}
          onSave={async (annotations) => { await api(`/lab/images/${current.id}`, { method: "PUT", body: JSON.stringify({ annotations }) }); await reload(); }}
        />
      )}
    </section>
  );
}

// ---------------- Export ----------------

function ExportTab({ images, labeled }: { images: LabImage[]; labeled: number }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const im of images) if (im.status === "labeled") for (const a of im.annotations) c[a.label] = (c[a.label] ?? 0) + 1;
    return Object.entries(c).sort((a, b) => b[1] - a[1]);
  }, [images]);

  async function exportZip() {
    const done = images.filter((i) => i.status === "labeled");
    const files: Record<string, Uint8Array> = {};
    const cats = [...new Set(done.flatMap((i) => i.annotations.map((a) => a.label)))].sort();
    const catId = Object.fromEntries(cats.map((c, i) => [c, i]));
    const coco = { images: [] as object[], annotations: [] as object[], categories: cats.map((c, i) => ({ id: i, name: c, supercategory: "ppe" })) };
    let aid = 1;
    setExportError(null);
    try {
    for (const [n, im] of done.entries()) {
      setBusy(`Packing image ${n + 1} of ${done.length}…`);
      const res = await fetch(im.url, { credentials: "same-origin" }).catch(() => { throw new Error(NETWORK_ERROR); });
      if (!res.ok) throw new Error(`Could not read image ${n + 1} (error ${res.status}).`);
      const ext = (res.headers.get("content-type") ?? "image/jpeg").split("/")[1].replace("jpeg", "jpg");
      const name = `${im.id}.${ext}`;
      files[name] = new Uint8Array(await res.arrayBuffer());
      coco.images.push({ id: n + 1, file_name: name, width: im.width, height: im.height });
      for (const a of im.annotations) {
        coco.annotations.push({ id: aid++, image_id: n + 1, category_id: catId[a.label], bbox: [a.x, a.y, a.w, a.h], area: a.w * a.h, iscrowd: 0 });
      }
    }
    files["_annotations.coco.json"] = strToU8(JSON.stringify(coco));
    setBusy("Compressing…");
    const zip = zipSync(files, { level: 0 });
    download(zip, `safetynet-lab-${new Date().toISOString().slice(0, 10)}.zip`);
    } catch (err) {
      setExportError(`Export failed. ${(err as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="lab">
      <div className="panel">
        <h2>Export Dataset</h2>
        <p className="panel__hint">Annotated images and their boxes, in COCO format, ready for the training notebook.</p>
        <div className="tally tally--2">
          <div><b className="num">{labeled}</b><span>Annotated Images</span></div>
          <div><b className="num">{images.length - labeled}</b><span>Still to Annotate</span></div>
        </div>
        {counts.length > 0 && (
          <table className="mini-table">
            <tbody>{counts.map(([c, n]) => <tr key={c}><th scope="row">{classLabel(c)}</th><td className="num">{n}</td></tr>)}</tbody>
          </table>
        )}
        <button className="btn btn--primary" style={{ marginTop: 16 }} onClick={exportZip} disabled={!!busy || labeled === 0}>
          {busy ?? "Download dataset (.zip)"}
        </button>
        {exportError && <div className="notice notice--error" role="alert" style={{ marginTop: 12 }}>{exportError}</div>}
      </div>

      <TrainPanel labeled={labeled} />
    </section>
  );
}

/** Creates the short-lived code that lets the notebook read the annotated images and the deployed model. */
function TrainPanel({ labeled }: { labeled: number }) {
  const [access, setAccess] = useState<{ code: string; expires: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function copy(code: string) {
    try { await navigator.clipboard.writeText(code); setNote("Copied. Paste it in the notebook when it asks."); }
    catch { setNote("Select the code and copy it by hand."); }
  }
  async function create() {
    setBusy(true); setNote(null);
    try {
      const r = await api<{ code: string; expires: number }>("/master/colab-code", { method: "POST" });
      setAccess(r);
      await copy(r.code);
    } catch (e) { setNote((e as Error).message); }
    finally { setBusy(false); }
  }
  async function revoke() {
    try { await api("/master/colab-code", { method: "DELETE" }); setAccess(null); setNote("Access code cancelled."); }
    catch (e) { setNote((e as Error).message); }
  }
  const until = access && new Date(access.expires * 1000);

  return (
    <div className="panel">
      <h2>Train in Google Colab</h2>
      <p className="panel__hint">The notebook fetches your {labeled} annotated image{labeled === 1 ? "" : "s"} and the deployed model by itself, adds public datasets, trains, and compares both models on the same photos.</p>
      <ol className="loop">
        <li><div><b>Create the Access Code</b><p>It is copied for you. It can only read training data and stops working after 2 hours.</p></div></li>
        <li><div><b>Open the Notebook and Run All</b><p>Choose Runtime → Run all, then paste the code when asked. Use an A100 or G4 GPU. Do not save the notebook to GitHub.</p></div></li>
        <li><div><b>Upload the Result</b><p>The notebook downloads <code>safetynet-model.zip</code>. Upload it in the Models tab, check the comparison, then deploy.</p></div></li>
      </ol>
      <div className="form-actions" style={{ justifyContent: "flex-start", flexWrap: "wrap" }}>
        <button className="btn btn--primary" onClick={create} disabled={busy}>{busy ? "Creating…" : access ? "Create New Code" : "Create Access Code"}</button>
        <a className="btn btn--ghost" href={COLAB_URL} target="_blank" rel="noreferrer">Open Notebook in Colab</a>
      </div>
      {access && until && (
        <div className="field" style={{ marginTop: 14 }}>
          <label htmlFor="colab-code">Access Code (Valid Until {String(until.getHours()).padStart(2, "0")}:{String(until.getMinutes()).padStart(2, "0")})</label>
          <input id="colab-code" className="mono" readOnly value={access.code} onFocus={(e) => e.target.select()} />
          <div style={{ display: "flex", gap: 14, marginTop: 8 }}>
            <button className="link-btn" onClick={() => copy(access.code)}>Copy Code</button>
            <button className="link-btn" onClick={revoke}>Cancel Code</button>
          </div>
        </div>
      )}
      {note && <div className="notice" role="status" style={{ marginTop: 12 }}>{note}</div>}
    </div>
  );
}

// ---------------- Models ----------------

function ModelsTab({ models, reload, setError }: { models: ModelRow[]; reload: () => Promise<void>; setError: (s: string | null) => void }) {
  const [progress, setProgress] = useState<string | null>(null);
  const [bar, setBar] = useState<{ loaded: number; total: number } | null>(null);
  const [compareId, setCompareId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const active = models.find((m) => m.active) ?? null;
  const candidate = models.find((m) => m.id === compareId) ?? models.find((m) => !m.active && m.status === "ready") ?? null;

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    let started = false;
    try {
      setProgress("Reading Package…");
      const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
      const cfgEntry = Object.keys(entries).find((k) => k.endsWith("config.json"));
      const onnxEntry = Object.keys(entries).find((k) => k.endsWith(".onnx"));
      if (!cfgEntry || !onnxEntry) throw new Error("The zip must contain config.json and model.onnx (from the training notebook).");
      const config = JSON.parse(strFromU8(entries[cfgEntry]));
      const onnx = entries[onnxEntry];
      setProgress("Starting Upload…");
      const start = await api<{ id: string; uploadId: string; partSize: number }>("/models", {
        method: "POST", body: JSON.stringify({ name: config.name, config, size: onnx.byteLength }),
      });
      started = true;
      const total = Math.ceil(onnx.byteLength / start.partSize);
      const sent = new Array<number>(total + 1).fill(0);
      const report = () => setBar({ loaded: sent.reduce((a, b) => a + b, 0), total: onnx.byteLength });
      report();
      setProgress("Uploading…");
      const parts: { partNumber: number; etag: string }[] = [];
      let next = 1;
      // Three parts travel at once; a part that fails is sent again up to 3 times.
      const worker = async () => {
        while (next <= total) {
          const n = next++;
          const chunk = onnx.subarray((n - 1) * start.partSize, Math.min(n * start.partSize, onnx.byteLength));
          for (let attempt = 1; ; attempt++) {
            try {
              parts.push(await putPart(`/api/models/${start.id}/parts/${n}?uploadId=${encodeURIComponent(start.uploadId)}`, chunk,
                (loaded) => { sent[n] = loaded; report(); }));
              break;
            } catch (err) {
              sent[n] = 0; report();
              if (attempt >= 3) throw err;
              await new Promise((r) => setTimeout(r, 2000 * attempt));
            }
          }
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      parts.sort((a, b) => a.partNumber - b.partNumber);
      setProgress("Finishing…");
      await api(`/models/${start.id}/complete`, { method: "POST", body: JSON.stringify({ uploadId: start.uploadId, parts }) });
      setCompareId(start.id);
    } catch (err) {
      setError(`Model upload failed. ${(err as Error).message}` +
        (started ? ' Delete the "Upload Incomplete" row below, then upload the zip again.' : ""));
    } finally {
      setProgress(null);
      setBar(null);
      await reload().catch(() => {});
    }
  }

  async function activate(id: string, force = false) {
    setError(null);
    setConfirmId(null);
    try {
      await api(`/models/${id}/activate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ force }) });
      resetEngine();
      await reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove(id: string) {
    setError(null);
    try { await api(`/models/${id}`, { method: "DELETE" }); await reload(); }
    catch (err) { setError((err as Error).message); }
  }

  async function downloadPackage(m: ModelRow) {
    setProgress("Preparing Download…");
    try {
      const [onnx, cfg] = await Promise.all(["model.onnx", "config.json"].map(async (f) => {
        const r = await fetch(`/api/models/${m.id}/files/${f}`, { credentials: "same-origin" }).catch(() => { throw new Error(NETWORK_ERROR); });
        if (!r.ok) throw new Error(`Could not download ${f} (error ${r.status}).`);
        return r.arrayBuffer();
      }));
      download(zipSync({ "model.onnx": new Uint8Array(onnx), "config.json": new Uint8Array(cfg) }, { level: 0 }), "safetynet-current-model.zip");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProgress(null);
    }
  }

  const [confirmId, setConfirmId] = useState<string | null>(null);
  const better = (m: ModelRow) => {
    if (!active || active.id === m.id) return true;
    const base = samePhotos(active, m)?.map50_95 ?? active.map50_95;
    return base == null || (m.map50_95 != null && m.map50_95 >= base);
  };

  return (
    <section className="lab-section">
      <div className="lab-toolbar">
        <button className="btn btn--primary" onClick={() => fileRef.current?.click()} disabled={!!progress}>{progress ?? "Upload model (.zip)"}</button>
        <input ref={fileRef} type="file" accept=".zip,application/zip" className="sr-only" onChange={upload} />
        <p className="panel__hint" style={{ margin: 0 }}>Deploy a model when its mAP is at least that of the active model. An administrator can override this after review, for example when the models were scored on different test sets.</p>
      </div>

      {bar && (
        <div className="upload-progress" role="status" aria-live="polite">
          <div className="upload-progress__row">
            <b>Uploading model: {Math.floor((bar.loaded / bar.total) * 100)}%</b>
            <span className="num">{(bar.loaded / 1048576).toFixed(0)} of {(bar.total / 1048576).toFixed(0)} MB</span>
          </div>
          <div className="upload-progress__track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor((bar.loaded / bar.total) * 100)}>
            <div className="upload-progress__fill" style={{ width: `${(bar.loaded / bar.total) * 100}%` }} />
          </div>
          <p className="panel__hint" style={{ margin: 0 }}>Keep this page open until the upload finishes.</p>
        </div>
      )}

      {active && candidate && candidate.id !== active.id && <Compare current={active} next={candidate} />}

      {models.length === 0 ? (
        <div className="table-wrap"><div className="empty">
          <h2>No Trained Models Yet</h2>
          <p>Live monitoring uses the person-only baseline until a PPE model is uploaded and deployed here.</p>
        </div></div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Model</th><th>mAP@0.50:0.95</th><th>mAP@0.50</th><th>Input</th><th>Size</th><th>Uploaded</th><th>Status</th><th /></tr></thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.id} className={m.active ? "row-active" : ""}>
                  <td><button className="link-btn" onClick={() => setCompareId(m.id)}>{m.name}</button></td>
                  <td className="num"><b>{pct(m.map50_95)}</b></td>
                  <td className="num">{pct(m.map50)}</td>
                  <td className="num">{m.config.inputSize}px</td>
                  <td className="num">{mb(m.size_bytes)}</td>
                  <td className="num">{day(m.created_at)}</td>
                  <td>{m.active ? <span className="status-chip is-live">Deployed</span> : m.status === "uploading" ? <span className="status-chip">Upload Incomplete</span> : <span className="status-chip">Ready</span>}</td>
                  <td>
                    <div className="row-actions">
                      {!m.active && m.status === "ready" && better(m) && (
                        <button className="btn btn--primary btn--sm" onClick={() => activate(m.id)} title="Use this model in Live Monitoring">Deploy</button>
                      )}
                      {!m.active && m.status === "ready" && !better(m) && confirmId !== m.id && (
                        <button className="btn btn--ghost btn--sm" onClick={() => setConfirmId(m.id)} title="Lower mAP than the deployed model">Deploy Anyway…</button>
                      )}
                      {confirmId === m.id && (
                        <span className="confirm-inline" role="group" aria-label="Confirm Deployment">
                          <span>Lower mAP than the deployed model. Deploy to Live Monitoring?</span>
                          <button className="btn btn--stop btn--sm" onClick={() => activate(m.id, true)}>Confirm Deploy</button>
                          <button className="link-btn" onClick={() => setConfirmId(null)}>Cancel</button>
                        </span>
                      )}
                      {m.status === "ready" && <button className="btn btn--ghost btn--sm" onClick={() => downloadPackage(m)} disabled={!!progress}>Download</button>}
                      {!m.active && <button className="link-btn" onClick={() => remove(m.id)}>Delete</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The deployed model's scores on the candidate's own test photos, when the notebook measured them. */
const samePhotos = (current: ModelRow, next: ModelRow) => (next.config.previous?.model_id === current.id ? next.config.previous : null);

function Compare({ current, next }: { current: ModelRow; next: ModelRow }) {
  const same = samePhotos(current, next);
  const old = same ?? { map50_95: current.map50_95, map50: current.map50, per_class: current.config.metrics?.per_class };
  const classes = [...new Set([...Object.keys(old.per_class ?? {}), ...Object.keys(next.config.metrics?.per_class ?? {})])];
  const win = next.map50_95 != null && old.map50_95 != null && next.map50_95 >= old.map50_95;
  const row = (label: string, a?: number | null, b?: number | null) => (
    <tr key={label}>
      <th scope="row">{label}</th>
      <td className="num">{pct(a)}</td>
      <td className="num">{pct(b)}</td>
      <td className="num">{a != null && b != null ? <span className={b >= a ? "delta-up" : "delta-down"}>{b >= a ? "+" : ""}{((b - a) * 100).toFixed(1)}</span> : "–"}</td>
    </tr>
  );
  return (
    <div className="panel compare">
      <div className="compare__head">
        <h2>Deployed vs Candidate</h2>
        <span className={`status-chip ${win ? "is-live" : "is-stop"}`}>{win ? "Candidate Is Better" : "Deployed Model Is Better"}</span>
      </div>
      <p className="panel__hint">{same ? "Both models were scored by the notebook on the same test photos." : "Scored on each model's own test set, so the numbers are not strictly comparable."}</p>
      <table className="mini-table compare__table">
        <thead><tr><th /><th>{current.name}</th><th>{next.name}</th><th>Change (pts)</th></tr></thead>
        <tbody>
          {row("mAP@0.50:0.95", old.map50_95, next.map50_95)}
          {row("mAP@0.50", old.map50, next.map50)}
          {classes.map((c) => row(classLabel(c), old.per_class?.[c], next.config.metrics?.per_class?.[c]))}
        </tbody>
      </table>
    </div>
  );
}

/** PUT one upload part with byte-level progress (fetch cannot report upload progress). */
function putPart(url: string, body: Uint8Array, onProgress: (loaded: number) => void): Promise<{ partNumber: number; etag: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.withCredentials = true;
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.timeout = 10 * 60 * 1000;
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      let data: { error?: string } = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) { onProgress(body.byteLength); resolve(data as { partNumber: number; etag: string }); }
      else reject(new Error(data.error ?? `The server answered with error ${xhr.status}.`));
    };
    xhr.onerror = () => reject(new Error(NETWORK_ERROR));
    xhr.ontimeout = () => reject(new Error("The upload took too long. Check your internet connection and try again."));
    xhr.send(new Blob([body as BlobPart]));
  });
}
