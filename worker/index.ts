// SafetyNet API (Cloudflare Worker). The website itself is served from ./dist as static assets.
import { Hono, type Context, type Next } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { sign, verify } from "hono/jwt";
import { checkPassword, hashPassword, newToken, passwordProblem, sameText, tokenHash } from "./passwords";
import { GMAIL_SCOPES, connectGmail, getSetting, linkEmail, mailStatus, sendMail, setSetting } from "./mail";
import { BadRequest, allowed, apiHeaders, clientIp, imageType, keyedHash, limitBody, readForm, readJson, sameOrigin } from "./security";
import { violationName } from "../shared/ppe";

export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  SESSION_SECRET: string;
  /** Master Administrator (software owner). The password is a Cloudflare secret, never in the code. */
  MASTER_EMAIL: string;
  MASTER_PASSWORD?: string;
  /** Google OAuth Web client, used only to connect Gmail for sending emails. */
  GOOGLE_CLIENT_ID: string;
  GMAIL_CLIENT_SECRET?: string;
  /** Requests per minute for sign-in and password routes, and for writes (see wrangler.jsonc). */
  AUTH_LIMITER?: RateLimit;
  WRITE_LIMITER?: RateLimit;
}

// master = software owner (all organisations); admin = organisation administrator; user = organisation employee.
type Role = "master" | "admin" | "user";
interface SessionUser { id: string; email: string; name: string; picture: string | null; role: Role; org_id: string | null; org_name: string | null; org_logo?: string | null }
type AppEnv = { Bindings: Env; Variables: { user: SessionUser } };

const COOKIE = "sn_session";
const SESSION_DAYS = 7;
const MASTER_ID = "master";
const INVITE_HOURS = 72;
const RESET_HOURS = 1;
const PPE_IDS = ["helmet", "vest", "shoes", "phone"];
const SOURCES = ["camera", "image", "video"];
const EMAIL_RE = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const MAX_WRONG = 5;            // wrong passwords per email from one network in 15 minutes
const MAX_WRONG_EVERYWHERE = 50; // wrong passwords per email from all networks together in 15 minutes
const RESETS_PER_HOUR = 3;
const INVITES_PER_HOUR = 5;
const ALERT_EMAILS_PER_HOUR = 60; // per organisation
const BUSY = "Too many requests. Wait a minute and try again.";
// A valid hash of a random value; checked when an email has no account (equal-time sign-in).
const DUMMY_HASH = "pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

const app = new Hono<AppEnv>().basePath("/api");

app.use("*", apiHeaders);
app.use("*", sameOrigin);
app.use("*", limitBody);

app.onError((err, c) => {
  if (err instanceof BadRequest) return c.json({ error: err.message }, 400);
  console.error(err);
  return c.json({ error: "Something went wrong on the server." }, 500);
});

// ---------- helpers ----------

function secret(env: Env): string {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) {
    throw new Error("SESSION_SECRET is missing or too short (min 16 chars).");
  }
  return env.SESSION_SECRET;
}

function masterEmail(env: Env) {
  return (env.MASTER_EMAIL || "").trim().toLowerCase();
}

function masterUser(env: Env): SessionUser {
  return { id: MASTER_ID, email: masterEmail(env), name: "Master Account", picture: null, role: "master", org_id: null, org_name: null };
}

function clean(v: unknown, max = 200): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim().slice(0, max);
  return t || null;
}

/** Session version: a session is only valid while it matches the account's current version.
 *  Users: users.session_version (bumped on password change and removal). Master: derived from MASTER_PASSWORD,
 *  so changing that secret signs the master out everywhere. */
async function masterVersion(env: Env) {
  return (await tokenHash(`master:${env.MASTER_PASSWORD ?? ""}`)).slice(0, 16);
}

async function startSession(c: Context<AppEnv>, userId: string) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const v = userId === MASTER_ID
    ? await masterVersion(c.env)
    : (await c.env.DB.prepare("SELECT session_version AS v FROM users WHERE id = ?").bind(userId).first<{ v: number }>())?.v ?? 0;
  const sid = crypto.randomUUID();
  if (userId !== MASTER_ID) {
    // One row per browser/device; expired rows of this user are cleaned up here.
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM user_sessions WHERE user_id = ? AND expires_at <= datetime('now')").bind(userId),
      c.env.DB.prepare(`INSERT INTO user_sessions (id, user_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`).bind(sid, userId),
    ]);
  }
  const token = await sign({ sub: userId, v, sid, exp }, secret(c.env), "HS256");
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

const USER_SQL = `SELECT u.id, u.email, u.name, u.picture, u.role, u.org_id, o.name AS org_name, o.logo_version AS org_logo
                  FROM users u LEFT JOIN organizations o ON o.id = u.org_id`;

/** The signed-in user, or null when there is no valid session. */
async function sessionUser(c: Context<AppEnv>): Promise<SessionUser | null> {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  try {
    const payload = await verify(token, secret(c.env), "HS256");
    if (payload.sub === MASTER_ID) {
      if (!c.env.MASTER_PASSWORD || payload.v !== (await masterVersion(c.env))) return null;
      // The master has no user_sessions row; a signed-out session is listed in app_settings until it expires.
      if (typeof payload.sid === "string" && (await getSetting(c.env.DB, `signed_out:${payload.sid}`))) return null;
      return masterUser(c.env);
    }
    // Only active members of an organisation, with a session issued after their last password change.
    // Sessions issued with a device id must still exist (an administrator's Sign Out removes them).
    const sid = typeof payload.sid === "string" ? payload.sid : null;
    return await c.env.DB.prepare(`${USER_SQL} WHERE u.id = ? AND u.status = 'active' AND u.org_id IS NOT NULL AND u.session_version = ?
        AND (? IS NULL OR EXISTS (SELECT 1 FROM user_sessions s WHERE s.id = ? AND s.user_id = u.id AND s.expires_at > datetime('now')))`)
      .bind(String(payload.sub), Number(payload.v), sid, sid).first<SessionUser>();
  } catch {
    return null;
  }
}

async function requireUser(c: Context<AppEnv>, next: Next) {
  const user = await sessionUser(c);
  if (!user) return c.json({ error: "Please sign in." }, 401);
  c.set("user", user);
  await next();
}

/** Organisation administrator (of their own organisation). */
async function requireAdmin(c: Context<AppEnv>, next: Next) {
  const u = c.get("user");
  if (u.role !== "admin" || !u.org_id) return c.json({ error: "Only organisation administrators can do this." }, 403);
  await next();
}

/** Master Administrator (software owner). */
async function requireMaster(c: Context<AppEnv>, next: Next) {
  if (c.get("user").role !== "master") return c.json({ error: "Only the Master Administrator can do this." }, 403);
  await next();
}

/** users.id for created_by columns; the Master Administrator has no users row, so NULL. */
function dbUserId(c: Context<AppEnv>): string | null {
  const id = c.get("user").id;
  return id === MASTER_ID ? null : id;
}

function origin(c: Context<AppEnv>) {
  return new URL(c.req.url).origin;
}

/** Create a one-time password link for a user. */
async function passwordLink(c: Context<AppEnv>, userId: string, purpose: "invite" | "reset") {
  const { token, hash } = await newToken();
  const hours = purpose === "invite" ? INVITE_HOURS : RESET_HOURS;
  await c.env.DB.batch([
    // A new link replaces older unused links of the same kind. Old rows stay for a while: they are counted by the hourly limits.
    c.env.DB.prepare("UPDATE password_tokens SET expires_at = datetime('now') WHERE user_id = ? AND purpose = ? AND used_at IS NULL AND expires_at > datetime('now')")
      .bind(userId, purpose),
    c.env.DB.prepare("DELETE FROM password_tokens WHERE created_at < datetime('now', '-7 days')"),
    c.env.DB.prepare(`INSERT INTO password_tokens (token_hash, user_id, purpose, expires_at) VALUES (?, ?, ?, datetime('now', '+${hours} hours'))`)
      .bind(hash, userId, purpose),
  ]);
  return `${origin(c)}/set-password?token=${encodeURIComponent(token)}`;
}

/** How many links of this kind the account got in the last hour. */
async function recentLinks(env: Env, userId: string, purpose: "invite" | "reset") {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM password_tokens WHERE user_id = ? AND purpose = ? AND created_at > datetime('now', '-1 hour')")
    .bind(userId, purpose).first<{ n: number }>();
  return r?.n ?? 0;
}

/** Email a "set your password" link to a new user. Returns whether the email went out. The link itself is
 *  returned only when it did not, so an administrator can share it by hand. */
async function sendInvite(c: Context<AppEnv>, user: { id: string; email: string; name: string }, orgName: string) {
  const link = await passwordLink(c, user.id, "invite");
  const mail = linkEmail({
    heading: `Welcome to SafetyNet, ${user.name}`,
    intro: `${orgName} has given you access to SafetyNet, the industrial safety compliance system. Set your password to sign in. Your sign-in email is ${user.email}.`,
    button: "Set your password",
    link,
    note: `This link works once and expires in ${INVITE_HOURS} hours. If you were not expecting this email, you can ignore it.`,
  });
  try {
    await sendMail(c.env, user.email, `${orgName}: your SafetyNet account`, mail.text, mail.html);
    return { emailed: true };
  } catch (e) {
    console.warn("invite email failed", (e as Error).message);
    return { emailed: false, link, emailError: (e as Error).message };
  }
}

// ---------- auth ----------

