import { describe, expect, it } from "vitest";
import { buildReport, niceScale, shift } from "./analytics";

const hours = (pairs: [number, number][]) => { const h = Array(24).fill(0); for (const [k, v] of pairs) h[k] = v; return h; };

describe("analytics", () => {
  it("daily: totals, week pie, hour bands and summary agree", () => {
    const r = buildReport({
      period: "day", date: "2026-12-22", range: { from: "", to: "" },
      days: [{ d: "2026-11-30", n: 1 }, { d: "2026-12-01", n: 2 }, { d: "2026-12-21", n: 4 }, { d: "2026-12-22", n: 5 }, { d: "2026-12-27", n: 1 }],
      items: { helmet: 4, vest: 2, phone: 1 },
      hours: hours([[9, 2], [13, 2], [14, 1]]),
    });
    expect(r.total).toBe(5);
    expect(r.trend.bars).toHaveLength(31);
    expect(r.trend.bars[21]).toMatchObject({ n: 5, selected: true });
    // 22-12-2026 is a Tuesday; the week is Mon 21 .. Sun 27.
    expect(r.pattern.slices.map((s) => s.n)).toEqual([4, 5, 0, 0, 0, 0, 1]);
    expect(r.hours.slices.map((s) => s.n)).toEqual([0, 0, 2, 3, 0, 0]);
    expect(r.items.map((i) => i.n)).toEqual([4, 2, 0, 1]);
    expect(r.summary[0]).toBe("5 violations were recorded on 22-12-2026.");
    expect(r.summary[1]).toContain("Safety Helmet was the most frequent (4 of 5, 80%)");
    expect(r.summary[2]).toBe("Most violations occurred between 12:00–16:00 (3).");
  });

  it("monthly: ignores days outside the month and counts weekdays", () => {
    const r = buildReport({
      period: "month", date: "2026-12-01", range: { from: "", to: "" },
      days: [{ d: "2026-12-07", n: 3 }, { d: "2026-12-14", n: 2 }, { d: "2026-12-31", n: 1 }],
      items: {}, hours: hours([[23, 6]]),
    });
    expect(r.total).toBe(6);
    expect(r.pattern.slices.map((s) => s.n)).toEqual([5, 0, 0, 1, 0, 0, 0]); // 7th, 14th Mondays; 31st Thursday
    expect(r.summary).toContain("Violations were recorded on 3 of 31 days.");
  });

  it("yearly: months and empty state", () => {
    const r = buildReport({ period: "year", date: "2026-01-01", range: { from: "", to: "" },
      days: [{ d: "2026-02-10", n: 2 }, { d: "2026-02-11", n: 1 }, { d: "2026-12-31", n: 4 }], items: {}, hours: hours([]) });
    expect(r.trend.bars.map((b) => b.n)).toEqual([0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4]);
    expect(r.total).toBe(7);
    const e = buildReport({ period: "year", date: "2025-01-01", range: { from: "", to: "" }, days: [], items: {}, hours: hours([]) });
    expect(e.summary).toEqual(["No violations were recorded in 2025."]);
  });

  it("scale and shifting", () => {
    expect(niceScale(0)).toEqual({ max: 4, step: 1 });
    expect(niceScale(7)).toEqual({ max: 8, step: 2 });
    expect(niceScale(23)).toEqual({ max: 30, step: 10 });
    expect(shift("day", "2026-12-31", 1)).toBe("2027-01-01");
    expect(shift("month", "2026-01-15", -1)).toBe("2025-12-01");
  });
});
