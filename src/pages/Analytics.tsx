import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { violationName } from "../../shared/ppe";
import { PpeSign } from "../components/PpeSign";
import { BarChart, Donut, ItemBars } from "../components/Charts";
import { PeriodPicker } from "../components/PeriodPicker";
import { api, type EventRow } from "../lib/api";
import { useAuth } from "../lib/auth";
import { cameraLabel, uploadedLabel, useStructure } from "../lib/structure";
import { reportFileName } from "../lib/reportName";
import { buildReport, istStamp, ITEM_NAMES, todayIst, type AnalyticsData, type Period } from "../lib/analytics";

const PERIODS: { id: Period; label: string }[] = [{ id: "day", label: "Daily" }, { id: "month", label: "Monthly" }, { id: "year", label: "Yearly" }];
const PAGE = 10;

export default function Analytics() {
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const structure = useStructure(true);
  const deptId = params.get("department");
  const dept = structure?.departments.find((d) => d.id === deptId) ?? null;
  const deptName = deptId ? dept?.name ?? "…" : "All Departments";
  const period = (["day", "month", "year"].includes(params.get("period") ?? "") ? params.get("period") : "day") as Period;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date")! : todayIst();

  const go = (p: Period, d: string) => {
    const next = new URLSearchParams(params);
    next.set("period", p);
    next.set("date", d);
    setParams(next, { replace: true });
  };

  const [data, setData] = useState<AnalyticsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<EventRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [pdf, setPdf] = useState<{ url: string; name: string } | null>(null);
  const [making, setMaking] = useState(false);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    const q = new URLSearchParams({ period, date });
    if (deptId) q.set("department", deptId);
    api<AnalyticsData>(`/events/analytics?${q}`).then((r) => alive && setData(r)).catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [period, date, deptId]);

  useEffect(() => { setPage(0); }, [period, date, deptId]);
  useEffect(() => {
    if (!data) return;
    let alive = true;
    const q = new URLSearchParams({ from: data.range.from, to: data.range.to, limit: String(PAGE), offset: String(page * PAGE), confirmed: "1" });
    if (deptId) q.set("department", deptId);
    api<{ total: number; events: EventRow[] }>(`/events?${q}`)
      .then((r) => { if (alive) { setRows(r.events); setTotal(r.total); } })
      .catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [data, page, deptId]);

  const report = useMemo(() => (data ? buildReport(data) : null), [data]);
  const pages = Math.max(1, Math.ceil(total / PAGE));

  async function openPdf() {
    if (!data || !report) return;
    setMaking(true);
    setError(null);
    try {
      const { makeReportPdf } = await import("../lib/reportPdf");
      const blob = await makeReportPdf({ report, data, department: deptName, departmentId: deptId, org: user?.org_name ?? "", logo: user?.org_logo ?? null });
      const name = reportFileName(data.period, data.date, user?.org_name ?? "", deptName, new Date());
      setPdf({ url: URL.createObjectURL(blob), name });
    } catch (e) {
      setError(`The PDF could not be created: ${(e as Error).message}`);
    } finally {
      setMaking(false);
    }
  }
  useEffect(() => {
    if (!pdf) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") closePdf(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  function closePdf() {
    if (pdf) URL.revokeObjectURL(pdf.url);
    setPdf(null);
  }

  return (
    <>
      <div className="an-head">
        <Link className="back-btn" to={`/app/events${deptId ? `?department=${deptId}` : ""}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
          <span>Back to Violation Log</span>
        </Link>
        <h1>Analytics: <span className="vlog-head__dept">{deptName}</span></h1>
      </div>

      <div className="an-bar">
        <div className="pseg" role="tablist" aria-label="Report Period">
          {PERIODS.map((p) => (
            <button key={p.id} role="tab" aria-selected={period === p.id} className={period === p.id ? "is-on" : ""}
              onClick={() => go(p.id, p.id === "day" ? (date.slice(0, 7) === todayIst().slice(0, 7) ? todayIst() : date) : date)}>{p.label}</button>
          ))}
        </div>
        <PeriodPicker period={period} date={date} onChange={(d) => go(period, d)} />
        <button className="btn btn--primary btn--sm an-pdf" onClick={openPdf} disabled={!report || making}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l5 5v13H7z M14 3v5h5" /><path d="M10 14h6M10 17h4" /></svg>
          {making ? "Preparing…" : "PDF Report"}
        </button>
      </div>
      {error && <div className="notice notice--error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="vlog-cards">
        <div className="vcard vcard--total">
          <b className="num">{report ? report.total : "–"}</b>
          <span>Total Violations</span>
        </div>
        {(report?.items ?? (Object.keys(ITEM_NAMES) as (keyof typeof ITEM_NAMES)[]).map((id) => ({ id, name: ITEM_NAMES[id], n: -1 }))).map((i) => (
          <div key={i.id} className="vcard">
            <PpeSign id={i.id} size={34} tone="stop" />
            <div><b className="num">{i.n < 0 ? "–" : i.n}</b><span>{i.name}</span></div>
          </div>
        ))}
      </div>

      {report && (
        <>
          <div className="an-grid">
            <section className="an-card an-card--wide">
              <h2>{report.trend.title}</h2>
              <BarChart bars={report.trend.bars} width={1000} height={250}
                onPick={(b) => go(report.period === "year" ? "month" : "day", b.key)} />
              <p className="an-hint">Select a bar to open that {report.period === "year" ? "month" : "day"}.</p>
            </section>
            <section className="an-card">
              <h2>Missing PPE</h2>
              <ItemBars items={report.items} />
              <p className="an-hint">One violation can miss more than one item, so these can add up to more than the total.</p>
            </section>
            <section className="an-card">
              <h2>{report.pattern.title}</h2>
              <Donut slices={report.pattern.slices} centre="Violations" />
            </section>
            <section className="an-card">
              <h2>{report.hours.title}</h2>
              <Donut slices={report.hours.slices} centre="Violations" />
            </section>
          </div>

          <section className="an-card an-list">
            <div className="an-list__head">
              <h2>Violations, {report.label}</h2>
              <span className="muted num">{total} {total === 1 ? "record" : "records"}</span>
            </div>
            {rows && rows.length === 0 ? (
              <div className="empty" style={{ padding: 24 }}><strong>No Violations</strong>Nothing was recorded in this period.</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="data-table">
                  <thead><tr><th>Snapshot</th><th>Timestamp (IST)</th><th>Missing PPE</th><th>Non-compliant</th><th>Camera</th></tr></thead>
                  <tbody>
                    {(rows ?? []).map((e) => {
                      const t = istStamp(e.created_at);
                      return (
                        <tr key={e.id}>
                          <td>{e.image_url ? <a href={e.image_url} target="_blank" rel="noreferrer"><img className="thumb" src={e.image_url} alt="Violation Snapshot" loading="lazy" /></a> : <span className="thumb" />}</td>
                          <td className="mono">{t.date}<br /><span className="muted">{t.time}</span></td>
                          <td><div className="missing-list">{e.missing_ppe.map((m) => <span key={m} title={violationName(m)}><PpeSign id={m} size={28} tone="stop" /></span>)}</div></td>
                          <td className="num">{e.people_red} of {e.people_total}</td>
                          <td>
                            {e.camera_name ? cameraLabel({ id: "", department_id: "", name: e.camera_name, location: e.camera_location }) : e.source === "camera" ? <span className="muted">—</span> : null}
                      {e.source !== "camera" && <div className="upload-note">{uploadedLabel(e.source)}</div>}
                            {!deptId && e.department_name && <div className="muted" style={{ fontSize: 13 }}>{e.department_name}</div>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {total > PAGE && (
              <div className="pager">
                <span className="pager__count num">{page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)} of {total}</span>
                <div className="pager__btns">
                  <button onClick={() => setPage(0)} disabled={page === 0} aria-label="First Page">|‹</button>
                  <button onClick={() => setPage((p) => p - 1)} disabled={page === 0} aria-label="Previous Page">‹</button>
                  <button onClick={() => setPage((p) => p + 1)} disabled={page >= pages - 1} aria-label="Next Page">›</button>
                  <button onClick={() => setPage(pages - 1)} disabled={page >= pages - 1} aria-label="Last Page">›|</button>
                </div>
              </div>
            )}
          </section>

          <section className="an-card an-summary">
            <h2>Report Summary</h2>
            <ul>{report.summary.map((s) => <li key={s}>{s}</li>)}</ul>
          </section>
        </>
      )}
      {!report && !error && <div className="page-loading" role="status">Loading…</div>}

      {pdf && (
        <div className="pdfview" role="dialog" aria-modal="true" aria-label="PDF Report">
          <div className="pdfview__bar">
            <b>{pdf.name}</b>
            <a className="btn btn--primary btn--sm" href={pdf.url} download={pdf.name}>Download</a>
            <button className="pdfview__close" onClick={closePdf} aria-label="Close">✕</button>
          </div>
          <iframe src={`${pdf.url}#toolbar=0&navpanes=0`} title="PDF Report" />
        </div>
      )}
    </>
  );
}
