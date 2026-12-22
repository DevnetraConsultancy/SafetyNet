import { describe, expect, it } from "vitest";
import { imageType, isSealed, seal, unseal } from "./security";

describe("security helpers", () => {
  it("seals and unseals a setting, and refuses another secret", async () => {
    const s = await seal("secret-one-0123456789", "refresh-token");
    expect(isSealed(s)).toBe(true);
    expect(s).not.toContain("refresh-token");
    expect(await unseal("secret-one-0123456789", s)).toBe("refresh-token");
    expect(await unseal("secret-two-0123456789", s)).toBeNull();
  });
  it("reads the real image type", () => {
    expect(imageType(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(imageType(new TextEncoder().encode("<html>"))).toBeNull();
  });
});
