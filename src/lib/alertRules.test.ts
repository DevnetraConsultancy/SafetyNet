import { describe, expect, it } from "vitest";
import { AlertGate } from "./alertRules";

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
/** Feeds checks every 250 ms from t0 for ms milliseconds; returns the alerts raised. */
function run(g: AlertGate, t0: number, ms: number, f: (t: number) => { missing: string[]; red: number }, step = 250) {
  const out: { t: number; missing: string[]; red: number }[] = [];
  for (let t = t0; t < t0 + ms; t += step) {
    const a = g.add({ t, ...f(t) });
    if (a) out.push({ t, ...a });
  }
  return out;
}

describe("alert rules", () => {
  it("a 1-second helmet removal does not alert", () => {
    const g = new AlertGate("cam", memory());
    expect(run(g, 0, 10_000, (t) => (t >= 2000 && t < 3000 ? { missing: ["helmet"], red: 1 } : { missing: [], red: 0 }))).toEqual([]);
  });

  it("3 seconds without a helmet alerts once, then stays quiet for 5 minutes", () => {
    const g = new AlertGate("cam", memory());
    const a = run(g, 0, 6 * 60_000, () => ({ missing: ["helmet"], red: 1 }));
    expect(a.length).toBe(2);
    expect(a[0].t).toBeGreaterThanOrEqual(2700);
    expect(a[0].t).toBeLessThanOrEqual(3250);
    expect(a[1].t - a[0].t).toBeGreaterThanOrEqual(5 * 60_000);
    expect(a[0].missing).toEqual(["helmet"]);
  });

  it("tolerates a few missed checks (80% rule)", () => {
    const g = new AlertGate("cam", memory());
    // every 6th check the helmet is wrongly not seen as missing: still about 83%
    let i = 0;
    const a = run(g, 0, 5000, () => (++i % 6 === 0 ? { missing: [], red: 0 } : { missing: ["helmet"], red: 1 }));
    expect(a.length).toBe(1);
  });

  it("a new missing item or more workers alerts inside the quiet time", () => {
    const g = new AlertGate("cam", memory());
    expect(run(g, 0, 4000, () => ({ missing: ["helmet"], red: 1 })).length).toBe(1);
    const vest = run(g, 10_000, 4000, () => ({ missing: ["helmet", "vest"], red: 1 }));
    expect(vest.length).toBe(1);
    expect(vest[0].missing).toEqual(["helmet", "vest"]);
    expect(run(g, 20_000, 4000, () => ({ missing: ["helmet", "vest"], red: 1 })).length).toBe(0);
    expect(run(g, 30_000, 4000, () => ({ missing: ["helmet"], red: 3 })).length).toBe(1);
  });

  it("quiet time survives a reload (same storage)", () => {
    const store = memory();
    expect(run(new AlertGate("cam", store), 0, 4000, () => ({ missing: ["phone"], red: 1 })).length).toBe(1);
    expect(run(new AlertGate("cam", store), 60_000, 4000, () => ({ missing: ["phone"], red: 1 })).length).toBe(0);
    expect(run(new AlertGate("other-cam", store), 60_000, 4000, () => ({ missing: ["phone"], red: 1 })).length).toBe(1);
  });

  it("works on a slow computer that checks only every 2.5 seconds", () => {
    const g = new AlertGate("slow", memory());
    // missing in one check only: no alert
    expect(run(g, 0, 20_000, (t) => (t === 5000 ? { missing: ["helmet"], red: 1 } : { missing: [], red: 0 }), 2500)).toEqual([]);
    // missing for good: one alert once three checks cover 3 seconds
    const a = run(new AlertGate("slow2", memory()), 0, 20_000, () => ({ missing: ["helmet"], red: 1 }), 2500);
    expect(a.length).toBe(1);
    expect(a[0].t).toBe(5000);
  });

  it("a long pause (camera stopped) starts a fresh window", () => {
    const g = new AlertGate("pause", memory());
    expect(g.add({ t: 0, missing: ["helmet"], red: 1 })).toBeNull();
    expect(g.add({ t: 10_000, missing: ["helmet"], red: 1 })).toBeNull();
    expect(g.add({ t: 11_000, missing: ["helmet"], red: 1 })).toBeNull();
  });
});
