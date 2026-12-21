import { describe, expect, it } from "vitest";
import { checkPassword, hashPassword, newToken, passwordProblem, tokenHash } from "./passwords";

describe("passwords", () => {
  it("hashes and checks", async () => {
    const h = await hashPassword("Sail2026abc");
    expect(h.startsWith("pbkdf2$100000$")).toBe(true);
    expect(await checkPassword("Sail2026abc", h)).toBe(true);
    expect(await checkPassword("Sail2026abd", h)).toBe(false);
    expect(await checkPassword("x", null)).toBe(false);
  });
  it("rejects weak passwords", () => {
    expect(passwordProblem("short1")).not.toBeNull();
    expect(passwordProblem("onlyletters")).not.toBeNull();
    expect(passwordProblem("Letters123")).toBeNull();
  });
  it("stores only a hash of link tokens", async () => {
    const t = await newToken();
    expect(t.hash).toBe(await tokenHash(t.token));
    expect(t.hash).not.toBe(t.token);
  });
});
