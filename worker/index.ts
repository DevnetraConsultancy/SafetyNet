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
const PPE_IDS = ["helmet", "vest", "shoes", "phone"];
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
  // Admins come from ADMIN_EMAILS. Only when that list is empty does the first person to sign in become admin,
  // so a fresh install is never locked out.
  const admins = adminList(env);
  const count = admins.length ? null : await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
  const role: Role = admins.includes(email) || (count !== null && (count?.n ?? 0) === 0) ? "admin" : "user";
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

/** The signed-in user, or null when there is no valid session. */
async function sessionUser(c: Context<AppEnv>): Promise<SessionUser | null> {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  try {
    const payload = await verify(token, secret(c.env), "HS256");
    return await c.env.DB.prepare("SELECT id, email, name, picture, role FROM users WHERE id = ?")
      .bind(String(payload.sub)).first<SessionUser>();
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

// 200 with user: null when signed out, so visitors don't see a failed request in the browser console.
app.get("/me", async (c) => c.json({ user: await sessionUser(c) }));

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

/** Admin: copy a violation snapshot into the Training Lab so hard cases feed the next training round. */
app.post("/events/:id/to-lab", requireUser, requireAdmin, async (c) => {
  const id = c.req.param("id");
  const ev = await c.env.DB.prepare("SELECT image_key, sent_to_training FROM events WHERE id = ?")
    .bind(id).first<{ image_key: string | null; sent_to_training: number }>();
  if (!ev?.image_key) return c.json({ error: "This event has no snapshot." }, 404);
  if (ev.sent_to_training) return c.json({ ok: true, already: true });
  const { width, height } = await c.req.json<{ width?: number; height?: number }>().catch(() => ({} as { width?: number; height?: number }));
  if (!width || !height) return c.json({ error: "Image size is required." }, 400);
  const obj = await c.env.BUCKET.get(ev.image_key);
  if (!obj) return c.json({ error: "Snapshot file is missing." }, 404);
  const labId = crypto.randomUUID();
  const key = `lab/${labId}.jpg`;
  await c.env.BUCKET.put(key, obj.body, { httpMetadata: { contentType: "image/jpeg" } });
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO lab_images (id, image_key, width, height, source, event_id, created_by) VALUES (?, ?, ?, ?, 'event', ?, ?)")
      .bind(labId, key, Math.round(width), Math.round(height), id, c.get("user").id),
    c.env.DB.prepare("UPDATE events SET sent_to_training = 1 WHERE id = ?").bind(id),
  ]);
  return c.json({ ok: true, labImageId: labId });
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

app.get("/models", requireUser, requireAdmin, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM models ORDER BY created_at DESC").all<ModelRow>();
  return c.json({ models: results.map(modelOut) });
});

/** Start a model upload. The browser then sends model.onnx in parts (R2 multipart upload). */
app.post("/models", requireUser, requireAdmin, async (c) => {
  const body = await c.req.json<{ name?: string; config?: Record<string, unknown>; size?: number }>();
  const cfg = body.config;
  if (!cfg || !Array.isArray(cfg.classes) || !Number.isInteger(cfg.inputSize)) {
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
    typeof m.map50 === "number" ? m.map50 : null, Number(body.size) || null, c.get("user").id).run();
  return c.json({ id, uploadId: upload.uploadId, partSize: 8 * 1024 * 1024 }, 201);
});

app.put("/models/:id/parts/:n", requireUser, requireAdmin, async (c) => {
  const uploadId = c.req.query("uploadId");
  const n = Number(c.req.param("n"));
  if (!uploadId || !Number.isInteger(n) || n < 1 || n > 10000) return c.json({ error: "Bad part request." }, 400);
  const len = Number(c.req.header("content-length"));
  if (!len || len > PART_SIZE_MAX) return c.json({ error: "Each part must be under 95 MB." }, 413);
  const upload = c.env.BUCKET.resumeMultipartUpload(`models/${c.req.param("id")}/model.onnx`, uploadId);
  const part = await upload.uploadPart(n, c.req.raw.body!);
  return c.json(part);
});

app.post("/models/:id/complete", requireUser, requireAdmin, async (c) => {
  const { uploadId, parts } = await c.req.json<{ uploadId: string; parts: R2UploadedPart[] }>();
  const id = c.req.param("id");
  const upload = c.env.BUCKET.resumeMultipartUpload(`models/${id}/model.onnx`, uploadId);
  const obj = await upload.complete(parts);
  await c.env.DB.prepare("UPDATE models SET status = 'ready', size_bytes = ? WHERE id = ?").bind(obj.size, id).run();
  return c.json({ ok: true });
});

/** Activate a model. A model is only switched on if it scores at least as well as the one in use,
 *  unless the administrator confirms {"force": true} (scores from different test sets are not strictly comparable). */
app.post("/models/:id/activate", requireUser, requireAdmin, async (c) => {
  const id = c.req.param("id");
  const next = await c.env.DB.prepare("SELECT * FROM models WHERE id = ?").bind(id).first<ModelRow>();
  if (!next || next.status !== "ready") return c.json({ error: "Model not found or upload not finished." }, 404);
  const cur = await c.env.DB.prepare("SELECT * FROM models WHERE active = 1 LIMIT 1").first<ModelRow>();
  const body = await c.req.json<{ force?: boolean }>().catch(() => ({} as { force?: boolean }));
  if (!body.force && cur && cur.id !== id && cur.map50_95 != null && (next.map50_95 == null || next.map50_95 < cur.map50_95)) {
    return c.json({ error: `Not activated: mAP ${pct(next.map50_95)} is lower than the active model (${pct(cur.map50_95)}).` }, 409);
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

app.delete("/models/:id", requireUser, requireAdmin, async (c) => {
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

interface LabRow { id: string; image_key: string; width: number; height: number; source: string; event_id: string | null;
  annotations: string; status: string; created_at: string; updated_at: string | null }

function labOut(r: LabRow) {
  return { ...r, annotations: JSON.parse(r.annotations), url: `/api/lab/images/${r.id}/file` };
}

app.get("/lab/images", requireUser, requireAdmin, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM lab_images ORDER BY created_at DESC LIMIT 1000").all<LabRow>();
  return c.json({ images: results.map(labOut), classes: LAB_CLASSES });
});

app.post("/lab/images", requireUser, requireAdmin, async (c) => {
  const form = await c.req.formData();
  const file = form.get("image");
  const width = Number(form.get("width")), height = Number(form.get("height"));
  if (!file || typeof file === "string") return c.json({ error: "No image received." }, 400);
  const f = file as unknown as File;
  if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return c.json({ error: "Use JPG, PNG or WebP images." }, 415);
  if (f.size > 15 * 1024 * 1024) return c.json({ error: "Image is larger than 15 MB." }, 413);
  if (!width || !height) return c.json({ error: "Image size is required." }, 400);
  const id = crypto.randomUUID();
  const ext = f.type === "image/png" ? "png" : f.type === "image/webp" ? "webp" : "jpg";
  const key = `lab/${id}.${ext}`;
  await c.env.BUCKET.put(key, f.stream(), { httpMetadata: { contentType: f.type } });
  await c.env.DB.prepare("INSERT INTO lab_images (id, image_key, width, height, source, created_by) VALUES (?, ?, ?, ?, 'upload', ?)")
    .bind(id, key, Math.round(width), Math.round(height), c.get("user").id).run();
  const row = await c.env.DB.prepare("SELECT * FROM lab_images WHERE id = ?").bind(id).first<LabRow>();
  return c.json({ image: labOut(row!) }, 201);
});

app.get("/lab/images/:id/file", requireUser, requireAdmin, async (c) => {
  const r = await c.env.DB.prepare("SELECT image_key FROM lab_images WHERE id = ?").bind(c.req.param("id")).first<{ image_key: string }>();
  const obj = r && (await c.env.BUCKET.get(r.image_key));
  if (!obj) return c.json({ error: "Not found." }, 404);
  return new Response(obj.body, {
    headers: { "content-type": obj.httpMetadata?.contentType ?? "image/jpeg", "cache-control": "private, max-age=86400" },
  });
});

app.put("/lab/images/:id", requireUser, requireAdmin, async (c) => {
  const { annotations } = await c.req.json<{ annotations?: { label: string; x: number; y: number; w: number; h: number }[] }>();
  if (!Array.isArray(annotations)) return c.json({ error: "annotations must be a list." }, 400);
  const clean = annotations
    .filter((a) => LAB_CLASSES.includes(a.label) && [a.x, a.y, a.w, a.h].every(Number.isFinite) && a.w >= 1 && a.h >= 1)
    .map((a) => ({ label: a.label, x: +a.x.toFixed(1), y: +a.y.toFixed(1), w: +a.w.toFixed(1), h: +a.h.toFixed(1) }));
  await c.env.DB.prepare("UPDATE lab_images SET annotations = ?, status = 'labeled', updated_at = datetime('now') WHERE id = ?")
    .bind(JSON.stringify(clean), c.req.param("id")).run();
  return c.json({ ok: true, annotations: clean });
});

app.delete("/lab/images/:id", requireUser, requireAdmin, async (c) => {
  const r = await c.env.DB.prepare("SELECT image_key FROM lab_images WHERE id = ?").bind(c.req.param("id")).first<{ image_key: string }>();
  if (!r) return c.json({ error: "Not found." }, 404);
  await c.env.BUCKET.delete(r.image_key);
  await c.env.DB.prepare("DELETE FROM lab_images WHERE id = ?").bind(c.req.param("id")).run();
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
