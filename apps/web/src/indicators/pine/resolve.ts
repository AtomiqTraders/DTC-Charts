// Main-thread helpers that gather what a script needs before it runs:
// imported libraries (from the scripts store) and bars of other symbols or
// timeframes for request.security() and friends.

import type { Bar, Timeframe } from "../../lib/binance";
import { CATALOGUE, instrument, market } from "../../lib/markets";
import type { BarsIn } from "./interp";

// ---------- libraries ----------

const IMPORT_RE = /^\s*import\s+([\w.-]+\/[\w.-]+\/\d+)(?:\s+as\s+\w+)?\s*$/gm;
const libCache = new Map<string, { at: number; src: Promise<string | null> }>();

function fetchLib(path: string) {
  const hit = libCache.get(path);
  // Short cache so edits to a library show up on the next run.
  if (hit && Date.now() - hit.at < 5000) return hit.src;
  const [user, name] = path.split("/");
  const src = fetch(`/api/scripts/library?name=${encodeURIComponent(name)}&user=${encodeURIComponent(user)}`)
    .then((r) => (r.ok ? (r.json() as Promise<{ source: string }>) : null))
    .then((j) => j?.source ?? null)
    .catch(() => null);
  libCache.set(path, { at: Date.now(), src });
  return src;
}

/** Sources of every library the script imports, recursively (by import path). */
export async function loadLibs(source: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const queue = [source];
  for (let guard = 0; queue.length && guard < 20; guard++) {
    const src = queue.shift()!;
    const paths = [...src.matchAll(IMPORT_RE)].map((m) => m[1]).filter((p) => !(p in out));
    const found = await Promise.all(paths.map(fetchLib));
    paths.forEach((p, i) => {
      if (found[i] !== null) {
        out[p] = found[i]!;
        queue.push(found[i]!);
      }
    });
  }
  return out;
}

export const hasImports = (source: string) => new RegExp(IMPORT_RE.source, "m").test(source);

// ---------- other symbols / timeframes ----------

const CRYPTO_EXCHANGES = new Set(["BINANCE", "BINANCEUS", "BYBIT", "COINBASE", "OKX", "KRAKEN", "BITSTAMP", "MEXC", "KUCOIN", "GATEIO", "BITGET", "BITFINEX", "CRYPTO", "CRYPTOCAP", "HTX", "BINGX", "PHEMEX"]);
const STOCK_EXCHANGES = new Set(["NASDAQ", "NYSE", "AMEX", "ARCA", "NYSEARCA", "BATS", "CBOE", "OTC"]);
const CCY = new Set(["EUR", "USD", "GBP", "JPY", "CHF", "AUD", "CAD", "NZD", "CNH", "CNY", "HKD", "SGD", "SEK", "NOK", "DKK", "PLN", "HUF", "CZK", "TRY", "ZAR", "MXN", "INR", "THB", "ILS", "BRL", "KRW"]);
const ALIASES: Record<string, string> = {
  GOLD: "COMEX:XAUUSD", XAUUSD: "COMEX:XAUUSD", GC: "COMEX:XAUUSD", SILVER: "COMEX:XAGUSD", XAGUSD: "COMEX:XAGUSD", SI: "COMEX:XAGUSD",
  XPTUSD: "NYMEX:XPTUSD", PLATINUM: "NYMEX:XPTUSD", XPDUSD: "NYMEX:XPDUSD", COPPER: "COMEX:COPPER", HG: "COMEX:COPPER",
  USOIL: "NYMEX:USOIL", WTI: "NYMEX:USOIL", CL: "NYMEX:USOIL", WTICOUSD: "NYMEX:USOIL", UKOIL: "ICE:UKOIL", BRENT: "ICE:UKOIL", BCOUSD: "ICE:UKOIL", BZ: "ICE:UKOIL",
  NATGAS: "NYMEX:NATGAS", NG: "NYMEX:NATGAS", NATGASUSD: "NYMEX:NATGAS",
  ES: "CME:ES1", NQ: "CME:NQ1", YM: "CBOT:YM1", RTY: "CME:RTY1", BTC: "CME:BTC1",
  US30: "INDEX:DJI", DJI: "INDEX:DJI", DJIA: "INDEX:DJI", NAS100: "INDEX:NDX", US100: "INDEX:NDX", NDX: "INDEX:NDX", SPX500: "INDEX:SPX", US500: "INDEX:SPX", SPX: "INDEX:SPX",
  GER40: "INDEX:DAX", DE40: "INDEX:DAX", DAX: "INDEX:DAX", UK100: "INDEX:UKX", UKX: "INDEX:UKX", JP225: "INDEX:NI225", NI225: "INDEX:NI225", NKY: "INDEX:NI225",
  DXY: "INDEX:DXY", VIX: "INDEX:VIX", HSI: "INDEX:HSI", FRA40: "INDEX:CAC", CAC40: "INDEX:CAC", EU50: "INDEX:SX5E", SX5E: "INDEX:SX5E", AUS200: "INDEX:ASX200",
};

