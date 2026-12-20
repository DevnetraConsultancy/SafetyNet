import type { PersonResult, PpeId } from "../../shared/ppe";
import type { HelmetColor } from "../../shared/helmetColor";

export const COLORS = { ok: "#13824B", missing: "#D2232A", unknown: "#E0A800" } as const;

/** A worker as shown on screen: the compliance result plus a short tag (P1, P2…) and the helmet colour. */
export interface Worker extends PersonResult { tag: string; helmetColor: HelmetColor | null }

type Rect = { x: number; y: number; w: number; h: number };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ---------- Icons for the check strip (same shapes as the PpeSign pictograms) ----------
// {F} = glyph colour, {B} = cell colour (used for cut-outs).
const ICONS: Record<string, string> = {
  person: '<circle cx="24" cy="15" r="7" fill="{F}"/><path d="M10 40c0-9 6-15 14-15s14 6 14 15z" fill="{F}"/>',
  helmet: '<path d="M12 29a12 12 0 0 1 24 0z" fill="{F}"/><rect x="22.5" y="15" width="3" height="9" rx="1.5" fill="{B}"/><rect x="9" y="29" width="30" height="4" rx="2" fill="{F}"/>',
  vest: '<path d="M15 11h5l4 7 4-7h5l4 7v20H11V18z" fill="{F}"/><rect x="11" y="27" width="26" height="3" fill="{B}"/><rect x="11" y="32" width="26" height="2" fill="{B}"/>',
  shoes: '<path d="M13 11h11v15l9 3.5c3 1.2 4 3 4 5.5v1H13z" fill="{F}"/><rect x="13" y="37" width="24" height="3" rx="1" fill="{F}"/><rect x="13" y="17" width="11" height="2" fill="{B}"/>',
  phone: '<rect x="17" y="9" width="14" height="28" rx="3" fill="{F}"/><rect x="19.5" y="13" width="9" height="17" rx="1" fill="{B}"/><circle cx="24" cy="33.5" r="1.6" fill="{B}"/><path d="M11.5 13.6l2.1-2.1 22.9 22.9-2.1 2.1z" fill="{F}" stroke="{B}" stroke-width="2"/>',
};
const iconCache = new Map<string, HTMLImageElement>();
let onIconReady: (() => void) | null = null;
function icon(name: string, fg: string, bg: string): HTMLImageElement | null {
  const key = `${name}|${fg}|${bg}`;
  let img = iconCache.get(key);
  if (!img) {
    img = new Image();
    img.onload = () => onIconReady?.();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">${ICONS[name].replaceAll("{F}", fg).replaceAll("{B}", bg)}</svg>`);
    iconCache.set(key, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}
/** Called once an icon image finishes loading, so a still photo can be redrawn with it. */
export function setIconReadyHandler(fn: (() => void) | null) { onIconReady = fn; }

const GREY = "#5A5A55";
const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};
type Cell = { kind: "icon"; icon: string; bg: string } | { kind: "colour"; fill: string | null; bg: string };

/**
 * The six cells under each worker, in this order:
 * Person · Helmet · Helmet colour · Hi-vis vest · Safety footwear · Mobile phone.
 * Helmet, vest, footwear and phone are compliance checks: green = passed, red = failed, grey = not required.
 * Person and helmet colour are identification cells: yellow (brand) when known, grey when not.
 */
function cells(w: Worker, required: PpeId[]): Cell[] {
  const check = (id: PpeId): string =>
    w.status === "unknown" || !required.includes(id) ? GREY : w.worn.includes(id) ? COLORS.ok : COLORS.missing;
  return [
    { kind: "icon", icon: "person", bg: "#FFC400" },
    { kind: "icon", icon: "helmet", bg: check("helmet") },
    { kind: "colour", fill: w.helmetColor?.hex ?? null, bg: w.helmetColor ? "#FFC400" : GREY },
    { kind: "icon", icon: "vest", bg: check("vest") },
    { kind: "icon", icon: "shoes", bg: check("shoes") },
    { kind: "icon", icon: "phone", bg: check("phone") },
  ];
}

/**
 * Draw every worker as a "worker card": a box in the status colour (green = every required check passed,
 * red = any failed, amber = PPE not assessed), the name above it ("Person 1"), the score inside at the
 * bottom left ("COM 3/4") and a strip of six icon cells along the bottom edge.
 * With a selected worker, the rest of the scene dims. The canvas is sized to the frame's own pixels.
 */
export function drawResults(ctx: CanvasRenderingContext2D, workers: Worker[], selected: number | null = null, required: PpeId[] = []) {
  const { width: W, height: H } = ctx.canvas;
  ctx.clearRect(0, 0, W, H);
  // Keep lines and labels the same size on screen whatever the frame resolution.
  const s = ctx.canvas.clientWidth ? W / ctx.canvas.clientWidth : Math.max(1, W / 900);
  const sel = selected != null ? workers[selected] : undefined;

  if (sel) {
    ctx.save();
    ctx.fillStyle = "rgba(20, 20, 20, 0.55)";
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    const p = 4 * s, b = sel.box;
    ctx.rect(b.x - p, b.y - p, b.w + 2 * p, b.h + 2 * p);
    ctx.fill("evenodd");
    ctx.restore();
  }

  const font = (px: number, weight = 700) => `${weight} ${px * s}px "Barlow Semi Condensed", system-ui, sans-serif`;
  const labels: Rect[] = [];
  // Draw the selected worker last so it sits on top.
  const order = workers.map((_, i) => i).sort((a, b) => (a === selected ? 1 : b === selected ? -1 : 0));
  for (const i of order) {
    const w = workers[i];
    const isSel = i === selected;
    ctx.globalAlpha = sel && !isSel ? 0.4 : 1;
    const color = COLORS[w.status];
    const { x, y, w: bw, h: bh } = w.box;

    // Box: a faint tint of the status colour (glass), a thin line, and a soft dark under-stroke
    // so it stays readable on bright scenes (sky, hi-vis, furnace glare).
    const rad = Math.min(8 * s, bw / 6, bh / 6);
    ctx.beginPath();
    ctx.roundRect(x, y, bw, bh, rad);
    ctx.fillStyle = rgba(color, isSel ? 0.12 : 0.07);
    ctx.fill();
    for (const [lw, col] of [[(isSel ? 5 : 4) * s, "rgba(0,0,0,0.3)"], [(isSel ? 2.75 : 2) * s, color]] as const) {
      ctx.lineWidth = lw;
      ctx.strokeStyle = col;
      ctx.stroke();
    }

    // Small (far-away) workers get a compact name tag only, so a crowd stays readable;
    // selecting one shows its full card.
    const total = w.worn.length + w.missing.length;
    const compact = !isSel && bw < 84 * s;
    if (!compact) {
    // Strip of six cells along the bottom edge. A narrow box gets a strip wider than itself, centred.
    const cell = Math.min(30 * s, Math.max(15 * s, bw / 6));
    const stripW = cell * 6;
    let sx = x + (bw - stripW) / 2;
    sx = Math.min(Math.max(1, sx), W - stripW - 1);
    const inside = bh > cell * 3.2;
    let sy = inside ? y + bh - cell : y + bh + 2 * s;
    sy = Math.min(sy, H - cell - 1);
    ctx.beginPath();
    ctx.roundRect(sx - 2 * s, sy - 2 * s, stripW + 4 * s, cell + 4 * s, 5 * s);
    ctx.fillStyle = "rgba(20, 20, 20, 0.5)";
    ctx.fill();
    cells(w, required).forEach((c, k) => {
      const cx = sx + k * cell, gap = 2 * s;
      ctx.beginPath();
      ctx.roundRect(cx + gap / 2, sy + gap / 2, cell - gap, cell - gap, 3 * s);
      ctx.fillStyle = rgba(c.bg, c.bg === GREY ? 0.55 : 0.85);
      ctx.fill();
      const pad = cell * 0.16;
      if (c.kind === "icon") {
        const fg = c.bg === "#FFC400" ? "#141414" : "#FFFFFF";
        const img = icon(c.icon, fg, c.bg);
        if (img) ctx.drawImage(img, cx + pad, sy + pad, cell - 2 * pad, cell - 2 * pad);
      } else {
        const r = (cell - 2 * pad) / 2 - s;
        ctx.beginPath();
        ctx.arc(cx + cell / 2, sy + cell / 2, r, 0, Math.PI * 2);
        if (c.fill) { ctx.fillStyle = c.fill; ctx.fill(); }
        ctx.lineWidth = 1.5 * s;
        ctx.strokeStyle = c.fill ? "#141414" : "#FFFFFF";
        if (!c.fill) ctx.setLineDash([2.5 * s, 2.5 * s]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    });

    // Score inside the box, bottom left, just above the strip: "COM 3/4".
    if (w.status !== "unknown" && total > 0) {
      const text = `COM ${w.worn.length}/${total}`;
      ctx.font = font(12);
      const tw = ctx.measureText(text).width + 10 * s, th = 18 * s;
      const tx = inside ? Math.max(sx, x + 3 * s) : sx;
      const ty = inside ? sy - th - 2 * s : sy + cell + 3 * s;
      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, th, 3 * s);
      ctx.fillStyle = "rgba(20, 20, 20, 0.6)";
      ctx.fill();
      ctx.fillStyle = w.status === "ok" ? "#7CE3A8" : "#FF8A8F";
      ctx.textBaseline = "middle";
      ctx.fillText(text, tx + 5 * s, ty + th / 2 + 0.5 * s);
    }

    }

    // Name above the box, top left. Moves aside if another name is already there.
    ctx.font = font(compact ? 12 : 14);
    const name = compact && w.status !== "unknown" && total > 0 ? `${w.tag.replace("Person ", "P")} · ${w.worn.length}/${total}` : w.tag;
    const nw = ctx.measureText(name).width + 12 * s, nh = (compact ? 18 : 21) * s;
    const ny = 3 * s; // small gap between name and box
    const clampX = (v: number) => Math.min(Math.max(1, v), W - nw - 1);
    const spots: Rect[] = [
      { x: clampX(x), y: y - nh - ny, w: nw, h: nh },
      { x: clampX(x + bw - nw), y: y - nh - ny, w: nw, h: nh },
      { x: clampX(x + 3 * s), y: y + 3 * s, w: nw, h: nh },
    ].filter((r) => r.y >= 0);
    let spot = spots.find((r) => !labels.some((l) => overlaps(l, r)));
    if (!spot) {
      spot = { ...(spots[0] ?? { x: clampX(x), y: Math.max(0, y), w: nw, h: nh }) };
      for (let k = 0; k < 12 && labels.some((l) => overlaps(l, spot!)); k++) spot.y += nh + 2 * s;
    }
    labels.push(spot);
    ctx.beginPath();
    ctx.roundRect(spot.x, spot.y, spot.w, spot.h, 4 * s);
    ctx.fillStyle = rgba(color, 0.88);
    ctx.fill();
    if (isSel) { ctx.lineWidth = 2 * s; ctx.strokeStyle = "#FFC400"; ctx.stroke(); }
    ctx.fillStyle = w.status === "unknown" ? "#141414" : "#FFFFFF";
    ctx.textBaseline = "middle";
    ctx.fillText(name, spot.x + 6 * s, spot.y + nh / 2 + 0.5 * s);
  }
  ctx.globalAlpha = 1;
}

/** Index of the worker under a point (smallest box wins when boxes overlap), or null. */
export function workerAt(workers: Worker[], px: number, py: number): number | null {
  let best: number | null = null, area = Infinity;
  workers.forEach((w, i) => {
    const b = w.box;
    if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h && b.w * b.h < area) { best = i; area = b.w * b.h; }
  });
  return best;
}
