import { describe, it, expect } from "vitest";
import { evaluateCompliance, type Detection } from "./ppe";

const person: Detection = { label: "person", score: 0.9, x: 100, y: 100, w: 100, h: 300 };

describe("evaluateCompliance", () => {
  it("marks green when every required item is on the person", () => {
    const r = evaluateCompliance(
      [person, { label: "helmet", score: 0.8, x: 130, y: 100, w: 40, h: 30 }, { label: "shoes", score: 0.8, x: 120, y: 370, w: 60, h: 25 }],
      ["helmet", "shoes"],
    );
    expect(r[0].status).toBe("ok");
  });

  it("marks red and names the missing item", () => {
    const r = evaluateCompliance([person, { label: "helmet", score: 0.8, x: 130, y: 100, w: 40, h: 30 }], ["helmet", "shoes"]);
    expect(r[0].status).toBe("missing");
    expect(r[0].missing).toEqual(["shoes"]);
  });

  it("treats a no_helmet box as missing", () => {
    const r = evaluateCompliance([person, { label: "no_helmet", score: 0.8, x: 130, y: 100, w: 40, h: 30 }], ["helmet"]);
    expect(r[0].missing).toEqual(["helmet"]);
  });

  it("ignores gear that belongs to someone else", () => {
    const r = evaluateCompliance([person, { label: "helmet", score: 0.8, x: 600, y: 100, w: 40, h: 30 }], ["helmet"]);
    expect(r[0].status).toBe("missing");
  });

  it("returns unknown when the model cannot see PPE yet", () => {
    const r = evaluateCompliance([person], ["helmet"], { ppeAware: false });
    expect(r[0].status).toBe("unknown");
  });
});
