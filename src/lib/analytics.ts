// Analytics maths shared by the Analytics page and its PDF report, so both always show the same numbers.
// All dates are India Standard Time (the server groups by IST date and hour).
import { PPE_ITEMS, type PpeId } from "../../shared/ppe";

export type Period = "day" | "month" | "year";

export interface AnalyticsData {
  period: Period;
  date: string; // YYYY-MM-DD (IST)
  range: { from: string; to: string }; // UTC, for the violation list
  days: { d: string; n: number }[]; // violations per IST date (wider window)
  items: Record<string, number>; // violations missing each item, in the period
  hours: number[]; // 24 values, violations per IST hour, in the period
}

export interface Bar { key: string; label: string; n: number; selected?: boolean; title: string }
export interface Slice { label: string; n: number }

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const MON3 = MONTHS.map((m) => m.slice(0, 3));
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Card and chart names for the four PPE checks. */
export const ITEM_NAMES: Record<PpeId, string> = { helmet: "Safety Helmet", vest: "Hi-Vis Vest / PPE Kit", shoes: "Safety Footwear", phone: "Mobile Phone Use" };
export const ITEM_SHORT: Record<PpeId, string> = { helmet: "Helmet", vest: "Vest", shoes: "Footwear", phone: "Mobile" };

const parts = (date: string) => { const [y, m, d] = date.split("-").map(Number); return { y, m, d }; };
const iso = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Monday = 0 … Sunday = 6. */
const weekday = (date: string) => { const { y, m, d } = parts(date); return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; };
export const fmtDay = (date: string) => { const { y, m, d } = parts(date); return `${pad(d)}-${pad(m)}-${y}`; };

export function periodLabel(period: Period, date: string) {
  const { y, m } = parts(date);
  return period === "day" ? fmtDay(date) : period === "month" ? `${MONTHS[m - 1]} ${y}` : String(y);
}

/** The 4-hour bands used for "Time of Occurrence" (24-hour clock). */
export const HOUR_BANDS = [0, 4, 8, 12, 16, 20].map((h) => `${pad(h)}:00–${pad(h + 4 === 24 ? 0 : h + 4)}:00`);

export interface Report {
  period: Period;
  label: string; // "22-12-2026", "December 2026", "2026"
  total: number;
  items: { id: PpeId; name: string; n: number }[];
  trend: { title: string; bars: Bar[] }; // big bar graph
  pattern: { title: string; slices: Slice[] }; // pie 1: week / weekday / month
  hours: { title: string; slices: Slice[] }; // pie 2: time of day
  summary: string[];
}

export function buildReport(a: AnalyticsData): Report {
  const { y, m, d } = parts(a.date);
  const byDate = new Map(a.days.map((r) => [r.d, r.n]));
  const count = (date: string) => byDate.get(date) ?? 0;
  const prefix = a.period === "day" ? a.date : a.period === "month" ? `${y}-${pad(m)}` : `${y}`;
  const total = a.days.filter((r) => r.d.startsWith(prefix)).reduce((s, r) => s + r.n, 0);
  const items = PPE_ITEMS.map((p) => ({ id: p.id, name: ITEM_NAMES[p.id], n: a.items[p.id] ?? 0 }));

  let trend: Report["trend"];
  let pattern: Report["pattern"];
  if (a.period === "year") {
    const months = Array.from({ length: 12 }, (_, i) => a.days.filter((r) => r.d.startsWith(`${y}-${pad(i + 1)}`)).reduce((s, r) => s + r.n, 0));
    trend = { title: `Violations per Month, ${y}`, bars: months.map((n, i) => ({ key: `${y}-${pad(i + 1)}-01`, label: MON3[i], n, title: `${MONTHS[i]} ${y}` })) };
    pattern = { title: "Violations by Month", slices: months.map((n, i) => ({ label: MON3[i], n })) };
  } else {
    const nDays = daysIn(y, m);
    trend = {
      title: `Violations per Day, ${MONTHS[m - 1]} ${y}`,
      bars: Array.from({ length: nDays }, (_, i) => {
        const key = iso(y, m, i + 1);
        return { key, label: String(i + 1), n: count(key), selected: a.period === "day" && i + 1 === d, title: fmtDay(key) };
      }),
    };
    if (a.period === "day") {
      const start = d - weekday(a.date);
      const week = Array.from({ length: 7 }, (_, i) => iso(y, m, start + i));
      pattern = { title: `This Week, ${fmtDay(week[0]).slice(0, 5)} to ${fmtDay(week[6]).slice(0, 5)}`, slices: week.map((k, i) => ({ label: WEEKDAYS[i].slice(0, 3), n: count(k) })) };
    } else {
      const wk = Array.from({ length: 7 }, () => 0);
      for (const r of a.days) if (r.d.startsWith(prefix)) wk[weekday(r.d)] += r.n;
      pattern = { title: "Violations by Day of the Week", slices: wk.map((n, i) => ({ label: WEEKDAYS[i].slice(0, 3), n })) };
    }
  }
  const bands = [0, 1, 2, 3, 4, 5].map((b) => a.hours.slice(b * 4, b * 4 + 4).reduce((s, n) => s + n, 0));
  const hours = { title: "Time of Occurrence (24-hour)", slices: bands.map((n, i) => ({ label: HOUR_BANDS[i], n })) };

  const label = periodLabel(a.period, a.date);
  return { period: a.period, label, total, items, trend, pattern, hours, summary: summarise(a.period, label, total, items, trend, hours.slices, a.hours) };
}

