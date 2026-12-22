import { useState } from "react";
import { niceScale, type Bar, type Slice } from "../lib/analytics";

/** Ordered ramp for pie slices that follow a natural order (time bands, weekdays, months): brand yellow to black. */
export function ramp(n: number) {
  const stops = [[255, 214, 82], [255, 196, 0], [214, 152, 0], [140, 104, 20], [70, 62, 44], [20, 20, 20]];
  return Array.from({ length: n }, (_, i) => {
    const t = n === 1 ? 0 : (i / (n - 1)) * (stops.length - 1);
    const a = stops[Math.floor(t)], b = stops[Math.min(stops.length - 1, Math.ceil(t))], f = t - Math.floor(t);
    return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(",")})`;
  });
}

/** Vertical bar chart of counts. The y axis adapts to the data. A bar can be selected (yellow). */
export function BarChart({ bars, width = 640, height = 220, onPick, labelEvery = 1 }: {
  bars: Bar[]; width?: number; height?: number; onPick?: (b: Bar) => void; labelEvery?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = width, H = height, L = 34, R = 8, T = 12, B = 26;
  const { max, step } = niceScale(Math.max(0, ...bars.map((b) => b.n)));
  const pw = W - L - R, ph = H - T - B;
  const slot = pw / bars.length;
  const bw = Math.max(3, Math.min(28, slot - Math.max(2, slot * 0.28)));
  const yOf = (v: number) => T + ph - (v / max) * ph;
  const ticks = Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);
  const hb = hover !== null ? bars[hover] : null;

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={bars.map((b) => `${b.title}: ${b.n}`).join(", ")} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={yOf(t)} y2={yOf(t)} className={t === 0 ? "chart__base" : "chart__grid"} />
            <text x={L - 8} y={yOf(t)} className="chart__tick" textAnchor="end" dominantBaseline="central">{t}</text>
          </g>
        ))}
        {bars.map((b, i) => {
          const x = L + i * slot + (slot - bw) / 2;
          const h = Math.max(0, yOf(0) - yOf(b.n));
          const r = Math.min(4, bw / 2, h);
          return (
            <g key={b.key} onMouseEnter={() => setHover(i)} onClick={() => onPick?.(b)} style={{ cursor: onPick ? "pointer" : undefined }}>
              <rect x={L + i * slot} y={T} width={slot} height={ph + B} fill="transparent" />
              {h > 0 && (
                <path className={`chart__bar ${b.selected ? "is-selected" : ""} ${hover === i ? "is-hover" : ""}`}
                  d={`M${x},${yOf(0)} V${yOf(b.n) + r} Q${x},${yOf(b.n)} ${x + r},${yOf(b.n)} H${x + bw - r} Q${x + bw},${yOf(b.n)} ${x + bw},${yOf(b.n) + r} V${yOf(0)} Z`} />
              )}
              {b.selected && h === 0 && <rect x={x} y={yOf(0) - 2} width={bw} height={2} className="chart__bar is-selected" />}
              {(i % labelEvery === 0 || b.selected) && (
                <text x={L + i * slot + slot / 2} y={H - 8} className={`chart__tick ${b.selected ? "is-selected" : ""}`} textAnchor="middle">{b.label}</text>
              )}
            </g>
          );
        })}
      </svg>
      {hb && (
        <div className="chart__tip" style={{ left: `${((L + (hover! + 0.5) * slot) / W) * 100}%`, top: `${(yOf(hb.n) / H) * 100}%` }}>
          <b className="num">{hb.n}</b> {hb.n === 1 ? "violation" : "violations"}<span>{hb.title}</span>
        </div>
      )}
    </div>
  );
}

/** Horizontal bars for the four PPE items (identity is the label, so one colour). */
export function ItemBars({ items }: { items: { id: string; name: string; n: number }[] }) {
  const max = Math.max(1, ...items.map((i) => i.n));
  return (
    <ul className="hbars">
      {items.map((i) => (
        <li key={i.id}>
          <span className="hbars__label">{i.name}</span>
          <span className="hbars__track"><span className="hbars__fill" style={{ width: `${(i.n / max) * 100}%` }} /></span>
          <b className="num">{i.n}</b>
        </li>
      ))}
    </ul>
  );
}

/** Donut chart with a legend that shows every slice's count and share. */
export function Donut({ slices, centre }: { slices: Slice[]; centre: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const total = slices.reduce((s, x) => s + x.n, 0);
  const colors = ramp(slices.length);
  const R = 70, r = 44, C = 80;
  let a0 = -Math.PI / 2;
  const arcs = slices.map((s, i) => {
    const a1 = a0 + (total ? (s.n / total) * Math.PI * 2 : 0);
    const big = a1 - a0 > Math.PI ? 1 : 0;
    const p = (a: number, rad: number) => `${C + rad * Math.cos(a)},${C + rad * Math.sin(a)}`;
    const full = total && s.n === total;
    const d = full
      ? `M${C},${C - R} A${R},${R} 0 1 1 ${C - 0.01},${C - R} L${C - 0.01},${C - r} A${r},${r} 0 1 0 ${C},${C - r} Z`
      : `M${p(a0, R)} A${R},${R} 0 ${big} 1 ${p(a1, R)} L${p(a1, r)} A${r},${r} 0 ${big} 0 ${p(a0, r)} Z`;
    const out = { d, i, n: s.n };
    a0 = a1;
    return out;
  });
  const h = hover !== null ? slices[hover] : null;
  return (
    <div className="donut">
      <svg viewBox="0 0 160 160" role="img" aria-label={slices.map((s) => `${s.label}: ${s.n}`).join(", ")}>
        <circle cx={C} cy={C} r={(R + r) / 2} className="donut__empty" strokeWidth={R - r} />
        {arcs.filter((x) => x.n > 0).map((x) => (
          <path key={x.i} d={x.d} fill={colors[x.i]} className={`donut__slice ${hover === x.i ? "is-hover" : ""}`}
            onMouseEnter={() => setHover(x.i)} onMouseLeave={() => setHover(null)} />
        ))}
        <text x={C} y={C - 6} textAnchor="middle" className="donut__big">{h ? h.n : total}</text>
        <text x={C} y={C + 14} textAnchor="middle" className="donut__small">{h ? h.label : centre}</text>
      </svg>
      <ul className="legend">
        {slices.map((s, i) => (
          <li key={s.label} className={hover === i ? "is-hover" : ""} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <i style={{ background: colors[i] }} />
            <span>{s.label}</span>
            <b className="num">{s.n}</b>
            <em className="num">{total ? `${Math.round((s.n / total) * 100)}%` : "–"}</em>
          </li>
        ))}
      </ul>
    </div>
  );
}
