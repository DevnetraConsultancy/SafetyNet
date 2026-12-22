import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { PPE_ITEMS, violationName } from "../../shared/ppe";
import { PpeSign } from "../components/PpeSign";
import { BarChart, ItemBars } from "../components/Charts";
import { api } from "../lib/api";
import { fmtDay, istStamp, ITEM_NAMES, WEEKDAYS, type Bar } from "../lib/analytics";
import { cameraLabel, uploadedLabel } from "../lib/structure";

interface Dash {
  date: string;
  today: number; yesterday: number; workers: number; falseAlarms: number;
  items: Record<string, number>;
  departments: { id: string; name: string; n: number }[];
  cameras: { id: string; name: string; location: string | null; department_id: string; department_name: string; n: number; last_at: string | null }[];
  week: { d: string; n: number }[];
  latest: { id: string; missing_ppe: string[]; people_red: number; people_total: number; source: string; created_at: string; image_url: string | null; camera_name: string | null; camera_location: string | null; department_name: string | null }[];
}

/** Seven days ending today (IST), oldest first, with zero days filled in. */
function weekBars(d: Dash): Bar[] {
  const end = new Date(`${d.date}T00:00:00Z`);
  return Array.from({ length: 7 }, (_, i) => {
    const t = new Date(end.getTime() - (6 - i) * 86_400_000);
    const key = t.toISOString().slice(0, 10);
    const wd = WEEKDAYS[(t.getUTCDay() + 6) % 7];
    return { key, label: wd.slice(0, 3), n: d.week.find((w) => w.d === key)?.n ?? 0, selected: i === 6, title: `${wd}, ${fmtDay(key)}` };
  });
}

const timeOf = (utc: string) => istStamp(utc).time.slice(0, 5);

export default function Dashboard() {
  const [d, setD] = useState<Dash | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nav = useNavigate();

  useEffect(() => {
    let alive = true;
    const load = () => api<Dash>("/dashboard").then((r) => alive && setD(r)).catch((e: Error) => alive && setError(e.message));
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, 60_000); // refresh every minute
    return () => { alive = false; clearInterval(t); };
  }, []);

  const diff = d ? d.today - d.yesterday : 0;
  const busiest = d?.departments.filter((x) => x.n > 0) ?? [];

  return (
    <>
      <div className="dash-head">
        <div>
          <h1>Dashboard</h1>
          <p className="dash-head__date">Today, <span className="num">{d ? fmtDay(d.date) : "…"}</span> <span className="muted">(updates every minute)</span></p>
        </div>
        <Link className="tool-btn" to="/app/events">Open Violation Log</Link>
      </div>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="dash-kpis">
        <div className="vcard vcard--total">
          <b className="num">{d ? d.today : "–"}</b>
          <span>Violations Today</span>
        </div>
        <div className="vcard dash-kpi">
          <div><b className="num">{d ? `${d.cameras.filter((k) => k.n > 0).length} of ${d.cameras.length}` : "–"}</b><span>Cameras with Violations</span></div>
        </div>
        <div className="vcard dash-kpi">
          <div>
            <b className="num">{d ? d.yesterday : "–"}</b>
            <span>Yesterday{d && <em className={`dash-trend ${diff > 0 ? "is-up" : diff < 0 ? "is-down" : ""}`}>{diff === 0 ? "Same as today" : diff > 0 ? `Today ${diff} more` : `Today ${-diff} fewer`}</em>}</span>
          </div>
        </div>
        <div className="vcard dash-kpi">
          <div><b className="num">{d ? d.falseAlarms : "–"}</b><span>False Alarms Today</span></div>
        </div>
      </div>

      <div className="vlog-cards dash-items">
        {PPE_ITEMS.map((p) => (
          <div key={p.id} className="vcard">
            <PpeSign id={p.id} size={34} tone="stop" />
            <div><b className="num">{d ? d.items[p.id] ?? 0 : "–"}</b><span>{ITEM_NAMES[p.id]}</span></div>
          </div>
        ))}
      </div>

      {d && (
        <div className="dash-grid">
          <section className="an-card">
            <h2>Last 7 Days</h2>
            <BarChart bars={weekBars(d)} height={200} onPick={(b) => nav(`/app/events/analytics?period=day&date=${b.key}`)} />
            <p className="chart-note">Select a day to open its Analytics.</p>
          </section>

          <section className="an-card">
            <h2>Departments Today</h2>
            {d.departments.length === 0 ? <p className="muted">No departments yet. Add them in Configuration.</p>
              : busiest.length === 0 ? <p className="dash-clear">No violations in any department today.</p>
                : <ItemBars items={busiest.slice(0, 6).map((x) => ({ id: x.id, name: x.name, n: x.n }))} />}
          </section>

          <section className="an-card an-card--wide">
            <h2>Cameras Today</h2>
            {d.cameras.length === 0 ? <p className="muted">No cameras yet. Add them in Configuration.</p> : (
              <div style={{ overflowX: "auto" }}>
                <table className="data-table dash-cams">
                  <thead><tr><th>Camera</th><th>Department</th><th>Violations Today</th><th>Last Violation</th><th><span className="sr-only">Open</span></th></tr></thead>
                  <tbody>
                    {d.cameras.map((k) => (
                      <tr key={k.id}>
                        <td className="cam-name"><b>{k.name}</b>{k.location && <span className="muted"> ({k.location})</span>}</td>
                        <td>{k.department_name}</td>
                        <td className="num">{k.n ? <span className="pill pill--stop-soft">{k.n}</span> : <span className="muted">0</span>}</td>
                        <td className="mono">{k.last_at ? timeOf(k.last_at) : <span className="muted">—</span>}</td>
                        <td className="tool-cell"><Link className="icon-btn icon-btn--sm" to={`/app?camera=${k.id}`}>Live Monitoring</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="chart-note">Cameras are checked only while Live Monitoring is open on a computer for that camera.</p>
          </section>

          <section className="an-card an-card--wide">
            <h2>Latest Violations</h2>
            {d.latest.length === 0 ? <p className="muted">No violations recorded yet.</p> : (
              <ul className="dash-latest">
                {d.latest.map((e) => (
                  <li key={e.id}>
                    {e.image_url ? <a href={e.image_url} target="_blank" rel="noreferrer"><img src={e.image_url} alt="Violation Snapshot" loading="lazy" /></a> : <span className="dash-latest__ph" />}
                    <div className="dash-latest__body">
                      <div className="missing-list">{e.missing_ppe.map((m) => <span key={m} title={violationName(m)}><PpeSign id={m} size={22} tone="stop" /></span>)}</div>
                      <b>{e.camera_name ? cameraLabel({ id: "", department_id: "", name: e.camera_name, location: e.camera_location }) : e.source !== "camera" ? uploadedLabel(e.source) : e.department_name ?? "—"}</b>
                      {(e.camera_name || e.source !== "camera") && e.department_name && <span className="muted">{e.department_name}</span>}
                      <span className="mono muted">{istStamp(e.created_at).date} {istStamp(e.created_at).time.slice(0, 5)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </>
  );
}
