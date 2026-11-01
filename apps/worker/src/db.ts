// Database schema (Cloudflare D1, which is SQLite). Created on first request,
// so a fresh database needs no manual setup.
import type { Env } from "./env";
import { SEED_SCRIPTS } from "./seedScripts";

export const LOCAL_USER = "local";
const SYSTEM_USER = "aurora";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, avatar TEXT, discord_id TEXT)`,
  `CREATE TABLE IF NOT EXISTS kv (owner_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (owner_id, key))`,
  `CREATE TABLE IF NOT EXISTS scripts (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', source TEXT NOT NULL,
     visibility TEXT NOT NULL CHECK (visibility IN ('private', 'public')), forked_from TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS scripts_owner ON scripts(owner_id)`,
  `CREATE INDEX IF NOT EXISTS scripts_public ON scripts(visibility, updated_at)`,
  `CREATE TABLE IF NOT EXISTS sessions (id_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
     checked_at INTEGER NOT NULL, access_token TEXT NOT NULL, refresh_token TEXT NOT NULL, token_expires INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
];

let ready: Promise<void> | null = null;

/** Creates tables and the starter community scripts once per running instance. */
export function ensureSchema(env: Env) {
  ready ??= (async () => {
    await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
    // Older local databases: add columns that came with login.
    for (const col of ["avatar TEXT", "discord_id TEXT"]) {
      try {
        await env.DB.prepare(`ALTER TABLE users ADD COLUMN ${col}`).run();
      } catch {
        /* already there */
      }
    }
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO users (id, name, created_at) VALUES (?, ?, ?)").bind(LOCAL_USER, "You", now),
      env.DB.prepare("INSERT OR IGNORE INTO users (id, name, created_at) VALUES (?, ?, ?)").bind(SYSTEM_USER, "DTC Charts", now),
      ...SEED_SCRIPTS.map((s) =>
        env.DB.prepare("INSERT OR IGNORE INTO scripts (id, owner_id, name, description, source, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'public', ?, ?)").bind(
          s.id, SYSTEM_USER, s.name, s.description, s.source, now, now,
        ),
      ),
    ]);
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}
