import { afterEach, describe, expect, it, vi } from "vitest";
import { sendMail, type MailEnv } from "./mail";

/** app_settings in memory, enough for getSetting / setSetting. */
function env(settings: Map<string, string>, secret = "secret-one-0123456789"): MailEnv {
  const DB = { prepare: (sql: string) => ({ bind: (k: string, v?: string) => ({
    first: async () => (settings.has(k) ? { value: settings.get(k) } : null),
    run: async () => { if (sql.startsWith("DELETE")) settings.delete(k); else settings.set(k, v!); },
  }) }) };
  return { DB: DB as unknown as D1Database, SESSION_SECRET: secret, GOOGLE_CLIENT_ID: "id", GMAIL_CLIENT_SECRET: "cs" };
}
afterEach(() => vi.unstubAllGlobals());

describe("Gmail connection at rest", () => {
  it("encrypts an older plain token on first use, and still sends with the original", async () => {
    const used: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.includes("oauth2")) { used.push((init.body as URLSearchParams).get("refresh_token")!); return Response.json({ access_token: "a" }); }
      return Response.json({});
    });
    const s = new Map([["gmail_refresh_token", "plain-token"], ["gmail_sender", "a@b.com"]]);
    await sendMail(env(s), "x@y.com", "s", "t", "h");
    expect(s.get("gmail_refresh_token")).toMatch(/^enc1\./);
    await sendMail(env(s), "x@y.com", "s", "t", "h");
    expect(used).toEqual(["plain-token", "plain-token"]);
    await expect(sendMail(env(s, "another-secret-0123"), "x@y.com", "s", "t", "h")).rejects.toThrow("Reconnect Gmail");
  });
});