/** Turns a TradingView-style ticker ("OANDA:XAUUSD", "BINANCE:ETHUSDT", "NASDAQ:AAPL", "CME_MINI:ES1!") into a DTC Charts symbol. */
export function resolveSymbol(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  // Already ours: a catalogue id (COMEX:XAUUSD, INDEX:SPX) or one of our own prefixes.
  if (CATALOGUE.some((i) => i.id === s) || /^(FX|INDEX|STOCK|ETF|FUT):[\w.^=-]+$/.test(s)) return instrument(s) ? s : null;
  const colon = s.indexOf(":");
  const exch = colon > 0 ? s.slice(0, colon).toUpperCase() : "";
  let t = (colon > 0 ? s.slice(colon + 1) : s).toUpperCase().replace(/\.P$/, "").replace(/\d*!$/, "").replace(/PERP$/, "");
  if (CRYPTO_EXCHANGES.has(exch) || /USDT$|USDC$|BUSD$|FDUSD$/.test(t)) {
    if (/USD$/.test(t) && exch !== "BINANCEUS") t += "T";
    return t;
  }
  if (ALIASES[t]) return ALIASES[t];
  if (t.length === 6 && CCY.has(t.slice(0, 3)) && CCY.has(t.slice(3))) return `FX:${t}`;
  const known = CATALOGUE.find((i) => i.ticker === t);
  if (known) return known.id;
  if (STOCK_EXCHANGES.has(exch) || /^[A-Z.]{1,6}$/.test(t)) return `STOCK:${t.replace(".", "-")}`;
  return null;
}

const APP_TF: [Timeframe, number][] = [
  ["1m", 60], ["3m", 180], ["5m", 300], ["15m", 900], ["30m", 1800], ["1h", 3600], ["2h", 7200], ["4h", 14_400],
  ["6h", 21_600], ["12h", 43_200], ["1d", 86_400], ["3d", 259_200], ["1w", 604_800], ["1M", 2_592_000],
];

/** Pine timeframe ("1", "60", "D", "3D", "W", "M", "15m") → seconds, or null for unsupported (seconds/ticks). */
export function pineTfSeconds(tf: string): number | null {
  const app = /^(\d+)([mhdwM])$/.exec(tf);
  if (app) return +app[1] * { m: 60, h: 3600, d: 86_400, w: 604_800, M: 2_592_000 }[app[2] as "m"];
  const m = /^(\d*)([SDWMH]?)$/i.exec(tf.trim());
  if (!m) return null;
  const n = m[1] ? +m[1] : 1;
  switch (m[2].toUpperCase()) {
    case "S": return null;
    case "H": return n * 3600;
    case "D": return n * 86_400;
    case "W": return n * 604_800;
    case "M": return n * 2_592_000;
    default: return n * 60;
  }
}

/** Groups bars into `sec`-long buckets (calendar months for monthly). */
function resample(bars: Bar[], sec: number): Bar[] {
  const monthly = sec % 2_592_000 === 0;
  const months = sec / 2_592_000;
  const out: Bar[] = [];
  for (const b of bars) {
    let start: number;
    if (monthly) {
      const d = new Date(b.time * 1000);
      const mi = d.getUTCFullYear() * 12 + d.getUTCMonth();
      const g = mi - (mi % months);
      start = Date.UTC(Math.floor(g / 12), g % 12, 1) / 1000;
    } else if (sec % 604_800 === 0) {
      // Weeks start on Monday (epoch was a Thursday).
      start = Math.floor((b.time - 345_600) / sec) * sec + 345_600;
    } else start = Math.floor(b.time / sec) * sec;
    const last = out[out.length - 1];
    if (last && last.time === start) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume += b.volume;
    } else out.push({ ...b, time: start });
  }
  return out;
}

const toCols = (bars: Bar[]): BarsIn => ({
  time: bars.map((b) => b.time),
  open: bars.map((b) => b.open),
  high: bars.map((b) => b.high),
  low: bars.map((b) => b.low),
  close: bars.map((b) => b.close),
  volume: bars.map((b) => b.volume),
});

const barsCache = new Map<string, { at: number; p: Promise<BarsIn | null> }>();

async function fetchBars(symbol: string, tf: string): Promise<BarsIn | null> {
  const sec = pineTfSeconds(tf);
  if (!sec) return null;
  // The app timeframe that fits: exact, else the largest one that divides it.
  const exact = APP_TF.find(([, s]) => s === sec);
  const base = exact ?? [...APP_TF].reverse().find(([, s]) => sec % s === 0 && s < sec);
  if (!base) return null;
  let bars = await market.history(symbol, base[0]);
  // A second page gives higher timeframes more history to work with.
  if (bars.length && !exact) {
    const older = await market.history(symbol, base[0], { endTime: bars[0].time }).catch(() => [] as Bar[]);
    bars = older.filter((b) => b.time < bars[0].time).concat(bars);
  }
  return toCols(exact ? bars : resample(bars, sec));
}

/** Bars for each "symbol|tf|mod" key a script asked for. Missing/unsupported keys are left out. */
export async function loadExtra(needs: string[]): Promise<Record<string, BarsIn>> {
  const out: Record<string, BarsIn> = {};
  await Promise.all(
    needs.slice(0, 12).map(async (key) => {
      const [raw, tf] = key.split("|");
      const symbol = resolveSymbol(raw);
      if (!symbol) return;
      let hit = barsCache.get(`${symbol}|${tf}`);
      // Refresh every 30 s so other-symbol data stays current on live charts.
      if (!hit || Date.now() - hit.at > 30_000) {
        hit = { at: Date.now(), p: fetchBars(symbol, tf).catch(() => null) };
        barsCache.set(`${symbol}|${tf}`, hit);
      }
      const bars = await hit.p;
      if (bars?.time.length) out[key] = bars;
    }),
  );
  return out;
}
