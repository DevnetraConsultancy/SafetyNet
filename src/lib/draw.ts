import { PPE_BY_ID, type Box, type PersonResult } from "../../shared/ppe";
import type { HelmetColor } from "../../shared/helmetColor";

export const COLORS = { ok: "#13824B", missing: "#D2232A", unknown: "#E0A800" } as const;

/** A worker as shown on screen: the compliance result plus a short tag (P1, P2…) and the helmet colour. */
export interface Worker extends PersonResult { tag: string; helmetColor: HelmetColor | null }

type Rect = { x: number; y: number; w: number; h: number };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function roundRect(ctx: CanvasRenderingContext2D, r: Rect, rad: number) {
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.w, r.h, rad);
}

/** Text on the chip: compact "P3 2/3" normally, the failed checks in words for the selected worker. */
function chipText(w: Worker, selected: boolean): [string, string] {
  const total = w.worn.length + w.missing.length;
  if (w.status === "unknown" || total === 0) return [w.tag, ""];
  if (selected) return [w.tag, w.missing.length ? w.missing.map((m) => PPE_BY_ID[m].violation).join(" · ") : "Compliant"];
  return [w.tag, `${w.worn.length}/${total}`];
}

/**
 * Draw every worker: corner brackets (no full frame, so the scene stays visible) and one small chip.
 * Chips are placed so they never cover each other. With a selected worker, the rest of the scene dims.
 * The canvas is sized to the frame's own pixels.
 */
export function drawResults(ctx: CanvasRenderingContext2D, workers: Worker[], selected: number | null = null) {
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
    const p = 6 * s, b = sel.box;
    ctx.rect(b.x - p, b.y - p, b.w + 2 * p, b.h + 2 * p);
    ctx.fill("evenodd");
    ctx.restore();
  }

  // Brackets first, chips after, so a chip is never crossed by another worker's lines.
  workers.forEach((w, i) => {
    const isSel = i === selected;
    ctx.globalAlpha = sel && !isSel ? 0.35 : 1;
    drawBrackets(ctx, w.box, COLORS[w.status], s, isSel);
  });

  const font = 13 * s, chipH = 22 * s, pad = 7 * s, dotR = 4.5 * s;
  const placed: Rect[] = [];
  // The selected worker's chip is placed first so it gets the best spot.
  const order = workers.map((_, i) => i).sort((a, b) => (a === selected ? -1 : b === selected ? 1 : 0));
  for (const i of order) {
    const w = workers[i];
    const isSel = i === selected;
    const [tag, detail] = chipText(w, isSel);
    ctx.font = `700 ${font}px "Barlow Semi Condensed", system-ui, sans-serif`;
    const tagW = ctx.measureText(tag).width;
    ctx.font = `600 ${font}px "Barlow Semi Condensed", system-ui, sans-serif`;
    const detW = detail ? ctx.measureText(detail).width + 6 * s : 0;
    const dotW = w.helmetColor ? dotR * 2 + 5 * s : 0;
    const chipW = pad * 2 + dotW + tagW + detW;

    const b = w.box, gap = 4 * s;
    const clampX = (x: number) => Math.min(Math.max(2 * s, x), W - chipW - 2 * s);
    const candidates: Rect[] = [
      { x: clampX(b.x), y: b.y - chipH - gap, w: chipW, h: chipH },
      { x: clampX(b.x + b.w - chipW), y: b.y - chipH - gap, w: chipW, h: chipH },
      { x: clampX(b.x + gap), y: b.y + gap, w: chipW, h: chipH },
      { x: clampX(b.x), y: b.y + b.h + gap, w: chipW, h: chipH },
    ].filter((r) => r.y >= 2 * s && r.y + chipH <= H - 2 * s);
    let spot = candidates.find((r) => !placed.some((p) => overlaps(p, r)));
    if (!spot) {
      // Crowded: slide down from the first choice until there is room.
      const start = candidates[0] ?? { x: clampX(b.x), y: Math.max(2 * s, b.y + gap), w: chipW, h: chipH };
      spot = { ...start };
      for (let k = 0; k < 12 && placed.some((p) => overlaps(p, spot!)); k++) spot.y += chipH + gap;
    }
    placed.push(spot);

    ctx.globalAlpha = sel && !isSel ? 0.45 : 1;
    const bg = COLORS[w.status], fg = w.status === "unknown" ? "#141414" : "#FFFFFF";
    ctx.shadowColor = "rgba(0,0,0,0.35)";
    ctx.shadowBlur = 6 * s;
    roundRect(ctx, spot, 3 * s);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.shadowBlur = 0;
    if (isSel) { ctx.lineWidth = 2 * s; ctx.strokeStyle = "#FFC400"; ctx.stroke(); }

    let x = spot.x + pad;
    const cy = spot.y + chipH / 2;
    if (w.helmetColor) {
      ctx.beginPath();
      ctx.arc(x + dotR, cy, dotR, 0, Math.PI * 2);
      ctx.fillStyle = w.helmetColor.hex;
      ctx.fill();
      ctx.lineWidth = 1.5 * s;
      ctx.strokeStyle = fg;
      ctx.stroke();
      x += dotR * 2 + 5 * s;
    }
    ctx.textBaseline = "middle";
    ctx.fillStyle = fg;
    ctx.font = `700 ${font}px "Barlow Semi Condensed", system-ui, sans-serif`;
    ctx.fillText(tag, x, cy + s * 0.5);
    if (detail) {
      ctx.font = `600 ${font}px "Barlow Semi Condensed", system-ui, sans-serif`;
      ctx.globalAlpha *= 0.9;
      ctx.fillText(detail, x + tagW + 6 * s, cy + s * 0.5);
    }
  }
  ctx.globalAlpha = 1;
}

function drawBrackets(ctx: CanvasRenderingContext2D, b: Box, color: string, s: number, selected: boolean) {
  const { x, y, w, h } = b;
  const c = Math.max(8 * s, Math.min(Math.min(w, h) * 0.22, 36 * s));
  ctx.lineCap = "square";
  ctx.strokeStyle = color;
  if (selected) {
    ctx.lineWidth = 1.25 * s;
    ctx.setLineDash([4 * s, 4 * s]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
  }
  // A dark under-stroke keeps the brackets readable on bright scenes (sky, hi-vis, molten metal glare).
  for (const [lw, col] of [[(selected ? 5.5 : 4.5) * s, "rgba(0,0,0,0.45)"], [(selected ? 3.5 : 2.75) * s, color]] as const) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = col;
    for (const [px, py, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]] as const) {
      ctx.beginPath();
      ctx.moveTo(px, py + dy * c);
      ctx.lineTo(px, py);
      ctx.lineTo(px + dx * c, py);
      ctx.stroke();
    }
  }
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
