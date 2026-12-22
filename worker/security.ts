// Shared request protection: safe body reading, response headers, same-site check, rate limits and encryption at rest.
import type { Context, Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { b64url } from "./passwords";

const enc = new TextEncoder();
const MB = 1024 * 1024;

/** A problem in the request itself: answered with 400 and this message. */
export class BadRequest extends Error {}

/** The JSON body as an object. Anything else is a 400, never a server error. */
export async function readJson<T extends object>(c: Context): Promise<T> {
  const v: unknown = await c.req.json().catch(() => null);
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new BadRequest("The request could not be read.");
  return v as T;
}

export async function readForm(c: Context): Promise<FormData> {
  try { return await c.req.formData(); } catch { throw new BadRequest("The request could not be read."); }
}

/** Security headers for every API response. The website's own headers are in public/_headers. */
export async function apiHeaders(c: Context, next: Next) {
  await next();
  const h = c.res.headers;
  h.set("x-content-type-options", "nosniff");
  h.set("x-frame-options", "DENY");
  h.set("referrer-policy", "same-origin");
  h.set("cross-origin-resource-policy", "same-origin");
  h.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  h.set("content-security-policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'");
  if (!h.has("cache-control")) h.set("cache-control", "no-store");
}

/** Changes are accepted only from SafetyNet's own pages, not from another website open in the same browser. */
export async function sameOrigin(c: Context, next: Next) {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const site = c.req.header("sec-fetch-site");
    const from = c.req.header("origin");
    const ok = site ? site === "same-origin" || site === "none" : !from || from === new URL(c.req.url).origin;
    if (!ok) return c.json({ error: "This request did not come from SafetyNet." }, 403);
  }
  await next();
}

const tooLarge = (c: Context) => c.json({ error: "The upload is too large." }, 413);
const small = bodyLimit({ maxSize: 2 * MB, onError: tooLarge });
const snapshot = bodyLimit({ maxSize: 6 * MB, onError: tooLarge });
const labImage = bodyLimit({ maxSize: 16 * MB, onError: tooLarge });

/** Largest request body per route. Model parts have their own limit in the route. */
export function limitBody(c: Context, next: Next) {
  const p = c.req.path;
  if (/^\/api\/models\/[^/]+\/parts\//.test(p)) return next();
  if (p === "/api/events") return snapshot(c, next);
  if (p === "/api/lab/images") return labImage(c, next);
  return small(c, next);
}

/** Who is calling, for rate limits. IPv6 users own a whole /64, so only that part counts. */
export function clientIp(c: Context): string {
  const ip = c.req.header("cf-connecting-ip") ?? "unknown";
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("::");
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b] : a;
  return full.slice(0, 4).join(":");
}

/** False when this key has used up its requests for the current minute. */
export async function allowed(limiter: RateLimit | undefined, key: string): Promise<boolean> {
  return limiter ? (await limiter.limit({ key })).success : true;
}

/** A keyed, one-way short code for an address, so plain IP addresses are never stored. */
export async function keyedHash(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(text))).slice(0, 22);
}

export type ImageType = "image/jpeg" | "image/png" | "image/webp";

/** The real image type, read from the file's first bytes (the declared type can be wrong or faked). */
export function imageType(b: Uint8Array): ImageType | null {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

// ---------- encryption at rest (AES-256-GCM, key derived from SESSION_SECRET) ----------

const PREFIX = "enc1.";

async function aesKey(secret: string) {
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("safetynet"), info: enc.encode("app_settings") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export const isSealed = (v: string) => v.startsWith(PREFIX);

export async function seal(secret: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret), enc.encode(text)));
  return `${PREFIX}${b64url(iv)}.${b64url(data)}`;
}

/** The original text, or null when it was sealed with a different SESSION_SECRET. */
export async function unseal(secret: string, value: string): Promise<string | null> {
  const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
  try {
    const [iv, data] = value.slice(PREFIX.length).split(".");
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(iv) }, await aesKey(secret), bytes(data)));
  } catch {
    return null;
  }
}
