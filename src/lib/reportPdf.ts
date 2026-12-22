import { uploadedLabel } from "./structure";
// Builds the Analytics PDF report in the browser. Numbers come from the same buildReport() as the page.
import { jsPDF } from "jspdf";
import { violationName } from "../../shared/ppe";
import { api, type EventRow } from "./api";
import { istStamp, MONTHS, niceScale, type AnalyticsData, type Report } from "./analytics";

const INK: [number, number, number] = [20, 20, 20];
const YELLOW: [number, number, number] = [255, 196, 0];
const STEEL: [number, number, number] = [96, 106, 112];
const LINE: [number, number, number] = [222, 222, 214];
const RED: [number, number, number] = [210, 35, 42];
const PERIOD_NAME = { day: "Daily", month: "Monthly", year: "Yearly" } as const;

/** Same ramp as the page's donuts (yellow to black). */
function ramp(n: number): [number, number, number][] {
  const stops = [[255, 214, 82], [255, 196, 0], [214, 152, 0], [140, 104, 20], [70, 62, 44], [20, 20, 20]];
  return Array.from({ length: n }, (_, i) => {
    const t = n === 1 ? 0 : (i / (n - 1)) * (stops.length - 1);
    const a = stops[Math.floor(t)], b = stops[Math.min(stops.length - 1, Math.ceil(t))], f = t - Math.floor(t);
    return a.map((v, k) => Math.round(v + (b[k] - v) * f)) as [number, number, number];
  });
}

/** Loads an image URL (same origin, signed-in) as a small JPEG data URL. */
/** A same-site PNG as a data URL, transparency kept. */
async function pngData(url: string): Promise<{ data: string; w: number; h: number } | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);
    const data = await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = bad; r.readAsDataURL(blob); });
    return { data, w: bmp.width, h: bmp.height };
  } catch {
    return null;
  }
}

async function imageData(url: string, maxW: number): Promise<{ data: string; w: number; h: number } | null> {
  try {
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    const scale = Math.min(1, maxW / bmp.width);
    const cv = document.createElement("canvas");
    cv.width = Math.round(bmp.width * scale);
    cv.height = Math.round(bmp.height * scale);
    const ctx = cv.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
    return { data: cv.toDataURL("image/jpeg", 0.82), w: cv.width, h: cv.height };
  } catch {
    return null;
  }
}

/** Every violation of the period (for the Daily report's list), at most 300. */
async function allEvents(data: AnalyticsData, department: string | null) {
  const out: EventRow[] = [];
  for (let offset = 0; offset < 300; offset += 100) {
    const q = new URLSearchParams({ from: data.range.from, to: data.range.to, limit: "100", offset: String(offset), confirmed: "1" });
    if (department) q.set("department", department);
    const r = await api<{ total: number; events: EventRow[] }>(`/events?${q}`);
    out.push(...r.events);
    if (out.length >= r.total || r.events.length === 0) break;
  }
  return out;
}

