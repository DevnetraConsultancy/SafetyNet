// Helmet colour from pixels: the website reads the colour of each detected helmet, so the model needs no colour classes.

export interface HelmetColor { name: string; hex: string }

const NAMED: Record<string, string> = {
  White: "#F4F4F0", Yellow: "#FFC400", Orange: "#F57C00", Red: "#D2232A",
  Green: "#2E9E4F", Blue: "#1E63C8", Grey: "#8A8A85", Black: "#1A1A1A", Brown: "#7A4E2D", Pink: "#E0529C",
};

function hsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, max ? d / max : 0, max / 255];
}

function bucket(r: number, g: number, b: number): string {
  const [h, s, v] = hsv(r, g, b);
  if (v < 0.22) return "Black";
  if (s < 0.2) return v > 0.68 ? "White" : "Grey";
  if (h < 14 || h >= 340) return v < 0.45 ? "Brown" : "Red";
  if (h < 38) return v < 0.55 ? "Brown" : "Orange";
  if (h < 68) return "Yellow";
  if (h < 165) return "Green";
  if (h < 255) return "Blue";
  if (h < 340) return "Pink";
  return "Red";
}

/**
 * Most common colour in RGBA pixel data (e.g. ImageData.data of the helmet's shell).
 * Returns null when too few pixels are usable or no colour clearly wins.
 */
export function classifyHelmetColor(data: ArrayLike<number>): HelmetColor | null {
  const votes = new Map<string, number>();
  let n = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const c = bucket(data[i], data[i + 1], data[i + 2]);
    votes.set(c, (votes.get(c) ?? 0) + 1);
    n++;
  }
  if (n < 12) return null;
  // Shadows and the background around the shell vote Black/Grey; prefer a real colour if it has a fair share.
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  const chroma = ranked.find(([c]) => c !== "Black" && c !== "Grey");
  const [name, count] = chroma && chroma[1] >= n * 0.25 ? chroma : ranked[0];
  if (count < n * 0.25) return null;
  return { name, hex: NAMED[name] };
}

/** The part of a helmet box that is mostly shell: middle 60% across, from 10% to 65% down. */
export function shellRegion(b: { x: number; y: number; w: number; h: number }) {
  return { x: b.x + b.w * 0.2, y: b.y + b.h * 0.1, w: b.w * 0.6, h: b.h * 0.55 };
}
