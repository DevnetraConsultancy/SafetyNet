import { useEffect, useState } from "react";
import { violationName } from "../../shared/ppe";
import { PpeSign } from "../components/PpeSign";
import { api, type EventRow } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useSearchParams } from "react-router-dom";
import { cameraLabel, useStructure } from "../lib/structure";

interface Stats { total: number; today: number; byItem: Record<string, number> }

function when(iso: string) {
  const d = new Date(iso.replace(" ", "T") + "Z");
  return d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function Events() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [params] = useSearchParams();
  const deptId = params.get("department");
  const structure = useStructure(true);
  const dept = structure?.departments.find((d) => d.id === deptId) ?? null;

  useEffect(() => {
    const q = deptId ? `?department=${encodeURIComponent(deptId)}` : "";
    setEvents(null);
    Promise.all([api<{ events: EventRow[] }>(`/events${q}`), api<Stats>(`/events/stats${q}`)])
      .then(([e, s]) => { setEvents(e.events); setStats(s); })
      .catch((e: Error) => setError(e.message));
  }, [deptId]);

  async function sendToLab(e: EventRow) {
    if (!e.image_url) return;
    setError(null);
    try {
      // The Lab needs the snapshot's pixel size for its boxes.
      const size = await new Promise<{ width: number; height: number }>((res, rej) => {
        const img = new Image();
        img.onload = () => res({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => rej(new Error("Snapshot could not be loaded."));
        img.src = e.image_url!;
      });
      await api(`/events/${e.id}/to-lab`, { method: "POST", body: JSON.stringify(size) });
      setEvents((list) => list?.map((x) => (x.id === e.id ? { ...x, sent_to_training: 1 } : x)) ?? null);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Violation log</h1>
          {deptId && <div className="page-context">{dept?.name ?? "Department"}</div>}
          <p>{isAdmin ? "All non-compliance events across the organisation, with snapshot evidence." : "Non-compliance events recorded from your sessions, with snapshot evidence."}</p>
        </div>
      </div>

      {stats && (
        <div className="stats">
          <div className="stat"><b className="num">{stats.today}</b><span>Violations today</span></div>
          <div className="stat"><b className="num">{stats.total}</b><span>Total violations</span></div>
        </div>
      )}

      {error && <div className="notice notice--error" role="alert">{error}</div>}

      {events && events.length === 0 && (
        <div className="table-wrap">
          <div className="empty">
            <h2>No violations recorded</h2>
            <p>When Live monitoring flags a worker as non-compliant, the event is recorded here with a timestamped snapshot.</p>
          </div>
        </div>
      )}

      {events && events.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Snapshot</th><th>Timestamp</th><th>Missing PPE</th><th>Non-compliant</th><th>Camera</th><th>Source</th>
                {isAdmin && <th>Recorded by</th>}
                {isAdmin && <th>Training data</th>}
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td>{e.image_url ? <a href={e.image_url} target="_blank" rel="noreferrer"><img className="thumb" src={e.image_url} alt="Violation snapshot" loading="lazy" /></a> : <span className="thumb" />}</td>
                  <td className="num">{when(e.created_at)}</td>
                  <td>
                    <div className="missing-list">
                      {e.missing_ppe.map((m) => (
                        <span key={m} title={violationName(m)}><PpeSign id={m} size={28} tone="stop" /></span>
                      ))}
                    </div>
                  </td>
                  <td className="num">{e.people_red} of {e.people_total}</td>
                  <td>
                    {e.camera_name ? cameraLabel({ id: "", department_id: "", name: e.camera_name, location: e.camera_location }) : <span className="muted">—</span>}
                    {!deptId && e.department_name && <div className="muted" style={{ fontSize: 13 }}>{e.department_name}</div>}
                  </td>
                  <td style={{ textTransform: "capitalize" }}>{e.source}</td>
                  {isAdmin && <td>{e.user_name}</td>}
                  {isAdmin && (
                    <td>
                      {e.sent_to_training ? (
                        <span className="status-chip is-done">In Training Lab</span>
                      ) : (
                        <button className="btn btn--ghost btn--sm" onClick={() => sendToLab(e)} disabled={!e.image_url}>Add to training set</button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