/** Sign in with email + password. The Master Administrator signs in the same way. */
app.post("/auth/login", async (c) => {
  const body = await readJson<{ email?: unknown; password?: unknown }>(c);
  const email = (clean(body.email) ?? "").toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  if (!EMAIL_RE.test(email) || !password || password.length > 1024) return c.json({ error: "Enter your email and password." }, 400);
  const ip = clientIp(c);
  if (!(await allowed(c.env.AUTH_LIMITER, `login:${ip}`))) return c.json({ error: BUSY }, 429);

  // Slow down guessing. The attempt is recorded before the password is checked, in one statement with the count,
  // so many guesses sent at the same moment cannot slip past the limit. Counting per network means that
  // somebody else's wrong guesses do not lock the owner out.
  const key = `${email}|${await keyedHash(secret(c.env), ip)}`;
  const attempt = await c.env.DB.prepare(
    `INSERT INTO login_failures (email) SELECT ?1
     WHERE (SELECT COUNT(*) FROM login_failures WHERE email = ?1 AND at > datetime('now', '-15 minutes')) < ${MAX_WRONG}
       AND (SELECT COUNT(*) FROM login_failures WHERE email >= ?2 AND email < ?3 AND at > datetime('now', '-15 minutes')) < ${MAX_WRONG_EVERYWHERE}`,
  ).bind(key, `${email}|`, `${email}}`).run();
  if (!attempt.meta.changes) return c.json({ error: "Too many wrong attempts. Wait 15 minutes, or use Forgot password." }, 429);

  const fail = async () => {
    await c.env.DB.prepare("DELETE FROM login_failures WHERE at < datetime('now', '-1 day')").run();
    return c.json({ error: "Email or password is incorrect." }, 401);
  };
  const clearAttempts = () => c.env.DB.prepare("DELETE FROM login_failures WHERE email = ?").bind(key).run();

  if (email === masterEmail(c.env)) {
    if (!c.env.MASTER_PASSWORD || !sameText(await tokenHash(password), await tokenHash(c.env.MASTER_PASSWORD))) return fail();
    await clearAttempts();
    await startSession(c, MASTER_ID);
    return c.json({ user: masterUser(c.env) });
  }

  const row = await c.env.DB.prepare("SELECT id, password_hash, status, org_id FROM users WHERE email = ?")
    .bind(email).first<{ id: string; password_hash: string | null; status: string; org_id: string | null }>();
  // Always run the slow password check, so response time does not reveal whether an account exists.
  const good = await checkPassword(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !row.org_id || !row.password_hash || !good) return fail();
  await clearAttempts();
  if (row.status !== "active") return c.json({ error: "Set your password first, using the link in your welcome email." }, 403);
  await c.env.DB.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").bind(row.id).run();
  await startSession(c, row.id);
  return c.json({ user: await c.env.DB.prepare(`${USER_SQL} WHERE u.id = ?`).bind(row.id).first<SessionUser>() });
});

/** Forgot password: email a reset link. The answer, and how fast it comes, is the same whether or not the account exists. */
app.post("/auth/forgot", async (c) => {
  const body = await readJson<{ email?: unknown }>(c);
  const email = (clean(body.email) ?? "").toLowerCase();
  if (!(await allowed(c.env.AUTH_LIMITER, `forgot:${clientIp(c)}`))) return c.json({ error: BUSY }, 429);
  if (EMAIL_RE.test(email) && email !== masterEmail(c.env)) {
    c.executionCtx.waitUntil(sendReset(c, email).catch((e) => console.warn("reset email failed", (e as Error).message)));
  }
  return c.json({ ok: true, message: "If an account exists for this email, a reset link has been sent. Check your inbox and spam folder." });
});

async function sendReset(c: Context<AppEnv>, email: string) {
  const user = await c.env.DB.prepare("SELECT id, name FROM users WHERE email = ? AND org_id IS NOT NULL")
    .bind(email).first<{ id: string; name: string }>();
  if (!user || (await recentLinks(c.env, user.id, "reset")) >= RESETS_PER_HOUR) return;
  const link = await passwordLink(c, user.id, "reset");
  const mail = linkEmail({
    heading: "Reset your SafetyNet password",
    intro: `Hello ${user.name}, we received a request to reset the password for ${email}.`,
    button: "Reset password",
    link,
    note: `This link works once and expires in ${RESET_HOURS} hour. If you did not ask for this, ignore this email; your password stays the same.`,
  });
  await sendMail(c.env, email, "Reset your SafetyNet password", mail.text, mail.html);
}

/** Check a set-password / reset link before showing the form. */
app.get("/auth/token", async (c) => {
  const t = c.req.query("token") ?? "";
  const row = await c.env.DB.prepare(
    `SELECT t.purpose, u.email, u.name FROM password_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = ? AND t.used_at IS NULL AND t.expires_at > datetime('now') AND u.org_id IS NOT NULL`,
  ).bind(await tokenHash(t)).first<{ purpose: string; email: string; name: string }>();
  if (!row) return c.json({ error: "This link is invalid or has expired. Ask your administrator for a new one, or use Forgot password." }, 410);
  return c.json(row);
});

/** Set a new password from a one-time link, then sign in. */
app.post("/auth/set-password", async (c) => {
  const body = await readJson<{ token?: unknown; password?: unknown }>(c);
  if (!(await allowed(c.env.AUTH_LIMITER, `set:${clientIp(c)}`))) return c.json({ error: BUSY }, 429);
  const problem = passwordProblem(body.password);
  if (problem) return c.json({ error: problem }, 400);
  const hash = await tokenHash(String(body.token ?? ""));
  const row = await c.env.DB.prepare(
    `SELECT t.user_id FROM password_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = ? AND t.used_at IS NULL AND t.expires_at > datetime('now') AND u.org_id IS NOT NULL`,
  ).bind(hash).first<{ user_id: string }>();
  const gone = () => c.json({ error: "This link is invalid or has expired. Ask your administrator for a new one, or use Forgot password." }, 410);
  if (!row) return gone();
  const pw = await hashPassword(String(body.password));
  // Claim the link first: of several requests sent at the same moment, only one can use it.
  const claim = await c.env.DB.prepare("UPDATE password_tokens SET used_at = datetime('now') WHERE token_hash = ? AND used_at IS NULL").bind(hash).run();
  if (!claim.meta.changes) return gone();
  await c.env.DB.batch([
    // New password: every older session of this account (other browsers and devices) is signed out.
    c.env.DB.prepare("UPDATE users SET password_hash = ?, status = 'active', session_version = session_version + 1, last_login_at = datetime('now') WHERE id = ?")
      .bind(pw, row.user_id),
    // Any other unused link for this account stops working too.
    c.env.DB.prepare("DELETE FROM password_tokens WHERE user_id = ? AND used_at IS NULL").bind(row.user_id),
    c.env.DB.prepare(`DELETE FROM login_failures WHERE email >= (SELECT email || '|' FROM users WHERE id = ?1)
        AND email < (SELECT email || '}' FROM users WHERE id = ?1)`).bind(row.user_id),
    c.env.DB.prepare("DELETE FROM user_sessions WHERE user_id = ?").bind(row.user_id),
  ]);
  await startSession(c, row.user_id);
  return c.json({ user: await c.env.DB.prepare(`${USER_SQL} WHERE u.id = ?`).bind(row.user_id).first<SessionUser>() });
});

app.post("/auth/logout", async (c) => {
  const token = getCookie(c, COOKIE);
  if (token) {
    try {
      const p = await verify(token, secret(c.env), "HS256");
      if (typeof p.sid === "string" && p.sub === MASTER_ID) {
        await c.env.DB.prepare("DELETE FROM app_settings WHERE key LIKE 'signed_out:%' AND CAST(value AS INTEGER) < unixepoch()").run();
        await setSetting(c.env.DB, `signed_out:${p.sid}`, String(p.exp));
      } else if (typeof p.sid === "string") {
        await c.env.DB.prepare("DELETE FROM user_sessions WHERE id = ?").bind(p.sid).run();
      }
    } catch { /* already invalid */ }
  }
  deleteCookie(c, COOKIE, { path: "/" });
  return c.json({ ok: true });
});

// 200 with user: null when signed out, so visitors don't see a failed request in the browser console.
app.get("/me", async (c) => c.json({ user: await sessionUser(c) }));

// ---------- events (red / non-compliant moments) ----------

/** Which events a person may see: organisation admins see their organisation, users their own, the master none. */
function eventScope(user: SessionUser, p: string): { sql: string; args: unknown[] } {
  if (user.role === "admin" && user.org_id) return { sql: `${p}org_id = ?`, args: [user.org_id] };
  if (user.role === "user" && user.org_id) return { sql: `${p}user_id = ? AND ${p}org_id = ?`, args: [user.id, user.org_id] };
  return { sql: "0", args: [] };
}

