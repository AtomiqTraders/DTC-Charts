// London Strategic Edge (LSE Data 3.0) as a market-data source:
// deep history for forex, spot metals, indices, commodities and stocks.
// https://londonstrategicedge.com/data#api-docs
//
// The key is a Worker secret (LSE_KEY) and is sent in the X-API-Key header,
// never to the browser or in a URL.
import type { Hono } from "hono";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Env } from "./env";

type App = Hono<{ Bindings: Env; Variables: { uid: string } }>;

const BASE = "https://download.londonstrategicedge.com/v3";

// Set from the request's environment before each upstream call.
let currentKey = "";
const apiKey = () => currentKey;

const MARKETS = new Set(["forex", "indices", "commodities", "futures", "us_stocks", "uk_stocks", "ca_stocks", "crypto"]);
const TIMEFRAMES = new Set(["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d", "1w", "1mo"]);
// Forex EUR_USD, commodities XAU/USD, stocks BRK.B, indices SPX …
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9_./-]{0,23}$/i;

// ---------- budget: the free plan allows 60 calls a minute, refusals included ----------

const PER_MIN = 50; // leave headroom for the key's other uses
const stamps: number[] = [];
let blockedUntil = 0;
function take() {
  const now = Date.now();
  while (stamps.length && now - stamps[0] > 60_000) stamps.shift();
  if (now < blockedUntil || stamps.length >= PER_MIN) return false;
  stamps.push(now);
  return true;
}

class LseError extends Error {
  constructor(public status: number, public code: string, message: string, public retryAfter = 0) {
    super(message);
  }
}

