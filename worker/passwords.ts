// Password hashing and one-time tokens, using only Web Crypto (available in Cloudflare Workers).

const ITERATIONS = 100_000; // the highest PBKDF2 count Workers allow
const enc = new TextEncoder();

function b64(bytes: ArrayBuffer | Uint8Array): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s);
}

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}

/** Equal-time comparison, so response time does not leak how many characters matched. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function sameText(a: string, b: string): boolean {
  return sameBytes(enc.encode(a), enc.encode(b));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, ITERATIONS);
  return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(hash)}`;
}

export async function checkPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [kind, iter, salt, hash] = stored.split("$");
  if (kind !== "pbkdf2" || !iter || !salt || !hash) return false;
  const got = new Uint8Array(await pbkdf2(password, unb64(salt), Number(iter)));
  return sameBytes(got, unb64(hash));
}

// Passwords every guessing tool tries first, that would otherwise pass the letters-and-numbers rule.
const COMMON = /^(password|passw0rd|p@ssw0rd|admin|administrator|welcome|qwerty|qwertyuiop|abc|abcd|abcdef|test|user|india|safetynet|safety|letmein|changeme)[@#!._-]*\d{1,8}[@#!._-]*$|^(1q2w3e4r|1qaz2wsx|q1w2e3r4|a1b2c3d4|abcd1234|123456789?a|12345678[a-z])$/i;

/** Returns an error message, or null when the password is acceptable. */
export function passwordProblem(p: unknown): string | null {
  if (typeof p !== "string" || p.length < 8) return "Use at least 8 characters.";
  if (p.length > 128) return "Use at most 128 characters.";
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) return "Use both letters and numbers.";
  if (COMMON.test(p)) return "This password is too easy to guess. Choose another one.";
  return null;
}

/** A random token for a link, and the SHA-256 that is stored instead of the token itself. */
export async function newToken(): Promise<{ token: string; hash: string }> {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  return { token, hash: await tokenHash(token) };
}

export async function tokenHash(token: string): Promise<string> {
  return b64url(await crypto.subtle.digest("SHA-256", enc.encode(token)));
}
