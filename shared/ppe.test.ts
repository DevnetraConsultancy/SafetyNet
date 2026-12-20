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

describe("mobile phone rule", () => {
  const phone = { label: "phone", score: 0.7, x: 160, y: 130, w: 15, h: 25 };
  it("flags a worker holding a phone", () => {
    const r = evaluateCompliance([person, phone], ["phone"]);
    expect(r[0].status).toBe("missing");
    expect(r[0].missing).toEqual(["phone"]);
  });
  it("passes a worker with no phone", () => {
    const r = evaluateCompliance([person], ["phone"]);
    expect(r[0].status).toBe("ok");
    expect(r[0].worn).toEqual(["phone"]);
  });
});

describe("worker order and helmet box", () => {
  it("sorts workers left to right and keeps the helmet box", () => {
    const right = { ...person, x: 400 };
    const r = evaluateCompliance([right, person, { label: "helmet", score: 0.8, x: 430, y: 100, w: 40, h: 30 }], ["helmet"]);
    expect(r.map((p) => p.box.x)).toEqual([100, 400]);
    expect(r[1].helmet).toEqual({ x: 430, y: 100, w: 40, h: 30 });
    expect(r[0].helmet).toBeUndefined();
  });
});

describe("body parts outside the picture", () => {
  const frame = { w: 640, h: 480 };
  const webcam = { label: "person", score: 0.9, x: 150, y: 60, w: 340, h: 420 }; // reaches the bottom edge
  it("does not fail footwear when the feet are cut off", () => {
    const r = evaluateCompliance([webcam, { label: "helmet", score: 0.8, x: 250, y: 60, w: 120, h: 70 }], ["helmet", "shoes"], { ppeAware: true, frame });
    expect(r[0].unseen).toEqual(["shoes"]);
    expect(r[0].missing).toEqual([]);
    expect(r[0].status).toBe("unknown");
  });
  it("still fails a visible violation", () => {
    const r = evaluateCompliance([webcam], ["helmet", "shoes"], { ppeAware: true, frame });
    expect(r[0].missing).toEqual(["helmet"]);
    expect(r[0].status).toBe("missing");
  });
  it("judges footwear normally when the whole body is in view", () => {
    const r = evaluateCompliance([person], ["shoes"], { ppeAware: true, frame: { w: 640, h: 600 } });
    expect(r[0].missing).toEqual(["shoes"]);
  });
});
