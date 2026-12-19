import { PPE_BY_ID, type PersonResult } from "../../shared/ppe";

export const COLORS = { ok: "#13824B", missing: "#D2232A", unknown: "#E0A800" } as const;

/** Draw one labelled box per person. Canvas is sized to the frame's own pixels. */
export function drawResults(ctx: CanvasRenderingContext2D, results: PersonResult[]) {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  // Keep lines and labels the same size on screen whatever the frame resolution.
  const scale = ctx.canvas.clientWidth ? width / ctx.canvas.clientWidth : Math.max(1, width / 900);
  const font = Math.round(15 * scale);
  ctx.font = `600 ${font}px "Barlow Semi Condensed", system-ui, sans-serif`;
  ctx.textBaseline = "middle";

  for (const r of results) {
    const color = COLORS[r.status];
    const { x, y, w, h } = r.box;
    ctx.lineWidth = 3 * scale;
    ctx.strokeStyle = color;
    ctx.strokeRect(x, y, w, h);

    // Corner brackets read as "scanned" rather than a plain rectangle.
    const c = Math.min(w, h) * 0.18;
    ctx.lineWidth = 6 * scale;
    for (const [px, py, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]] as const) {
      ctx.beginPath();
      ctx.moveTo(px, py + dy * c);
      ctx.lineTo(px, py);
      ctx.lineTo(px + dx * c, py);
      ctx.stroke();
    }

    const text =
      r.status === "ok" ? "Compliant"
      : r.status === "unknown" ? "Person detected"
      : "Missing: " + r.missing.map((m) => PPE_BY_ID[m].label).join(", ");
    const pad = 6 * scale;
    const tw = ctx.measureText(text).width + pad * 2;
    const th = font + pad * 1.4;
    const ty = y - th < 0 ? y : y - th;
    ctx.fillStyle = color;
    ctx.fillRect(x - ctx.lineWidth / 4, ty, tw, th);
    ctx.fillStyle = r.status === "unknown" ? "#141414" : "#fff";
    ctx.fillText(text, x + pad, ty + th / 2);
  }
}
