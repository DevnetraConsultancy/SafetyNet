// PPE catalog and the rule that decides green (compliant) or red (missing item) per person.

export type PpeId = "helmet" | "vest" | "shoes" | "gloves" | "goggles" | "mask";

export interface PpeItem {
  id: PpeId;
  label: string;      // shown to users
  bn: string;         // Bengali name
  zone: "head" | "torso" | "hands" | "feet" | "face";
}

export const PPE_ITEMS: PpeItem[] = [
  { id: "helmet", label: "Safety helmet", bn: "সেফটি হেলমেট", zone: "head" },
  { id: "vest", label: "High-visibility vest", bn: "হাই-ভিজিবিলিটি ভেস্ট", zone: "torso" },
  { id: "shoes", label: "Safety footwear", bn: "সেফটি জুতো", zone: "feet" },
  { id: "gloves", label: "Protective gloves", bn: "সুরক্ষা গ্লাভস", zone: "hands" },
  { id: "goggles", label: "Eye protection", bn: "সেফটি গগলস", zone: "face" },
  { id: "mask", label: "Face mask", bn: "ফেস মাস্ক", zone: "face" },
];

export const PPE_BY_ID = Object.fromEntries(PPE_ITEMS.map((p) => [p.id, p])) as Record<PpeId, PpeItem>;

/** A box in pixel coordinates of the analysed frame. */
export interface Box { x: number; y: number; w: number; h: number }

/** One raw detection from a model. label is a model class name such as "person", "helmet" or "no_helmet". */
export interface Detection extends Box { label: string; score: number }

export type PersonStatus = "ok" | "missing" | "unknown";

export interface PersonResult {
  box: Box;
  score: number;
  status: PersonStatus;
  missing: PpeId[];   // required items not seen on this person
  worn: PpeId[];      // required items seen on this person
}

/** Area of overlap of b inside a, divided by b's area (0..1). */
export function containment(a: Box, b: Box): number {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const area = b.w * b.h;
  return area > 0 ? inter / area : 0;
}

function grow(b: Box, f: number): Box {
  const dx = b.w * f, dy = b.h * f;
  return { x: b.x - dx, y: b.y - dy, w: b.w + 2 * dx, h: b.h + 2 * dy };
}

/**
 * Decide each person's status.
 * - ppeAware=false means the model cannot see PPE yet, so every person is "unknown" (amber).
 * - An item counts as worn when a matching box (e.g. "helmet") sits mostly inside the person box.
 * - A "no_<item>" box, or no box at all, counts as missing (strict, safety first).
 */
export function evaluateCompliance(
  detections: Detection[],
  required: PpeId[],
  opts: { ppeAware: boolean; minScore?: number } = { ppeAware: true },
): PersonResult[] {
  const minScore = opts.minScore ?? 0.4;
  const dets = detections.filter((d) => d.score >= minScore);
  const people = dets.filter((d) => d.label === "person");
  const gear = dets.filter((d) => d.label !== "person");

  return people.map((p) => {
    if (!opts.ppeAware || required.length === 0) {
      return { box: p, score: p.score, status: required.length === 0 ? "ok" : "unknown", missing: [], worn: [] };
    }
    const area = grow(p, 0.08);
    const mine = gear.filter((g) => containment(area, g) >= 0.6);
    const worn: PpeId[] = [];
    const missing: PpeId[] = [];
    for (const item of required) {
      const has = mine.some((g) => g.label === item);
      const lacks = mine.some((g) => g.label === `no_${item}`);
      if (has && !lacks) worn.push(item);
      else missing.push(item);
    }
    return { box: p, score: p.score, status: missing.length ? "missing" : "ok", missing, worn };
  });
}
