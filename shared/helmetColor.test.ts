import { describe, it, expect } from "vitest";
import { classifyHelmetColor } from "./helmetColor";

function pixels(rgb: [number, number, number], n: number, extra: [number, number, number][] = []) {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(...rgb, 255);
  for (const e of extra) out.push(...e, 255);
  return out;
}

describe("classifyHelmetColor", () => {
  it.each([
    [[250, 250, 245], "White"], [[255, 200, 0], "Yellow"], [[220, 30, 35], "Red"],
    [[30, 90, 200], "Blue"], [[245, 120, 10], "Orange"], [[40, 160, 80], "Green"],
  ] as [[number, number, number], string][])("reads %j as %s", (rgb, name) => {
    expect(classifyHelmetColor(pixels(rgb, 40))?.name).toBe(name);
  });
  it("prefers the shell colour over shadow pixels", () => {
    const shadow: [number, number, number][] = Array(25).fill([20, 20, 20]);
    expect(classifyHelmetColor(pixels([255, 200, 0], 20, shadow))?.name).toBe("Yellow");
  });
  it("returns null with too few pixels", () => {
    expect(classifyHelmetColor(pixels([255, 200, 0], 3))).toBeNull();
  });
});
