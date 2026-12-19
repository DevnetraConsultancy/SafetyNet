// SafetyNet API (Cloudflare Worker). The website itself is served from ./dist as static assets.
import { Hono, type Context, type Next } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { sign, verify, verifyWithJwks } from "hono/jwt";

export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  SESSION_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  ADMIN_EMAILS: string;
  DEV_LOGIN: string;
}

type Role = "admin" | "user";
interface SessionUser { id: string; email: string; name: string; picture: string | null; role: Role }
type AppEnv = { Bindings: Env; Variables: { user: SessionUser } };

const COOKIE = "sn_session";
const SESSION_DAYS = 7;
const PPE_IDS = ["helmet", "vest", "shoes", "gloves", "goggles", "mask"];
const SOURCES = ["camera", "image", "video"];

const app = new Hono<AppEnv>().basePath("/api");

app.onError((err, c) => {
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

function adminList(env: Env): string[] {
  return (env.ADMIN_EMAILS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/** Create the user on first sign-in, refresh name/picture after that, and return the stored row. */
async function upsertUser(env: Env, email: string, name: string, picture: string | null): Promise<SessionUser> {
  email = email.toLowerCase();
  const existing = await env.DB.prepare("SELECT id, role FROM users WHERE email = ?").bind(email).first<{ id: string; role: Role }>();
  if (existing) {
    // An email listed in ADMIN_EMAILS is always admin; otherwise keep the stored role.
    const role: Role = adminList(env).includes(email) ? "admin" : existing.role;
    await env.DB.prepare("UPDATE users SET name = ?, picture = ?, role = ?, last_login_at = datetime('now') WHERE id = ?")
      .bind(name, picture, role, existing.id).run();
    return { id: existing.id, email, name, picture, role };
  }
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
  // The very first person to sign in becomes admin, so a fresh install is never locked out.
  const role: Role = adminList(env).includes(email) || (count?.n ?? 0) === 0 ? "admin" : "user";
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO users (id, email, name, picture, role, last_login_at) VALUES (?, ?, ?, ?, ?, datetime('now'))")
    .bind(id, email, name, picture, role).run();
  return { id, email, name, picture, role };
}

async function startSession(c: Context<AppEnv>, user: SessionUser) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const token = await sign({ sub: user.id, exp }, secret(c.env), "HS256");
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

async function requireUser(c: Context<AppEnv>, next: Next) {
  const token = getCookie(c, COOKIE);
  if (!token) return c.json({ error: "Please sign in." }, 401);
  try {
    const payload = await verify(token, secret(c.env), "HS256");
    const row = await c.env.DB.prepare("SELECT id, email, name, picture, role FROM users WHERE id = ?")
      .bind(String(payload.sub)).first<SessionUser>();
    if (!row) return c.json({ error: "Please sign in." }, 401);
    c.set("user", row);
  } catch {
    return c.json({ error: "Your session has ended. Please sign in again." }, 401);
  }
  await next();
}

async function requireAdmin(c: Context<AppEnv>, next: Next) {
  if (c.get("user").role !== "admin") return c.json({ error: "Only admins can do this." }, 403);
  await next();
}

// ---------- auth ----------

/** Tells the login page which sign-in buttons to show. */
app.get("/config", (c) =>
  c.json({ googleClientId: c.env.GOOGLE_CLIENT_ID || null, devLogin: c.env.DEV_LOGIN === "true" }),
);

/** Google sign-in: the browser sends the ID token from Google Identity Services; we check it against Google's keys. */
app.post("/auth/google", async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID) return c.json({ error: "Google sign-in is not set up yet." }, 400);
  const { credential } = await c.req.json<{ credential?: string }>();
  if (!credential) return c.json({ error: "Missing Google credential." }, 400);
  let payload: Record<string, unknown>;
  try {
    payload = (await verifyWithJwks(credential, {
      jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
      allowedAlgorithms: ["RS256"],
      verification: { iss: /^(https:\/\/)?accounts\.google\.com$/, aud: c.env.GOOGLE_CLIENT_ID },
    })) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Google could not confirm this sign-in. Try again." }, 401);
  }
  if (!payload.email || payload.email_verified !== true) {
    return c.json({ error: "This Google account has no verified email." }, 401);
  }
  const user = await upsertUser(c.env, String(payload.email), String(payload.name ?? payload.email), (payload.picture as string) ?? null);
  await startSession(c, user);
  return c.json({ user });
});

/** Local testing only (DEV_LOGIN=true): sign in without Google. */
app.post("/auth/dev", async (c) => {
  if (c.env.DEV_LOGIN !== "true") return c.json({ error: "Demo sign-in is turned off." }, 403);
  const { email, name } = await c.req.json<{ email?: string; name?: string }>();
  if (!email || !/^[^@\s]+@[^@\s]+$/.test(email)) return c.json({ error: "Enter a valid email." }, 400);
  const user = await upsertUser(c.env, email, name || email.split("@")[0], null);
  await startSession(c, user);
  return c.json({ user });
});

app.post("/auth/logout", (c) => {
  deleteCookie(c, COOKIE, { path: "/" });
  return c.json({ ok: true });
});

app.get("/me", requireUser, (c) => c.json({ user: c.get("user") }));

// ---------- events (red / non-compliant moments) ----------

app.post("/events", requireUser, async (c) => {
  const form = await c.req.formData();
  const meta = JSON.parse(String(form.get("meta") ?? "{}")) as {
    source?: string; required?: string[]; missing?: string[]; peopleTotal?: number; peopleRed?: number; detections?: unknown;
  };
  if (!meta.source || !SOURCES.includes(meta.source)) return c.json({ error: "Unknown source." }, 400);
  const required = (meta.required ?? []).filter((p) => PPE_IDS.includes(p));
  const missing = (meta.missing ?? []).filter((p) => PPE_IDS.includes(p));
  const id = crypto.randomUUID();
  let imageKey: string | null = null;

  const shot = form.get("screenshot");
  if (shot && typeof shot !== "string") {
    const file = shot as unknown as File;
    if (file.size > 5 * 1024 * 1024) return c.json({ error: "Screenshot is larger than 5 MB." }, 413);
    imageKey = `events/${new Date().toISOString().slice(0, 10)}/${id}.jpg`;
    await c.env.BUCKET.put(imageKey, file.stream(), { httpMetadata: { contentType: "image/jpeg" } });
  }

  await c.env.DB.prepare(
    `INSERT INTO events (id, user_id, source, required_ppe, missing_ppe, people_total, people_red, detections, image_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id, c.get("user").id, meta.source, JSON.stringify(required), JSON.stringify(missing),
    Math.max(0, Number(meta.peopleTotal) || 0), Math.max(0, Number(meta.peopleRed) || 0),
    JSON.stringify(meta.detections ?? []).slice(0, 50_000), imageKey,
  ).run();
  return c.json({ id }, 201);
});

app.get("/events", requireUser, async (c) => {
  const user = c.get("user");
  const limit = Math.min(Number(c.req.query("limit")) || 50, 200);
  const before = c.req.query("before");
  // Admins see everyone's events; users see only their own.
  const where: string[] = [];
  const args: unknown[] = [];
  if (user.role !== "admin") { where.push("e.user_id = ?"); args.push(user.id); }
  if (before) { where.push("e.created_at < ?"); args.push(before); }
  const sql = `SELECT e.id, e.source, e.required_ppe, e.missing_ppe, e.people_total, e.people_red, e.image_key,
                      e.reviewed, e.sent_to_training, e.created_at, u.name AS user_name, u.email AS user_email
               FROM events e JOIN users u ON u.id = e.user_id
               ${where.length ? "WHERE " + where.join(" AND ") : ""}
               ORDER BY e.created_at DESC LIMIT ?`;
  const { results } = await c.env.DB.prepare(sql).bind(...args, limit).all();
  return c.json({
    events: results.map((r: Record<string, unknown>) => ({
      ...r,
      required_ppe: JSON.parse(String(r.required_ppe)),
      missing_ppe: JSON.parse(String(r.missing_ppe)),
      image_url: r.image_key ? `/api/events/${r.id}/image` : null,
    })),
  });
});

app.get("/events/stats", requireUser, async (c) => {
  const user = c.get("user");
  const scope = user.role === "admin" ? "" : "WHERE user_id = ?";
  const args = user.role === "admin" ? [] : [user.id];
  const total = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM events ${scope}`).bind(...args).first<{ n: number }>();
  const today = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM events ${scope ? scope + " AND" : "WHERE"} created_at >= date('now')`,
  ).bind(...args).first<{ n: number }>();
  const { results } = await c.env.DB.prepare(`SELECT missing_ppe FROM events ${scope}`).bind(...args).all<{ missing_ppe: string }>();
  const byItem: Record<string, number> = {};
  for (const r of results) for (const p of JSON.parse(r.missing_ppe) as string[]) byItem[p] = (byItem[p] ?? 0) + 1;
  return c.json({ total: total?.n ?? 0, today: today?.n ?? 0, byItem });
});

app.get("/events/:id/image", requireUser, async (c) => {
  const user = c.get("user");
  const row = await c.env.DB.prepare("SELECT user_id, image_key FROM events WHERE id = ?")
    .bind(c.req.param("id")).first<{ user_id: string; image_key: string | null }>();
  if (!row?.image_key || (user.role !== "admin" && row.user_id !== user.id)) return c.json({ error: "Not found." }, 404);
  const obj = await c.env.BUCKET.get(row.image_key);
  if (!obj) return c.json({ error: "Not found." }, 404);
  return new Response(obj.body, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=3600" } });
});

app.patch("/events/:id", requireUser, requireAdmin, async (c) => {
  const body = await c.req.json<{ reviewed?: boolean; sentToTraining?: boolean }>();
  await c.env.DB.prepare(
    "UPDATE events SET reviewed = COALESCE(?, reviewed), sent_to_training = COALESCE(?, sent_to_training) WHERE id = ?",
  ).bind(
    body.reviewed === undefined ? null : Number(body.reviewed),
    body.sentToTraining === undefined ? null : Number(body.sentToTraining),
    c.req.param("id"),
  ).run();
  return c.json({ ok: true });
});

// ---------- admin: users and roles ----------

app.get("/admin/users", requireUser, requireAdmin, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.picture, u.role, u.created_at, u.last_login_at,
            (SELECT COUNT(*) FROM events e WHERE e.user_id = u.id) AS events
     FROM users u ORDER BY u.created_at ASC`,
  ).all();
  return c.json({ users: results });
});

app.patch("/admin/users/:id", requireUser, requireAdmin, async (c) => {
  const { role } = await c.req.json<{ role?: Role }>();
  if (role !== "admin" && role !== "user") return c.json({ error: "Role must be admin or user." }, 400);
  const id = c.req.param("id");
  if (id === c.get("user").id && role === "user") {
    const admins = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first<{ n: number }>();
    if ((admins?.n ?? 0) <= 1) return c.json({ error: "You are the only admin. Make someone else admin first." }, 400);
  }
  await c.env.DB.prepare("UPDATE users SET role = ? WHERE id = ?").bind(role, id).run();
  return c.json({ ok: true });
});

app.all("*", (c) => c.json({ error: "Unknown API route." }, 404));

export default app;
