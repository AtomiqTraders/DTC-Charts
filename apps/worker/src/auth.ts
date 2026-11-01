// Discord sign-in, gated on membership of chosen Discord servers.
//
// /auth/discord → Discord consent (scopes: identify, guilds) → /auth/discord/callback
// → check the user's servers → session cookie. Membership is re-checked hourly,
// so leaving (or being removed from) the server ends access. The browser only
// holds a random session id; Discord tokens stay in the database.
import type { Context, Hono } from "hono";
import type { Env } from "./env";
import { settings } from "./env";
import { LOCAL_USER } from "./db";
import { cookie, fromB64url, hmac, parseCookies, randomToken, safeEq, sha256, toB64url } from "./util";

type App = Hono<{ Bindings: Env; Variables: { uid: string } }>;

const DISCORD = "https://discord.com/api/v10";
const SESSION_COOKIE = "dtc_session";
const STATE_COOKIE = "dtc_oauth";
const SESSION_DAYS = 30;
const RECHECK_MS = 60 * 60 * 1000;

/** Only same-site paths are allowed after sign-in (no open redirects). */
function safeNext(v: string) {
  return /^\/(?!\/)[\w\-/?=&.%]*$/.test(v) && !v.includes("\\") ? v : "/app";
}

interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

async function discordToken(s: ReturnType<typeof settings>, params: Record<string, string>): Promise<Tokens> {
  const r = await fetch(`${DISCORD}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: s.clientId, client_secret: s.clientSecret, ...params }),
  });
  if (!r.ok) throw Object.assign(new Error(`token ${r.status}`), { status: r.status });
  return (await r.json()) as Tokens;
}

async function discordGet<T>(path: string, token: string): Promise<T> {
  const r = await fetch(`${DISCORD}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw Object.assign(new Error(`discord ${r.status}`), { status: r.status });
  return (await r.json()) as T;
}

async function isMember(s: ReturnType<typeof settings>, token: string) {
  const guilds = await discordGet<{ id: string }[]>("/users/@me/guilds", token);
  return guilds.some((g) => s.guildIds.includes(g.id));
}

interface SessionRow {
  id_hash: string;
  user_id: string;
  expires_at: number;
  checked_at: number;
  access_token: string;
  refresh_token: string;
  token_expires: number;
}

/** The signed-in member for this request (re-checking server membership hourly), or null. */
export async function sessionUser(c: Context<{ Bindings: Env; Variables: { uid: string } }>): Promise<string | null> {
  const s = settings(c.env, c.req.url);
  if (!s.authEnabled) return s.local ? LOCAL_USER : null;
  const sid = parseCookies(c.req.header("cookie"))[SESSION_COOKIE];
  if (!sid || sid.length > 100) return null;
  const hash = await sha256(sid);
  const db = c.env.DB;
  const row = await db.prepare("SELECT * FROM sessions WHERE id_hash = ?").bind(hash).first<SessionRow>();
  if (!row || row.expires_at < Date.now()) return null;
  if (Date.now() - row.checked_at > RECHECK_MS) {
    try {
      let token = row.access_token;
      if (row.token_expires < Date.now() + 60_000) {
        const t = await discordToken(s, { grant_type: "refresh_token", refresh_token: row.refresh_token });
        token = t.access_token;
        await db.prepare("UPDATE sessions SET access_token = ?, refresh_token = ?, token_expires = ? WHERE id_hash = ?").bind(t.access_token, t.refresh_token, Date.now() + t.expires_in * 1000, hash).run();
      }
      if (!(await isMember(s, token))) {
        await db.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(hash).run();
        return null;
      }
      await db.prepare("UPDATE sessions SET checked_at = ? WHERE id_hash = ?").bind(Date.now(), hash).run();
    } catch (e) {
      // Revoked tokens end the session; Discord being briefly down doesn't lock people out.
      const status = (e as { status?: number }).status ?? 0;
      if (status >= 400 && status < 500 && status !== 429) {
        await db.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(hash).run();
        return null;
      }
    }
  }
  return row.user_id;
}

export function authRoutes(app: App) {
  app.get("/api/me", async (c) => {
    const s = settings(c.env, c.req.url);
    if (!s.authEnabled) return c.json(s.local ? { mode: "local", user: { id: LOCAL_USER, name: "You", avatar: null } } : { mode: "discord", user: null, setup: "Discord sign-in isn't configured yet" });
    const uid = await sessionUser(c);
    if (!uid) return c.json({ mode: "discord", user: null });
    const u = await c.env.DB.prepare("SELECT id, name, avatar FROM users WHERE id = ?").bind(uid).first();
    return c.json({ mode: "discord", user: u ?? null });
  });

  app.get("/auth/discord", async (c) => {
    const s = settings(c.env, c.req.url);
    if (!s.authEnabled) return c.redirect(s.local ? "/app" : "/?auth=setup");
    const state = randomToken(24);
    const payload = `${state}.${toB64url(safeNext(c.req.query("next") ?? ""))}`;
    c.header("Set-Cookie", cookie(STATE_COOKIE, `${payload}.${await hmac(s.sessionSecret, payload)}`, 600, s.secure));
    const q = new URLSearchParams({
      client_id: s.clientId,
      redirect_uri: `${s.publicUrl}/auth/discord/callback`,
      response_type: "code",
      scope: "identify guilds",
      state,
      prompt: "none",
    });
    return c.redirect(`https://discord.com/oauth2/authorize?${q}`);
  });

  app.get("/auth/discord/callback", async (c) => {
    const s = settings(c.env, c.req.url);
    if (!s.authEnabled) return c.redirect("/");
    const raw = parseCookies(c.req.header("cookie"))[STATE_COOKIE] ?? "";
    c.header("Set-Cookie", cookie(STATE_COOKIE, "", 0, s.secure), { append: true });
    const [state, nextB64, sig] = raw.split(".");
    if (!state || !sig || !safeEq(sig, await hmac(s.sessionSecret, `${state}.${nextB64}`)) || !safeEq(state, c.req.query("state") ?? "")) return c.redirect("/?auth=expired");
    const code = c.req.query("code") ?? "";
    if (c.req.query("error") || !code || code.length > 200) return c.redirect("/?auth=cancelled");
    const next = safeNext(fromB64url(nextB64 ?? ""));
    const db = c.env.DB;
    try {
      const t = await discordToken(s, { grant_type: "authorization_code", code, redirect_uri: `${s.publicUrl}/auth/discord/callback` });
      const me = await discordGet<{ id: string; username: string; global_name?: string | null; avatar?: string | null }>("/users/@me", t.access_token);
      if (!(await isMember(s, t.access_token))) return c.redirect("/?auth=not_member");
      const uid = `d:${me.id}`;
      const name = (me.global_name || me.username || "Trader").slice(0, 60);
      const avatar = me.avatar && /^(a_)?[0-9a-f]{32}$/.test(me.avatar) ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=64` : null;
      const now = Date.now();
      const sid = randomToken(32);
      await db.batch([
        db.prepare(
          `INSERT INTO users (id, name, created_at, avatar, discord_id) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, avatar = excluded.avatar`,
        ).bind(uid, name, now, avatar, me.id),
        db.prepare("INSERT INTO sessions (id_hash, user_id, created_at, expires_at, checked_at, access_token, refresh_token, token_expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
          await sha256(sid), uid, now, now + SESSION_DAYS * 86_400_000, now, t.access_token, t.refresh_token, now + t.expires_in * 1000,
        ),
        // Tidy up: at most 10 sessions per member, none expired.
        db.prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash NOT IN (SELECT id_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 10)").bind(uid, uid),
        db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
      ]);
      await adoptLocalData(c.env, s.ownerDiscordId, me.id, uid);
      c.header("Set-Cookie", cookie(SESSION_COOKIE, sid, SESSION_DAYS * 86_400, s.secure), { append: true });
      return c.redirect(next);
    } catch (e) {
      console.warn("discord login failed", (e as Error).message);
      return c.redirect("/?auth=failed");
    }
  });

  app.post("/auth/logout", async (c) => {
    const s = settings(c.env, c.req.url);
    const sid = parseCookies(c.req.header("cookie"))[SESSION_COOKIE];
    if (sid) await c.env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(await sha256(sid)).run();
    c.header("Set-Cookie", cookie(SESSION_COOKIE, "", 0, s.secure));
    return c.json({ ok: true });
  });
}

/** The owner (OWNER_DISCORD_ID) keeps the scripts and settings made before login existed. */
async function adoptLocalData(env: Env, ownerId: string, discordId: string, uid: string) {
  if (!ownerId || discordId !== ownerId) return;
  const has = await env.DB.prepare("SELECT 1 AS x FROM kv WHERE owner_id = ? LIMIT 1").bind(uid).first();
  if (has) return;
  await env.DB.batch([
    env.DB.prepare("UPDATE kv SET owner_id = ? WHERE owner_id = ?").bind(uid, LOCAL_USER),
    env.DB.prepare("UPDATE scripts SET owner_id = ? WHERE owner_id = ?").bind(uid, LOCAL_USER),
  ]);
}
