// Binance public market data: no API key, real-time.
// Everything market-data-related goes through the Datafeed interface so
// forex/gold providers can be added later without touching chart code.

export interface Bar {
  time: number; // unix seconds, bar open
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface SymbolInfo {
  symbol: string;
  base: string;
  quote: string;
}

export interface Ticker {
  symbol: string;
  last: number;
  open: number;
  changePct: number;
}

export interface Datafeed {
  symbols(): Promise<SymbolInfo[]>;
  history(symbol: string, tf: string, opts?: { endTime?: number; limit?: number }): Promise<Bar[]>;
  /** Streams the forming bar. Returns an unsubscribe function. */
  subscribeBars(symbol: string, tf: string, onBar: (bar: Bar) => void, onStatus?: (s: FeedStatus) => void): () => void;
  subscribeTickers(symbols: string[], onTicker: (t: Ticker) => void): () => void;
}

export type FeedStatus = "connecting" | "live" | "reconnecting";

export const TIMEFRAMES = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "3d", "1w", "1M"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

const REST = "https://api.binance.com/api/v3";
const WS = "wss://stream.binance.com:9443";

type RawKline = [number, string, string, string, string, string, ...unknown[]];

const toBar = (k: RawKline): Bar => ({
  time: k[0] / 1000,
  open: +k[1],
  high: +k[2],
  low: +k[3],
  close: +k[4],
  volume: +k[5],
});

/** A WebSocket that reconnects with backoff until closed by the caller. */
function resilientSocket(url: string, onMessage: (data: unknown) => void, onStatus?: (s: FeedStatus) => void) {
  let ws: WebSocket | null = null;
  let closed = false;
  let retry = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const open = () => {
    onStatus?.(retry ? "reconnecting" : "connecting");
    ws = new WebSocket(url);
    ws.onopen = () => {
      retry = 0;
      onStatus?.("live");
    };
    ws.onmessage = (e) => onMessage(JSON.parse(e.data as string));
    ws.onclose = () => {
      if (closed) return;
      onStatus?.("reconnecting");
      timer = setTimeout(open, Math.min(15000, 1000 * 2 ** retry++));
    };
  };
  open();
  return () => {
    closed = true;
    clearTimeout(timer);
    ws?.close();
  };
}

let symbolCache: Promise<SymbolInfo[]> | null = null;

export const binance: Datafeed = {
  symbols() {
    symbolCache ??= fetch(`${REST}/exchangeInfo?permissions=SPOT&symbolStatus=TRADING`)
      .then((r) => {
        if (!r.ok) throw new Error(`exchangeInfo ${r.status}`);
        return r.json();
      })
      .then((j: { symbols: { symbol: string; baseAsset: string; quoteAsset: string }[] }) =>
        j.symbols.map((s) => ({ symbol: s.symbol, base: s.baseAsset, quote: s.quoteAsset })),
      )
      .catch((e) => {
        symbolCache = null;
        throw e;
      });
    return symbolCache;
  },

  async history(symbol, tf, { endTime, limit = 1000 } = {}) {
    const q = new URLSearchParams({ symbol, interval: tf, limit: String(limit) });
    if (endTime) q.set("endTime", String(endTime * 1000 - 1));
    const r = await fetch(`${REST}/klines?${q}`);
    if (!r.ok) throw new Error(`klines ${r.status}`);
    return ((await r.json()) as RawKline[]).map(toBar);
  },

  subscribeBars(symbol, tf, onBar, onStatus) {
    return resilientSocket(
      `${WS}/ws/${symbol.toLowerCase()}@kline_${tf}`,
      (m) => {
        const k = (m as { k: { t: number; o: string; h: string; l: string; c: string; v: string } }).k;
        onBar({ time: k.t / 1000, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v });
      },
      onStatus,
    );
  },

  subscribeTickers(symbols, onTicker) {
    if (!symbols.length) return () => {};
    const streams = symbols.map((s) => `${s.toLowerCase()}@miniTicker`).join("/");
    // Seed with a REST snapshot so the list isn't empty until the first tick.
    fetch(`${REST}/ticker/24hr?type=MINI&symbols=${encodeURIComponent(JSON.stringify(symbols))}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: { symbol: string; lastPrice: string; openPrice: string }[]) =>
        rows.forEach((t) => onTicker(mkTicker(t.symbol, +t.lastPrice, +t.openPrice))),
      )
      .catch(() => {});
    return resilientSocket(`${WS}/stream?streams=${streams}`, (m) => {
      const d = (m as { data: { s: string; c: string; o: string } }).data;
      onTicker(mkTicker(d.s, +d.c, +d.o));
    });
  },
};

const mkTicker = (symbol: string, last: number, open: number): Ticker => ({
  symbol,
  last,
  open,
  changePct: open ? ((last - open) / open) * 100 : 0,
});

/** Price precision that reads well across BTC (60000) and meme coins (0.00001). */
export function priceDecimals(p: number) {
  if (p >= 10 || p === 0) return 2;
  if (p >= 1) return 4;
  return Math.min(10, Math.ceil(-Math.log10(p)) + 3);
}

export const fmtPrice = (p: number) => p.toFixed(priceDecimals(p));