app.post("/events", requireUser, async (c) => {
  if (!c.get("user").org_id) return c.json({ error: "Violations are recorded by organisation accounts." }, 403);
  if (!(await allowed(c.env.WRITE_LIMITER, `event:${c.get("user").id}`))) return c.json({ error: BUSY }, 429);
  const form = await readForm(c);
  let meta: {
    source?: string; required?: unknown; missing?: unknown; peopleTotal?: number; peopleRed?: number; detections?: unknown; cameraId?: string;
    alert?: { siren?: boolean }; clean?: { width?: unknown; height?: unknown; boxes?: unknown };
  } | null;
  try { meta = JSON.parse(String(form.get("meta") ?? "{}")); } catch { meta = null; }
  if (!meta || typeof meta !== "object") return c.json({ error: "The request could not be read." }, 400);
  if (!meta.source || !SOURCES.includes(meta.source)) return c.json({ error: "Unknown source." }, 400);
  const items = (v: unknown) => PPE_IDS.filter((p) => Array.isArray(v) && v.includes(p));
  const required = items(meta.required);
  const missing = items(meta.missing);
  const people = (v: unknown) => Math.min(1000, Math.max(0, Math.trunc(Number(v)) || 0));
  const detections = JSON.stringify(Array.isArray(meta.detections) ? meta.detections.slice(0, 300) : []);
  const id = crypto.randomUUID();
  let imageKey: string | null = null;
  // Link the violation to the camera (and its department) chosen in the menu, if it belongs to this organisation.
  const cam = meta.cameraId
    ? await c.env.DB.prepare("SELECT id, department_id FROM cameras WHERE id = ? AND org_id = ?").bind(String(meta.cameraId), c.get("user").org_id)
      .first<{ id: string; department_id: string }>()
    : null;

  const shot = form.get("screenshot");
  if (shot && typeof shot !== "string") {
    const file = shot as unknown as File;
    if (file.size > 5 * 1024 * 1024) return c.json({ error: "Screenshot is larger than 5 MB." }, 413);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (imageType(bytes) !== "image/jpeg") return c.json({ error: "The screenshot must be a JPG image." }, 415);
    imageKey = `events/${new Date().toISOString().slice(0, 10)}/${id}.jpg`;
    await c.env.BUCKET.put(imageKey, bytes, { httpMetadata: { contentType: "image/jpeg" } });
  }

  // An unmarked copy for model training (the screenshot has boxes drawn on it), unless the organisation opted out.
  let clean: { key: string; w: number; h: number; boxes: string } | null = null;
  const plain = form.get("clean");
  const cw = Math.round(Number(meta.clean?.width)), ch = Math.round(Number(meta.clean?.height));
  if (plain && typeof plain !== "string" && cw > 0 && ch > 0 && !(await optedOut(c.env, c.get("user").org_id!))) {
    const bytes = new Uint8Array(await (plain as unknown as File).arrayBuffer());
    if (bytes.byteLength <= 5 * 1024 * 1024 && imageType(bytes) === "image/jpeg") {
      const boxes = JSON.stringify(cleanBoxes(Array.isArray(meta.clean?.boxes) ? meta.clean.boxes.slice(0, 300) : []));
      clean = { key: `training/${new Date().toISOString().slice(0, 10)}/${id}.jpg`, w: cw, h: ch, boxes };
      await c.env.BUCKET.put(clean.key, bytes, { httpMetadata: { contentType: "image/jpeg" } });
    }
  }

  // A live-camera violation confirmed over 3 seconds is an alert: siren on the monitoring screen, and email if switched on.
  const isAlert = meta.source === "camera" && !!meta.alert && missing.length > 0;
  const org = c.get("user").org_id!;
  const emailOn = isAlert
    ? !!(await c.env.DB.prepare("SELECT email_alerts FROM organizations WHERE id = ?").bind(org).first<{ email_alerts: number }>())?.email_alerts
    : false;
  await c.env.DB.prepare(
    `INSERT INTO events (id, user_id, org_id, camera_id, department_id, source, required_ppe, missing_ppe, people_total, people_red, detections, image_key,
       alert_siren, alert_email, clean_key, clean_width, clean_height, suggested)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id, c.get("user").id, org, cam?.id ?? null, cam?.department_id ?? null, meta.source, JSON.stringify(required), JSON.stringify(missing),
    people(meta.peopleTotal), people(meta.peopleRed), detections.length > 100_000 ? "[]" : detections, imageKey,
    isAlert ? (meta.alert?.siren ? 1 : 0) : null, isAlert ? (emailOn ? "pending" : "off") : null,
    clean?.key ?? null, clean?.w ?? null, clean?.h ?? null, clean?.boxes ?? null,
  ).run();
  if (emailOn) c.executionCtx.waitUntil(sendAlertEmail(c.env, id, new URL(c.req.url).origin));
  return c.json({ id, alert: isAlert ? { email: emailOn ? "pending" : "off" } : null }, 201);
});

/** True when the organisation asked us not to use its snapshots for training. */
async function optedOut(env: Env, org: string) {
  const r = await env.DB.prepare("SELECT training_opt_out AS o FROM organizations WHERE id = ?").bind(org).first<{ o: number }>();
  return !!r?.o;
}

/** Emails a confirmed violation to the organisation's administrators and records the result on the event. */
async function sendAlertEmail(env: Env, eventId: string, origin: string) {
  const e = await env.DB.prepare(
    `SELECT e.org_id, e.missing_ppe, e.people_red, e.people_total, e.created_at, e.department_id,
            k.name AS camera_name, k.location AS camera_location, d.name AS department_name, o.name AS org_name
     FROM events e LEFT JOIN cameras k ON k.id = e.camera_id LEFT JOIN departments d ON d.id = e.department_id
     JOIN organizations o ON o.id = e.org_id WHERE e.id = ?`,
  ).bind(eventId).first<{ org_id: string; missing_ppe: string; people_red: number; people_total: number; created_at: string; department_id: string | null;
    camera_name: string | null; camera_location: string | null; department_name: string | null; org_name: string }>();
  if (!e) return;
  const set = (status: string, error: string | null) =>
    env.DB.prepare("UPDATE events SET alert_email = ?, alert_email_error = ? WHERE id = ?").bind(status, error, eventId).run();
  try {
    // A stop for runaway or abusive alerts: the violations are still logged, only the emails pause.
    const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE org_id = ? AND created_at > datetime('now', '-1 hour') AND alert_email IN ('pending', 'sent')")
      .bind(e.org_id).first<{ n: number }>();
    if ((recent?.n ?? 0) > ALERT_EMAILS_PER_HOUR) return void (await set("failed", "Hourly alert email limit reached"));
    const admins = await env.DB.prepare("SELECT email FROM users WHERE org_id = ? AND role = 'admin' AND status = 'active'").bind(e.org_id).all<{ email: string }>();
    if (!admins.results.length) return void (await set("failed", "No active administrator"));
    const items = (JSON.parse(e.missing_ppe) as string[]).map(violationName);
    const t = new Date(new Date(e.created_at.replace(" ", "T") + "Z").getTime() + 330 * 60_000);
    const p = (n: number) => String(n).padStart(2, "0");
    const when = `${p(t.getUTCDate())}-${p(t.getUTCMonth() + 1)}-${t.getUTCFullYear()} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())} IST`;
    const where = [e.department_name, e.camera_name && (e.camera_location ? `${e.camera_name} (${e.camera_location})` : e.camera_name)].filter(Boolean).join(", ") || "Live Monitoring";
    const mail = linkEmail({
      heading: `Violation Alert: ${items.join(", ")}`,
      intro: `${e.people_red} of ${e.people_total} workers in view were non-compliant for at least 3 seconds at ${where}, ${when}.`,
      button: "Open Violation Log",
      link: `${origin}/app/events${e.department_id ? `?department=${e.department_id}` : ""}`,
      note: `You receive this because Email Alerts are on for ${e.org_name}. An administrator can switch them off in Configuration.`,
    });
    for (const a of admins.results) await sendMail(env, a.email, `SafetyNet Alert: ${items.join(", ")} at ${where}`, mail.text, mail.html);
    await set("sent", null);
  } catch (err) {
    await set("failed", String((err as Error).message ?? err).slice(0, 300));
  }
}

const TS_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/; // UTC, same format as created_at

/** Filters shared by the log and its counters: who may see what, department, and a from / to time window (UTC). */
function eventFilter(c: Context<AppEnv>, p: string) {
  const sc = eventScope(c.get("user"), p);
  const where = [sc.sql];
  const args: unknown[] = [...sc.args];
  const dept = c.req.query("department");
  if (dept) { where.push(`${p}department_id = ?`); args.push(dept); }
  const from = c.req.query("from"), to = c.req.query("to");
  if (from && TS_RE.test(from)) { where.push(`${p}created_at >= ?`); args.push(from); }
  if (to && TS_RE.test(to)) { where.push(`${p}created_at < ?`); args.push(to); }
  return { sql: where.join(" AND "), args };
}

// ---------- analytics (India Standard Time, UTC+05:30, no daylight saving) ----------

const IST_MIN = 330;
const pad2 = (n: number) => String(n).padStart(2, "0");
/** Local IST midnight of y-m-d as a UTC timestamp string, in the created_at format. */
function istToUtc(y: number, m: number, d: number) {
  const t = new Date(Date.UTC(y, m - 1, d) - IST_MIN * 60_000);
  return t.toISOString().slice(0, 19).replace("T", " ");
}

/**
 * Counts for one day, month or year (IST) of the visible violations, optionally for one department.
 * days: violations per IST date over a wider window (the month, plus the week for a day; the year for a year),
 * items: violations missing each PPE item (one violation can miss several items), hours: violations per IST hour.
 */
app.get("/events/analytics", requireUser, async (c) => {
  const period = c.req.query("period");
  const m = (c.req.query("date") ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m || !["day", "month", "year"].includes(period ?? "")) return c.json({ error: "Choose a day, month or year." }, 400);
  const y = +m[1], mo = +m[2], d = +m[3];
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return c.json({ error: "Invalid date." }, 400);

  let from: string, to: string, wideFrom: string, wideTo: string;
  if (period === "day") {
    from = istToUtc(y, mo, d); to = istToUtc(y, mo, d + 1);
    const weekday = (new Date(Date.UTC(y, mo - 1, d)).getUTCDay() + 6) % 7; // Monday = 0
    const wkStart = istToUtc(y, mo, d - weekday), wkEnd = istToUtc(y, mo, d - weekday + 7);
    const moStart = istToUtc(y, mo, 1), moEnd = istToUtc(y, mo + 1, 1);
    wideFrom = wkStart < moStart ? wkStart : moStart;
    wideTo = wkEnd > moEnd ? wkEnd : moEnd;
  } else if (period === "month") {
    from = wideFrom = istToUtc(y, mo, 1); to = wideTo = istToUtc(y, mo + 1, 1);
  } else {
    from = wideFrom = istToUtc(y, 1, 1); to = wideTo = istToUtc(y + 1, 1, 1);
  }

  const sc = eventScope(c.get("user"), "e.");
  const where = [sc.sql];
  const args: unknown[] = [...sc.args];
  const dept = c.req.query("department");
  if (dept) { where.push("e.department_id = ?"); args.push(dept); }
  where.push("e.false_alarm = 0");
  const w = where.join(" AND ");
  const local = `'+${IST_MIN} minutes'`;

  const [days, items, hours] = await Promise.all([
    c.env.DB.prepare(`SELECT date(e.created_at, ${local}) AS d, COUNT(*) AS n FROM events e
        WHERE ${w} AND e.created_at >= ? AND e.created_at < ? GROUP BY d ORDER BY d`).bind(...args, wideFrom, wideTo).all<{ d: string; n: number }>(),
    c.env.DB.prepare(`SELECT j.value AS item, COUNT(DISTINCT e.id) AS n FROM events e, json_each(e.missing_ppe) j
        WHERE ${w} AND e.created_at >= ? AND e.created_at < ? GROUP BY j.value`).bind(...args, from, to).all<{ item: string; n: number }>(),
    c.env.DB.prepare(`SELECT CAST(strftime('%H', e.created_at, ${local}) AS INTEGER) AS h, COUNT(*) AS n FROM events e
        WHERE ${w} AND e.created_at >= ? AND e.created_at < ? GROUP BY h`).bind(...args, from, to).all<{ h: number; n: number }>(),
  ]);
  const hourCounts = Array.from({ length: 24 }, () => 0);
  for (const r of hours.results) hourCounts[r.h] = r.n;
  return c.json({
    period, date: `${y}-${pad2(mo)}-${pad2(d)}`, range: { from, to },
    days: days.results,
    items: Object.fromEntries(items.results.map((r) => [r.item, r.n])),
    hours: hourCounts,
  });
});

/** ?limit= and ?offset= as safe whole numbers. */
function paging(c: Context<AppEnv>, normal: number, most: number) {
  const n = (k: string) => Math.trunc(Number(c.req.query(k))) || 0;
  return { limit: Math.min(Math.max(n("limit") || normal, 1), most), offset: Math.min(Math.max(n("offset"), 0), 10_000_000) };
}

app.get("/events", requireUser, async (c) => {
  const { limit, offset } = paging(c, 10, 200);
  const f = eventFilter(c, "e.");
  // ?confirmed=1 leaves out false alarms (Analytics and PDF reports); the Violation Log shows them with a mark.
  if (c.req.query("confirmed") === "1") f.sql += " AND e.false_alarm = 0";
  const sql = `SELECT e.id, e.source, e.required_ppe, e.missing_ppe, e.people_total, e.people_red, e.image_key,
                      e.alert_siren, e.alert_email, e.alert_email_error,
                      e.reviewed, e.sent_to_training, e.created_at, u.name AS user_name, u.email AS user_email,
                      e.false_alarm, e.false_alarm_at, fu.name AS false_alarm_by_name,
                      k.name AS camera_name, k.location AS camera_location, d.name AS department_name
               FROM events e JOIN users u ON u.id = e.user_id LEFT JOIN users fu ON fu.id = e.false_alarm_by
               LEFT JOIN cameras k ON k.id = e.camera_id LEFT JOIN departments d ON d.id = e.department_id
               WHERE ${f.sql}
               ORDER BY e.created_at DESC LIMIT ? OFFSET ?`;
  const [{ results }, total] = await Promise.all([
    c.env.DB.prepare(sql).bind(...f.args, limit, offset).all(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM events e WHERE ${f.sql}`).bind(...f.args).first<{ n: number }>(),
  ]);
  return c.json({
    total: total?.n ?? 0,
    events: results.map((r: Record<string, unknown>) => ({
      ...r,
      required_ppe: JSON.parse(String(r.required_ppe)),
      missing_ppe: JSON.parse(String(r.missing_ppe)),
      image_url: r.image_key ? `/api/events/${r.id}/image` : null,
    })),
  });
});

