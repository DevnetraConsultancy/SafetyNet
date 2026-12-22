import { useCallback, useEffect, useState } from "react";
import { zipSync, strToU8 } from "fflate";
import { violationName } from "../../shared/ppe";
import { PpeSign } from "../components/PpeSign";
import { api } from "../lib/api";

interface Item {
  id: string; missing_ppe: string[]; people_total: number; people_red: number; sent_to_training: number; created_at: string;
  org_name: string | null; camera_name: string | null; camera_location: string | null; department_name: string | null; image_url: string;
}
interface Org { id: string; name: string }

const pad = (n: number) => String(n).padStart(2, "0");
const when = (s: string) => {
  const d = new Date(s.replace(" ", "T") + "Z");
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const PAGE = 24;

/** Master Administrator: violation snapshots from every organisation, to build the next training set. */
export default function TrainingData() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [total, setTotal] = useState(0);
  const [unusable, setUnusable] = useState(0);
  const [org, setOrg] = useState("");
  const [pending, setPending] = useState(true);
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => {
    const q = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
    if (org) q.set("org", org);
    if (pending) q.set("pending", "1");
    api<{ items: Item[]; total: number; unusable: number; orgs: Org[] }>(`/master/training?${q}`)
      .then((r) => { setItems(r.items); setTotal(r.total); setUnusable(r.unusable); setOrgs(r.orgs); })
      .catch((e: Error) => setMsg({ ok: false, text: e.message }));
  }, [org, pending, page]);
  useEffect(load, [load]);
  useEffect(() => { setPage(0); setPicked(new Set()); }, [org, pending]);

  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOnPage = !!items?.length && items.every((i) => picked.has(i.id));
  const chosen = (items ?? []).filter((i) => picked.has(i.id));

  async function toLab(all: boolean) {
    setBusy("lab"); setMsg(null);
    try {
      const body = all ? { all: true, org: org || undefined } : { ids: chosen.filter((i) => !i.sent_to_training).map((i) => i.id) };
      const r = await api<{ added: number }>("/master/training/to-lab", { method: "POST", body: JSON.stringify(body) });
      setMsg({ ok: true, text: `${r.added} snapshot${r.added === 1 ? "" : "s"} added to the Training Lab with suggested boxes. Check and save each one there; only saved images are used for training.` });
      setPicked(new Set());
      load();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function downloadZip() {
    setBusy("zip"); setMsg(null);
    try {
      const files: Record<string, Uint8Array> = {};
      const manifest = [];
      for (const i of chosen) {
        const res = await fetch(i.image_url, { credentials: "same-origin" });
        if (!res.ok) throw new Error(`A snapshot could not be downloaded (error ${res.status}).`);
        const buf = new Uint8Array(await res.arrayBuffer());
        const name = `images/${i.id}.jpg`;
        files[name] = buf;
        manifest.push({ file: name, organisation: i.org_name, department: i.department_name, camera: i.camera_name,
          location: i.camera_location, recorded_utc: i.created_at, missing_ppe: i.missing_ppe, people: i.people_total, non_compliant: i.people_red });
      }
      files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));
      const zip = zipSync(files, { level: 0 });
      const url = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
      const a = document.createElement("a");
      const d = new Date();
      a.href = url; a.download = `safetynet-snapshots-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setMsg({ ok: true, text: `Downloaded ${chosen.length} snapshots with a manifest. These are unlabelled; for training, add them to the Training Lab and label them.` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Training Data</h1>
          <p>Violation snapshots from every organisation. Choose the useful ones, add them to the Training Lab for labelling, or download them.</p>
        </div>
      </div>

      <div className="vlog-tools">
        <div className="field" style={{ minWidth: 240 }}>
          <label className="sr-only" htmlFor="td-org">Organisation</label>
          <select id="td-org" value={org} onChange={(e) => setOrg(e.target.value)}>
            <option value="">All Organisations</option>
            {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </div>
        <label className="check-pill">
          <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} />
          Only snapshots not yet in the Training Lab
        </label>
        <span style={{ marginLeft: "auto" }} className="muted num">{total} snapshots</span>
      </div>

      <div className="td-bar">
        <label className="check-pill">
          <input type="checkbox" checked={allOnPage} onChange={() => setPicked((p) => {
            const n = new Set(p);
            for (const i of items ?? []) { if (allOnPage) n.delete(i.id); else n.add(i.id); }
            return n;
          })} />
          Select all on this page
        </label>
        <span className="num"><b>{chosen.length}</b> selected</span>
        <span style={{ flex: 1 }} />
        <button className="btn btn--ghost btn--sm" disabled={!chosen.length || !!busy} onClick={downloadZip}>{busy === "zip" ? "Preparing Zip…" : "Download Zip"}</button>
        <button className="btn btn--ghost btn--sm" disabled={!pending || !total || !!busy} onClick={() => toLab(true)}>Add All ({pending ? total : 0})</button>
        <button className="btn btn--primary btn--sm" disabled={!chosen.some((i) => !i.sent_to_training) || !!busy} onClick={() => toLab(false)}>{busy === "lab" ? "Adding…" : "Add to Training Lab"}</button>
      </div>
      {msg && <div className={`notice ${msg.ok ? "notice--ok" : "notice--error"}`} role="status" style={{ marginBottom: 12 }}>{msg.text}</div>}

      {unusable > 0 && (
        <div className="notice" style={{ marginBottom: 12 }}>
          {unusable} snapshot{unusable === 1 ? " is" : "s are"} not listed: saved with boxes drawn on the picture, or from an organisation that opted out or no longer exists. These are not used for training.
        </div>
      )}
      {items && items.length === 0 && (
        <div className="panel empty"><strong>No Snapshots</strong>Violation snapshots from organisations will appear here.</div>
      )}
      <div className="td-grid">
        {(items ?? []).map((i) => (
          <label key={i.id} className={`td-card ${picked.has(i.id) ? "is-picked" : ""}`}>
            <input type="checkbox" checked={picked.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Select snapshot from ${when(i.created_at)}`} />
            <img src={i.image_url} alt="Violation Snapshot" loading="lazy" />
            <div className="td-card__body">
              <div className="td-card__org">{i.org_name ?? "Unknown Organisation"}</div>
              <div className="muted">{[i.department_name, i.camera_name && (i.camera_location ? `${i.camera_name} (${i.camera_location})` : i.camera_name)].filter(Boolean).join(" › ") || "No Camera"}</div>
              <div className="td-card__foot">
                <span className="mono">{when(i.created_at)}</span>
                <span className="missing-list">{i.missing_ppe.map((m) => <span key={m} title={violationName(m)}><PpeSign id={m} size={22} tone="stop" /></span>)}</span>
              </div>
              {!!i.sent_to_training && <span className="status-chip is-done">In Training Lab</span>}
            </div>
          </label>
        ))}
      </div>

      {total > PAGE && (
        <div className="pager" style={{ borderTop: 0 }}>
          <span className="pager__count num">Page {page + 1} of {pages}</span>
          <div className="pager__btns">
            <button onClick={() => setPage(0)} disabled={page === 0} aria-label="First Page">|‹</button>
            <button onClick={() => setPage((p) => p - 1)} disabled={page === 0} aria-label="Previous Page">‹</button>
            <button onClick={() => setPage((p) => p + 1)} disabled={page >= pages - 1} aria-label="Next Page">›</button>
            <button onClick={() => setPage(pages - 1)} disabled={page >= pages - 1} aria-label="Last Page">›|</button>
          </div>
        </div>
      )}
    </>
  );
}
