// Sends email through the Gmail API as the connected Google account (devnetraconsultancy@gmail.com).
// The Master Administrator connects Gmail once; the refresh token is kept in app_settings, encrypted.
import { b64url } from "./passwords";
import { isSealed, seal, unseal } from "./security";

export interface MailEnv {
  DB: D1Database;
  SESSION_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  GMAIL_CLIENT_SECRET?: string;
}

export const GMAIL_SCOPES = "openid email https://www.googleapis.com/auth/gmail.send";

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const r = await db.prepare("SELECT value FROM app_settings WHERE key = ?").bind(key).first<{ value: string }>();
  return r?.value ?? null;
}

export async function setSetting(db: D1Database, key: string, value: string | null) {
  if (value === null) await db.prepare("DELETE FROM app_settings WHERE key = ?").bind(key).run();
  else await db.prepare(
    "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  ).bind(key, value).run();
}

export async function mailStatus(env: MailEnv) {
  return {
    clientSecretSet: !!env.GMAIL_CLIENT_SECRET,
    sender: await getSetting(env.DB, "gmail_sender"),
  };
}

async function accessToken(env: MailEnv): Promise<string> {
  const saved = await getSetting(env.DB, "gmail_refresh_token");
  // Tokens saved before encryption was added are encrypted the first time they are used.
  if (saved && !isSealed(saved)) await setSetting(env.DB, "gmail_refresh_token", await seal(env.SESSION_SECRET, saved));
  const refresh = saved && (isSealed(saved) ? await unseal(env.SESSION_SECRET, saved) : saved);
  if (saved && !refresh) throw new Error("The email connection can no longer be read. Reconnect Gmail.");
  if (!refresh || !env.GMAIL_CLIENT_SECRET) throw new Error("Email sending is not connected yet.");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GMAIL_CLIENT_SECRET,
      refresh_token: refresh, grant_type: "refresh_token",
    }),
  });
  const data = (await res.json()) as { access_token?: string; error?: string };
  if (!data.access_token) throw new Error(`Google refused the email connection (${data.error ?? res.status}). Reconnect Gmail.`);
  return data.access_token;
}

/** Exchange the code from Google's consent screen for a refresh token and the sender address. */
export async function connectGmail(env: MailEnv, code: string, redirectUri: string): Promise<string> {
  if (!env.GMAIL_CLIENT_SECRET) throw new Error("GMAIL_CLIENT_SECRET is not set in Cloudflare.");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GMAIL_CLIENT_SECRET,
      code, redirect_uri: redirectUri, grant_type: "authorization_code",
    }),
  });
  const data = (await res.json()) as { refresh_token?: string; id_token?: string; error?: string; error_description?: string };
  if (!data.refresh_token || !data.id_token) {
    throw new Error(data.error_description || data.error || "Google did not return a refresh token.");
  }
  // The ID token came straight from Google's token endpoint over TLS, so its payload can be read directly.
  const payload = JSON.parse(atob(data.id_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { email?: string };
  if (!payload.email) throw new Error("Google did not say which account was connected.");
  await setSetting(env.DB, "gmail_refresh_token", await seal(env.SESSION_SECRET, data.refresh_token));
  await setSetting(env.DB, "gmail_sender", payload.email);
  return payload.email;
}

function encodeHeader(s: string): string {
  // RFC 2047 so non-ASCII names survive.
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(s)))}?=`;
}

function chunk76(s: string) {
  return s.replace(/.{1,76}/g, "$&\r\n");
}

function utf8b64(s: string) {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export async function sendMail(env: MailEnv, to: string, subject: string, text: string, html: string) {
  const sender = await getSetting(env.DB, "gmail_sender");
  const token = await accessToken(env);
  const boundary = `sn_${crypto.randomUUID()}`;
  const mime = [
    `From: ${encodeHeader("SafetyNet")} <${sender}>`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    chunk76(utf8b64(text)),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    chunk76(utf8b64(html)),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ raw: b64url(new TextEncoder().encode(mime)) }),
  });
  if (!res.ok) throw new Error(`Gmail could not send the email (${res.status}).`);
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

/** A branded email with one button. */
export function linkEmail(o: { heading: string; intro: string; button: string; link: string; note: string }) {
  const text = `${o.heading}\n\n${o.intro}\n\n${o.button}: ${o.link}\n\n${o.note}\n\nSafetyNet · Industrial safety compliance`;
  const html = `<!doctype html><html><body style="margin:0;background:#f2f2ee;font-family:Arial,Helvetica,sans-serif;color:#141414">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f2ee;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:10px;overflow:hidden">
<tr><td style="background:#141414;padding:18px 28px;color:#ffffff;font-size:20px;font-weight:bold">Safety<span style="color:#FFC400">Net</span></td></tr>
<tr><td style="height:6px;background:repeating-linear-gradient(-45deg,#FFC400 0 10px,#141414 10px 20px);background-color:#FFC400"></td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 12px;font-size:22px">${esc(o.heading)}</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.5">${esc(o.intro)}</p>
<a href="${esc(o.link)}" style="display:inline-block;background:#FFC400;color:#141414;text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:6px">${esc(o.button)}</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#55554f">${esc(o.note)}</p>
<p style="margin:16px 0 0;font-size:12px;color:#8a8a83;word-break:break-all">If the button does not work, open this link: ${esc(o.link)}</p>
</td></tr></table></td></tr></table></body></html>`;
  return { text, html };
}