function top<T extends { n: number }>(list: T[]) {
  return list.reduce<T | null>((best, x) => (x.n > 0 && (!best || x.n > best.n) ? x : best), null);
}

function summarise(period: Period, label: string, total: number, items: Report["items"], trend: Report["trend"], bands: Slice[], hours: number[]) {
  const when = period === "day" ? `on ${label}` : `in ${label}`;
  if (!total) return [`No violations were recorded ${when}.`];
  const out = [`${total} ${total === 1 ? "violation was" : "violations were"} recorded ${when}.`];
  const ti = top(items);
  if (ti) {
    const ties = items.filter((i) => i.n === ti.n).map((i) => i.name);
    out.push(ties.length > 1
      ? `${ties.join(" and ")} were the most frequent missing items (${ti.n} each).`
      : `${ti.name} was the most frequent (${ti.n} of ${total}, ${Math.round((ti.n / total) * 100)}%).`);
  }
  const tb = top(bands);
  if (tb) out.push(`Most violations occurred between ${tb.label} (${tb.n}).`);
  const peak = Math.max(...hours);
  const th = hours.indexOf(peak);
  if (peak > 0 && hours.filter((h) => h === peak).length === 1) out.push(`The busiest hour was ${pad(th)}:00–${pad((th + 1) % 24)}:00 (${hours[th]}).`);
  if (period !== "day") {
    const inPeriod = trend.bars.filter((b) => b.n > 0);
    const tt = top(inPeriod);
    if (tt) out.push(`The highest ${period === "year" ? "month" : "day"} was ${tt.title} (${tt.n}).`);
    if (period === "month") out.push(`Violations were recorded on ${inPeriod.length} of ${trend.bars.length} days.`);
  }
  return out;
}

/** A rounded axis maximum and tick step for counts (1, 2, 5 × 10ⁿ). */
export function niceScale(max: number, ticks = 4) {
  if (max <= 0) return { max: 4, step: 1 };
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((f) => f * mag).find((s) => s >= raw && s >= 1) ?? 10 * mag;
  return { max: Math.ceil(max / step) * step, step: Math.max(1, Math.round(step)) };
}

/** Moves a date by one period. */
export function shift(period: Period, date: string, by: number) {
  const { y, m, d } = parts(date);
  if (period === "day") return iso(y, m, d + by);
  if (period === "month") return iso(y, m + by, 1);
  return iso(y + by, 1, 1);
}

/** Today in IST as YYYY-MM-DD. */
export function todayIst() {
  const t = new Date(Date.now() + 330 * 60_000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** A UTC "YYYY-MM-DD HH:MM:SS" timestamp in IST: { date: "DD-MM-YYYY", time: "HH:MM:SS" }. */
export function istStamp(utc: string) {
  const t = new Date(new Date(utc.replace(" ", "T") + "Z").getTime() + 330 * 60_000);
  return { date: `${pad(t.getUTCDate())}-${pad(t.getUTCMonth() + 1)}-${t.getUTCFullYear()}`, time: `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}` };
}
