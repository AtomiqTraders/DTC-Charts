// The DTC Charts API: one Hono app that runs on Cloudflare Workers (D1) and,
// for local development, on Node (SQLite through a D1-compatible shim).
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { authRoutes, sessionUser } from "./auth";
import { ensureSchema, LOCAL_USER } from "./db";
import { settings, type Env } from "./env";
import { lseRoutes } from "./lse";
import { marketRoutes } from "./market";
import { randomToken } from "./util";

type Vars = { Bindings: Env; Variables: { uid: string } };
export const app = new Hono<Vars>();

const bad = (c: Context, error: string, code = 400) => c.json({ error }, code as ContentfulStatusCode);

// ---------- request hardening ----------

// Per-instance limiter (Cloudflare's own rate limiting rules add a global layer).
const hits = new Map<string, { n: number; reset: number }>();
const RATE = { windowMs: 60_000, max: 600 };

app.use("*", async (c, next) => {
  const s = settings(c.env, c.req.url);
  const method = c.req.method;
  // Cross-site write guard: browsers send Origin on cross-origin writes; it must be ours.
  // Writes must be JSON, which forces a CORS preflight and blocks form-style CSRF.
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const origin = c.req.header("origin");
    const ok = !origin || origin === new URL(c.req.url).origin || origin === new URL(s.publicUrl).origin;
    if (!ok) return bad(c, "bad origin", 403);
    const type = c.req.header("content-type") ?? "";
    const path = new URL(c.req.url).pathname;
    if (method !== "DELETE" && path !== "/auth/logout" && !type.startsWith("application/json")) return bad(c, "json only", 415);
  }

  const ip = c.req.header("cf-connecting-ip") ?? "local";
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || h.reset < now) {
    hits.set(ip, { n: 1, reset: now + RATE.windowMs });
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  } else if (++h.n > RATE.max) return bad(c, "slow down", 429);

  await ensureSchema(c.env);

  // Everything under /api needs a signed-in member, except health and "who am I".
  const path = new URL(c.req.url).pathname;
  if (path.startsWith("/api/") && path !== "/api/health" && path !== "/api/me") {
    if (!s.authEnabled && !s.local) return bad(c, "Discord sign-in isn't configured on this server yet", 503);
    const uid = await sessionUser(c);
    if (!uid) return bad(c, "sign in required", 401);
    c.set("uid", uid);
  }

  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Frame-Options", "DENY");
  if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
});

app.onError((err, c) => {
  console.error(err);
  return bad(c, "server error", 500);
});

app.get("/api/health", (c) => c.json({ ok: true }));

authRoutes(app);
marketRoutes(app);
lseRoutes(app);

const userOf = (c: Context<Vars>) => c.get("uid") ?? LOCAL_USER;

