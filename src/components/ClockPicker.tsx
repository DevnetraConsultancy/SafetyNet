import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

const pad = (n: number) => String(n).padStart(2, "0");
const SIZE = 248;
const C = SIZE / 2;
const OUTER = 98;
const INNER = 64;

/** Position on the dial for slot i of 12 (0 = top), at radius r. */
const at = (i: number, r: number) => {
  const a = (i / 12) * 2 * Math.PI;
  return { x: C + r * Math.sin(a), y: C - r * Math.cos(a) };
};

/**
 * 24-hour clock-face time picker. Pick the hour on the dial (outer ring 00–11, inner ring 12–23),
 * then the minute. Arrow keys also change the value.
 */
export function ClockPicker({ label, hour, minute, onChange }: {
  label: string; hour: number; minute: number; onChange: (h: number, m: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"h" | "m">("h");
  const box = useRef<HTMLDivElement>(null);
  const dial = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  function pick(e: PointerEvent<SVGSVGElement>, final: boolean) {
    const r = dial.current!.getBoundingClientRect();
    const x = e.clientX - r.left - (r.width / 2), y = e.clientY - r.top - (r.height / 2);
    const scale = SIZE / r.width;
    let a = Math.atan2(x, -y);
    if (a < 0) a += 2 * Math.PI;
    if (mode === "h") {
      const slot = Math.round((a / (2 * Math.PI)) * 12) % 12;
      const inner = Math.hypot(x, y) * scale < (OUTER + INNER) / 2;
      onChange(inner ? slot + 12 : slot, minute);
      if (final) setMode("m");
    } else {
      onChange(hour, Math.round((a / (2 * Math.PI)) * 60) % 60);
    }
  }

  function key(e: KeyboardEvent) {
    const d = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -1 : 0;
    if (d) { e.preventDefault(); if (mode === "h") onChange((hour + d + 24) % 24, minute); else onChange(hour, (minute + d + 60) % 60); }
    if (e.key === "Enter") { e.preventDefault(); if (mode === "h") setMode("m"); else setOpen(false); }
    if (e.key === "Escape") setOpen(false);
  }

  const hand = mode === "h" ? at(hour % 12, hour >= 12 ? INNER : OUTER) : at(minute / 5, OUTER);

  return (
    <div className="clock" ref={box}>
      <button type="button" className="clock__trigger" aria-haspopup="dialog" aria-expanded={open} aria-label={`${label} time, ${pad(hour)}:${pad(minute)}`}
        onClick={() => { setOpen((o) => !o); setMode("h"); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
        <span className="num">{pad(hour)}:{pad(minute)}</span>
      </button>
      {open && (
        <div className="clock__pop" role="dialog" aria-label={`Choose ${label} time`}>
          <div className="clock__read">
            <button type="button" className={mode === "h" ? "is-on" : ""} onClick={() => setMode("h")} aria-label="Hour">{pad(hour)}</button>
            <span>:</span>
            <button type="button" className={mode === "m" ? "is-on" : ""} onClick={() => setMode("m")} aria-label="Minute">{pad(minute)}</button>
          </div>
          <svg ref={dial} className="clock__dial" viewBox={`0 0 ${SIZE} ${SIZE}`} tabIndex={0} role="slider"
            aria-label={mode === "h" ? "Hour" : "Minute"} aria-valuemin={0} aria-valuemax={mode === "h" ? 23 : 59}
            aria-valuenow={mode === "h" ? hour : minute} aria-valuetext={`${pad(hour)}:${pad(minute)}`} onKeyDown={key}
            onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); pick(e, false); }}
            onPointerMove={(e) => { if (dragging.current) pick(e, false); }}
            onPointerUp={(e) => { if (dragging.current) { dragging.current = false; pick(e, true); } }}>
            <circle cx={C} cy={C} r={C - 2} className="clock__face" />
            <line x1={C} y1={C} x2={hand.x} y2={hand.y} className="clock__hand" />
            <circle cx={C} cy={C} r={4} className="clock__pin" />
            <circle cx={hand.x} cy={hand.y} r={17} className="clock__knob" />
            {mode === "h"
              ? Array.from({ length: 24 }, (_, h) => {
                const p = at(h % 12, h >= 12 ? INNER : OUTER);
                return <text key={h} x={p.x} y={p.y} className={`clock__n ${h >= 12 ? "clock__n--in" : ""} ${h === hour ? "is-on" : ""}`}>{pad(h)}</text>;
              })
              : Array.from({ length: 12 }, (_, i) => {
                const p = at(i, OUTER);
                return <text key={i} x={p.x} y={p.y} className={`clock__n ${i * 5 === minute ? "is-on" : ""}`}>{pad(i * 5)}</text>;
              })}
          </svg>
          <div className="clock__foot">
            <span className="muted">{mode === "h" ? "Choose the hour" : "Choose the minute"}</span>
            <button type="button" className="btn btn--primary btn--sm" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