export async function makeReportPdf({ report, data, department, departmentId, org, logo }: {
  report: Report; data: AnalyticsData; department: string; departmentId?: string | null; org: string; logo: string | null;
}): Promise<Blob> {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setProperties({ title: `SafetyNet ${PERIOD_NAME[report.period]} Report - ${org} - ${department} - ${report.label}`, author: "SafetyNet", creator: "SafetyNet" });
  const W = 210, M = 14, CW = W - 2 * M;
  let y = 0;
  const text = (s: string, x: number, yy: number, size: number, style: "normal" | "bold" = "normal", color = INK, opts?: { align?: "left" | "right" | "center" }) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
    doc.text(s, x, yy, opts);
  };
  const ensure = (h: number) => { if (y + h > 282) { doc.addPage(); y = 16; } };

  // Header band
  doc.setFillColor(...INK);
  doc.rect(0, 0, W, 30, "F");
  doc.setFillColor(...YELLOW);
  doc.rect(0, 30, W, 1.6, "F");
  text("Safety", M, 13, 16, "bold", [255, 255, 255]);
  text("Net", M + doc.getTextWidth("Safety") + 0.4, 13, 16, "normal", YELLOW);
  text("Industrial Safety Compliance", M, 19.5, 8.5, "normal", [200, 200, 192]);
  // Developer credit: C-DAC (white logo with transparency, drawn as PNG so it stays sharp on the black band).
  const cdac = await pngData("/logos/cdac.png");
  if (cdac) {
    const lx = 66, lh = 13, lw = (cdac.w / cdac.h) * lh;
    doc.setDrawColor(70, 70, 66);
    doc.setLineWidth(0.3);
    doc.line(lx - 4, 7, lx - 4, 23);
    text("Developed by", lx, 9, 6.5, "normal", [200, 200, 192]);
    doc.addImage(cdac.data, "PNG", lx, 10.5, lw, lh);
  }
  let orgX = W - M;
  if (logo) {
    const img = await imageData(`/api/org/logo?v=${encodeURIComponent(logo)}`, 200);
    if (img) {
      const h = 16, w = Math.min(30, (img.w / img.h) * h);
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(W - M - w - 2, 7, w + 4, h + 4, 2, 2, "F");
      doc.addImage(img.data, "JPEG", W - M - w, 9, w, h);
      orgX = W - M - w - 7;
    }
  }
  // Shrink a long organisation name so it never runs into the developer credit.
  let orgSize = 11;
  doc.setFont("helvetica", "bold");
  while (orgSize > 7 && (doc.setFontSize(orgSize), doc.getTextWidth(org)) > orgX - 92) orgSize -= 0.5;
  text(org, orgX, 14, orgSize, "bold", [255, 255, 255], { align: "right" });
  text(department, orgX, 20, 9, "normal", [200, 200, 192], { align: "right" });

  // Title
  y = 44;
  text("Violation Report", M, y, 20, "bold");
  y += 7;
  text(`${PERIOD_NAME[report.period]} Report: ${report.label}`, M, y, 11, "normal", STEEL);
  const now = istStamp(new Date().toISOString().slice(0, 19).replace("T", " "));
  text(`Department: ${department}`, W - M, y - 7, 9, "normal", STEEL, { align: "right" });
  text(`Generated: ${now.date} ${now.time.slice(0, 5)} IST`, W - M, y, 9, "normal", STEEL, { align: "right" });
  y += 8;

  // Cards
  const cards = [{ name: "Total Violations", n: report.total, dark: true }, ...report.items.map((i) => ({ name: i.name, n: i.n, dark: false }))];
  const gap = 3, cw = (CW - gap * 4) / 5;
  cards.forEach((c, i) => {
    const x = M + i * (cw + gap);
    if (c.dark) { doc.setFillColor(...INK); doc.roundedRect(x, y, cw, 20, 2, 2, "F"); doc.setFillColor(...YELLOW); doc.rect(x, y + 18.6, cw, 1.4, "F"); }
    else { doc.setDrawColor(...LINE); doc.setFillColor(255, 255, 255); doc.roundedRect(x, y, cw, 20, 2, 2, "FD"); }
    text(String(c.n), x + 4, y + 10, 16, "bold", c.dark ? YELLOW : INK);
    text(c.name, x + 4, y + 16, 7.5, "normal", c.dark ? [210, 210, 202] : STEEL);
  });
  y += 28;

  // Trend bar chart
  text(report.trend.title, M, y, 11, "bold");
  y += 4;
  const ch = 48, L = 10, plotW = CW - L, plotH = ch - 8;
  const { max, step } = niceScale(Math.max(0, ...report.trend.bars.map((b) => b.n)));
  doc.setFontSize(7);
  for (let t = 0; t <= max; t += step) {
    const yy = y + plotH - (t / max) * plotH;
    doc.setDrawColor(...(t === 0 ? INK : LINE));
    doc.setLineWidth(t === 0 ? 0.3 : 0.15);
    doc.line(M + L, yy, W - M, yy);
    text(String(t), M + L - 2, yy + 1, 7, "normal", STEEL, { align: "right" });
  }
  const slot = plotW / report.trend.bars.length, bw = Math.min(7, slot * 0.68);
  report.trend.bars.forEach((b, i) => {
    const x = M + L + i * slot + (slot - bw) / 2;
    const h = (b.n / max) * plotH;
    if (h > 0) { doc.setFillColor(...(b.selected ? YELLOW : INK)); doc.rect(x, y + plotH - h, bw, h, "F"); }
    if (report.period === "year" || i % 2 === 0 || b.selected) text(b.label, x + bw / 2, y + plotH + 4.5, 6.5, b.selected ? "bold" : "normal", b.selected ? INK : STEEL, { align: "center" });
  });
  y += ch + 6;

  // Missing PPE + two donuts in one row
  const colW = (CW - 8) / 3;
  const rowTop = y;
  text("Missing PPE", M, y, 11, "bold");
  const imax = Math.max(1, ...report.items.map((i) => i.n));
  report.items.forEach((it, i) => {
    const yy = y + 7 + i * 10;
    text(it.name, M, yy, 8, "normal", STEEL);
    doc.setFillColor(238, 238, 232);
    doc.rect(M, yy + 1.6, colW - 12, 3, "F");
    doc.setFillColor(...INK);
    doc.rect(M, yy + 1.6, ((colW - 12) * it.n) / imax, 3, "F");
    text(String(it.n), M + colW, yy + 4.2, 9, "bold", INK, { align: "right" });
  });
  const donut = (x0: number, title: string, slices: { label: string; n: number }[]) => {
    text(title.length > 34 ? title.replace(/, .*/, "") : title, x0, rowTop, 11, "bold");
    const total = slices.reduce((s, v) => s + v.n, 0);
    const cx = x0 + 14, cy = rowTop + 20, R = 12, r = 7.2;
    const colors = ramp(slices.length);
    if (!total) { doc.setFillColor(238, 238, 232); doc.circle(cx, cy, R, "F"); }
    let a0 = -Math.PI / 2;
    slices.forEach((s, i) => {
      if (!s.n) return;
      const a1 = a0 + (s.n / total) * Math.PI * 2;
      const pts: [number, number][] = [[cx, cy]];
      const steps = Math.max(2, Math.ceil(((a1 - a0) / (Math.PI * 2)) * 72));
      for (let k = 0; k <= steps; k++) { const a = a0 + ((a1 - a0) * k) / steps; pts.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]); }
      doc.setFillColor(...colors[i]);
      const rel = pts.slice(1).map((p, k) => [p[0] - pts[k][0], p[1] - pts[k][1]]);
      doc.lines(rel, pts[0][0], pts[0][1], [1, 1], "F", true);
      a0 = a1;
    });
    doc.setFillColor(255, 255, 255);
    doc.circle(cx, cy, r, "F");
    text(String(total), cx, cy + 1.5, 10, "bold", INK, { align: "center" });
    slices.forEach((s, i) => {
      const ly = rowTop + 6 + i * (slices.length > 7 ? 3.6 : 4.4);
      doc.setFillColor(...colors[i]);
      doc.rect(x0 + 30, ly - 2.2, 2.4, 2.4, "F");
      text(s.label, x0 + 34, ly, 7, "normal", STEEL);
      text(`${s.n}  ${total ? Math.round((s.n / total) * 100) : 0}%`, x0 + colW, ly, 7, "bold", INK, { align: "right" });
    });
  };
  donut(M + colW + 4, report.pattern.title, report.pattern.slices);
  donut(M + 2 * (colW + 4), report.hours.title, report.hours.slices);
  y = rowTop + 50;

  // Report Summary
  ensure(30);
  doc.setFillColor(255, 249, 222);
  const sumLines = report.summary.flatMap((s) => doc.splitTextToSize(`•  ${s}`, CW - 10) as string[]);
  const sh = 10 + sumLines.length * 5;
  doc.rect(M, y, CW, sh, "F");
  doc.setFillColor(...YELLOW);
  doc.rect(M, y, 1.4, sh, "F");
  text("Report Summary", M + 5, y + 6.5, 11, "bold");
  sumLines.forEach((l, i) => text(l, M + 5, y + 12.5 + i * 5, 9, "normal", INK));
  y += sh + 8;

  // Detail table
  const head = (cols: { t: string; x: number; align?: "right" }[]) => {
    ensure(14);
    doc.setFillColor(242, 242, 236);
    doc.rect(M, y, CW, 7, "F");
    cols.forEach((c) => text(c.t, c.x, y + 4.8, 8, "bold", STEEL, c.align ? { align: c.align } : undefined));
    y += 7;
  };
  if (report.period === "day") {
    text(`Violations, ${report.label}`, M, y, 11, "bold");
    y += 4;
    const events = await allEvents(data, departmentId ?? null);
    const cols = [{ t: "Snapshot", x: M + 2 }, { t: "Time (IST)", x: M + 34 }, { t: "Missing PPE", x: M + 56 }, { t: "Non-compliant", x: M + 118 }, { t: "Camera", x: M + 142 }];
    head(cols);
    if (!events.length) { text("No violations were recorded.", M + 2, y + 6, 9, "normal", STEEL); y += 10; }
    for (const e of events) {
      if (y + 20 > 282) { doc.addPage(); y = 16; head(cols); }
      const img = e.image_url ? await imageData(e.image_url, 240) : null;
      if (img) doc.addImage(img.data, "JPEG", M + 2, y + 1.5, 28, Math.min(17, (img.h / img.w) * 28));
      const t = istStamp(e.created_at);
      text(t.time, M + 34, y + 6, 9, "normal", INK);
      const miss = doc.splitTextToSize(e.missing_ppe.map(violationName).join(", "), 58) as string[];
      miss.forEach((l, i) => text(l, M + 56, y + 6 + i * 4, 8.5, "normal", RED));
      text(`${e.people_red} of ${e.people_total}`, M + 118, y + 6, 9, "normal", INK);
      const named = e.camera_name ? (e.camera_location ? `${e.camera_name} (${e.camera_location})` : e.camera_name) : "";
      const cam = e.source === "camera" ? named || "—" : [named, uploadedLabel(e.source)].filter(Boolean).join(", ");
      (doc.splitTextToSize(cam, 40) as string[]).slice(0, 2).forEach((l, i) => text(l, M + 142, y + 6 + i * 4, 8.5, "normal", INK));
      y += 20;
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.15);
      doc.line(M, y, W - M, y);
    }
    if (events.length >= 300) { y += 5; text("Only the first 300 violations are listed.", M, y, 8, "normal", STEEL); }
  } else {
    const isYear = report.period === "year";
    text(isYear ? `Violations per Month, ${report.label}` : `Violations per Day, ${report.label}`, M, y, 11, "bold");
    y += 4;
    const cols = [{ t: isYear ? "Month" : "Date", x: M + 2 }, { t: "Violations", x: M + 70, align: "right" as const }, { t: "Share", x: M + 100, align: "right" as const }];
    head(cols);
    for (const b of report.trend.bars) {
      if (y + 6 > 282) { doc.addPage(); y = 16; head(cols); }
      text(isYear ? MONTHS[Number(b.key.slice(5, 7)) - 1] : b.title, M + 2, y + 4.3, 9, "normal", b.n ? INK : STEEL);
      text(String(b.n), M + 70, y + 4.3, 9, b.n ? "bold" : "normal", b.n ? INK : STEEL, { align: "right" });
      text(report.total ? `${Math.round((b.n / report.total) * 100)}%` : "–", M + 100, y + 4.3, 9, "normal", STEEL, { align: "right" });
      y += 6;
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.1);
      doc.line(M, y, M + 110, y);
    }
  }

  // Footer on every page
  const n = doc.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    doc.setPage(p);
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.2);
    doc.line(M, 287, W - M, 287);
    text(`SafetyNet Violation Report. ${department}, ${report.label}. Times are India Standard Time.`, M, 292, 7.5, "normal", STEEL);
    text(`Page ${p} of ${n}`, W - M, 292, 7.5, "normal", STEEL, { align: "right" });
  }
  return doc.output("blob");
}
