import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { Modal } from "../components/Modal";
import { structureChanged } from "../lib/structure";

interface Dept { id: string; name: string }
interface Cam { id: string; department_id: string; name: string; location: string | null; mac_address: string | null; stream_url: string | null }

/** Organisation administrator: departments, and the cameras inside each department. */
export default function Configuration() {
  const [deps, setDeps] = useState<Dept[] | null>(null);
  const [cams, setCams] = useState<Cam[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [deptForm, setDeptForm] = useState<Dept | "new" | null>(null);
  const [camForm, setCamForm] = useState<{ dept: Dept; cam: Cam | null } | null>(null);
  const [testing, setTesting] = useState<Cam | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null); // "d:<id>" or "c:<id>"

  const load = useCallback(() => {
    api<{ departments: Dept[]; cameras: Cam[] }>("/org/config")
      .then((r) => { setDeps(r.departments); setCams(r.cameras); structureChanged(); })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function del(path: string) {
    setError(null);
    try {
      await api(path, { method: "DELETE" });
      setConfirm(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Configuration</h1>
          <p>Create departments, then add the cameras installed in each department.</p>
        </div>
        <button className="btn btn--primary" onClick={() => setDeptForm("new")}>Add department</button>
      </div>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}

      {deps && deps.length === 0 && (
        <div className="panel empty">
          <strong>No departments yet</strong>
          Add your first department, for example Blast Furnace or Rolling Mill, then add its cameras.
        </div>
      )}

      {deps?.map((d) => {
        const list = cams.filter((c) => c.department_id === d.id);
        return (
          <section key={d.id} className="dept" aria-labelledby={`dept-${d.id}`}>
            <div className="dept__head">
              <h2 id={`dept-${d.id}`}>{d.name}</h2>
              <span className="dept__count">{list.length} {list.length === 1 ? "camera" : "cameras"}</span>
              {confirm === `d:${d.id}` ? (
                <div className="row-actions">
                  <span className="muted" style={{ alignSelf: "center" }}>Delete this department{list.length ? ` and its ${list.length} cameras` : ""}?</span>
                  <button className="icon-btn icon-btn--danger" onClick={() => del(`/org/departments/${d.id}`)}>Delete</button>
                  <button className="icon-btn" onClick={() => setConfirm(null)}>Cancel</button>
                </div>
              ) : (
                <div className="row-actions">
                  <button className="icon-btn" onClick={() => setCamForm({ dept: d, cam: null })}>Add camera</button>
                  <button className="icon-btn" onClick={() => setDeptForm(d)}>Rename</button>
                  <button className="icon-btn icon-btn--danger" onClick={() => setConfirm(`d:${d.id}`)}>Delete</button>
                </div>
              )}
            </div>
            {list.length === 0 ? (
              <div className="empty" style={{ padding: 20 }}>No cameras in this department yet.</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="data-table">
                  <thead><tr><th>Camera</th><th>MAC address</th><th>Stream URL</th><th><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {list.map((c) => (
                      <tr key={c.id}>
                        <td className="cam-name"><b>{c.name}</b>{c.location && <span className="muted"> ({c.location})</span>}</td>
                        <td className="mono">{c.mac_address ?? "—"}</td>
                        <td className="mono muted" style={{ maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.stream_url ?? "—"}</td>
                        <td>
                          {confirm === `c:${c.id}` ? (
                            <div className="row-actions">
                              <button className="icon-btn icon-btn--danger" onClick={() => del(`/org/cameras/${c.id}`)}>Delete {c.name}</button>
                              <button className="icon-btn" onClick={() => setConfirm(null)}>Cancel</button>
                            </div>
                          ) : (
                            <div className="row-actions">
                              <button className="icon-btn" onClick={() => setTesting(c)}>Test</button>
                              <button className="icon-btn" onClick={() => setCamForm({ dept: d, cam: c })}>Edit</button>
                              <button className="icon-btn icon-btn--danger" onClick={() => setConfirm(`c:${c.id}`)}>Delete</button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}

      {deptForm && <DeptForm dept={deptForm === "new" ? null : deptForm} onClose={() => setDeptForm(null)} onSaved={() => { setDeptForm(null); load(); }} />}
      {camForm && (
        <CamForm dept={camForm.dept} cam={camForm.cam} suggested={`Cam ${cams.length + 1}`}
          onClose={() => setCamForm(null)} onSaved={() => { setCamForm(null); load(); }} />
      )}
      {testing && <CameraTest cam={testing} onClose={() => setTesting(null)} />}
    </>
  );
}

function useSubmit(run: (body: Record<string, FormDataEntryValue>) => Promise<unknown>, done: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await run(Object.fromEntries(new FormData(e.currentTarget)));
      done();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return { error, busy, submit };
}

function DeptForm({ dept, onClose, onSaved }: { dept: Dept | null; onClose: () => void; onSaved: () => void }) {
  const { error, busy, submit } = useSubmit(
    (body) => api(dept ? `/org/departments/${dept.id}` : "/org/departments", { method: dept ? "PUT" : "POST", body: JSON.stringify(body) }),
    onSaved,
  );
  return (
    <Modal title={dept ? "Rename department" : "Add department"} onClose={onClose}>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="d-name">Department name <span className="req">*</span></label>
          <input id="d-name" name="name" required defaultValue={dept?.name ?? ""} placeholder="Blast Furnace 2" autoFocus />
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" disabled={busy}>{busy ? "Saving…" : dept ? "Save" : "Add department"}</button>
        </div>
      </form>
    </Modal>
  );
}

function CamForm({ dept, cam, suggested, onClose, onSaved }: { dept: Dept; cam: Cam | null; suggested: string; onClose: () => void; onSaved: () => void }) {
  const { error, busy, submit } = useSubmit(
    (body) => api(cam ? `/org/cameras/${cam.id}` : `/org/departments/${dept.id}/cameras`, { method: cam ? "PUT" : "POST", body: JSON.stringify(body) }),
    onSaved,
  );
  return (
    <Modal title={cam ? `Edit ${cam.name}` : `Add camera to ${dept.name}`} onClose={onClose} wide>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
      <form onSubmit={submit}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="c-name">Camera name <span className="req">*</span></label>
            <input id="c-name" name="name" required defaultValue={cam?.name ?? suggested} />
          </div>
          <div className="field">
            <label htmlFor="c-loc">Location</label>
            <input id="c-loc" name="location" defaultValue={cam?.location ?? ""} placeholder="Kitchen" />
          </div>
          <div className="field">
            <label htmlFor="c-mac">MAC address</label>
            <input id="c-mac" name="mac_address" className="mono" defaultValue={cam?.mac_address ?? ""} placeholder="00:1A:2B:3C:4D:5E"
              pattern="([0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}" title="Six pairs of 0-9 or A-F, separated by colons" />
          </div>
          <div className="field">
            <label htmlFor="c-url">Stream URL</label>
            <input id="c-url" name="stream_url" className="mono" defaultValue={cam?.stream_url ?? ""} placeholder="rtsp://192.168.1.20:554/stream1"
              aria-describedby="c-url-hint" />
            <small id="c-url-hint" className="field__hint">Optional. Used by the Test button.</small>
          </div>
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" disabled={busy}>{busy ? "Saving…" : cam ? "Save changes" : "Add camera"}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Tries to show a picture from the camera's stream URL inside the browser. */
function CameraTest({ cam, onClose }: { cam: Cam; onClose: () => void }) {
  const url = cam.stream_url ?? "";
  const kind = !url ? "none" : /^rtsps?:/i.test(url) ? "rtsp" : location.protocol === "https:" && /^http:/i.test(url) ? "insecure" : "http";
  const [state, setState] = useState<"trying" | "ok" | "fail">("trying");
  const [asVideo, setAsVideo] = useState(false);

  useEffect(() => {
    if (kind !== "http") return;
    const t = setTimeout(() => setState((s) => (s === "trying" ? "fail" : s)), 10000);
    return () => clearTimeout(t);
  }, [kind]);

  let body: React.ReactNode;
  if (kind === "none") body = <div className="notice">Add a stream URL to this camera (Edit), then test it.</div>;
  else if (kind === "rtsp") body = (
    <div className="notice">This is an RTSP stream. Web browsers cannot open RTSP directly, so it cannot be tested here.
      RTSP cameras need an on-site SafetyNet gateway, which is not part of this version.</div>
  );
  else if (kind === "insecure") body = (
    <div className="notice">The browser blocks http:// camera streams on a secure (https://) website. Use an https:// stream URL.</div>
  );
  else body = (
    <div className="test-box">
      <div className="test-box__frame">
        {asVideo ? (
          <video src={url} autoPlay muted playsInline onLoadedData={() => setState("ok")} onError={() => setState("fail")} />
        ) : (
          <img src={url} alt={`Picture from ${cam.name}`} onLoad={() => setState("ok")} onError={() => setAsVideo(true)} />
        )}
      </div>
      {state === "trying" && <div className="notice" role="status">Connecting to {cam.name}…</div>}
      {state === "ok" && <div className="notice notice--ok" role="status">{cam.name} is sending pictures.</div>}
      {state === "fail" && <div className="notice notice--error" role="alert">No picture received from {cam.name}. Check that the camera is on, the URL is correct and this computer can reach it.</div>}
    </div>
  );

  return (
    <Modal title={`Test ${cam.name}${cam.location ? ` (${cam.location})` : ""}`} onClose={onClose} wide>
      {body}
      <div className="form-actions"><button className="btn btn--primary" onClick={onClose}>Close</button></div>
    </Modal>
  );
}
