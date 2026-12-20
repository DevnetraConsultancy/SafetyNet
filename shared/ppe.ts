// The SafetyNet checks and the rule that decides green (compliant) or red (violation) per worker.
// Six detections: worker count, helmet yes/no, helmet colour, mobile phone use, hi-vis vest / PPE kit, safety footwear.
// Helmet colour is read from the helmet's pixels (see helmetColor.ts); the others come from the model.

export type PpeId = "helmet" | "vest" | "shoes" | "phone";

export interface PpeItem {
  id: PpeId;
  label: string;      // the check, shown on toggles
  short: string;      // compact name for tight spaces
  violation: string;  // what a failed check is called in reports
  rule: "wear" | "prohibit"; // wear = must be seen on the worker; prohibit = must NOT be seen on the worker
}

export const PPE_ITEMS: PpeItem[] = [
  { id: "helmet", label: "Safety helmet", short: "Helmet", violation: "No safety helmet", rule: "wear" },
  { id: "vest", label: "Hi-vis vest / PPE kit", short: "Vest", violation: "No hi-vis vest", rule: "wear" },
  { id: "shoes", label: "Safety footwear", short: "Footwear", violation: "No safety footwear", rule: "wear" },
  { id: "phone", label: "No mobile phone use", short: "Phone", violation: "Mobile phone use", rule: "prohibit" },
];

export const PPE_BY_ID = Object.fromEntries(PPE_ITEMS.map((p) => [p.id, p])) as Record<PpeId, PpeItem>;

/** Older events may name items that are no longer checked; keep their report names readable. */
const LEGACY_VIOLATIONS: Record<string, string> = { gloves: "No protective gloves", goggles: "No eye protection", mask: "No face mask" };
export const violationName = (id: string) => PPE_BY_ID[id as PpeId]?.violation ?? LEGACY_VIOLATIONS[id] ?? id;

/** Model class that must exist for a check to run. */
export const CHECK_CLASS: Record<PpeId, string> = { helmet: "helmet", vest: "vest", shoes: "shoes", phone: "phone" };

/** A box in pixel coordinates of the analysed frame. */
export interface Box { x: number; y: number; w: number; h: number }

/** One raw detection from a model. label is a model class name such as "person", "helmet" or "no_helmet". */
export interface Detection extends Box { label: string; score: number }

export type PersonStatus = "ok" | "missing" | "unknown";

export interface PersonResult {
  box: Box;
  score: number;
  status: PersonStatus;
  missing: PpeId[];   // checks this worker failed (gear not seen, or phone seen)
  worn: PpeId[];      // checks this worker passed
  unseen: PpeId[];    // checks that could not be judged: that body part is outside the picture
  helmet?: Box;       // best helmet box on this worker, used to read its colour
}

/** Area of overlap of b inside a, divided by b's area (0..1). */
export function containment(a: Box, b: Box): number {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const area = b.w * b.h;
  return area > 0 ? inter / area : 0;
}

/** Intersection over union of two boxes (0..1). */
export function iou(a: Box, b: Box): number {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function grow(b: Box, f: number): Box {
  const dx = b.w * f, dy = b.h * f;
  return { x: b.x - dx, y: b.y - dy, w: b.w + 2 * dx, h: b.h + 2 * dy };
}

/**
 * Decide each worker's status. Workers come back sorted left to right, so P1 is the leftmost.
 * - ppeAware=false means the model cannot see PPE yet, so every worker is "unknown" (amber).
 * - Gear counts when its box sits mostly inside the worker's box.
 * - "wear" checks: a "no_<item>" box, or no box at all, fails (strict, safety first).
 * - "prohibit" checks (mobile phone): a phone box on the worker fails.
 */
export function evaluateCompliance(
  detections: Detection[],
  required: PpeId[],
  opts: { ppeAware: boolean; minScore?: number; frame?: { w: number; h: number } } = { ppeAware: true },
): PersonResult[] {
  const minScore = opts.minScore ?? 0.4;
  const dets = detections.filter((d) => d.score >= minScore);
  const people = dets.filter((d) => d.label === "person").sort((a, b) => a.x + a.w / 2 - (b.x + b.w / 2));
  const gear = dets.filter((d) => d.label !== "person");

  return people.map((p) => {
    const box = { x: p.x, y: p.y, w: p.w, h: p.h };
    const area = grow(p, 0.08);
    const mine = gear.filter((g) => containment(area, g) >= 0.6);
    const helmetDet = mine.filter((g) => g.label === "helmet").sort((a, b) => b.score - a.score)[0];
    const helmet = helmetDet && { x: helmetDet.x, y: helmetDet.y, w: helmetDet.w, h: helmetDet.h };
    if (!opts.ppeAware || required.length === 0) {
      return { box, score: p.score, status: required.length === 0 ? "ok" : "unknown", missing: [], worn: [], unseen: [], helmet };
    }
    // A body part cut off by the picture edge cannot be judged: feet below the bottom edge (a webcam
    // shows head and shoulders), head above the top edge. Only when the model saw neither the item
    // nor its "no_" version there.
    const edge = opts.frame ? Math.max(4, opts.frame.h * 0.02) : -1;
    const cutBottom = edge > 0 && p.y + p.h >= opts.frame!.h - edge;
    const cutTop = edge > 0 && p.y <= edge;
    const worn: PpeId[] = [];
    const missing: PpeId[] = [];
    const unseen: PpeId[] = [];
    for (const item of required) {
      const seen = mine.some((g) => g.label === CHECK_CLASS[item]);
      const seenNo = mine.some((g) => g.label === `no_${item}`);
      if (!seen && !seenNo && ((item === "shoes" && cutBottom) || (item === "helmet" && cutTop && p.h > p.w * 1.2))) {
        unseen.push(item);
        continue;
      }
      const pass = PPE_BY_ID[item].rule === "prohibit" ? !seen : seen && !mine.some((g) => g.label === `no_${item}`);
      (pass ? worn : missing).push(item);
    }
    const status: PersonStatus = missing.length ? "missing" : unseen.length ? "unknown" : "ok";
    return { box, score: p.score, status, missing, worn, unseen, helmet };
  });
}
