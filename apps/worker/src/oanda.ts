// OANDA v20 (official API) as the real-time source for forex, metals, index
// CFDs, energy and some agriculture. Free with an OANDA practice (demo) account.
//
// Settings: OANDA_TOKEN (secret), OANDA_ENV = "practice" (default) | "live",
// OANDA_ACCOUNT (optional; the first account on the token is used otherwise).
// The token stays on the server. Responses are cached for under a second so
// every member watching the same chart shares one upstream request.
import type { Context, Hono } from "hono";
import type { Env } from "./env";

type App = Hono<{ Bindings: Env; Variables: { uid: string } }>;
type C = Context<{ Bindings: Env; Variables: { uid: string } }>;

const INSTRUMENT_RE = /^[A-Z0-9]{2,10}_[A-Z]{3}$/;
const GRANULARITIES = new Set(["M1", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D", "W", "M"]);

const base = (env: Env) => (env.OANDA_ENV === "live" ? "https://api-fxtrade.oanda.com" : "https://api-fxpractice.oanda.com");

class OandaError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function oanda<T>(env: Env, path: string): Promise<T> {
  const r = await fetch(`${base(env)}${path}`, {
    headers: { Authorization: `Bearer ${env.OANDA_TOKEN}`, "Accept-Datetime-Format": "UNIX" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { errorMessage?: string } | null;
    throw new OandaError(r.status, j?.errorMessage ?? `OANDA ${r.status}`);
  }
  return (await r.json()) as T;
}

// Short-lived shared cache (per running instance).
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value as Promise<T>;
  const value = fn();
  value.catch(() => cache.delete(key));
  cache.set(key, { at: Date.now(), value });
  while (cache.size > 600) cache.delete(cache.keys().next().value!);
  return value;
}

/** The account the token belongs to (or OANDA_ACCOUNT) and what it can price. */
function account(env: Env) {
  return cached(`acct:${env.OANDA_ENV ?? ""}`, 6 * 3600_000, async () => {
    let id = env.OANDA_ACCOUNT?.trim() ?? "";
    if (!id) {
      const j = await oanda<{ accounts: { id: string }[] }>(env, "/v3/accounts");
      id = j.accounts[0]?.id ?? "";
      if (!id) throw new OandaError(502, "no OANDA account on this token");
    }
    if (!/^[\d-]{5,30}$/.test(id)) throw new OandaError(502, "bad OANDA account id");
    const ins = await oanda<{ instruments: { name: string; displayName: string; type: string; displayPrecision: number }[] }>(env, `/v3/accounts/${id}/instruments`);
    return { id, instruments: ins.instruments.map((i) => ({ name: i.name, display: i.displayName, type: i.type, precision: i.displayPrecision })) };
  });
}

type Candle = { time: string; volume: number; complete: boolean; mid: { o: string; h: string; l: string; c: string } };
const toBars = (cs: Candle[]) => cs.map((k) => [Math.floor(Number(k.time)), +k.mid.o, +k.mid.h, +k.mid.l, +k.mid.c, k.volume] as const);

function candlesPath(instrument: string, granularity: string, count: number, to?: number) {
  const q = new URLSearchParams({ granularity, price: "M", count: String(count), dailyAlignment: "0", alignmentTimezone: "UTC", weeklyAlignment: "Monday" });
  if (to) q.set("to", String(to));
  return `/v3/instruments/${instrument}/candles?${q}`;
}

function fail(c: C, e: unknown) {
  const status = e instanceof OandaError ? (e.status === 401 || e.status === 403 ? 502 : e.status === 400 || e.status === 404 ? 404 : 502) : 502;
  return c.json({ error: e instanceof OandaError ? e.message.slice(0, 200) : "upstream unavailable" }, status as 404 | 502);
}

export function oandaRoutes(app: App) {
  /** Whether OANDA is set up, and which instruments it prices for this account. */
  app.get("/api/oanda/status", async (c) => {
    if (!c.env.OANDA_TOKEN) return c.json({ enabled: false, instruments: [] });
    try {
      const a = await account(c.env);
      return c.json({ enabled: true, instruments: a.instruments });
    } catch (e) {
      return c.json({ enabled: false, instruments: [], error: (e as Error).message.slice(0, 200) });
    }
  });

  /** History: up to 5000 candles ending at `to` (unix seconds) or now. */
  app.get("/api/oanda/candles", async (c) => {
    if (!c.env.OANDA_TOKEN) return c.json({ error: "OANDA isn't configured" }, 503);
    const instrument = c.req.query("instrument") ?? "";
    const granularity = c.req.query("granularity") ?? "";
    const count = Math.min(5000, Math.max(1, Math.floor(Number(c.req.query("count") ?? 1500)) || 1500));
    const toRaw = c.req.query("to");
    const to = toRaw ? Math.floor(Number(toRaw)) : undefined;
    if (!INSTRUMENT_RE.test(instrument) || !GRANULARITIES.has(granularity) || (to !== undefined && !(to > 0 && to < 4e9))) return c.json({ error: "bad request" }, 400);
    try {
      const key = `c:${instrument}:${granularity}:${count}:${to ?? Math.floor(Date.now() / 5000)}`;
      const j = await cached(key, to ? 10 * 60_000 : 4000, () => oanda<{ candles: Candle[] }>(c.env, candlesPath(instrument, granularity, count, to)));
      return c.json({ bars: toBars(j.candles) });
    } catch (e) {
      return fail(c, e);
    }
  });

  /** The newest few candles, for live updates (shared for ~1 s). */
  app.get("/api/oanda/latest", async (c) => {
    if (!c.env.OANDA_TOKEN) return c.json({ error: "OANDA isn't configured" }, 503);
    const instrument = c.req.query("instrument") ?? "";
    const granularity = c.req.query("granularity") ?? "";
    if (!INSTRUMENT_RE.test(instrument) || !GRANULARITIES.has(granularity)) return c.json({ error: "bad request" }, 400);
    try {
      const j = await cached(`l:${instrument}:${granularity}`, 900, () => oanda<{ candles: Candle[] }>(c.env, candlesPath(instrument, granularity, 3)));
      return c.json({ bars: toBars(j.candles) });
    } catch (e) {
      return fail(c, e);
    }
  });

  /** Last price and previous daily close for up to 40 instruments (watchlist). */
  app.get("/api/oanda/quotes", async (c) => {
    if (!c.env.OANDA_TOKEN) return c.json({ error: "OANDA isn't configured" }, 503);
    const list = (c.req.query("instruments") ?? "").split(",").filter(Boolean);
    if (!list.length || list.length > 40 || !list.every((x) => INSTRUMENT_RE.test(x))) return c.json({ error: "bad request" }, 400);
    try {
      const a = await account(c.env);
      const prices = await cached(`p:${list.join(",")}`, 1500, () =>
        oanda<{ prices: { instrument: string; bids: { price: string }[]; asks: { price: string }[] }[] }>(c.env, `/v3/accounts/${a.id}/pricing?instruments=${list.join(",")}`),
      );
      const out: Record<string, { last: number; prevClose: number }> = {};
      await Promise.all(
        prices.prices.map(async (p) => {
          const bid = +(p.bids[0]?.price ?? NaN);
          const ask = +(p.asks[0]?.price ?? NaN);
          const last = Number.isFinite(bid) && Number.isFinite(ask) ? (bid + ask) / 2 : bid || ask;
          // Previous daily close (UTC days) for the % change.
          const d = await cached(`d:${p.instrument}`, 60_000, () => oanda<{ candles: Candle[] }>(c.env, candlesPath(p.instrument, "D", 2))).catch(() => null);
          const prev = d?.candles.length && d.candles.length > 1 ? +d.candles[d.candles.length - 2].mid.c : last;
          if (Number.isFinite(last)) out[p.instrument] = { last, prevClose: prev };
        }),
      );
      return c.json(out);
    } catch (e) {
      return fail(c, e);
    }
  });
}
