import { useEffect, useRef, useState } from "react";
import { MON3, MONTHS, periodLabel, shift, todayIst, type Period } from "../lib/analytics";

const pad = (n: number) => String(n).padStart(2, "0");

/** Date control: ‹ [label + small calendar] ›. Day = calendar, Month = month grid, Year = year list. */
export function PeriodPicker({ period, date, onChange }: { period: Period; date: string; onChange: (date: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const today = todayIst();
  const [y, m] = date.split("-").map(Number);
  const [viewY, setViewY] = useState(y);
  const [viewM, setViewM] = useState(m);
  useEffect(() => { setViewY(y); setViewM(m); }, [y, m, open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  const next = shift(period, date, 1);
  const canNext = next <= today;
  const pick = (d: string) => { onChange(d); setOpen(false); };
  const thisYear = Number(today.slice(0, 4));

  let body: React.ReactNode;
  if (period === "day") {
    const first = (new Date(Date.UTC(viewY, viewM - 1, 1)).getUTCDay() + 6) % 7;
    const n = new Date(Date.UTC(viewY, viewM, 0)).getUTCDate();
    const cells = [...Array.from({ length: first }, () => null), ...Array.from({ length: n }, (_, i) => i + 1)];
    body = (
      <>
        <div className="pp__head">
          <button type="button" onClick={() => { const d = shift("month", `${viewY}-${pad(viewM)}-01`, -1); setViewY(+d.slice(0, 4)); setViewM(+d.slice(5, 7)); }} aria-label="Previous Month">‹</button>
          <b>{MONTHS[viewM - 1]} {viewY}</b>
          <button type="button" disabled={`${viewY}-${pad(viewM)}` >= today.slice(0, 7)}
            onClick={() => { const d = shift("month", `${viewY}-${pad(viewM)}-01`, 1); setViewY(+d.slice(0, 4)); setViewM(+d.slice(5, 7)); }} aria-label="Next Month">›</button>
        </div>
        <div className="pp__grid pp__grid--days">
          {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((w) => <span key={w} className="pp__wd">{w}</span>)}
          {cells.map((d, i) => {
            if (!d) return <span key={`e${i}`} />;
            const key = `${viewY}-${pad(viewM)}-${pad(d)}`;
            return (
              <button type="button" key={key} disabled={key > today} onClick={() => pick(key)}
                className={`${key === date ? "is-on" : ""} ${key === today ? "is-today" : ""}`}>{d}</button>
            );
          })}
        </div>
      </>
    );
  } else if (period === "month") {
    body = (
      <>
        <div className="pp__head">
          <button type="button" onClick={() => setViewY(viewY - 1)} aria-label="Previous Year">‹</button>
          <b>{viewY}</b>
          <button type="button" disabled={viewY >= thisYear} onClick={() => setViewY(viewY + 1)} aria-label="Next Year">›</button>
        </div>
        <div className="pp__grid pp__grid--months">
          {MON3.map((mn, i) => {
            const key = `${viewY}-${pad(i + 1)}-01`;
            return (
              <button type="button" key={key} disabled={key.slice(0, 7) > today.slice(0, 7)} onClick={() => pick(key)}
                className={`${key.slice(0, 7) === date.slice(0, 7) ? "is-on" : ""} ${key.slice(0, 7) === today.slice(0, 7) ? "is-today" : ""}`}>{mn}</button>
            );
          })}
        </div>
      </>
    );
  } else {
    const years = Array.from({ length: 6 }, (_, i) => thisYear - 5 + i);
    body = (
      <div className="pp__grid pp__grid--months">
        {years.map((yr) => (
          <button type="button" key={yr} onClick={() => pick(`${yr}-01-01`)} className={`${yr === y ? "is-on" : ""} ${yr === thisYear ? "is-today" : ""}`}>{yr}</button>
        ))}
      </div>
    );
  }

  return (
    <div className="pp" ref={box}>
      <button type="button" className="pp__step" onClick={() => onChange(shift(period, date, -1))} aria-label={`Previous ${period}`}>‹</button>
      <button type="button" className="pp__trigger" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
        <span className="num">{periodLabel(period, date)}</span>
      </button>
      <button type="button" className="pp__step" onClick={() => onChange(next)} disabled={!canNext} aria-label={`Next ${period}`}>›</button>
      {open && <div className="pp__pop" role="dialog" aria-label="Choose Date">{body}</div>}
    </div>
  );
}