/** Counters for the same filters: total violations and how many involved each PPE item. */
app.get("/events/stats", requireUser, async (c) => {
  const f = eventFilter(c, "e.");
  f.sql += " AND e.false_alarm = 0";
  const [total, items] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM events e WHERE ${f.sql}`).bind(...f.args).first<{ n: number }>(),
    c.env.DB.prepare(`SELECT j.value AS item, COUNT(DISTINCT e.id) AS n FROM events e, json_each(e.missing_ppe) j WHERE ${f.sql} GROUP BY j.value`)
      .bind(...f.args).all<{ item: string; n: number }>(),
  ]);
  return c.json({ total: total?.n ?? 0, byItem: Object.fromEntries(items.results.map((r) => [r.item, r.n])) });
});

/** Marks a violation as a false alarm, or undoes it. Organisation administrators only. */
app.put("/events/:id/false-alarm", requireUser, requireAdmin, async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{ false_alarm?: unknown }>().catch(() => ({} as { false_alarm?: unknown }));
  if (typeof body.false_alarm !== "boolean") return c.json({ error: "Say whether this is a false alarm." }, 400);
  const sc = eventScope(user, "");
  const r = body.false_alarm
    ? await c.env.DB.prepare(`UPDATE events SET false_alarm = 1, false_alarm_by = ?, false_alarm_at = datetime('now') WHERE id = ? AND ${sc.sql}`)
      .bind(user.id, c.req.param("id"), ...sc.args).run()
    : await c.env.DB.prepare(`UPDATE events SET false_alarm = 0, false_alarm_by = NULL, false_alarm_at = NULL WHERE id = ? AND ${sc.sql}`)
      .bind(c.req.param("id"), ...sc.args).run();
  if (!r.meta.changes) return c.json({ error: "Violation not found." }, 404);
  return c.json({ ok: true });
});

/**
 * Dashboard: today (India Standard Time) for the organisation, false alarms left out.
 * Cameras report only what SafetyNet knows: violations logged today and the time of the last one.
 */
app.get("/dashboard", requireUser, async (c) => {
  const user = c.get("user");
  if (!user.org_id) return c.json({ error: "Not available." }, 403);
  const now = new Date(Date.now() + IST_MIN * 60_000);
  const y = now.getUTCFullYear(), mo = now.getUTCMonth() + 1, d = now.getUTCDate();
  const from = istToUtc(y, mo, d), to = istToUtc(y, mo, d + 1), weekFrom = istToUtc(y, mo, d - 6), yFrom = istToUtc(y, mo, d - 1);
  const sc = eventScope(user, "e.");
  const w = `${sc.sql} AND e.false_alarm = 0`;
  const local = `'+${IST_MIN} minutes'`;
  const [today, yesterday, items, depts, cams, week, latest, falseToday] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(e.people_red), 0) AS workers FROM events e WHERE ${w} AND e.created_at >= ? AND e.created_at < ?`).bind(...sc.args, from, to).first<{ n: number; workers: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM events e WHERE ${w} AND e.created_at >= ? AND e.created_at < ?`).bind(...sc.args, yFrom, from).first<{ n: number }>(),
    c.env.DB.prepare(`SELECT j.value AS item, COUNT(DISTINCT e.id) AS n FROM events e, json_each(e.missing_ppe) j WHERE ${w} AND e.created_at >= ? AND e.created_at < ? GROUP BY j.value`).bind(...sc.args, from, to).all<{ item: string; n: number }>(),
    c.env.DB.prepare(`SELECT d.id, d.name, COUNT(e.id) AS n FROM departments d
        LEFT JOIN events e ON e.department_id = d.id AND ${w} AND e.created_at >= ? AND e.created_at < ?
        WHERE d.org_id = ? GROUP BY d.id ORDER BY n DESC, d.sort_order, d.name`).bind(...sc.args, from, to, user.org_id).all<{ id: string; name: string; n: number }>(),
    c.env.DB.prepare(`SELECT k.id, k.name, k.location, d.id AS department_id, d.name AS department_name, COUNT(e.id) AS n, MAX(e.created_at) AS last_at
        FROM cameras k JOIN departments d ON d.id = k.department_id
        LEFT JOIN events e ON e.camera_id = k.id AND ${w} AND e.created_at >= ? AND e.created_at < ?
        WHERE d.org_id = ? GROUP BY k.id ORDER BY n DESC, d.sort_order, k.sort_order, k.name`).bind(...sc.args, from, to, user.org_id).all(),
    c.env.DB.prepare(`SELECT date(e.created_at, ${local}) AS d, COUNT(*) AS n FROM events e WHERE ${w} AND e.created_at >= ? AND e.created_at < ? GROUP BY d ORDER BY d`).bind(...sc.args, weekFrom, to).all<{ d: string; n: number }>(),
    c.env.DB.prepare(`SELECT e.id, e.missing_ppe, e.people_red, e.people_total, e.source, e.created_at, e.image_key,
        k.name AS camera_name, k.location AS camera_location, d.name AS department_name
        FROM events e LEFT JOIN cameras k ON k.id = e.camera_id LEFT JOIN departments d ON d.id = e.department_id
        WHERE ${w} ORDER BY e.created_at DESC LIMIT 6`).bind(...sc.args).all(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM events e WHERE ${sc.sql} AND e.false_alarm = 1 AND e.created_at >= ? AND e.created_at < ?`).bind(...sc.args, from, to).first<{ n: number }>(),
  ]);
  return c.json({
    date: `${y}-${pad2(mo)}-${pad2(d)}`,
    today: today?.n ?? 0, yesterday: yesterday?.n ?? 0, workers: today?.workers ?? 0, falseAlarms: falseToday?.n ?? 0,
    items: Object.fromEntries(items.results.map((r) => [r.item, r.n])),
    departments: depts.results, cameras: cams.results, week: week.results,
    latest: latest.results.map((r: Record<string, unknown>) => ({ ...r, missing_ppe: JSON.parse(String(r.missing_ppe)), image_url: r.image_key ? `/api/events/${r.id}/image` : null })),
  });
});

app.get("/events/:id/image", requireUser, async (c) => {
  const user = c.get("user");
  const sc = eventScope(user, "");
  const row = await c.env.DB.prepare(`SELECT image_key FROM events WHERE id = ? AND ${sc.sql}`)
    .bind(c.req.param("id"), ...sc.args).first<{ image_key: string | null }>();
  if (!row?.image_key) return c.json({ error: "Not found." }, 404);
  const obj = await c.env.BUCKET.get(row.image_key);
  if (!obj) return c.json({ error: "Not found." }, 404);
  return new Response(obj.body, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=3600" } });
});

// ---------- models ----------

interface ModelRow {
  id: string; name: string; config: string; map50_95: number | null; map50: number | null;
  size_bytes: number | null; status: string; active: number; created_at: string; activated_at: string | null;
}
const MODEL_FILES = ["model.onnx", "config.json"];
const PART_SIZE_MAX = 95 * 1024 * 1024;

function modelOut(r: ModelRow) {
  return { ...r, config: JSON.parse(r.config), active: !!r.active };
}

/** The model that Live monitoring should load (any signed-in user). */
app.get("/models/active", requireUser, async (c) => {
  const r = await c.env.DB.prepare("SELECT * FROM models WHERE active = 1 AND status = 'ready' LIMIT 1").first<ModelRow>();
  if (!r) return c.json({ model: null });
  return c.json({ model: { ...modelOut(r), fileBase: `/api/models/${r.id}/files/` } });
});

app.get("/models/:id/files/:name", requireUser, async (c) => {
  const name = c.req.param("name") ?? "";
  if (!MODEL_FILES.includes(name)) return c.json({ error: "Not found." }, 404);
  const obj = await c.env.BUCKET.get(`models/${c.req.param("id")}/${name}`);
  if (!obj) return c.json({ error: "Not found." }, 404);
  return new Response(obj.body, {
    headers: {
      "content-type": name.endsWith(".json") ? "application/json" : "application/octet-stream",
      "content-length": String(obj.size),
      // Model files never change after upload, so browsers may cache them for a long time.
      "cache-control": "private, max-age=31536000, immutable",
    },
  });
});

app.get("/models", requireUser, requireMaster, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM models ORDER BY created_at DESC").all<ModelRow>();
  return c.json({ models: results.map(modelOut) });
});

