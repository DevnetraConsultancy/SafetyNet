import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { PPE_ITEMS, violationName } from "../../shared/ppe";
import { PpeSign } from "../components/PpeSign";
import { ClockPicker } from "../components/ClockPicker";
import { api, type EventRow } from "../lib/api";
import { cameraLabel, uploadedLabel, useStructure } from "../lib/structure";
import { ITEM_NAMES } from "../lib/analytics";
import { useAuth } from "../lib/auth";

interface Stats { total: number; byItem: Record<string, number> }

const pad = (n: number) => String(n).padStart(2, "0");
/** 24-hour formats, no AM/PM. */
const fmtDate = (d: Date) => `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
const fmtTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const fmtHm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** Server timestamps are UTC "YYYY-MM-DD HH:MM:SS". */
const toServer = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
const fromServer = (s: string) => new Date(s.replace(" ", "T") + "Z");
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const PAGE_SIZES = [10, 25, 50];


export default function Events() {
  const [params, setParams] = useSearchParams();
  const structure = useStructure(true);
  const { user } = useAuth();
  const deptId = params.get("department");
  const dept = structure?.departments.find((d) => d.id === deptId) ?? null;

  // Day being viewed (?day=YYYY-MM-DD), today by default.
  const dayParam = params.get("day");
  const day = useMemo(() => {
    const m = dayParam?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : dayStart(new Date());
  }, [dayParam]);
  const isToday = dayKey(day) === dayKey(new Date());

  // Search: a From / To window inside the last 24 hours. When set, it replaces the day.
  const [searchOpen, setSearchOpen] = useState(false);
  const [range, setRange] = useState<{ from: Date; to: Date } | null>(null);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(0);
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Open the first department by default.
  useEffect(() => {
    if (!deptId && structure?.departments.length) {
      const next = new URLSearchParams(params);
      next.set("department", structure.departments[0].id);
      setParams(next, { replace: true });
    }
  }, [deptId, structure, params, setParams]);

  const from = range ? range.from : day;
  const to = range ? range.to : addDays(day, 1);
  const waitForDefault = !deptId && !!structure?.departments.length;
  const isAdmin = user?.role === "admin";
  const [reload, setReload] = useState(0);
  const [marking, setMarking] = useState<string | null>(null);

  useEffect(() => { setPage(0); }, [deptId, dayParam, range, pageSize]);

  useEffect(() => {
    if (waitForDefault) return;
    const q = new URLSearchParams({ from: toServer(from), to: toServer(to) });
    if (deptId) q.set("department", deptId);
    const list = new URLSearchParams(q);
    list.set("limit", String(pageSize));
    list.set("offset", String(page * pageSize));
    let alive = true;
    setError(null);
    Promise.all([api<{ events: EventRow[]; total: number }>(`/events?${list}`), api<Stats>(`/events/stats?${q}`)])
      .then(([e, s]) => { if (!alive) return; setEvents(e.events); setTotal(e.total); setStats(s); })
      .catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
    // from/to derive from day and range
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deptId, dayParam, range, page, pageSize, waitForDefault, reload]);

  async function markFalse(e: EventRow, value: boolean) {
    setMarking(e.id);
    setError(null);
    try {
      await api(`/events/${e.id}/false-alarm`, { method: "PUT", body: JSON.stringify({ false_alarm: value }) });
      setReload((n) => n + 1);
    } catch (err) {
      setError(`Could not update the violation: ${(err as Error).message}`);
    } finally {
      setMarking(null);
    }
  }

  function goDay(d: Date) {
    const next = new URLSearchParams(params);
    if (dayKey(d) === dayKey(new Date())) next.delete("day"); else next.set("day", dayKey(d));
    setRange(null);
    setParams(next);
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = total ? page * pageSize + 1 : 0;
  const last = Math.min(total, (page + 1) * pageSize);
  const title = deptId ? dept?.name ?? "…" : "All Departments";

  return (
    <>
      <div className="vlog-head">
        <div>
          <h1>Violation Log: <span className="vlog-head__dept">{title}</span></h1>
        </div>
      </div>

      <div className="vlog-cards">
        <div className="vcard vcard--total">
          <b className="num">{stats?.total ?? "–"}</b>
          <span>Total Violations</span>
        </div>
        {PPE_ITEMS.map((p) => (
          <div key={p.id} className="vcard">
            <PpeSign id={p.id} size={34} tone="stop" />
            <div>
              <b className="num">{stats?.byItem[p.id] ?? (stats ? 0 : "–")}</b>
              <span>{ITEM_NAMES[p.id]}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="vlog-tools">
        <button className={`tool-btn ${searchOpen || range ? "is-on" : ""}`} onClick={() => setSearchOpen((v) => !v)} aria-expanded={searchOpen}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></svg>
          Search
        </button>
        <Link className="tool-btn" to={`/app/events/analytics?${new URLSearchParams({ ...(deptId ? { department: deptId } : {}), period: "day", date: dayKey(day) })}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>
          Analytics
        </Link>
        <div className="day-nav">
          <button className="tool-btn" onClick={() => goDay(addDays(day, -1))} aria-label="Previous Day">‹ Prev</button>
          {/* Shows DD-MM-YYYY; the invisible native date input on top opens the calendar. */}
          <label className="day-nav__pick num">
            {fmtDate(day)}
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
            <input type="date" value={dayKey(day)} max={dayKey(new Date())} aria-label="Choose Day"
              onClick={(e) => (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.()}
              onChange={(e) => { const [y, m, d] = e.target.value.split("-").map(Number); if (y) goDay(new Date(y, m - 1, d)); }} />
          </label>
          <button className="tool-btn" onClick={() => goDay(addDays(day, 1))} disabled={isToday} aria-label="Next Day">Next ›</button>
        </div>
      </div>

      {searchOpen && <SearchPanel onApply={(r) => { setRange(r); setSearchOpen(false); }} onCancel={() => setSearchOpen(false)} />}
      {range && (
        <div className="range-chip">
          Showing {fmtDate(range.from)} {fmtHm(range.from)} – {fmtDate(range.to)} {fmtHm(range.to)}
          <button className="link-btn link-btn--sm" onClick={() => setRange(null)}>Clear Search</button>
        </div>
      )}

      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="table-wrap">
        {events && events.length === 0 ? (
          <div className="empty">
            <strong>No violations {range ? "in this time window" : "on this day"}</strong>
            When Live monitoring flags a worker as non-compliant, the event is recorded here with a timestamped snapshot.
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Snapshot</th><th>Timestamp</th><th>Missing PPE</th><th>Non-compliant</th><th>Camera</th><th>Alert</th>{isAdmin && <th><span className="sr-only">Review</span></th>}
              </tr>
            </thead>
            <tbody>
              {(events ?? []).map((e) => {
                const t = fromServer(e.created_at);
                return (
                  <tr key={e.id} className={e.false_alarm ? "is-false" : undefined}>
                    <td>{e.image_url ? <a href={e.image_url} target="_blank" rel="noreferrer"><img className="thumb" src={e.image_url} alt="Violation Snapshot" loading="lazy" /></a> : <span className="thumb" />}</td>
                    <td className="mono">{fmtDate(t)}<br /><span className="muted">{fmtTime(t)}</span></td>
                    <td>
                      <div className="missing-list">
                        {e.missing_ppe.map((m) => (
                          <span key={m} title={violationName(m)}><PpeSign id={m} size={28} tone="stop" /></span>
                        ))}
                      </div>
                    </td>
                    <td className="num">{e.people_red} of {e.people_total}</td>
                    <td>
                      {e.camera_name ? cameraLabel({ id: "", department_id: "", name: e.camera_name, location: e.camera_location }) : e.source === "camera" ? <span className="muted">—</span> : null}
                      {e.source !== "camera" && <div className="upload-note">{uploadedLabel(e.source)}</div>}
                      {!deptId && e.department_name && <div className="muted" style={{ fontSize: 13 }}>{e.department_name}</div>}
                    </td>
                    <td>{e.false_alarm
                      ? <div className="pill-stack"><span className="pill pill--false" title={e.false_alarm_by_name ? `Marked by ${e.false_alarm_by_name}` : undefined}>False Alarm</span><span className="fa-note">Not counted</span></div>
                      : <AlertCell e={e} />}</td>
                    {isAdmin && (
                      <td className="tool-cell">
                        <button className="icon-btn icon-btn--sm" disabled={marking === e.id} onClick={() => void markFalse(e, !e.false_alarm)}
                          title={e.false_alarm ? "Count this violation again" : "Mark as a false alarm: it stays here but leaves all counts, Analytics and PDF reports"}>
                          {e.false_alarm ? "Undo" : "False Alarm"}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="pager">
          <label className="pager__size">
            Items per page
            <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <span className="pager__count num">{first}–{last} of {total}</span>
          <div className="pager__btns">
            <button onClick={() => setPage(0)} disabled={page === 0} aria-label="First Page">|‹</button>
            <button onClick={() => setPage((p) => p - 1)} disabled={page === 0} aria-label="Previous Page">‹</button>
            <button onClick={() => setPage((p) => p + 1)} disabled={page >= pages - 1} aria-label="Next Page">›</button>
            <button onClick={() => setPage(pages - 1)} disabled={page >= pages - 1} aria-label="Last Page">›|</button>
          </div>
        </div>
      </div>

    </>
  );
}

/** Day + 24-hour clock-face time picker. */
function TimePick({ id, label, value, onChange }: { id: string; label: string; value: Date; onChange: (d: Date) => void }) {
  const today = dayStart(new Date());
  const days = [addDays(today, -1), today];
  const set = (y: Date, h: number, m: number) => onChange(new Date(y.getFullYear(), y.getMonth(), y.getDate(), h, m));
  const vDay = dayStart(value);
  return (
    <fieldset className="time-pick">
      <legend>{label}</legend>
      <select id={id} aria-label={`${label} day`} value={dayKey(vDay)} onChange={(e) => set(days.find((d) => dayKey(d) === e.target.value)!, value.getHours(), value.getMinutes())}>
        {days.map((d) => <option key={dayKey(d)} value={dayKey(d)}>{dayKey(d) === dayKey(today) ? "Today" : "Yesterday"} ({fmtDate(d)})</option>)}
      </select>
      <ClockPicker label={label} hour={value.getHours()} minute={value.getMinutes()} onChange={(h, m) => set(vDay, h, m)} />
    </fieldset>
  );
}

/** From / To window limited to the last 24 hours. */
function SearchPanel({ onApply, onCancel }: { onApply: (r: { from: Date; to: Date }) => void; onCancel: () => void }) {
  const [from, setFrom] = useState(() => { const d = new Date(Date.now() - 3600_000); d.setSeconds(0, 0); return d; });
  const [to, setTo] = useState(() => { const d = new Date(); d.setSeconds(0, 0); return d; });
  const [err, setErr] = useState<string | null>(null);

  function apply() {
    const now = Date.now();
    if (from >= to) return setErr("From must be earlier than To.");
    if (+from < now - 24 * 3600_000 - 60_000) return setErr("Search covers the last 24 hours only. Choose a later From time.");
    // Include the whole "To" minute.
    onApply({ from, to: new Date(+to + 59_999) });
  }

  return (
    <div className="search-panel" role="region" aria-label="Search Violations">
      <TimePick id="s-from" label="From" value={from} onChange={setFrom} />
      <TimePick id="s-to" label="To" value={to} onChange={setTo} />
      <div className="search-panel__actions">
        <button className="btn btn--primary btn--sm" onClick={apply}>Show Violations</button>
        <button className="btn btn--ghost btn--sm" onClick={onCancel}>Cancel</button>
      </div>
      <p className="field__hint" style={{ gridColumn: "1 / -1" }}>Any time window within the last 24 hours, in 24-hour time. Snapshots of every violation in the window are listed below.</p>
      {err && <div className="notice notice--error" style={{ gridColumn: "1 / -1" }}>{err}</div>}
    </div>
  );
}

/** What the alert did: siren on the monitoring screen and the email to administrators. */
function AlertCell({ e }: { e: EventRow }) {
  if (e.alert_siren == null && e.alert_email == null) return <span className="muted" title="No alert: uploaded media or recorded before alerts">—</span>;
  const mail = { sent: ["Email Sent", "pill--ok"], failed: ["Email Failed", "pill--fail"], pending: ["Email Sending", "pill--wait"], off: ["Email Off", ""] }[e.alert_email ?? "off"];
  return (
    <div className="pill-stack">
      <span className={`pill ${e.alert_siren ? "pill--amber" : ""}`}>{e.alert_siren ? "Siren Sounded" : "Siren Muted"}</span>
      <span className={`pill ${mail[1]}`} title={e.alert_email === "failed" ? e.alert_email_error ?? "" : undefined}>{mail[0]}</span>
    </div>
  );
}
