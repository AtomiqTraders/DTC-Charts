// Proxy for Yahoo Finance's public chart data: forex, indices, futures
// (commodities, metals), stocks and ETFs. Browsers can't call Yahoo directly
// (no CORS), so the web app goes through here. Inputs are validated strictly
// and responses are cached briefly so many open charts share one upstream call.
import type { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Env } from "./env";

type App = Hono<{ Bindings: Env; Variables: { uid: string } }>;

const BASE = "https://query1.finance.yahoo.com";
// Yahoo answers full browser User-Agents with 429 (it expects cookies from those), so stay plain.
const UA = "Mozilla/5.0";

// Yahoo tickers: EURUSD=X, ^GSPC, GC=F, AAPL, BRK-B, 0700.HK …
const SYMBOL_RE = /^[\^A-Z0-9][A-Z0-9.=\-^]{0,19}$/i;
const INTERVALS = new Set(["1m", "2m", "5m", "15m", "30m", "60m", "1d", "1wk", "1mo"]);

type Entry = { at: number; value: Promise<unknown> };
const cache = new Map<string, Entry>();

/** Fetches JSON from Yahoo, sharing in-flight and recent results for `ttl` ms. */
function cached(url: string, ttl: number) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(12_000) }).then(async (r) => {
    const body = await r.json().catch(() => null);
    if (!r.ok && !body) throw Object.assign(new Error(`upstream ${r.status}`), { status: r.status });
    return body;
  });
  value.catch(() => cache.delete(url));
  cache.set(url, { at: Date.now(), value });
  // Bounded: unique ranges can't grow memory without limit (oldest entries go first).
  while (cache.size > 800) cache.delete(cache.keys().next().value!);
  return value;
}

type Chart = {
  chart: {
    result: null | {
      meta: { gmtoffset?: number; regularMarketPrice?: number; chartPreviousClose?: number; exchangeTimezoneName?: string; instrumentType?: string };
      timestamp?: number[];
      indicators: { quote: { open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] }[] };
    }[];
    error: null | { code: string; description: string };
  };
};

export function marketRoutes(app: App) {
  app.get("/api/market/chart", async (c) => {
    const { symbol = "", interval = "" } = c.req.query();
    const p1 = Math.floor(Number(c.req.query().period1));
    const p2 = Math.floor(Number(c.req.query().period2));
    if (!SYMBOL_RE.test(symbol) || !INTERVALS.has(interval)) return c.json({ error: "bad symbol or interval" }, (400) as ContentfulStatusCode);
    if (!Number.isFinite(p1) || !Number.isFinite(p2) || p1 >= p2 || p1 < -2_500_000_000 || p2 > Date.now() / 1000 + 86_400 * 7)
      return c.json({ error: "bad range" }, (400) as ContentfulStatusCode);

    const q = new URLSearchParams({ interval, period1: String(p1), period2: String(p2), includePrePost: "false", events: "" });
    // Recent windows change every tick; historical ones don't.
    const recent = p2 > Date.now() / 1000 - 3600;
    try {
      const j = (await cached(`${BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?${q}`, recent ? 4_000 : 5 * 60_000)) as Chart;
      const res = j?.chart?.result?.[0];
      if (!res) {
        // Out-of-range requests (e.g. 1m older than 30 days) come back as errors: treat as "no data".
        const desc = j?.chart?.error?.description ?? "";
        if (/not available|data doesn't exist|No data found/i.test(desc)) return c.json({ bars: [], meta: {} });
        return c.json({ error: "no data" }, (j?.chart?.error?.code === "Not Found" ? 404 : 502) as ContentfulStatusCode);
      }
      const t = res.timestamp ?? [];
      const qd = res.indicators.quote[0] ?? { open: [], high: [], low: [], close: [], volume: [] };
      const bars: [number, number, number, number, number, number][] = [];
      for (let i = 0; i < t.length; i++) {
        const o = qd.open[i], h = qd.high[i], l = qd.low[i], cl = qd.close[i];
        if (o == null || h == null || l == null || cl == null) continue;
        bars.push([t[i], o, h, l, cl, qd.volume[i] ?? 0]);
      }
      const m = res.meta;
      return c.json({
        bars,
        meta: { gmtoffset: m.gmtoffset ?? 0, price: m.regularMarketPrice, prevClose: m.chartPreviousClose, tz: m.exchangeTimezoneName, type: m.instrumentType },
      });
    } catch {
      return c.json({ error: "upstream unavailable" }, (502) as ContentfulStatusCode);
    }
  });

  /** Last price and previous close for up to 20 symbols in one call. */
  app.get("/api/market/quotes", async (c) => {
    const symbols = (c.req.query().symbols ?? "").split(",").filter(Boolean);
    if (!symbols.length || symbols.length > 20 || !symbols.every((s) => SYMBOL_RE.test(s))) return c.json({ error: "bad symbols" }, (400) as ContentfulStatusCode);
    try {
      const j = (await cached(`${BASE}/v8/finance/spark?symbols=${symbols.map(encodeURIComponent).join(",")}&range=1d&interval=5m`, 5_000)) as Record<
        string,
        { close: (number | null)[] | null; chartPreviousClose?: number; fulldayPrice?: number }
      >;
      const out: Record<string, { last: number; prevClose: number }> = {};
      for (const s of symbols) {
        const r = j?.[s];
        if (!r) continue;
        const closes = (r.close ?? []).filter((c): c is number => c != null);
        const last = closes.at(-1) ?? r.fulldayPrice;
        if (last != null) out[s] = { last, prevClose: r.chartPreviousClose ?? last };
      }
      return c.json(out);
    } catch {
      return c.json({ error: "upstream unavailable" }, (502) as ContentfulStatusCode);
    }
  });

  /** Free-text instrument search (stocks, ETFs, anything Yahoo knows). */
  app.get("/api/market/search", async (c) => {
    const q = (c.req.query().q ?? "").trim();
    if (!q || q.length > 40 || /[^\w .&=^-]/.test(q)) return c.json({ error: "bad query" }, (400) as ContentfulStatusCode);
    try {
      const j = (await cached(`${BASE}/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=20&newsCount=0&listsCount=0`, 60_000)) as {
        quotes?: { symbol?: string; shortname?: string; longname?: string; quoteType?: string; exchDisp?: string }[];
      };
      return c.json((j?.quotes ?? [])
        .filter((x) => x.symbol && SYMBOL_RE.test(x.symbol) && ["EQUITY", "ETF", "INDEX", "CURRENCY", "FUTURE", "MUTUALFUND", "CRYPTOCURRENCY"].includes(x.quoteType ?? ""))
        .map((x) => ({ symbol: x.symbol!, name: (x.shortname || x.longname || x.symbol!).slice(0, 80), type: x.quoteType!, exchange: (x.exchDisp ?? "").slice(0, 30) })));
    } catch {
      return c.json({ error: "upstream unavailable" }, (502) as ContentfulStatusCode);
    }
  });
}