/** Start a model upload. The browser then sends model.onnx in parts (R2 multipart upload). */
app.post("/models", requireUser, requireMaster, async (c) => {
  const body = await readJson<{ name?: string; config?: Record<string, unknown>; size?: number }>(c);
  const cfg = body.config;
  if (!cfg || typeof cfg !== "object" || !Array.isArray(cfg.classes) || !Number.isInteger(cfg.inputSize)) {
    return c.json({ error: "config.json must contain classes and inputSize." }, 400);
  }
  const m = (cfg.metrics ?? {}) as { map50_95?: number; map50?: number };
  const id = crypto.randomUUID();
  const name = String(body.name || cfg.name || "Untitled model").slice(0, 80);
  await c.env.BUCKET.put(`models/${id}/config.json`, JSON.stringify(cfg), { httpMetadata: { contentType: "application/json" } });
  const upload = await c.env.BUCKET.createMultipartUpload(`models/${id}/model.onnx`);
  await c.env.DB.prepare(
    "INSERT INTO models (id, name, config, map50_95, map50, size_bytes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(id, name, JSON.stringify(cfg), typeof m.map50_95 === "number" ? m.map50_95 : null,
    typeof m.map50 === "number" ? m.map50 : null, Number(body.size) || null, dbUserId(c)).run();
  return c.json({ id, uploadId: upload.uploadId, partSize: 8 * 1024 * 1024 }, 201);
});

app.put("/models/:id/parts/:n", requireUser, requireMaster, async (c) => {
  const uploadId = c.req.query("uploadId");
  const n = Number(c.req.param("n"));
  if (!uploadId || !Number.isInteger(n) || n < 1 || n > 10000) return c.json({ error: "Bad part request." }, 400);
  const len = Number(c.req.header("content-length"));
  if (!len || len > PART_SIZE_MAX) return c.json({ error: "Each part must be under 95 MB." }, 413);
  const upload = c.env.BUCKET.resumeMultipartUpload(`models/${c.req.param("id")}/model.onnx`, uploadId);
  const part = await upload.uploadPart(n, c.req.raw.body!);
  return c.json(part);
});

app.post("/models/:id/complete", requireUser, requireMaster, async (c) => {
  const { uploadId, parts } = await readJson<{ uploadId: string; parts: R2UploadedPart[] }>(c);
  const id = c.req.param("id");
  const upload = c.env.BUCKET.resumeMultipartUpload(`models/${id}/model.onnx`, uploadId);
  const obj = await upload.complete(parts);
  await c.env.DB.prepare("UPDATE models SET status = 'ready', size_bytes = ? WHERE id = ?").bind(obj.size, id).run();
  return c.json({ ok: true });
});

/** Activate a model. A model is only switched on if it scores at least as well as the one in use,
 *  unless the administrator confirms {"force": true} (scores from different test sets are not strictly comparable). */
app.post("/models/:id/activate", requireUser, requireMaster, async (c) => {
  const id = c.req.param("id");
  const next = await c.env.DB.prepare("SELECT * FROM models WHERE id = ?").bind(id).first<ModelRow>();
  if (!next || next.status !== "ready") return c.json({ error: "Model not found or upload not finished." }, 404);
  const cur = await c.env.DB.prepare("SELECT * FROM models WHERE active = 1 LIMIT 1").first<ModelRow>();
  // The notebook scores the model in use on the same test photos as the new one. That is the fair number to compare with.
  const prev = (JSON.parse(next.config) as { previous?: { model_id?: string; map50_95?: number } | null }).previous;
  const base = cur && prev?.model_id === cur.id && typeof prev.map50_95 === "number" ? prev.map50_95 : cur?.map50_95 ?? null;
  const body = await c.req.json<{ force?: boolean }>().catch(() => ({} as { force?: boolean }));
  if (!body.force && cur && cur.id !== id && base != null && (next.map50_95 == null || next.map50_95 < base)) {
    return c.json({ error: `Not activated: mAP ${pct(next.map50_95)} is lower than the active model (${pct(base)}).` }, 409);
  }
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE models SET active = 0 WHERE active = 1"),
    c.env.DB.prepare("UPDATE models SET active = 1, activated_at = datetime('now') WHERE id = ?").bind(id),
  ]);
  return c.json({ ok: true });
});

function pct(v: number | null) {
  return v == null ? "unknown" : `${(v * 100).toFixed(1)}%`;
}

app.delete("/models/:id", requireUser, requireMaster, async (c) => {
  const id = c.req.param("id");
  const r = await c.env.DB.prepare("SELECT active FROM models WHERE id = ?").bind(id).first<{ active: number }>();
  if (!r) return c.json({ error: "Not found." }, 404);
  if (r.active) return c.json({ error: "The active model cannot be deleted." }, 400);
  await c.env.BUCKET.delete(MODEL_FILES.map((f) => `models/${id}/${f}`));
  await c.env.DB.prepare("DELETE FROM models WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

// ---------- Training Lab ----------

// Same list and order as training/prepare_dataset.py CLASSES.
const LAB_CLASSES = ["person", "helmet", "no_helmet", "vest", "no_vest", "shoes", "no_shoes", "phone"];

/** Only known classes and real boxes, rounded to a tenth of a pixel. */
function cleanBoxes(list: unknown[]) {
  return (list as { label: string; x: number; y: number; w: number; h: number }[])
    .filter((a) => a && LAB_CLASSES.includes(a.label) && [a.x, a.y, a.w, a.h].every(Number.isFinite) && a.w >= 1 && a.h >= 1)
    .map((a) => ({ label: a.label, x: +a.x.toFixed(1), y: +a.y.toFixed(1), w: +a.w.toFixed(1), h: +a.h.toFixed(1) }));
}

interface LabRow { id: string; image_key: string; width: number; height: number; source: string; event_id: string | null;
  annotations: string; status: string; created_at: string; updated_at: string | null }

function labOut(r: LabRow) {
  return { ...r, annotations: JSON.parse(r.annotations), url: `/api/lab/images/${r.id}/file` };
}

app.get("/lab/images", requireUser, requireMaster, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM lab_images ORDER BY created_at DESC LIMIT 1000").all<LabRow>();
  return c.json({ images: results.map(labOut), classes: LAB_CLASSES });
});

app.post("/lab/images", requireUser, requireMaster, async (c) => {
  const form = await readForm(c);
  const file = form.get("image");
  const width = Number(form.get("width")), height = Number(form.get("height"));
  if (!file || typeof file === "string") return c.json({ error: "No image received." }, 400);
  const f = file as unknown as File;
  const bytes = new Uint8Array(await f.arrayBuffer());
  const type = imageType(bytes);
  if (!type) return c.json({ error: "Use JPG, PNG or WebP images." }, 415);
  if (f.size > 15 * 1024 * 1024) return c.json({ error: "Image is larger than 15 MB." }, 413);
  if (!width || !height) return c.json({ error: "Image size is required." }, 400);
  const id = crypto.randomUUID();
  const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
  const key = `lab/${id}.${ext}`;
  await c.env.BUCKET.put(key, bytes, { httpMetadata: { contentType: type } });
  await c.env.DB.prepare("INSERT INTO lab_images (id, image_key, width, height, source, created_by) VALUES (?, ?, ?, ?, 'upload', ?)")
    .bind(id, key, Math.round(width), Math.round(height), dbUserId(c)).run();
  const row = await c.env.DB.prepare("SELECT * FROM lab_images WHERE id = ?").bind(id).first<LabRow>();
  return c.json({ image: labOut(row!) }, 201);
});

app.get("/lab/images/:id/file", requireUser, requireMaster, async (c) => {
  const r = await c.env.DB.prepare("SELECT image_key FROM lab_images WHERE id = ?").bind(c.req.param("id")).first<{ image_key: string }>();
  const obj = r && (await c.env.BUCKET.get(r.image_key));
  if (!obj) return c.json({ error: "Not found." }, 404);
  return new Response(obj.body, {
    headers: { "content-type": obj.httpMetadata?.contentType ?? "image/jpeg", "cache-control": "private, max-age=86400" },
  });
});

app.put("/lab/images/:id", requireUser, requireMaster, async (c) => {
  const { annotations } = await readJson<{ annotations?: { label: string; x: number; y: number; w: number; h: number }[] }>(c);
  if (!Array.isArray(annotations)) return c.json({ error: "annotations must be a list." }, 400);
  const clean = cleanBoxes(annotations);
  await c.env.DB.prepare("UPDATE lab_images SET annotations = ?, status = 'labeled', updated_at = datetime('now') WHERE id = ?")
    .bind(JSON.stringify(clean), c.req.param("id")).run();
  return c.json({ ok: true, annotations: clean });
});

app.delete("/lab/images/:id", requireUser, requireMaster, async (c) => {
  const r = await c.env.DB.prepare("SELECT image_key FROM lab_images WHERE id = ?").bind(c.req.param("id")).first<{ image_key: string }>();
  if (!r) return c.json({ error: "Not found." }, 404);
  await c.env.BUCKET.delete(r.image_key);
  // A photo from a violation is that violation's unmarked copy: once deleted here it is gone for training.
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE events SET clean_key = NULL WHERE clean_key = ?").bind(r.image_key),
    c.env.DB.prepare("DELETE FROM lab_images WHERE id = ?").bind(c.req.param("id")),
  ]);
  return c.json({ ok: true });
});

// ---------- organisation admin: user management ----------