async function body(c: Context): Promise<unknown> {
  const text = await c.req.text();
  if (text.length > 256 * 1024) throw Object.assign(new Error("too large"), { status: 413 });
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// ---------- per-user key/value (settings, drawings, alerts) ----------

const KEY_RE = /^[a-z0-9][a-z0-9:._-]{0,63}$/i;
const KV_MAX_VALUE = 200 * 1024;
const KV_MAX_KEYS = 2000;
const KV_MAX_TOTAL = 25 * 1024 * 1024;

app.get("/api/kv/:key", async (c) => {
  const key = c.req.param("key");
  if (!KEY_RE.test(key)) return bad(c, "bad key");
  const row = await c.env.DB.prepare("SELECT value FROM kv WHERE owner_id = ? AND key = ?").bind(userOf(c), key).first<{ value: string }>();
  if (!row) return bad(c, "not found", 404);
  return c.body(row.value, 200, { "Content-Type": "application/json" });
});

app.put("/api/kv/:key", async (c) => {
  const key = c.req.param("key");
  if (!KEY_RE.test(key)) return bad(c, "bad key");
  let parsed: unknown;
  try {
    parsed = await body(c);
  } catch {
    return bad(c, "value too large", 413);
  }
  const value = JSON.stringify(parsed ?? null);
  if (value.length > KV_MAX_VALUE) return bad(c, "value too large", 413);
  const owner = userOf(c);
  const db = c.env.DB;
  const stats = await db
    .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN key = ? THEN 0 ELSE LENGTH(value) END), 0) AS total, MAX(key = ?) AS has FROM kv WHERE owner_id = ?")
    .bind(key, key, owner)
    .first<{ n: number; total: number; has: number | null }>();
  if (!stats?.has && (stats?.n ?? 0) >= KV_MAX_KEYS) return bad(c, "too many keys", 409);
  // Total storage per user, so one account can't fill the database.
  if ((stats?.total ?? 0) + value.length > KV_MAX_TOTAL) return bad(c, "storage full", 413);
  await db
    .prepare(
      `INSERT INTO kv (owner_id, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(owner, key, value, Date.now())
    .run();
  return c.json({ ok: true });
});

// ---------- indicator scripts ----------

interface ScriptRow {
  id: string;
  owner_id: string;
  name: string;
  description: string;
  source: string;
  visibility: "private" | "public";
  forked_from: string | null;
  created_at: number;
  updated_at: number;
  author?: string;
}

const SCRIPT_LIMITS = { name: 60, description: 280, source: 64 * 1024, perUser: 500 };
const ID_RE = /^[a-z0-9-]{1,40}$/;

function validateScript(b: unknown): { ok: true; value: Pick<ScriptRow, "name" | "description" | "source" | "visibility"> } | { ok: false; error: string } {
  if (!b || typeof b !== "object") return { ok: false, error: "body must be an object" };
  const o = b as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim() : "";
  const description = typeof o.description === "string" ? o.description.trim() : "";
  const source = typeof o.source === "string" ? o.source : "";
  const visibility = o.visibility === "public" ? "public" : o.visibility === "private" ? "private" : null;
  if (!name || name.length > SCRIPT_LIMITS.name) return { ok: false, error: `name must be 1-${SCRIPT_LIMITS.name} characters` };
  if (description.length > SCRIPT_LIMITS.description) return { ok: false, error: `description is over ${SCRIPT_LIMITS.description} characters` };
  if (!source.trim() || source.length > SCRIPT_LIMITS.source) return { ok: false, error: "source must be 1 byte to 64 KB" };
  if (!visibility) return { ok: false, error: "visibility must be private or public" };
  return { ok: true, value: { name, description, source, visibility } };
}

/** The owner's user id (OWNER_DISCORD_ID), whose public scripts are featured as "By Grimm". */
const ownerUid = (c: Context<Vars>) => {
  const s = settings(c.env, c.req.url);
  return s.local ? LOCAL_USER : s.ownerDiscordId ? `d:${s.ownerDiscordId}` : "";
};

const publicView = (r: ScriptRow, me: string, owner = "") => ({
  official: !!owner && r.owner_id === owner,
  id: r.id,
  name: r.name,
  description: r.description,
  visibility: r.visibility,
  author: r.author ?? "",
  mine: r.owner_id === me,
  forkedFrom: r.forked_from,
  updatedAt: r.updated_at,
  source: r.source,
});

const newId = () => randomToken(12).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12) || String(Date.now());
const SELECT = "SELECT s.*, u.name AS author FROM scripts s LEFT JOIN users u ON u.id = s.owner_id";

/** A script the caller may see: their own, or any public one. */
async function visibleScript(env: Env, id: string, me: string) {
  if (!ID_RE.test(id)) return undefined;
  const r = await env.DB.prepare(`${SELECT} WHERE s.id = ?`).bind(id).first<ScriptRow>();
  return r && (r.owner_id === me || r.visibility === "public") ? r : undefined;
}

app.get("/api/scripts", async (c) => {
  const me = userOf(c);
  const q = `%${(c.req.query("q") ?? "").slice(0, 60).replace(/[%_\\]/g, (ch) => "\\" + ch)}%`;
  const { results } =
    c.req.query("scope") === "public"
      ? await c.env.DB.prepare(`${SELECT} WHERE s.visibility = 'public' AND (s.name LIKE ? ESCAPE '\\' OR s.description LIKE ? ESCAPE '\\') ORDER BY s.updated_at DESC LIMIT 200`)
          .bind(q, q)
          .all<ScriptRow>()
      : await c.env.DB.prepare(`${SELECT} WHERE s.owner_id = ? ORDER BY s.updated_at DESC LIMIT 500`).bind(me).all<ScriptRow>();
  return c.json(results.map((r) => publicView(r, me, ownerUid(c))));
});

/**
 * Finds a library for `import user/Name/version`: a script the caller may see whose
 * source declares library("Name"). Own scripts win, then the public one by `user`, then any public one.
 */
app.get("/api/scripts/library", async (c) => {
  const me = userOf(c);
  const name = (c.req.query("name") ?? "").trim();
  const user = (c.req.query("user") ?? "").trim().toLowerCase();
  if (!/^[\w.-]{1,80}$/.test(name)) return bad(c, "bad library name");
  const { results } = await c.env.DB.prepare(`${SELECT} WHERE (s.owner_id = ? OR s.visibility = 'public') AND s.source LIKE '%library%' ORDER BY s.updated_at DESC LIMIT 500`)
    .bind(me)
    .all<ScriptRow>();
  const declares = (r: ScriptRow) => {
    const m = /\blibrary\s*\(\s*(?:title\s*=\s*)?["']([^"']+)["']/.exec(r.source);
    return !!m && m[1].toLowerCase() === name.toLowerCase();
  };
  const hits = results.filter(declares);
  const pick = hits.find((r) => r.owner_id === me) ?? hits.find((r) => (r.author ?? "").toLowerCase() === user) ?? hits[0];
  if (!pick) return bad(c, "library not found", 404);
  return c.json({ id: pick.id, name: pick.name, author: pick.author ?? "", source: pick.source });
});

app.get("/api/scripts/:id", async (c) => {
  const r = await visibleScript(c.env, c.req.param("id"), userOf(c));
  // Same 404 for private and missing so ids of private scripts don't leak.
  return r ? c.json(publicView(r, userOf(c), ownerUid(c))) : bad(c, "not found", 404);
});

async function countScripts(env: Env, me: string) {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM scripts WHERE owner_id = ?").bind(me).first<{ n: number }>())?.n ?? 0;
}

app.post("/api/scripts", async (c) => {
  const me = userOf(c);
  const v = validateScript(await body(c).catch(() => undefined));
  if (!v.ok) return bad(c, v.error);
  if ((await countScripts(c.env, me)) >= SCRIPT_LIMITS.perUser) return bad(c, "script limit reached", 409);
  const id = newId();
  const now = Date.now();
  await c.env.DB.prepare("INSERT INTO scripts (id, owner_id, name, description, source, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, me, v.value.name, v.value.description, v.value.source, v.value.visibility, now, now)
    .run();
  return c.json(publicView((await visibleScript(c.env, id, me))!, me, ownerUid(c)));
});

app.put("/api/scripts/:id", async (c) => {
  const me = userOf(c);
  const r = await visibleScript(c.env, c.req.param("id"), me);
  if (!r || r.owner_id !== me) return bad(c, "not found", 404);
  const v = validateScript(await body(c).catch(() => undefined));
  if (!v.ok) return bad(c, v.error);
  await c.env.DB.prepare("UPDATE scripts SET name = ?, description = ?, source = ?, visibility = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
    .bind(v.value.name, v.value.description, v.value.source, v.value.visibility, Date.now(), r.id, me)
    .run();
  return c.json(publicView((await visibleScript(c.env, r.id, me))!, me, ownerUid(c)));
});

app.delete("/api/scripts/:id", async (c) => {
  const me = userOf(c);
  const r = await visibleScript(c.env, c.req.param("id"), me);
  if (!r || r.owner_id !== me) return bad(c, "not found", 404);
  await c.env.DB.prepare("DELETE FROM scripts WHERE id = ? AND owner_id = ?").bind(r.id, me).run();
  return c.json({ ok: true });
});

app.post("/api/scripts/:id/fork", async (c) => {
  const me = userOf(c);
  const r = await visibleScript(c.env, c.req.param("id"), me);
  if (!r) return bad(c, "not found", 404);
  if ((await countScripts(c.env, me)) >= SCRIPT_LIMITS.perUser) return bad(c, "script limit reached", 409);
  const id = newId();
  const now = Date.now();
  // Forks start private; the user decides whether to publish their version.
  await c.env.DB.prepare("INSERT INTO scripts (id, owner_id, name, description, source, visibility, forked_from, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'private', ?, ?, ?)")
    .bind(id, me, `${r.name} (copy)`.slice(0, SCRIPT_LIMITS.name), r.description, r.source, r.id, now, now)
    .run();
  return c.json(publicView((await visibleScript(c.env, id, me))!, me, ownerUid(c)));
});

app.all("/api/*", (c) => bad(c, "not found", 404));
app.all("/auth/*", (c) => bad(c, "not found", 404));
