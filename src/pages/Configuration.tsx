import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { api } from "../lib/api";
import { Modal } from "../components/Modal";
import { structureChanged } from "../lib/structure";

interface Dept { id: string; name: string }
type Drag = { kind: "d" | "c"; id: string; dept?: string };

/** "2026-12-21 06:05:00" (UTC) as local DD-MM-YYYY and HH:MM (24-hour). */
function addedOn(utc: string) {
  const d = new Date(utc.replace(" ", "T") + "Z");
  if (isNaN(d.getTime())) return { date: "—", time: "" };
  const p = (n: number) => String(n).padStart(2, "0");
  return { date: `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` };
}

/** Moves one id to the position of another (or by a step) inside a list. */
function move<T extends { id: string }>(list: T[], id: string, to: string | number): T[] {
  const from = list.findIndex((x) => x.id === id);
  const target = typeof to === "number" ? from + to : list.findIndex((x) => x.id === to);
  if (from < 0 || target < 0 || target >= list.length || from === target) return list;
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(target, 0, item);
  return next;
}

function Grip({ label, onDragStart, onDragEnd, onKey }: {
  label: string; onDragStart: (e: DragEvent<HTMLElement>) => void; onDragEnd: () => void; onKey: (step: number) => void;
}) {
  return (
    <button type="button" className="grip" draggable aria-label={label} title="Drag to change the order (or use the arrow keys)"
      onDragStart={onDragStart} onDragEnd={onDragEnd}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); onKey(e.key === "ArrowUp" ? -1 : 1); }
      }}>
      <svg viewBox="0 0 10 16" aria-hidden="true"><circle cx="2.5" cy="3" r="1.4" /><circle cx="7.5" cy="3" r="1.4" /><circle cx="2.5" cy="8" r="1.4" /><circle cx="7.5" cy="8" r="1.4" /><circle cx="2.5" cy="13" r="1.4" /><circle cx="7.5" cy="13" r="1.4" /></svg>
    </button>
  );
}
interface Cam { id: string; department_id: string; name: string; location: string | null; mac_address: string | null; stream_url: string | null; created_at: string }