const USER_FIELDS = "id, email, name, role, status, designation, employee_id, mobile, address, aadhaar_last4, created_at, last_login_at";

interface UserInput { name: string; email: string; role: "admin" | "user"; designation: string | null; employee_id: string | null;
  mobile: string | null; address: string | null; aadhaar_last4: string | null }

/** Validate the Add / Edit user form. Returns the clean values or an error message. */
function readUserForm(b: Record<string, unknown>): UserInput | string {
  const name = clean(b.name, 100);
  const email = (clean(b.email, 200) ?? "").toLowerCase();
  if (!name) return "Enter the full name.";
  if (!EMAIL_RE.test(email)) return "Enter a valid email address.";
  const role = b.role === "admin" ? "admin" : "user";
  const mobile = clean(b.mobile, 20);
  if (mobile && !/^\+?[0-9 ]{10,15}$/.test(mobile)) return "Enter a valid mobile number (10 digits, optional +91).";
  // Aadhaar: only the last 4 digits are accepted and stored (data minimisation).
  // If a full 12-digit number is typed, only its last 4 digits are kept; the full number is never saved.
  const digits = typeof b.aadhaar_last4 === "string" ? b.aadhaar_last4.replace(/[\s-]/g, "") : "";
  if (digits && !/^([0-9]{4}|[0-9]{12})$/.test(digits)) return "Aadhaar: enter the last 4 digits.";
  const aadhaar = digits ? digits.slice(-4) : null;
  return { name, email, role, designation: clean(b.designation, 100), employee_id: clean(b.employee_id, 50), mobile,
    address: clean(b.address, 300), aadhaar_last4: aadhaar };
}

app.get("/org/users", requireUser, requireAdmin, async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT ${USER_FIELDS},
      (SELECT COUNT(*) FROM user_sessions s WHERE s.user_id = users.id AND s.expires_at > datetime('now')) AS devices
      FROM users WHERE org_id = ? ORDER BY name COLLATE NOCASE`)
    .bind(c.get("user").org_id).all();
  return c.json({ users: results, mail: await mailStatus(c.env) });
});

app.post("/org/users", requireUser, requireAdmin, async (c) => {
  const f = readUserForm(await readJson(c));
  if (typeof f === "string") return c.json({ error: f }, 400);
  if (f.email === masterEmail(c.env) || (await c.env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(f.email).first())) {
    return c.json({ error: "A SafetyNet account already uses this email." }, 409);
  }
  const me = c.get("user");
  if (!(await allowed(c.env.WRITE_LIMITER, `invite:${me.org_id}`))) return c.json({ error: BUSY }, 429);
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO users (id, org_id, email, name, role, status, designation, employee_id, mobile, address, aadhaar_last4)
     VALUES (?, ?, ?, ?, ?, 'invited', ?, ?, ?, ?, ?)`,
  ).bind(id, me.org_id, f.email, f.name, f.role, f.designation, f.employee_id, f.mobile, f.address, f.aadhaar_last4).run();
  const invite = await sendInvite(c, { id, email: f.email, name: f.name }, me.org_name ?? "Your organisation");
  const user = await c.env.DB.prepare(`SELECT ${USER_FIELDS} FROM users WHERE id = ?`).bind(id).first();
  return c.json({ user, invite }, 201);
});

/** SQL: true unless this row is the organisation's last administrator who can sign in. Invited administrators do not count.
 *  It is part of the UPDATE itself, so two administrators removing each other at the same moment cannot both succeed. */
const NOT_LAST_ADMIN = `(role <> 'admin' OR status <> 'active' OR EXISTS (
  SELECT 1 FROM users o WHERE o.org_id = users.org_id AND o.id <> users.id AND o.role = 'admin' AND o.status = 'active'))`;
const LAST_ADMIN = "Every organisation needs at least one active administrator. Make someone else administrator first, and let them sign in once.";

app.put("/org/users/:id", requireUser, requireAdmin, async (c) => {
  const me = c.get("user");
  const id = c.req.param("id");
  const cur = await c.env.DB.prepare("SELECT role, email, status FROM users WHERE id = ? AND org_id = ?").bind(id, me.org_id)
    .first<{ role: string; email: string; status: string }>();
  if (!cur) return c.json({ error: "User not found." }, 404);
  const f = readUserForm(await readJson(c));
  if (typeof f === "string") return c.json({ error: f }, 400);
  // The sign-in email is fixed: with a new address, an administrator could reset the password and enter as that person.
  if (f.email !== cur.email) return c.json({ error: "The sign-in email cannot be changed. Delete this user and add them again." }, 400);
  const done = await c.env.DB.prepare(
    `UPDATE users SET name = ?, role = ?, designation = ?, employee_id = ?, mobile = ?, address = ?, aadhaar_last4 = ?
     WHERE id = ? AND org_id = ? AND (? = 'admin' OR ${NOT_LAST_ADMIN})`,
  ).bind(f.name, f.role, f.designation, f.employee_id, f.mobile, f.address, f.aadhaar_last4, id, me.org_id, f.role).run();
  if (!done.meta.changes) return c.json({ error: LAST_ADMIN }, 400);
  return c.json({ user: await c.env.DB.prepare(`SELECT ${USER_FIELDS} FROM users WHERE id = ?`).bind(id).first() });
});

app.delete("/org/users/:id", requireUser, requireAdmin, async (c) => {
  const me = c.get("user");
  const id = c.req.param("id");
  if (id === me.id) return c.json({ error: "You cannot delete your own account." }, 400);
  const cur = await c.env.DB.prepare("SELECT role FROM users WHERE id = ? AND org_id = ?").bind(id, me.org_id).first<{ role: string }>();
  if (!cur) return c.json({ error: "User not found." }, 404);
  // Violations stay in the log for audit, so the account is closed rather than erased.
  const done = await c.env.DB.prepare(
    `UPDATE users SET org_id = NULL, status = 'invited', password_hash = NULL, session_version = session_version + 1, email = 'deleted-' || id || '@deleted.invalid',
     mobile = NULL, address = NULL, aadhaar_last4 = NULL WHERE id = ? AND org_id = ? AND ${NOT_LAST_ADMIN}`,
  ).bind(id, me.org_id).run();
  if (!done.meta.changes) return c.json({ error: LAST_ADMIN }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM password_tokens WHERE user_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM user_sessions WHERE user_id = ?").bind(id),
  ]);
  return c.json({ ok: true });
});

/** Sign a user out of every browser and device. Their password still works, so they can sign in again. */
app.post("/org/users/:id/signout", requireUser, requireAdmin, async (c) => {
  const me = c.get("user");
  const id = c.req.param("id");
  if (id === me.id) return c.json({ error: "Use Sign Out at the bottom of the menu to sign yourself out." }, 400);
  if (!(await c.env.DB.prepare("SELECT 1 FROM users WHERE id = ? AND org_id = ?").bind(id, me.org_id).first())) {
    return c.json({ error: "User not found." }, 404);
  }
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET session_version = session_version + 1 WHERE id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM user_sessions WHERE user_id = ?").bind(id),
  ]);
  return c.json({ ok: true });
});

/** Send a fresh "set your password" email (e.g. the first one expired). */
app.post("/org/users/:id/invite", requireUser, requireAdmin, async (c) => {
  const me = c.get("user");
  const u = await c.env.DB.prepare("SELECT id, email, name, status FROM users WHERE id = ? AND org_id = ?").bind(c.req.param("id"), me.org_id)
    .first<{ id: string; email: string; name: string; status: string }>();
  if (!u) return c.json({ error: "User not found." }, 404);
  // An administrator must never receive a link that sets an active user's password; active users use Forgot password.
  if (u.status !== "invited") return c.json({ error: "This user has already set a password. They can use Forgot password." }, 400);
  if ((await recentLinks(c.env, u.id, "invite")) >= INVITES_PER_HOUR) {
    return c.json({ error: "This user was sent several links in the last hour. Try again later." }, 429);
  }
  return c.json({ invite: await sendInvite(c, u, me.org_name ?? "Your organisation") });
});

// ---------- organisation admin: configuration (departments and cameras) ----------

const MAC_RE = /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/;

app.get("/org/config", requireUser, requireAdmin, async (c) => {
  const org = c.get("user").org_id;
  const deps = await c.env.DB.prepare("SELECT id, name, created_at FROM departments WHERE org_id = ? ORDER BY sort_order, name COLLATE NOCASE").bind(org).all();
  const cams = await c.env.DB.prepare(
    "SELECT id, department_id, name, location, mac_address, stream_url, created_at FROM cameras WHERE org_id = ? ORDER BY sort_order, created_at",
  ).bind(org).all();
  const org2 = await c.env.DB.prepare("SELECT email_alerts FROM organizations WHERE id = ?").bind(org).first<{ email_alerts: number }>();
  return c.json({ departments: deps.results, cameras: cams.results, email_alerts: !!org2?.email_alerts });
});

/** Email Alerts switch for the organisation (off by default). */
app.put("/org/alerts", requireUser, requireAdmin, async (c) => {
  const on = !!(await readJson<{ email?: boolean }>(c)).email;
  await c.env.DB.prepare("UPDATE organizations SET email_alerts = ? WHERE id = ?").bind(on ? 1 : 0, c.get("user").org_id).run();
  return c.json({ email_alerts: on });
});

/** Departments and cameras for the menu tree (every member of the organisation). */
app.get("/org/structure", requireUser, async (c) => {
  const org = c.get("user").org_id;
  if (!org) return c.json({ departments: [], cameras: [] });
  const deps = await c.env.DB.prepare("SELECT id, name FROM departments WHERE org_id = ? ORDER BY sort_order, name COLLATE NOCASE").bind(org).all();
  const cams = await c.env.DB.prepare("SELECT id, department_id, name, location FROM cameras WHERE org_id = ? ORDER BY sort_order, created_at").bind(org).all();
  return c.json({ departments: deps.results, cameras: cams.results });
});

