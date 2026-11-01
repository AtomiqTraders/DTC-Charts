// Local development: runs the same API on Node with a SQLite file standing in
// for Cloudflare D1. No login (MODE=local) unless Discord settings are given in
// apps/worker/.dev.vars. Vite proxies /api and /auth here.
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { app } from "./app";
import type { Env } from "./env";

const here = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DTC_DB ?? resolve(here, "../.data/local.db");
mkdirSync(dirname(dbPath), { recursive: true });
const sqlite = new DatabaseSync(dbPath);
sqlite.exec("PRAGMA journal_mode = WAL;");

/** The parts of the D1 API the app uses, over node:sqlite. */
class Stmt {
  constructor(private sql: string, private args: SQLInputValue[] = []) {}
  bind(...args: unknown[]) {
    return new Stmt(this.sql, args as SQLInputValue[]);
  }
  async first<T>(col?: string): Promise<T | null> {
    const row = sqlite.prepare(this.sql).get(...this.args) as Record<string, unknown> | undefined;
    if (!row) return null;
    return (col ? row[col] : { ...row }) as T;
  }
  async all<T>() {
    return { results: sqlite.prepare(this.sql).all(...this.args).map((r) => ({ ...r })) as T[], success: true };
  }
  async run() {
    const r = sqlite.prepare(this.sql).run(...this.args);
    return { success: true, meta: { changes: r.changes } };
  }
  runSync() {
    sqlite.prepare(this.sql).run(...this.args);
  }
}
const DB = {
  prepare: (sql: string) => new Stmt(sql),
  async batch(stmts: Stmt[]) {
    sqlite.exec("BEGIN");
    try {
      for (const s of stmts) s.runSync();
      sqlite.exec("COMMIT");
    } catch (e) {
      sqlite.exec("ROLLBACK");
      throw e;
    }
    return stmts.map(() => ({ success: true }));
  },
  async exec(sql: string) {
    sqlite.exec(sql);
    return { count: 0 };
  },
};

function devVars(): Record<string, string> {
  const f = resolve(here, "../.dev.vars");
  if (!existsSync(f)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(f, "utf8").split("\n")) {
    const m = /^\s*([A-Z_]+)\s*=\s*"?([^"\n]*)"?\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const env = { MODE: "local", ...devVars(), DB } as unknown as Env;
const port = Number(process.env.PORT_API ?? 8787);

createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const host = req.headers.host ?? `127.0.0.1:${port}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks);
    const r = await app.fetch(new Request(`http://${host}${req.url}`, { method: req.method, headers, body }), env, { waitUntil() {}, passThroughOnException() {} } as never);
    const outHeaders: Record<string, string | string[]> = {};
    r.headers.forEach((v, k) => {
      if (k === "set-cookie") return;
      outHeaders[k] = v;
    });
    const cookies = (r.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
    if (cookies.length) outHeaders["set-cookie"] = cookies;
    res.writeHead(r.status, outHeaders);
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    console.error(e);
    res.writeHead(500).end();
  }
}).listen(port, "127.0.0.1", () => console.log(`DTC Charts API (local) on http://127.0.0.1:${port}  db: ${dbPath}`));