/** Organisation administrator: departments, and the cameras inside each department. */
export default function Configuration() {
  const [deps, setDeps] = useState<Dept[] | null>(null);
  const [cams, setCams] = useState<Cam[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [testing, setTesting] = useState<Cam | null>(null);
  const [emailAlerts, setEmailAlerts] = useState<boolean | null>(null);

  const load = useCallback(() => {
    return api<{ departments: Dept[]; cameras: Cam[]; email_alerts: boolean }>("/org/config")
      .then((r) => { setDeps(r.departments); setCams(r.cameras); setEmailAlerts(r.email_alerts); structureChanged(); })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => { void load(); }, [load]);

  // Department order: drag the grip, or use the arrow keys on it. Saved at once.
  const drag = useRef<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  async function saveDeps(list: Dept[]) {
    try {
      await api("/org/order", { method: "PUT", body: JSON.stringify({ departments: list.map((d) => d.id) }) });
      structureChanged();
    } catch (e) {
      setError((e as Error).message);
      void load();
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Configuration</h1>
          <p>Create departments, then add the cameras installed in each department. Drag ⋮⋮ to change the order shown in the menu.</p>
        </div>
        <button className="btn btn--primary" onClick={() => setAdding(true)}>Add Department</button>
      </div>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}

      {emailAlerts !== null && (
        <div className="alert-setting">
          <div>
            <b>Email Alerts</b>
            <span>Email the organisation's administrators each time a violation is confirmed on a live camera. The siren on Live Monitoring works either way.</span>
          </div>
          <button role="switch" aria-checked={emailAlerts} aria-label="Email Alerts" className={`switch ${emailAlerts ? "is-on" : ""}`}
            onClick={async () => {
              const next = !emailAlerts;
              setEmailAlerts(next);
              try { await api("/org/alerts", { method: "PUT", body: JSON.stringify({ email: next }) }); }
              catch (e) { setEmailAlerts(!next); setError((e as Error).message); }
            }}>
            <i aria-hidden="true" /><span>{emailAlerts ? "On" : "Off"}</span>
          </button>
        </div>
      )}

      {deps && deps.length === 0 && (
        <div className="panel empty">
          <strong>No Departments Yet</strong>
          Add your first department, for example Blast Furnace or Rolling Mill, then add its cameras.
        </div>
      )}

      {deps?.map((d) => (
        <DeptCard key={d.id} dept={d} cams={cams.filter((c) => c.department_id === d.id)}
          editing={editing === d.id} dragging={dragId === d.id}
          onEdit={() => setEditing(d.id)} onDone={async () => { setEditing(null); await load(); }} onTest={setTesting}
          grip={
            <Grip label={`Move department ${d.name}`}
              onDragStart={(e) => { drag.current = d.id; setDragId(d.id); startDrag(e, ".dept"); }}
              onDragEnd={() => { drag.current = null; setDragId(null); saveDeps(deps); }}
              onKey={(by) => { const l = move(deps, d.id, by); setDeps(l); saveDeps(l); }} />
          }
          onDragOver={(e) => {
            if (!drag.current || editing) return;
            e.preventDefault();
            if (drag.current !== d.id) setDeps((l) => (l ? move(l, drag.current!, d.id) : l));
          }} />
      ))}

      {adding && <DeptForm dept={null} onClose={() => setAdding(false)}
        onSaved={async (id) => { setAdding(false); await load(); if (id) setEditing(id); }} />}
      {testing && <CameraTest cam={testing} onClose={() => setTesting(null)} />}
    </>
  );
}

function startDrag(e: DragEvent<HTMLElement>, rowSel: string) {
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", "");
  const row = (e.currentTarget as HTMLElement).closest(rowSel);
  if (row) e.dataTransfer.setDragImage(row, 24, 24);
}

interface Draft { key: string; id?: string; name: string; location: string; mac_address: string; stream_url: string; created_at?: string; remove?: boolean }
const toDraft = (c: Cam): Draft => ({ key: c.id, id: c.id, name: c.name, location: c.location ?? "", mac_address: c.mac_address ?? "",
  stream_url: c.stream_url ?? "", created_at: c.created_at });

function IconTrash() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>;
}

/** One department. View mode shows information only; Edit mode makes every field editable, saved with one Save. */
function DeptCard({ dept, cams, editing, dragging, grip, onEdit, onDone, onTest, onDragOver }: {
  dept: Dept; cams: Cam[]; editing: boolean; dragging: boolean; grip: React.ReactNode;
  onEdit: () => void; onDone: () => Promise<void>; onTest: (c: Cam) => void; onDragOver: (e: DragEvent<HTMLElement>) => void;
}) {
  const [name, setName] = useState(dept.name);
  const [rows, setRows] = useState<Draft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const drag = useRef<string | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const newCount = useRef(0);

  useEffect(() => {
    if (!editing) return;
    setName(dept.name); setRows(cams.map(toDraft)); setError(null); setConfirmDelete(false);
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (key: string, p: Partial<Draft>) => setRows((l) => l.map((r) => (r.key === key ? { ...r, ...p } : r)));
  function addRow() {
    const taken = new Set(rows.map((r) => r.name.toLowerCase()));
    let n = rows.length + 1;
    while (taken.has(`cam ${n}`)) n++;
    setRows((l) => [...l, { key: `new-${++newCount.current}`, name: `Cam ${n}`, location: "", mac_address: "", stream_url: "" }]);
  }

  async function save() {
    setError(null);
    const keep = rows.filter((r) => !r.remove);
    const bad = keep.find((r) => !r.name.trim());
    if (!name.trim()) return setError("Enter a department name.");
    if (bad) return setError("Every camera needs a name, for example Cam 1.");
    setBusy(true);
    try {
      if (name.trim() !== dept.name) await api(`/org/departments/${dept.id}`, { method: "PUT", body: JSON.stringify({ name }) });
      for (const r of rows.filter((x) => x.remove && x.id)) await api(`/org/cameras/${r.id}`, { method: "DELETE" });
      const ids: string[] = [];
      for (const r of keep) {
        const body = JSON.stringify({ name: r.name, location: r.location, mac_address: r.mac_address, stream_url: r.stream_url });
        if (r.id) {
          // A camera added by an earlier, partly failed Save is not in cams yet.
          const old = cams.find((c) => c.id === r.id);
          const same = !!old && old.name === r.name && (old.location ?? "") === r.location && (old.mac_address ?? "") === r.mac_address && (old.stream_url ?? "") === r.stream_url;
          if (!same) await api(`/org/cameras/${r.id}`, { method: "PUT", body });
          ids.push(r.id);
        } else {
          const res = await api<{ camera: { id: string } }>(`/org/departments/${dept.id}/cameras`, { method: "POST", body });
          patch(r.key, { id: res.camera.id });
          ids.push(res.camera.id);
        }
      }
      if (ids.length) await api("/org/order", { method: "PUT", body: JSON.stringify({ cameras: ids }) });
      await onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteDept() {
    setBusy(true);
    try {
      await api(`/org/departments/${dept.id}`, { method: "DELETE" });
      await onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const removing = rows.filter((r) => r.remove && r.id).length;

  return (
    <section className={`dept ${editing ? "is-editing" : ""} ${dragging ? "is-dragging" : ""}`} aria-labelledby={`dept-${dept.id}`} onDragOver={onDragOver}
      onDrop={(e) => e.preventDefault()}>
      <div className="dept__head">
        {!editing && grip}
        {editing ? (
          <input id={`dept-${dept.id}`} className="cell-input cell-input--title" value={name} onChange={(e) => setName(e.target.value)}
            aria-label="Department Name" maxLength={80} />
        ) : (
          <h2 id={`dept-${dept.id}`}>{dept.name}</h2>
        )}
        {!editing && <span className="dept__count">{cams.length} {cams.length === 1 ? "camera" : "cameras"}</span>}
        {!editing ? (
          <div className="row-actions"><button className="icon-btn icon-btn--sm" onClick={onEdit}>Edit</button></div>
        ) : confirmDelete ? (
          <div className="row-actions">
            <span className="muted" style={{ alignSelf: "center" }}>Delete {dept.name}{cams.length ? ` and its ${cams.length} ${cams.length === 1 ? "camera" : "cameras"}` : ""}?</span>
            <button className="icon-btn icon-btn--danger" disabled={busy} onClick={deleteDept}>Delete</button>
            <button className="icon-btn" onClick={() => setConfirmDelete(false)}>Keep</button>
          </div>
        ) : (
          <div className="row-actions">
            <button className="icon-btn icon-btn--danger" onClick={() => setConfirmDelete(true)}>Delete Department</button>
            <button className="icon-btn" disabled={busy} onClick={() => void onDone()}>Cancel</button>
            <button className="btn btn--primary btn--sm" disabled={busy} onClick={save}>
              {busy ? "Saving…" : removing ? `Save (delete ${removing})` : "Save"}
            </button>
          </div>
        )}
      </div>
      {error && <div className="notice notice--error" role="alert" style={{ margin: "12px 16px 0" }}>{error}</div>}

      {!editing && cams.length === 0 ? (
        <div className="empty" style={{ padding: 20 }}>No cameras in this department yet. Select Edit to add cameras.</div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className={`data-table ${editing ? "data-table--edit" : "cfg-table"}`}>
            {!editing && <colgroup><col style={{ width: "28%" }} /><col style={{ width: "19%" }} /><col style={{ width: "29%" }} /><col style={{ width: "12%" }} /><col style={{ width: "12%" }} /></colgroup>}
            <thead>
              <tr>
                {editing && <th className="grip-cell"><span className="sr-only">Order</span></th>}
                <th>Camera</th>{editing && <th>Location</th>}<th>MAC Address</th><th>Stream URL / Source</th><th>Added On</th>
                <th className="tool-cell"><span className="sr-only">{editing ? "Remove" : "Test"}</span></th>
              </tr>
            </thead>
            <tbody>
              {!editing && cams.map((c) => {
                const at = addedOn(c.created_at);
                return (
                  <tr key={c.id}>
                    <td className="cam-name"><b>{c.name}</b>{c.location && <span className="muted"> ({c.location})</span>}</td>
                    <td className="mono">{c.mac_address ?? "—"}</td>
                    <td className="mono muted url-cell" title={c.stream_url ?? undefined}>{c.stream_url ?? "—"}</td>
                    <td className="added-on"><span>{at.date}</span><span className="muted">{at.time}</span></td>
                    <td className="tool-cell">
                      <button className="icon-btn icon-btn--sm" onClick={() => onTest(c)} aria-label={`Test camera ${c.name}`}>Test Camera</button>
                    </td>
                  </tr>
                );
              })}
              {editing && rows.map((r) => {
                const at = r.created_at ? addedOn(r.created_at) : null;
                return (
                  <tr key={r.key} className={`${r.remove ? "is-removed" : ""} ${dragKey === r.key ? "is-dragging" : ""}`}
                    onDragOver={(e) => {
                      if (!drag.current) return;
                      e.preventDefault();
                      if (drag.current !== r.key) setRows((l) => moveKey(l, drag.current!, r.key));
                    }} onDrop={(e) => e.preventDefault()}>
                    <td className="grip-cell">
                      <Grip label={`Move ${r.name}`}
                        onDragStart={(e) => { e.stopPropagation(); drag.current = r.key; setDragKey(r.key); startDrag(e, "tr"); }}
                        onDragEnd={() => { drag.current = null; setDragKey(null); }}
                        onKey={(by) => setRows((l) => { const i = l.findIndex((x) => x.key === r.key); const o = l[i + by]; return o ? moveKey(l, r.key, o.key) : l; })} />
                    </td>
                    <td><input className="cell-input" value={r.name} disabled={r.remove} onChange={(e) => patch(r.key, { name: e.target.value })} aria-label="Camera Name" maxLength={60} /></td>
                    <td><input className="cell-input" value={r.location} disabled={r.remove} onChange={(e) => patch(r.key, { location: e.target.value })} aria-label="Location" placeholder="Gate 3" maxLength={80} /></td>
                    <td><input className="cell-input mono" value={r.mac_address} disabled={r.remove} onChange={(e) => patch(r.key, { mac_address: e.target.value })} aria-label="MAC Address" placeholder="00:1A:2B:3C:4D:5E" maxLength={17} /></td>
                    <td><input className="cell-input mono" value={r.stream_url} disabled={r.remove} onChange={(e) => patch(r.key, { stream_url: e.target.value })} aria-label="Stream URL" placeholder="rtsp://192.168.1.20:554/stream1" maxLength={500} /></td>
                    <td className="added-on">{at ? <><span>{at.date}</span><span className="muted">{at.time}</span></> : <span className="pill pill--new">New</span>}</td>
                    <td className="tool-cell">
                      {r.remove ? (
                        <button className="icon-btn" onClick={() => patch(r.key, { remove: false })}>Undo</button>
                      ) : (
                        <button className="round-btn round-btn--danger" aria-label={`Remove ${r.name}`} title="Remove Camera"
                          onClick={() => (r.id ? patch(r.key, { remove: true }) : setRows((l) => l.filter((x) => x.key !== r.key)))}><IconTrash /></button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {editing && (
                <tr className="add-row">
                  <td colSpan={7}><button className="add-row__btn" onClick={addRow}>+ Add camera</button></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const moveKey = (list: Draft[], from: string, to: string) => reorder(list, from, to);
function reorder(list: Draft[], from: string, to: string): Draft[] {
  const a = list.findIndex((x) => x.key === from), b = list.findIndex((x) => x.key === to);
  if (a < 0 || b < 0 || a === b) return list;
  const next = list.slice();
  const [it] = next.splice(a, 1);
  next.splice(b, 0, it);
  return next;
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

function DeptForm({ dept, onClose, onSaved }: { dept: Dept | null; onClose: () => void; onSaved: (id?: string) => void }) {
  const created = useRef<string | undefined>(undefined);
  const { error, busy, submit } = useSubmit(
    async (body) => {
      const r = await api<{ department?: { id: string } }>(dept ? `/org/departments/${dept.id}` : "/org/departments", { method: dept ? "PUT" : "POST", body: JSON.stringify(body) });
      created.current = r.department?.id;
    },
    () => onSaved(created.current),
  );
  return (
    <Modal title={dept ? "Rename Department" : "Add Department"} onClose={onClose}>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 14 }}>{error}</div>}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="d-name">Department Name <span className="req">*</span></label>
          <input id="d-name" name="name" required defaultValue={dept?.name ?? ""} placeholder="Blast Furnace 2" autoFocus />
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn--primary" disabled={busy}>{busy ? "Saving…" : dept ? "Save" : "Add Department"}</button>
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