app.post("/org/departments", requireUser, requireAdmin, async (c) => {
  const name = clean((await readJson<{ name?: string }>(c)).name, 80);
  if (!name) return c.json({ error: "Enter a department name." }, 400);
  const org = c.get("user").org_id;
  if (await c.env.DB.prepare("SELECT 1 FROM departments WHERE org_id = ? AND name = ? COLLATE NOCASE").bind(org, name).first()) {
    return c.json({ error: "A department with this name already exists." }, 409);
  }
  const id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO departments (id, org_id, name, sort_order) VALUES (?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM departments WHERE org_id = ?))").bind(id, org, name, org).run();
  return c.json({ department: { id, name } }, 201);
});

app.put("/org/departments/:id", requireUser, requireAdmin, async (c) => {
  const name = clean((await readJson<{ name?: string }>(c)).name, 80);
  if (!name) return c.json({ error: "Enter a department name." }, 400);
  const r = await c.env.DB.prepare("UPDATE departments SET name = ? WHERE id = ? AND org_id = ?").bind(name, c.req.param("id"), c.get("user").org_id).run();
  if (!r.meta.changes) return c.json({ error: "Department not found." }, 404);
  return c.json({ ok: true });
});

app.delete("/org/departments/:id", requireUser, requireAdmin, async (c) => {
  const org = c.get("user").org_id;
  const id = c.req.param("id");
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM cameras WHERE department_id = ? AND org_id = ?").bind(id, org),
    c.env.DB.prepare("DELETE FROM departments WHERE id = ? AND org_id = ?").bind(id, org),
  ]);
  return c.json({ ok: true });
});

function readCamera(b: Record<string, unknown>) {
  const name = clean(b.name, 60);
  if (!name) return "Enter a camera name, for example Cam 1.";
  const mac = clean(b.mac_address, 17);
  if (mac && !MAC_RE.test(mac)) return "MAC address must look like 00:1A:2B:3C:4D:5E.";
  const url = clean(b.stream_url, 500);
  if (url && !/^(https?|rtsp|rtsps):\/\//i.test(url)) return "Stream URL must start with http://, https:// or rtsp://.";
  return { name, location: clean(b.location, 80), mac_address: mac ? mac.toUpperCase().replace(/-/g, ":") : null, stream_url: url };
}

app.post("/org/departments/:id/cameras", requireUser, requireAdmin, async (c) => {
  const org = c.get("user").org_id;
  const dep = c.req.param("id");
  if (!(await c.env.DB.prepare("SELECT 1 FROM departments WHERE id = ? AND org_id = ?").bind(dep, org).first())) {
    return c.json({ error: "Department not found." }, 404);
  }
  const f = readCamera(await readJson(c));
  if (typeof f === "string") return c.json({ error: f }, 400);
  const id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO cameras (id, org_id, department_id, name, location, mac_address, stream_url, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM cameras WHERE department_id = ?))")
    .bind(id, org, dep, f.name, f.location, f.mac_address, f.stream_url, dep).run();
  return c.json({ camera: { id, department_id: dep, ...f } }, 201);
});

app.put("/org/cameras/:id", requireUser, requireAdmin, async (c) => {
  const f = readCamera(await readJson(c));
  if (typeof f === "string") return c.json({ error: f }, 400);
  const r = await c.env.DB.prepare("UPDATE cameras SET name = ?, location = ?, mac_address = ?, stream_url = ? WHERE id = ? AND org_id = ?")
    .bind(f.name, f.location, f.mac_address, f.stream_url, c.req.param("id"), c.get("user").org_id).run();
  if (!r.meta.changes) return c.json({ error: "Camera not found." }, 404);
  return c.json({ ok: true });
});

app.delete("/org/cameras/:id", requireUser, requireAdmin, async (c) => {
  await c.env.DB.prepare("DELETE FROM cameras WHERE id = ? AND org_id = ?").bind(c.req.param("id"), c.get("user").org_id).run();
  return c.json({ ok: true });
});

/** Save a new display order. Body: { departments: [ids] } or { cameras: [ids] } (all ids of one list, in order). */
app.put("/org/order", requireUser, requireAdmin, async (c) => {
  const b = await readJson<{ departments?: unknown; cameras?: unknown }>(c);
  const table = Array.isArray(b.departments) ? "departments" : Array.isArray(b.cameras) ? "cameras" : null;
  const ids = (table === "departments" ? b.departments : b.cameras) as unknown[];
  if (!table || ids.length > 500 || !ids.every((x) => typeof x === "string")) return c.json({ error: "Invalid order." }, 400);
  const org = c.get("user").org_id;
  if (ids.length) {
    await c.env.DB.batch(ids.map((id, i) =>
      c.env.DB.prepare(`UPDATE ${table} SET sort_order = ? WHERE id = ? AND org_id = ?`).bind(i + 1, id as string, org)));
  }
  return c.json({ ok: true });
});

// ---------- organisation admin: organisation name and logo ----------

const logoKey = (org: string) => `org-logos/${org}`;

app.put("/org/profile", requireUser, requireAdmin, async (c) => {
  const name = clean((await readJson<{ name?: string }>(c)).name, 120);
  if (!name) return c.json({ error: "Enter the organisation name." }, 400);
  await c.env.DB.prepare("UPDATE organizations SET name = ? WHERE id = ?").bind(name, c.get("user").org_id).run();
  return c.json({ ok: true, name });
});

app.put("/org/logo", requireUser, requireAdmin, async (c) => {
  const body = await c.req.arrayBuffer();
  const type = imageType(new Uint8Array(body));
  if (!type) return c.json({ error: "Upload a PNG, JPG or WebP image." }, 400);
  if (!body.byteLength || body.byteLength > 1024 * 1024) return c.json({ error: "The logo must be smaller than 1 MB." }, 400);
  const org = c.get("user").org_id as string;
  await c.env.BUCKET.put(logoKey(org), body, { httpMetadata: { contentType: type } });
  const v = Date.now().toString(36);
  await c.env.DB.prepare("UPDATE organizations SET logo_version = ? WHERE id = ?").bind(v, org).run();
  return c.json({ ok: true, org_logo: v });
});

app.delete("/org/logo", requireUser, requireAdmin, async (c) => {
  const org = c.get("user").org_id as string;
  await c.env.BUCKET.delete(logoKey(org));
  await c.env.DB.prepare("UPDATE organizations SET logo_version = NULL WHERE id = ?").bind(org).run();
  return c.json({ ok: true });
});

/** The signed-in member's organisation logo. */
app.get("/org/logo", requireUser, async (c) => {
  const org = c.get("user").org_id;
  const obj = org ? await c.env.BUCKET.get(logoKey(org)) : null;
  if (!obj) return c.json({ error: "No logo." }, 404);
  return new Response(obj.body, { headers: {
    "content-type": obj.httpMetadata?.contentType ?? "image/png",
    "cache-control": "private, max-age=31536000, immutable",
  } });
});

// ---------- Master Administrator: organisations and email ----------