async function call(path: string, params: Record<string, string>, accept = "application/json") {
  const key = apiKey();
  if (!key) throw new LseError(503, "no-key", "LSE_KEY is not set");
  if (!take()) throw new LseError(429, "budget", "LSE call budget used for this minute", Math.ceil((60_000 - (Date.now() - stamps[0])) / 1000));
  const r = await fetch(`${BASE}${path}?${new URLSearchParams(params)}`, {
    headers: { "X-API-Key": key, Accept: accept },
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  if (r.status === 429) {
    const ra = Number(r.headers.get("retry-after")) || 30;
    blockedUntil = Date.now() + ra * 1000;
  }
  return r;
}

async function refusal(r: Response) {
  const j = (await r.json().catch(() => null)) as { code?: string; message?: string; retry_after?: number } | null;
  return new LseError(r.status, j?.code ?? `http-${r.status}`, j?.message ?? r.statusText, j?.retry_after ?? 0);
}

// ---------- candles ----------

type Row = [number, number, number, number, number, number];

const toUnix = (s: string) => Date.parse(s.replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? "" : "Z")) / 1000;
const fmtTs = (t: number) => new Date(t * 1000).toISOString().slice(0, 19).replace("T", " ");

function parseCsv(text: string): Row[] {
  const lines = text.trim().split(/\r?\n/);
  const head = lines.shift()?.split(",").map((h) => h.replace(/"/g, "").trim().toLowerCase()) ?? [];
  const at = (n: string) => head.indexOf(n);
  const [ti, oi, hi, li, ci, vi] = [at("time"), at("open"), at("high"), at("low"), at("close"), at("volume")];
  if (ti < 0 || ci < 0) throw new LseError(502, "csv-bad", "unexpected CSV columns");
  const out: Row[] = [];
  for (const line of lines) {
    const c = line.split(",");
    const t = toUnix(c[ti].replace(/"/g, ""));
    const o = +c[oi], h = +c[hi], l = +c[li], cl = +c[ci];
    if (!Number.isFinite(t) || !Number.isFinite(cl)) continue;
    out.push([t, o, h, l, cl, vi >= 0 ? +c[vi] || 0 : 0]);
  }
  return out;
}

// A key has one download open at a time: run exports one after another.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>) => {
  const p = queue.then(fn, fn);
  queue = p.catch(() => {});
  return p;
};

async function exportCandles(market: string, symbol: string, timeframe: string, from: number, to: number): Promise<Row[]> {
  return serial(async () => {
    const r = await call("/export", { market, symbol, timeframe, from: fmtTs(from), to: fmtTs(to), format: "csv", adjusted: "1" }, "text/csv");
    if (r.status === 404) {
      const e = await refusal(r);
      if (e.code === "data-unavailable" || e.code === "date-not-trading") return [];
      throw e;
    }
    if (r.status === 202) {
      // Built as a job: wait for it, then fetch the file.
      const job = (await r.json()) as { status_url: string; download_url: string };
      const id = /\/jobs\/([0-9a-f]{16,64})/.exec(job.status_url)?.[1];
      if (!id) throw new LseError(502, "job-bad", "unexpected job answer");
      for (let i = 0; i < 30; i++) {
        await new Promise((res) => setTimeout(res, 2000));
        const s = await call(`/jobs/${id}`, {});
        if (!s.ok) throw await refusal(s);
        const st = (await s.json()) as { status: string; error?: string };
        if (st.status === "ready") {
          const f = await call(`/jobs/${id}/file`, {}, "text/csv");
          if (!f.ok) throw await refusal(f);
          return parseCsv(await f.text());
        }
        if (st.status === "failed" || st.status === "expired") throw new LseError(502, "job-failed", st.error ?? st.status);
      }
      throw new LseError(504, "job-timeout", "export took too long");
    }
    if (!r.ok) throw await refusal(r);
    return parseCsv(await r.text());
  });
}

type Preview = { columns: string[]; rows: Record<string, string | number>[]; message: string | null };

async function previewCandles(market: string, symbol: string, timeframe: string): Promise<Row[]> {
  const r = await call("/preview", { market, symbol, timeframe });
  if (r.status === 404) {
    const e = await refusal(r);
    if (e.code === "data-unavailable") return [];
    throw e;
  }
  if (!r.ok) throw await refusal(r);
  const j = (await r.json()) as Preview;
  return (j.rows ?? []).map((x) => [toUnix(String(x.time)), +x.open, +x.high, +x.low, +x.close, +(x.volume ?? 0) || 0] as Row).filter((x) => Number.isFinite(x[0]) && Number.isFinite(x[4]));
}

// Short-lived cache so several charts / the watchlist share calls.
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value as Promise<T>;
  const value = fn();
  value.catch(() => cache.delete(key));
  cache.set(key, { at: Date.now(), value });
  while (cache.size > 400) cache.delete(cache.keys().next().value!);
  return value;
}

function sendError(c: Context, e: unknown) {
  if (e instanceof LseError) {
    if (e.retryAfter) c.header("Retry-After", String(e.retryAfter));
    // 401/403 from LSE are about our key, not the browser's request.
    const status = e.status === 401 || e.status === 403 ? 502 : e.status >= 400 && e.status < 600 ? e.status : 502;
    return c.json({ error: e.code, message: e.message.slice(0, 300) }, status as ContentfulStatusCode);
  }
  return c.json({ error: "upstream unavailable" }, 502);
}

export function lseRoutes(app: App) {
  /** Whether a key is configured, and (if asked) what the key's plan allows. */
  app.get("/api/market/lse/status", async (c) => {
    currentKey = c.env.LSE_KEY ?? "";
    if (!apiKey()) return c.json({ enabled: false });
    if (!c.req.query().check) return c.json({ enabled: true });
    try {
      const u = await cached("usage", 60_000, async () => {
        const r = await call("/usage", {});
        if (!r.ok) throw await refusal(r);
        return r.json() as Promise<{ plan: string; markets: string[]; calls_per_minute: number; rows: unknown; withheld: string | null }>;
      });
      return c.json({ enabled: true, plan: u.plan, markets: u.markets, callsPerMinute: u.calls_per_minute, rows: u.rows, withheld: u.withheld });
    } catch (e) {
      return sendError(c, e);
    }
  });

  app.get("/api/market/lse/candles", async (c) => {
    currentKey = c.env.LSE_KEY ?? "";
    const { market = "", symbol = "", timeframe = "" } = c.req.query();
    const from = Math.floor(Number(c.req.query().from));
    const to = Math.floor(Number(c.req.query().to));
    if (!MARKETS.has(market) || !SYMBOL_RE.test(symbol) || !TIMEFRAMES.has(timeframe)) return c.json({ error: "bad selection" }, (400) as ContentfulStatusCode);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to || from < 0 || to > Date.now() / 1000 + 7 * 86_400) return c.json({ error: "bad range" }, (400) as ContentfulStatusCode);
    const recent = to > Date.now() / 1000 - 3600;
    try {
      return c.json({ bars: await cached(`c:${market}:${symbol}:${timeframe}:${from}:${to}`, recent ? 20_000 : 30 * 60_000, () => exportCandles(market, symbol, timeframe, from, to)) });
    } catch (e) {
      return sendError(c, e);
    }
  });

  /** Every symbol of one (small) market, so the app only asks LSE for instruments it lists. */
  app.get("/api/market/lse/symbols", async (c) => {
    currentKey = c.env.LSE_KEY ?? "";
    const market = c.req.query().market ?? "";
    if (!["forex", "indices", "commodities", "futures"].includes(market)) return c.json({ error: "bad market" }, (400) as ContentfulStatusCode);
    try {
      return c.json(await cached(`s:${market}`, 24 * 3600_000, async () => {
        const r = await call("/pairs", { market, limit: "10000" });
        if (!r.ok) throw await refusal(r);
        const j = (await r.json()) as { pairs: { symbol: string; name?: string; active?: boolean }[] };
        return j.pairs.map((p) => ({ symbol: p.symbol, name: p.name ?? "" }));
      }));
    } catch (e) {
      return sendError(c, e);
    }
  });

  /** The newest few candles: used for live updates and watchlist prices. */
  app.get("/api/market/lse/latest", async (c) => {
    currentKey = c.env.LSE_KEY ?? "";
    const { market = "", symbol = "", timeframe = "" } = c.req.query();
    if (!MARKETS.has(market) || !SYMBOL_RE.test(symbol) || !TIMEFRAMES.has(timeframe)) return c.json({ error: "bad selection" }, (400) as ContentfulStatusCode);
    try {
      return c.json({ bars: await cached(`p:${market}:${symbol}:${timeframe}`, timeframe === "1d" ? 30_000 : 8_000, () => previewCandles(market, symbol, timeframe)) });
    } catch (e) {
      return sendError(c, e);
    }
  });
}