app.get("/master/orgs", requireUser, requireMaster, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT o.id, o.name, o.created_at, o.training_opt_out,
            (SELECT COUNT(*) FROM users u WHERE u.org_id = o.id) AS users,
            (SELECT COUNT(*) FROM cameras k WHERE k.org_id = o.id) AS cameras,
            (SELECT group_concat(u.email, ', ') FROM users u WHERE u.org_id = o.id AND u.role = 'admin') AS admins
     FROM organizations o ORDER BY o.created_at DESC`,
  ).all();
  return c.json({ orgs: results, mail: await mailStatus(c.env) });
});

/** Create an organisation and its first administrator, with the email and password the master chose. */
app.post("/master/orgs", requireUser, requireMaster, async (c) => {
  const b = await readJson<Record<string, unknown>>(c);
  const orgName = clean(b.org_name, 120);
  const name = clean(b.admin_name, 100);
  const email = (clean(b.admin_email, 200) ?? "").toLowerCase();
  if (!orgName) return c.json({ error: "Enter the organisation name." }, 400);
  if (!name) return c.json({ error: "Enter the administrator's name." }, 400);
  if (!EMAIL_RE.test(email)) return c.json({ error: "Enter a valid administrator email." }, 400);
  const problem = passwordProblem(b.admin_password);
  if (problem) return c.json({ error: `Password: ${problem}` }, 400);
  if (email === masterEmail(c.env) || (await c.env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first())) {
    return c.json({ error: "A SafetyNet account already uses this email." }, 409);
  }
  const orgId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO organizations (id, name) VALUES (?, ?)").bind(orgId, orgName),
    c.env.DB.prepare("INSERT INTO users (id, org_id, email, name, role, status, password_hash) VALUES (?, ?, ?, ?, 'admin', 'active', ?)")
      .bind(userId, orgId, email, name, await hashPassword(String(b.admin_password))),
  ]);
  return c.json({ org: { id: orgId, name: orgName } }, 201);
});

/** Record (or withdraw) an organisation's written request not to use its snapshots for training. */
app.put("/master/orgs/:id/training", requireUser, requireMaster, async (c) => {
  const { opt_out } = await readJson<{ opt_out?: unknown }>(c);
  if (typeof opt_out !== "boolean") return c.json({ error: "opt_out must be true or false." }, 400);
  const r = await c.env.DB.prepare("UPDATE organizations SET training_opt_out = ? WHERE id = ?").bind(opt_out ? 1 : 0, c.req.param("id")).run();
  if (!r.meta.changes) return c.json({ error: "Organisation not found." }, 404);
  return c.json({ ok: true, training_opt_out: opt_out ? 1 : 0 });
});

// ---------- Master Administrator: training data from every organisation ----------

/** Snapshots that may be used for training: an unmarked copy exists and the organisation has not opted out. */
const TRAINABLE = "e.clean_key IS NOT NULL AND o.id IS NOT NULL AND o.training_opt_out = 0";

function trainingFilter(org: unknown, pending: boolean) {
  const where = [TRAINABLE];
  const args: unknown[] = [];
  if (typeof org === "string" && org) { where.push("e.org_id = ?"); args.push(org); }
  if (pending) where.push("e.sent_to_training = 0");
  return { w: where.join(" AND "), args };
}

/** Unmarked violation photos from all organisations, newest first, for building the next training set. */
app.get("/master/training", requireUser, requireMaster, async (c) => {
  const { limit, offset } = paging(c, 24, 100);
  const { w, args } = trainingFilter(c.req.query("org"), c.req.query("pending") === "1");
  const [{ results }, total, orgs, unusable] = await Promise.all([
    c.env.DB.prepare(
      `SELECT e.id, e.missing_ppe, e.people_total, e.people_red, e.sent_to_training, e.created_at,
              o.name AS org_name, k.name AS camera_name, k.location AS camera_location, d.name AS department_name
       FROM events e LEFT JOIN organizations o ON o.id = e.org_id
       LEFT JOIN cameras k ON k.id = e.camera_id LEFT JOIN departments d ON d.id = e.department_id
       WHERE ${w} ORDER BY e.created_at DESC LIMIT ? OFFSET ?`,
    ).bind(...args, limit, offset).all(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM events e LEFT JOIN organizations o ON o.id = e.org_id WHERE ${w}`).bind(...args).first<{ n: number }>(),
    c.env.DB.prepare("SELECT id, name FROM organizations WHERE training_opt_out = 0 ORDER BY name COLLATE NOCASE").all(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM events e LEFT JOIN organizations o ON o.id = e.org_id WHERE e.image_key IS NOT NULL AND NOT (${TRAINABLE})`)
      .first<{ n: number }>(),
  ]);
  return c.json({
    total: total?.n ?? 0,
    unusable: unusable?.n ?? 0,
    orgs: orgs.results,
    items: results.map((r: Record<string, unknown>) => ({
      ...r, missing_ppe: JSON.parse(String(r.missing_ppe)), image_url: `/api/master/training/${r.id}/image`,
    })),
  });
});

app.get("/master/training/:id/image", requireUser, requireMaster, async (c) => {
  const r = await c.env.DB.prepare(`SELECT e.clean_key FROM events e LEFT JOIN organizations o ON o.id = e.org_id WHERE e.id = ? AND ${TRAINABLE}`)
    .bind(c.req.param("id")).first<{ clean_key: string }>();
  const obj = r && (await c.env.BUCKET.get(r.clean_key));
  if (!obj) return c.json({ error: "Not found." }, 404);
  return new Response(obj.body, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=3600" } });
});

/** Put snapshots into the Training Lab with the model's suggested boxes, for the Master Administrator to check.
 *  Body: { ids: [...] } for chosen ones, or { all: true, org?: id } for everything not yet in the Lab. */
app.post("/master/training/to-lab", requireUser, requireMaster, async (c) => {
  const b = await readJson<{ ids?: unknown; all?: unknown; org?: unknown }>(c);
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string") : [];
  if (b.all !== true && (!ids.length || ids.length > 100)) return c.json({ error: "Choose 1 to 100 snapshots." }, 400);
  const { w, args } = trainingFilter(b.all === true ? b.org : null, true);
  const pick = b.all === true ? w : `${w} AND e.id IN (SELECT value FROM json_each(?))`;
  if (b.all !== true) args.push(JSON.stringify(ids));
  // Both statements run in one transaction, so a snapshot can never be added twice.
  const [added] = await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO lab_images (id, image_key, width, height, source, event_id, annotations, created_by)
       SELECT lower(hex(randomblob(16))), e.clean_key, e.clean_width, e.clean_height, 'event', e.id, COALESCE(e.suggested, '[]'), NULL
       FROM events e LEFT JOIN organizations o ON o.id = e.org_id WHERE ${pick}`,
    ).bind(...args),
    c.env.DB.prepare("UPDATE events SET sent_to_training = 1 WHERE sent_to_training = 0 AND id IN (SELECT event_id FROM lab_images WHERE event_id IS NOT NULL)"),
  ]);
  return c.json({ added: added.meta.changes });
});

// ---------- Google Colab access (read only, with a short-lived code) ----------

const COLAB_KEY = "colab_access";
const COLAB_HOURS = 2;

/** A new code for the training notebook. It replaces the earlier one; only its hash is stored. */
app.post("/master/colab-code", requireUser, requireMaster, async (c) => {
  const { token, hash } = await newToken();
  const expires = Math.floor(Date.now() / 1000) + COLAB_HOURS * 3600;
  await setSetting(c.env.DB, COLAB_KEY, JSON.stringify({ hash, expires }));
  return c.json({ code: token, expires, hours: COLAB_HOURS }, 201);
});

app.delete("/master/colab-code", requireUser, requireMaster, async (c) => {
  await setSetting(c.env.DB, COLAB_KEY, null);
  return c.json({ ok: true });
});

/** The notebook's requests. The code opens these read-only routes and nothing else. */
async function requireColab(c: Context<AppEnv>, next: Next) {
  const code = (c.req.header("authorization") ?? "").match(/^Bearer ([\w-]{20,100})$/)?.[1];
  const saved = code ? await getSetting(c.env.DB, COLAB_KEY) : null;
  const v = saved ? (JSON.parse(saved) as { hash: string; expires: number }) : null;
  if (!code || !v || v.expires <= Date.now() / 1000 || !sameText(await tokenHash(code), v.hash)) {
    if (!(await allowed(c.env.AUTH_LIMITER, `colab:${clientIp(c)}`))) return c.json({ error: BUSY }, 429);
    return c.json({ error: "This access code is wrong or has expired. Create a new one in Training Lab." }, 401);
  }
  await next();
}

const EXPORTABLE = `FROM lab_images l LEFT JOIN events e ON e.id = l.event_id LEFT JOIN organizations o ON o.id = e.org_id
  WHERE l.status = 'labeled' AND COALESCE(o.training_opt_out, 0) = 0`;

/** Checked photos and their boxes, 500 at a time. No organisation, camera or worker names are sent. */
app.get("/colab/images", requireColab, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT l.id, l.width, l.height, l.annotations, COALESCE(e.camera_id, e.org_id) AS place, substr(e.created_at, 1, 10) AS day
     ${EXPORTABLE} AND l.id > ? ORDER BY l.id LIMIT 500`,
  ).bind(c.req.query("after") ?? "").all<{ id: string; width: number; height: number; annotations: string; place: string | null; day: string | null }>();
  return c.json({
    images: await Promise.all(results.map(async (r) => ({
      id: r.id, width: r.width, height: r.height, annotations: JSON.parse(r.annotations),
      // Photos of one camera on one day look alike, so the notebook keeps them on the same side of the train / test split.
      group: r.place ? (await tokenHash(`${r.place}|${r.day}`)).slice(0, 16) : r.id,
    }))),
    next: results.length === 500 ? results[499].id : null,
  });
});

app.get("/colab/images/:id/file", requireColab, async (c) => {
  const r = await c.env.DB.prepare(`SELECT l.image_key ${EXPORTABLE} AND l.id = ?`).bind(c.req.param("id")).first<{ image_key: string }>();
  const obj = r && (await c.env.BUCKET.get(r.image_key));
  if (!obj) return c.json({ error: "Not found." }, 404);
  return new Response(obj.body, { headers: { "content-type": obj.httpMetadata?.contentType ?? "image/jpeg" } });
});

/** The model in use now, so the notebook can score old and new on the same photos. */
app.get("/colab/model", requireColab, async (c) => {
  const r = await c.env.DB.prepare("SELECT * FROM models WHERE active = 1 AND status = 'ready' LIMIT 1").first<ModelRow>();
  return c.json({ model: r ? { id: r.id, name: r.name, classes: (JSON.parse(r.config) as { classes: string[] }).classes } : null });
});

app.get("/colab/model/file", requireColab, async (c) => {
  const r = await c.env.DB.prepare("SELECT id FROM models WHERE active = 1 AND status = 'ready' LIMIT 1").first<{ id: string }>();
  const obj = r && (await c.env.BUCKET.get(`models/${r.id}/model.onnx`));
  if (!obj) return c.json({ error: "Not found." }, 404);
  return new Response(obj.body, { headers: { "content-type": "application/octet-stream", "content-length": String(obj.size) } });
});

app.get("/master/gmail/start", requireUser, requireMaster, async (c) => {
  if (!c.env.GMAIL_CLIENT_SECRET) return c.text("GMAIL_CLIENT_SECRET is not set in Cloudflare yet.", 400);
  const state = await sign({ p: "gmail", sub: MASTER_ID, exp: Math.floor(Date.now() / 1000) + 600 }, secret(c.env), "HS256");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID, redirect_uri: `${origin(c)}/api/master/gmail/callback`, response_type: "code",
    scope: GMAIL_SCOPES, access_type: "offline", prompt: "consent", state,
  }).toString();
  return c.redirect(url.toString());
});

// No session check here: Google's redirect can arrive without the session cookie (browser privacy rules).
// The signed, 10-minute "state" proves the Master Administrator started this connection.
app.get("/master/gmail/callback", async (c) => {
  const back = (q: string) => c.redirect(`/app/organisations?${q}`);
  try {
    const p = await verify(c.req.query("state") ?? "", secret(c.env), "HS256");
    if (p.p !== "gmail" || p.sub !== MASTER_ID) throw new Error("bad state");
  } catch {
    return back("gmail=error&reason=" + encodeURIComponent("The request expired. Try again."));
  }
  if (c.req.query("error")) return back("gmail=error&reason=" + encodeURIComponent(c.req.query("error")!));
  try {
    const sender = await connectGmail(c.env, c.req.query("code") ?? "", `${origin(c)}/api/master/gmail/callback`);
    return back("gmail=connected&sender=" + encodeURIComponent(sender));
  } catch (e) {
    return back("gmail=error&reason=" + encodeURIComponent((e as Error).message));
  }
});

app.post("/master/gmail/test", requireUser, requireMaster, async (c) => {
  const mail = linkEmail({
    heading: "Email sending works",
    intro: "This is a test from SafetyNet. Welcome and password-reset emails will be sent from this address.",
    button: "Open SafetyNet", link: origin(c), note: "No action is needed.",
  });
  try {
    await sendMail(c.env, masterEmail(c.env), "SafetyNet test email", mail.text, mail.html);
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});

app.post("/master/gmail/disconnect", requireUser, requireMaster, async (c) => {
  await setSetting(c.env.DB, "gmail_refresh_token", null);
  await setSetting(c.env.DB, "gmail_sender", null);
  return c.json({ ok: true });
});

app.all("*", (c) => c.json({ error: "Unknown API route." }, 404));

export default app;
