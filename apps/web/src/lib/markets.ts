// Everything that isn't crypto: forex, indices, metals, energy, agriculture,
// index futures, stocks and ETFs. Data comes through our server from London
// Strategic Edge when a key is configured (deep history, spot metals) and from
// Yahoo Finance otherwise. Symbols carry a prefix ("FX:EURUSD", "INDEX:SPX") so
// they can't collide with Binance pairs, which stay bare ("BTCUSDT").
import { binance, fmtPrice, type Bar, type Datafeed, type FeedStatus, type SymbolInfo, type Ticker, type Timeframe } from "./binance";

export type Category = "crypto" | "forex" | "indices" | "futures" | "metals" | "energy" | "agri" | "stocks" | "etf";

export const CATEGORIES: { id: Category | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "crypto", label: "Crypto" },
  { id: "forex", label: "Forex" },
  { id: "indices", label: "Indices" },
  { id: "metals", label: "Metals" },
  { id: "energy", label: "Energy" },
  { id: "agri", label: "Agriculture" },
  { id: "futures", label: "Futures" },
  { id: "stocks", label: "Stocks" },
  { id: "etf", label: "ETFs" },
];

export interface Instrument {
  /** App symbol, e.g. "FX:EURUSD". */
  id: string;
  /** Yahoo ticker, e.g. "EURUSD=X". */
  yahoo: string;
  /** Short display ticker, e.g. "EURUSD". */
  ticker: string;
  name: string;
  cat: Category;
  exchange: string;
  /** ISO country code (indices) or currency pair, used for the flag icon. */
  country?: string;
  decimals?: number;
}

// ---------- catalogue ----------

const CCY_NAME: Record<string, string> = {
  EUR: "Euro", USD: "U.S. Dollar", GBP: "British Pound", JPY: "Japanese Yen", CHF: "Swiss Franc", AUD: "Australian Dollar", CAD: "Canadian Dollar",
  NZD: "New Zealand Dollar", CNH: "Chinese Yuan (offshore)", HKD: "Hong Kong Dollar", SGD: "Singapore Dollar", SEK: "Swedish Krona", NOK: "Norwegian Krone",
  DKK: "Danish Krone", PLN: "Polish Zloty", HUF: "Hungarian Forint", CZK: "Czech Koruna", TRY: "Turkish Lira", ZAR: "South African Rand", MXN: "Mexican Peso",
  INR: "Indian Rupee", THB: "Thai Baht", ILS: "Israeli Shekel", BRL: "Brazilian Real", KRW: "South Korean Won",
};

const FX_PAIRS = [
  // majors
  "EURUSD", "GBPUSD", "USDJPY", "USDCHF", "AUDUSD", "USDCAD", "NZDUSD",
  // crosses
  "EURGBP", "EURJPY", "EURCHF", "EURAUD", "EURCAD", "EURNZD", "GBPJPY", "GBPCHF", "GBPAUD", "GBPCAD", "GBPNZD",
  "AUDJPY", "AUDCHF", "AUDCAD", "AUDNZD", "CADJPY", "CADCHF", "CHFJPY", "NZDJPY", "NZDCHF", "NZDCAD",
  // exotics
  "USDCNH", "USDHKD", "USDSGD", "USDSEK", "USDNOK", "USDDKK", "USDPLN", "USDHUF", "USDCZK", "USDTRY", "USDZAR", "USDMXN",
  "USDINR", "USDTHB", "USDILS", "USDBRL", "USDKRW", "EURTRY", "EURNOK", "EURSEK", "EURPLN", "EURHUF",
];

const fx = (p: string): Instrument => ({
  id: `FX:${p}`,
  yahoo: `${p}=X`,
  ticker: p,
  name: `${CCY_NAME[p.slice(0, 3)] ?? p.slice(0, 3)} / ${CCY_NAME[p.slice(3)] ?? p.slice(3)}`,
  cat: "forex",
  exchange: "Forex",
  country: p,
  decimals: /JPY|HUF|KRW|INR|THB/.test(p.slice(3)) ? 3 : 5,
});

type Row = [id: string, yahoo: string, name: string, exchange: string, country?: string];
const make = (cat: Category, rows: Row[]): Instrument[] =>
  rows.map(([id, yahoo, name, exchange, country]) => ({ id, yahoo, ticker: id.slice(id.indexOf(":") + 1), name, cat, exchange, country }));

export const CATALOGUE: Instrument[] = [
  ...FX_PAIRS.map(fx),
  ...make("indices", [
    ["INDEX:SPX", "^GSPC", "S&P 500", "S&P", "us"],
    ["INDEX:NDX", "^NDX", "Nasdaq 100", "Nasdaq", "us"],
    ["INDEX:DJI", "^DJI", "Dow Jones Industrial Average", "DJ", "us"],
    ["INDEX:IXIC", "^IXIC", "Nasdaq Composite", "Nasdaq", "us"],
    ["INDEX:RUT", "^RUT", "Russell 2000", "Russell", "us"],
    ["INDEX:VIX", "^VIX", "CBOE Volatility Index", "CBOE", "us"],
    ["INDEX:DXY", "DX-Y.NYB", "U.S. Dollar Index", "ICE", "us"],
    ["INDEX:UKX", "^FTSE", "FTSE 100", "LSE", "gb"],
    ["INDEX:DAX", "^GDAXI", "DAX 40", "Xetra", "de"],
    ["INDEX:CAC", "^FCHI", "CAC 40", "Euronext", "fr"],
    ["INDEX:SX5E", "^STOXX50E", "Euro Stoxx 50", "Stoxx", "eu"],
    ["INDEX:IBEX", "^IBEX", "IBEX 35", "BME", "es"],
    ["INDEX:FTSEMIB", "FTSEMIB.MI", "FTSE MIB", "Borsa Italiana", "it"],
    ["INDEX:AEX", "^AEX", "AEX", "Euronext", "nl"],
    ["INDEX:SMI", "^SSMI", "Swiss Market Index", "SIX", "ch"],
    ["INDEX:NI225", "^N225", "Nikkei 225", "TSE", "jp"],
    ["INDEX:HSI", "^HSI", "Hang Seng", "HKEX", "hk"],
    ["INDEX:SSE", "000001.SS", "Shanghai Composite", "SSE", "cn"],
    ["INDEX:KOSPI", "^KS11", "KOSPI", "KRX", "kr"],
    ["INDEX:TAIEX", "^TWII", "Taiwan Weighted", "TWSE", "tw"],
    ["INDEX:SENSEX", "^BSESN", "BSE Sensex", "BSE", "in"],
    ["INDEX:NIFTY", "^NSEI", "Nifty 50", "NSE", "in"],
    ["INDEX:ASX200", "^AXJO", "S&P/ASX 200", "ASX", "au"],
    ["INDEX:TSX", "^GSPTSE", "S&P/TSX Composite", "TSX", "ca"],
    ["INDEX:IBOV", "^BVSP", "Ibovespa", "B3", "br"],
    ["INDEX:IPC", "^MXX", "S&P/BMV IPC", "BMV", "mx"],
  ]),
  ...make("metals", [
    ["COMEX:XAUUSD", "GC=F", "Gold", "Metals"],
    ["COMEX:XAGUSD", "SI=F", "Silver", "Metals"],
    ["NYMEX:XPTUSD", "PL=F", "Platinum", "Metals"],
    ["NYMEX:XPDUSD", "PA=F", "Palladium", "Metals"],
    ["COMEX:COPPER", "HG=F", "Copper", "Metals"],
    ["COMEX:ALUMINUM", "ALI=F", "Aluminum", "Metals"],
  ]),
  ...make("energy", [
    ["NYMEX:USOIL", "CL=F", "WTI Crude Oil", "NYMEX"],
    ["ICE:UKOIL", "BZ=F", "Brent Crude Oil", "ICE"],
    ["NYMEX:NATGAS", "NG=F", "Natural Gas", "NYMEX"],
    ["NYMEX:GASOLINE", "RB=F", "RBOB Gasoline", "NYMEX"],
    ["NYMEX:HEATOIL", "HO=F", "Heating Oil", "NYMEX"],
  ]),
  ...make("agri", [
    ["CBOT:CORN", "ZC=F", "Corn", "CBOT"],
    ["CBOT:WHEAT", "ZW=F", "Wheat", "CBOT"],
    ["CBOT:SOYBEAN", "ZS=F", "Soybeans", "CBOT"],
    ["CBOT:SOYOIL", "ZL=F", "Soybean Oil", "CBOT"],
    ["CBOT:SOYMEAL", "ZM=F", "Soybean Meal", "CBOT"],
    ["CBOT:OATS", "ZO=F", "Oats", "CBOT"],
    ["CBOT:RICE", "ZR=F", "Rough Rice", "CBOT"],
    ["ICE:COFFEE", "KC=F", "Coffee", "ICE"],
    ["ICE:COCOA", "CC=F", "Cocoa", "ICE"],
    ["ICE:OJ", "OJ=F", "Orange Juice", "ICE"],
    ["CME:CATTLE", "LE=F", "Live Cattle", "CME"],
    ["CME:HOGS", "HE=F", "Lean Hogs", "CME"],
  ]),
  ...make("futures", [
    ["CME:ES1", "ES=F", "E-mini S&P 500", "CME", "us"],
    ["CME:NQ1", "NQ=F", "E-mini Nasdaq 100", "CME", "us"],
    ["CBOT:YM1", "YM=F", "E-mini Dow", "CBOT", "us"],
    ["CME:RTY1", "RTY=F", "E-mini Russell 2000", "CME", "us"],
    ["CME:6E1", "6E=F", "Euro FX futures", "CME", "eu"],
    ["CME:BTC1", "BTC=F", "Bitcoin futures", "CME"],
  ]),
  ...make("stocks", [
    ["STOCK:AAPL", "AAPL", "Apple", "NASDAQ"],
    ["STOCK:MSFT", "MSFT", "Microsoft", "NASDAQ"],
    ["STOCK:NVDA", "NVDA", "NVIDIA", "NASDAQ"],
    ["STOCK:AMZN", "AMZN", "Amazon", "NASDAQ"],
    ["STOCK:GOOGL", "GOOGL", "Alphabet", "NASDAQ"],
    ["STOCK:META", "META", "Meta Platforms", "NASDAQ"],
    ["STOCK:TSLA", "TSLA", "Tesla", "NASDAQ"],
    ["STOCK:AMD", "AMD", "Advanced Micro Devices", "NASDAQ"],
    ["STOCK:NFLX", "NFLX", "Netflix", "NASDAQ"],
    ["STOCK:COIN", "COIN", "Coinbase", "NASDAQ"],
    ["STOCK:MSTR", "MSTR", "Strategy", "NASDAQ"],
    ["STOCK:JPM", "JPM", "JPMorgan Chase", "NYSE"],
    ["STOCK:BRK-B", "BRK-B", "Berkshire Hathaway B", "NYSE"],
    ["STOCK:V", "V", "Visa", "NYSE"],
  ]),
  ...make("etf", [
    ["ETF:SPY", "SPY", "SPDR S&P 500 ETF", "NYSE Arca"],
    ["ETF:QQQ", "QQQ", "Invesco QQQ", "NASDAQ"],
    ["ETF:IWM", "IWM", "iShares Russell 2000", "NYSE Arca"],
    ["ETF:GLD", "GLD", "SPDR Gold Shares", "NYSE Arca"],
    ["ETF:SLV", "SLV", "iShares Silver Trust", "NYSE Arca"],
    ["ETF:USO", "USO", "United States Oil Fund", "NYSE Arca"],
    ["ETF:TLT", "TLT", "iShares 20+ Year Treasury", "NASDAQ"],
  ]),
];

const byId = new Map(CATALOGUE.map((i) => [i.id, i]));
const byYahoo = new Map(CATALOGUE.map((i) => [i.yahoo, i]));
/** Instruments found through free-text search, remembered for this session. */
const discovered = new Map<string, Instrument>();

export const isMarket = (symbol: string) => symbol.includes(":");

/** Full instrument info for an app symbol, or null for crypto (Binance) symbols. */
export function instrument(symbol: string): Instrument | null {
  if (!isMarket(symbol)) return null;
  const hit = byId.get(symbol) ?? discovered.get(symbol);
  if (hit) return hit;
  // Unknown but well-formed (e.g. a watchlist entry from a search last session).
  const [prefix, rest] = [symbol.slice(0, symbol.indexOf(":")), symbol.slice(symbol.indexOf(":") + 1)];
  if (prefix === "FX") return fx(rest);
  const cat: Category = prefix === "ETF" ? "etf" : prefix === "INDEX" ? "indices" : prefix === "FUT" ? "futures" : "stocks";
  return { id: symbol, yahoo: rest, ticker: rest.replace(/^\^/, "").replace(/=F$/, ""), name: rest, cat, exchange: "" };
}

/** Short label for the UI: "EURUSD", "SPX", "BTCUSDT". */
export const displaySymbol = (symbol: string) => instrument(symbol)?.ticker ?? symbol;

/** Price decimals for symbols whose quote convention we know (forex pips). */
export const symbolDecimals = (symbol: string) => instrument(symbol)?.decimals;

/** Turns a Yahoo search hit into an app instrument, reusing catalogue ids. */
export function fromSearch(hit: { symbol: string; name: string; type: string; exchange: string }): Instrument {
  const known = byYahoo.get(hit.symbol);
  if (known) return known;
  let inst: Instrument;
  if (hit.type === "CURRENCY" && /^[A-Z]{6}=X$/.test(hit.symbol)) inst = fx(hit.symbol.slice(0, 6));
  else {
    const [prefix, cat]: [string, Category] =
      hit.type === "ETF" ? ["ETF", "etf"] : hit.type === "INDEX" ? ["INDEX", "indices"] : hit.type === "FUTURE" ? ["FUT", "futures"] : ["STOCK", "stocks"];
    inst = {
      id: `${prefix}:${hit.symbol}`,
      yahoo: hit.symbol,
      ticker: hit.symbol.replace(/^\^/, "").replace(/=F$/, ""),
      name: hit.name,
      cat,
      exchange: hit.exchange,
    };
  }
  discovered.set(inst.id, inst);
  return inst;
}

export async function searchRemote(q: string, signal?: AbortSignal): Promise<Instrument[]> {
  const r = await fetch(`/api/market/search?q=${encodeURIComponent(q)}`, { signal });
  if (!r.ok) throw new Error(`search ${r.status}`);
  const hits = (await r.json()) as { symbol: string; name: string; type: string; exchange: string }[];
  return hits.filter((h) => h.type !== "CRYPTOCURRENCY").map(fromSearch);
}

// ---------- data sources ----------

const DAY = 86_400;
const now = () => Date.now() / 1000;
type Raw = [number, number, number, number, number, number];
type Source = "oanda" | "lse" | "yahoo";

/** Folds source candles into app-timeframe buckets (also merges a provider's unaligned "latest" point). */
function fold(rows: Raw[], bucket: (t: number) => number): Bar[] {
  const out: Bar[] = [];
  for (const [t, o, h, l, c, v] of rows) {
    const time = bucket(t);
    const last = out[out.length - 1];
    if (last && last.time === time) {
      last.high = Math.max(last.high, h);
      last.low = Math.min(last.low, l);
      last.close = c;
      last.volume += v;
    } else if (!last || time > last.time) out.push({ time, open: o, high: h, low: l, close: c, volume: v });
  }
  return out;
}

/** Calendar buckets for daily-and-up bars, given each bar's calendar day at 00:00 UTC. */
function calendarBucket(tf: Timeframe, day: number) {
  if (tf === "1d") return day;
  if (tf === "3d") return Math.floor(day / (3 * DAY)) * 3 * DAY;
  if (tf === "1w") return day - ((new Date(day * 1000).getUTCDay() + 6) % 7) * DAY; // Monday
  const d = new Date(day * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
}

const isCalendar = (tf: Timeframe) => tf === "1d" || tf === "3d" || tf === "1w" || tf === "1M";

class HttpError extends Error {
  constructor(public status: number, public code: string) {
    super(`${status} ${code}`);
  }
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { signal });
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new HttpError(r.status, j?.error ?? "");
  }
  return r.json() as Promise<T>;
}

// ----- Yahoo -----

/** How each app timeframe is built from a Yahoo interval, and how far back Yahoo allows. */
const YPLAN: Record<Timeframe, { iv: string; sec: number; span: number; maxBack: number }> = {
  "1m": { iv: "1m", sec: 60, span: 5 * DAY, maxBack: 29 * DAY },
  "3m": { iv: "1m", sec: 180, span: 7 * DAY, maxBack: 29 * DAY },
  "5m": { iv: "5m", sec: 300, span: 20 * DAY, maxBack: 59 * DAY },
  "15m": { iv: "15m", sec: 900, span: 59 * DAY, maxBack: 59 * DAY },
  "30m": { iv: "30m", sec: 1800, span: 59 * DAY, maxBack: 59 * DAY },
  "1h": { iv: "60m", sec: 3600, span: 180 * DAY, maxBack: 729 * DAY },
  "2h": { iv: "60m", sec: 7200, span: 360 * DAY, maxBack: 729 * DAY },
  "4h": { iv: "60m", sec: 14_400, span: 729 * DAY, maxBack: 729 * DAY },
  "6h": { iv: "60m", sec: 21_600, span: 729 * DAY, maxBack: 729 * DAY },
  "12h": { iv: "60m", sec: 43_200, span: 729 * DAY, maxBack: 729 * DAY },
  "1d": { iv: "1d", sec: DAY, span: 8 * 365 * DAY, maxBack: Infinity },
  "3d": { iv: "1d", sec: 3 * DAY, span: 20 * 365 * DAY, maxBack: Infinity },
  "1w": { iv: "1wk", sec: 7 * DAY, span: 40 * 365 * DAY, maxBack: Infinity },
  "1M": { iv: "1mo", sec: 30 * DAY, span: 100 * 365 * DAY, maxBack: Infinity },
};

async function yahooBars(inst: Instrument, tf: Timeframe, period1: number, period2: number, signal?: AbortSignal): Promise<Bar[]> {
  const p = YPLAN[tf];
  const q = new URLSearchParams({ symbol: inst.yahoo, interval: p.iv, period1: String(Math.floor(period1)), period2: String(Math.floor(period2)) });
  const { bars, meta } = await getJson<{ bars: Raw[]; meta: { gmtoffset?: number } }>(`/api/market/chart?${q}`, signal);
  const off = meta.gmtoffset ?? 0;
  // Yahoo stamps daily bars at the session open; use the exchange's calendar date.
  return fold(bars, isCalendar(tf) ? (t) => calendarBucket(tf, Math.floor((t + off) / DAY) * DAY) : (t) => Math.floor(t / p.sec) * p.sec);
}

// ----- London Strategic Edge -----

const LPLAN: Record<Timeframe, { tf: string; sec: number; span: number }> = {
  "1m": { tf: "1m", sec: 60, span: 1 * DAY },
  "3m": { tf: "3m", sec: 180, span: 3 * DAY },
  "5m": { tf: "5m", sec: 300, span: 5 * DAY },
  "15m": { tf: "15m", sec: 900, span: 15 * DAY },
  "30m": { tf: "30m", sec: 1800, span: 30 * DAY },
  "1h": { tf: "1h", sec: 3600, span: 60 * DAY },
  "2h": { tf: "1h", sec: 7200, span: 120 * DAY },
  "4h": { tf: "4h", sec: 14_400, span: 240 * DAY },
  "6h": { tf: "1h", sec: 21_600, span: 360 * DAY },
  "12h": { tf: "1h", sec: 43_200, span: 720 * DAY },
  "1d": { tf: "1d", sec: DAY, span: 6 * 365 * DAY },
  "3d": { tf: "1d", sec: 3 * DAY, span: 15 * 365 * DAY },
  "1w": { tf: "1w", sec: 7 * DAY, span: 30 * 365 * DAY },
  "1M": { tf: "1mo", sec: 30 * DAY, span: 100 * 365 * DAY },
};

// LSE stamps a daily candle at its first traded minute in UTC: 13:30 for NYSE,
// 21:00–22:00 of the day before for forex. Shifting by 6 h lands every market on its trading date.
const lseBucket = (tf: Timeframe) => {
  const sec = LPLAN[tf].sec;
  return isCalendar(tf) ? (t: number) => calendarBucket(tf, Math.floor((t + 6 * 3600) / DAY) * DAY) : (t: number) => Math.floor(t / sec) * sec;
};

/** [market, symbol candidates] in LSE's spelling. Lists are checked against /v3/pairs before use. */
function lseCandidates(inst: Instrument): [market: string, symbols: string[]][] {
  const t = inst.ticker;
  switch (inst.cat) {
    case "forex":
      return [["forex", [`${t.slice(0, 3)}_${t.slice(3)}`]]];
    case "metals": {
      const m: Record<string, string[]> = {
        XAUUSD: ["XAU/USD", "XAUUSD", "GOLD"], XAGUSD: ["XAG/USD", "XAGUSD", "SILVER"], XPTUSD: ["XPT/USD", "XPTUSD", "PLATINUM"],
        XPDUSD: ["XPD/USD", "XPDUSD", "PALLADIUM"], COPPER: ["COPPER", "XCU/USD", "HG"], ALUMINUM: ["ALUMINUM", "ALUMINIUM", "XAL/USD"],
      };
      return [["commodities", m[t] ?? [t]], ["futures", m[t] ?? [t]]];
    }
    case "energy": {
      const m: Record<string, string[]> = {
        USOIL: ["WTI/USD", "WTI", "USOIL", "CRUDEOIL", "CL"], UKOIL: ["BRENT/USD", "BRENT", "UKOIL", "BRENTOIL"], NATGAS: ["NATGAS", "NATGAS/USD", "NATURALGAS", "NG"],
        GASOLINE: ["GASOLINE", "RBOB"], HEATOIL: ["HEATINGOIL", "HEATOIL"],
      };
      return [["commodities", m[t] ?? [t]], ["futures", m[t] ?? [t]]];
    }
    case "agri": {
      const m: Record<string, string[]> = { SOYBEAN: ["SOYBEAN", "SOYBEANS"], CATTLE: ["CATTLE", "LIVECATTLE"], HOGS: ["HOGS", "LEANHOGS"], OJ: ["OJ", "ORANGEJUICE"] };
      return [["commodities", m[t] ?? [t]], ["futures", m[t] ?? [t]]];
    }
    case "indices": {
      const m: Record<string, string[]> = {
        SPX: ["SPX", "US500"], NDX: ["NDX", "NAS100", "US100"], DJI: ["DJI", "DJIA", "US30"], IXIC: ["IXIC", "COMP"], RUT: ["RUT", "US2000"], DXY: ["DXY", "USDX"],
        UKX: ["UKX", "FTSE", "UK100"], DAX: ["DAX", "GER40", "DE40"], CAC: ["CAC", "PX1", "FRA40"], SX5E: ["SX5E", "STOXX50", "EU50"], IBEX: ["IBEX", "ESP35"],
        FTSEMIB: ["FTSEMIB", "IT40"], AEX: ["AEX", "NL25"], SMI: ["SMI", "SWI20"], NI225: ["NI225", "N225", "NKY", "JP225"], HSI: ["HSI", "HK50"],
        SSE: ["SSE", "SHCOMP", "000001"], KOSPI: ["KOSPI", "KS11"], TAIEX: ["TAIEX", "TWII"], SENSEX: ["SENSEX"], NIFTY: ["NIFTY", "NIFTY50"],
        ASX200: ["ASX200", "XJO", "AUS200"], TSX: ["TSX", "GSPTSE"], IBOV: ["IBOV", "IBOVESPA"], IPC: ["IPC", "MXX"],
      };
      return [["indices", m[t] ?? [t]]];
    }
    case "futures": {
      const m: Record<string, string[]> = { ES1: ["SP500"], NQ1: ["NASDAQ100"], YM1: ["DOW"], RTY1: ["RUSSELL2000", "RUSSELL"], "6E1": ["EURO", "EURUSD"], BTC1: ["BITCOIN", "BTC"] };
      return [["futures", m[t] ?? [t]]];
    }
    case "stocks":
    case "etf":
      // Too many to list; a wrong guess simply falls back to Yahoo.
      return /^[A-Z0-9.-]{1,10}$/.test(inst.yahoo) ? [["us_stocks", [inst.yahoo.replace("-", ".")]]] : [];
    default:
      return [];
  }
}

// ----- OANDA (real-time forex, metals, index CFDs, energy) -----

const OPLAN: Record<Timeframe, { g: string; sec: number }> = {
  "1m": { g: "M1", sec: 60 },
  "3m": { g: "M1", sec: 180 },
  "5m": { g: "M5", sec: 300 },
  "15m": { g: "M15", sec: 900 },
  "30m": { g: "M30", sec: 1800 },
  "1h": { g: "H1", sec: 3600 },
  "2h": { g: "H2", sec: 7200 },
  "4h": { g: "H4", sec: 14_400 },
  "6h": { g: "H6", sec: 21_600 },
  "12h": { g: "H12", sec: 43_200 },
  "1d": { g: "D", sec: DAY },
  "3d": { g: "D", sec: 3 * DAY },
  "1w": { g: "W", sec: 7 * DAY },
  "1M": { g: "M", sec: 30 * DAY },
};
// OANDA's daily/weekly/monthly candles are aligned to 00:00 UTC (the server asks for that).
const oandaBucket = (tf: Timeframe) => {
  const sec = OPLAN[tf].sec;
  return isCalendar(tf) ? (t: number) => calendarBucket(tf, Math.floor(t / DAY) * DAY) : (t: number) => Math.floor(t / sec) * sec;
};

/** OANDA instrument names to try for one of our instruments (only names the account can price are used). */
function oandaCandidates(inst: Instrument): string[] {
  const t = inst.ticker;
  if (inst.cat === "forex") return [`${t.slice(0, 3)}_${t.slice(3)}`];
  const m: Record<string, string[]> = {
    XAUUSD: ["XAU_USD"], XAGUSD: ["XAG_USD"], XPTUSD: ["XPT_USD"], XPDUSD: ["XPD_USD"], COPPER: ["XCU_USD"],
    USOIL: ["WTICO_USD"], UKOIL: ["BCO_USD"], NATGAS: ["NATGAS_USD"],
    CORN: ["CORN_USD"], WHEAT: ["WHEAT_USD"], SOYBEAN: ["SOYBN_USD"],
    SPX: ["SPX500_USD"], NDX: ["NAS100_USD"], DJI: ["US30_USD"], RUT: ["US2000_USD"], DAX: ["DE30_EUR", "DE40_EUR"], UKX: ["UK100_GBP"],
    CAC: ["FR40_EUR"], SX5E: ["EU50_EUR"], NI225: ["JP225_USD", "JP225Y_JPY"], HSI: ["HK33_HKD"], ASX200: ["AU200_AUD"], AEX: ["NL25_EUR"],
    SMI: ["CH20_CHF"], IBEX: ["ESPIX_EUR"], NIFTY: ["IN50_USD"],
  };
  return inst.cat === "metals" || inst.cat === "energy" || inst.cat === "agri" || inst.cat === "indices" ? (m[t] ?? []) : [];
}

let oandaOn: Promise<Set<string>> | null = null;
const oandaInstruments = () =>
  (oandaOn ??= getJson<{ enabled: boolean; instruments: { name: string }[] }>("/api/oanda/status").then(
    (s) => new Set(s.enabled ? s.instruments.map((i) => i.name) : []),
    () => ((oandaOn = null), new Set<string>()),
  ));

async function oandaHistory(name: string, tf: Timeframe, endTime?: number) {
  const q = new URLSearchParams({ instrument: name, granularity: OPLAN[tf].g, count: tf === "3m" ? "4500" : "1500" });
  if (endTime) q.set("to", String(Math.floor(endTime)));
  const { bars } = await getJson<{ bars: Raw[] }>(`/api/oanda/candles?${q}`);
  const out = fold(bars, oandaBucket(tf));
  return endTime ? out.filter((b) => b.time < endTime) : out;
}

async function oandaLatest(name: string, tf: Timeframe, signal?: AbortSignal) {
  const q = new URLSearchParams({ instrument: name, granularity: OPLAN[tf].g });
  const { bars } = await getJson<{ bars: Raw[] }>(`/api/oanda/latest?${q}`, signal);
  return fold(bars, oandaBucket(tf));
}

let lseOn: Promise<boolean> | null = null;
const lseEnabled = () =>
  (lseOn ??= getJson<{ enabled: boolean }>("/api/market/lse/status").then(
    (s) => s.enabled,
    () => ((lseOn = null), false),
  ));

const lseLists = new Map<string, Promise<Set<string>>>();
function lseList(market: string) {
  let p = lseLists.get(market);
  if (!p) {
    p = getJson<{ symbol: string }[]>(`/api/market/lse/symbols?market=${market}`).then(
      (rows) => new Set(rows.map((r) => r.symbol.toUpperCase())),
      () => (lseLists.delete(market), new Set<string>()),
    );
    lseLists.set(market, p);
  }
  return p;
}

/** Where each symbol's data comes from, decided once per session so history and live never mix providers. */
const routes = new Map<string, Promise<{ src: Source; market?: string; symbol?: string }>>();
function route(symbol: string) {
  let r = routes.get(symbol);
  if (!r) {
    r = (async () => {
      const inst = instrument(symbol)!;
      // OANDA first: it's real time. Only instruments the account can price are used.
      const cands = oandaCandidates(inst);
      const priced = cands.length ? await oandaInstruments() : null;
      const oName = priced ? cands.find((n) => priced.has(n)) : undefined;
      if (oName) return { src: "oanda" as const, symbol: oName };
      if (!(await lseEnabled())) return { src: "yahoo" as const };
      for (const [market, cands] of lseCandidates(inst)) {
        if (market === "us_stocks") return { src: "lse" as const, market, symbol: cands[0] };
        const list = await lseList(market);
        const hit = cands.find((c) => list.has(c.toUpperCase()));
        if (hit) return { src: "lse" as const, market, symbol: hit };
      }
      return { src: "yahoo" as const };
    })();
    routes.set(symbol, r);
  }
  return r;
}
/** After a hard LSE refusal for a symbol (unknown, not in plan), use Yahoo for it from now on. */
const demote = (symbol: string) => routes.set(symbol, Promise.resolve({ src: "yahoo" as const }));
const isHard = (e: unknown) => e instanceof HttpError && e.status !== 429 && e.status !== 503 && e.status !== 504;

async function lseBars(market: string, sym: string, tf: Timeframe, from: number, to: number, signal?: AbortSignal) {
  const q = new URLSearchParams({ market, symbol: sym, timeframe: LPLAN[tf].tf, from: String(Math.floor(from)), to: String(Math.floor(to)) });
  const { bars } = await getJson<{ bars: Raw[] }>(`/api/market/lse/candles?${q}`, signal);
  return fold(bars, lseBucket(tf));
}

async function lseLatest(market: string, sym: string, lseTf: string, signal?: AbortSignal) {
  const q = new URLSearchParams({ market, symbol: sym, timeframe: lseTf });
  return (await getJson<{ bars: Raw[] }>(`/api/market/lse/latest?${q}`, signal)).bars;
}

/** Which provider a symbol's chart uses, for the legend: "LSE", "Yahoo · futures"… */
export async function sourceOf(symbol: string): Promise<string> {
  if (!isMarket(symbol)) return "Binance";
  const inst = instOf(symbol);
  const src = (await route(symbol)).src;
  if (src === "oanda") return "OANDA";
  if (src === "lse") return "LSE";
  // Yahoo has no spot metals or energy, so those charts are front-month futures.
  return /=F$/.test(inst.yahoo) && inst.cat !== "futures" ? "Yahoo · futures" : "Yahoo";
}

// ----- the market feed -----

function instOf(symbol: string) {
  const inst = instrument(symbol);
  if (!inst) throw new Error(`not a market symbol: ${symbol}`);
  return inst;
}

async function yahooHistory(inst: Instrument, tf: Timeframe, endTime?: number) {
  const plan = YPLAN[tf];
  const end = endTime ?? now() + 60;
  const floor = now() - plan.maxBack;
  // Weekends and holidays can leave a window empty; widen a couple of times before giving up.
  for (let span = plan.span, tries = 0; tries < 3; span *= 2, tries++) {
    const start = Math.max(end - span, floor);
    if (start >= end - 1) return [];
    const bars = await yahooBars(inst, tf, start, endTime ? end - 1 : end);
    const fresh = endTime ? bars.filter((b) => b.time < endTime) : bars;
    if (fresh.length || start <= floor) return fresh;
  }
  return [];
}

async function lseHistory(market: string, sym: string, tf: Timeframe, endTime?: number) {
  const end = endTime ?? now() + 60;
  for (let span = LPLAN[tf].span, tries = 0; tries < 4; span *= 2, tries++) {
    const bars = await lseBars(market, sym, tf, Math.max(0, end - span), end);
    const fresh = endTime ? bars.filter((b) => b.time < endTime) : bars;
    if (fresh.length) return fresh;
  }
  return [];
}

const marketFeed: Datafeed = {
  async symbols() {
    return CATALOGUE.map((i) => ({ symbol: i.id, base: i.ticker, quote: "" }));
  },

  async history(symbol, tf, { endTime } = {}) {
    const inst = instOf(symbol);
    const r = await route(symbol);
    if (r.src === "oanda") {
      try {
        return await oandaHistory(r.symbol!, tf as Timeframe, endTime);
      } catch (e) {
        if (!isHard(e) || endTime) throw e;
        demote(symbol);
      }
    }
    if (r.src === "lse") {
      try {
        return await lseHistory(r.market!, r.symbol!, tf as Timeframe, endTime);
      } catch (e) {
        // Only switch providers before the chart has data from LSE.
        if (!isHard(e) || endTime) throw e;
        demote(symbol);
      }
    }
    return yahooHistory(inst, tf as Timeframe, endTime);
  },

  subscribeBars(symbol, tf, onBar, onStatus) {
    const t = tf as Timeframe;
    const inst = instOf(symbol);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fails = 0;
    const ctrl = new AbortController();
    onStatus?.("connecting");
    const poll = async () => {
      let every = 5_000;
      try {
        const r = await route(symbol);
        let bars: Bar[];
        if (r.src === "oanda") {
          bars = await oandaLatest(r.symbol!, t, ctrl.signal);
          every = 1_000; // near real time; the server shares each request between viewers
        } else if (r.src === "lse") {
          // LSE's newest-rows call in the source timeframe; fold into the app's.
          bars = fold(await lseLatest(r.market!, r.symbol!, LPLAN[t].tf, ctrl.signal), lseBucket(t));
          every = 10_000; // the free plan allows 60 calls a minute
        } else {
          const p = YPLAN[t];
          // Daily+ bars need a few days of context for the current bucket; intraday needs the current bucket.
          const lookback = isCalendar(t) ? Math.max(p.sec * 2, 10 * DAY) : p.sec * 2 + 600;
          bars = await yahooBars(inst, t, now() - lookback, now() + 60, ctrl.signal);
        }
        if (stopped) return;
        fails = 0;
        onStatus?.("live");
        for (const b of bars.slice(-2)) onBar(b);
      } catch {
        if (stopped) return;
        fails++;
        onStatus?.("reconnecting");
      }
      // Slow down while the tab is hidden, and back off on errors.
      if (!stopped) timer = setTimeout(poll, document.hidden ? 30_000 : Math.min(60_000, every * 2 ** fails));
    };
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
      ctrl.abort();
    };
  },

  subscribeTickers(symbols, onTicker) {
    if (!symbols.length) return () => {};
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const emit = (s: string, last: number, prev: number) =>
      !stopped && onTicker({ symbol: s, last, open: prev, changePct: prev ? ((last - prev) / prev) * 100 : 0 });
    let slowAt = 0;
    const poll = async () => {
      const routed = await Promise.all(symbols.map(async (s) => [s, await route(s)] as const));
      // OANDA refreshes every 2 s; Yahoo/LSE stay on their slower cadence.
      const viaOanda = routed.filter(([, r]) => r.src === "oanda");
      for (let i = 0; i < viaOanda.length && !stopped; i += 40) {
        const chunk = viaOanda.slice(i, i + 40);
        try {
          const j = await getJson<Record<string, { last: number; prevClose: number }>>(`/api/oanda/quotes?instruments=${chunk.map(([, r]) => r.symbol).join(",")}`);
          for (const [s, r] of chunk) {
            const q = j[r.symbol!];
            if (q) emit(s, q.last, q.prevClose);
          }
        } catch {
          /* next poll */
        }
      }
      const viaLse = routed.filter(([, r]) => r.src === "lse");
      const slowEvery = viaLse.length ? 30_000 : 10_000;
      if (Date.now() - slowAt >= slowEvery) {
        slowAt = Date.now();
        const viaYahoo = routed.filter(([, r]) => r.src === "yahoo").map(([s]) => s);
        const byYahoo = new Map(viaYahoo.map((s) => [instOf(s).yahoo, s]));
        const yahoos = [...byYahoo.keys()];
        for (let i = 0; i < yahoos.length && !stopped; i += 20) {
          try {
            const j = await getJson<Record<string, { last: number; prevClose: number }>>(`/api/market/quotes?symbols=${yahoos.slice(i, i + 20).map(encodeURIComponent).join(",")}`);
            for (const [y, q] of Object.entries(j)) {
              const s = byYahoo.get(y);
              if (s) emit(s, q.last, q.prevClose);
            }
          } catch {
            /* next poll */
          }
        }
        for (const [s, r] of viaLse) {
          if (stopped) break;
          try {
            const rows = await lseLatest(r.market!, r.symbol!, "1d");
            const last = rows[rows.length - 1];
            if (last) emit(s, last[4], rows[rows.length - 2]?.[4] ?? last[1]);
          } catch {
            /* next poll */
          }
        }
      }
      if (!stopped) timer = setTimeout(poll, document.hidden ? 60_000 : viaOanda.length ? 2_000 : slowEvery);
    };
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  },
};

// ---------- the feed the app uses: routes each symbol to its source ----------

export const market: Datafeed & { symbols(): Promise<SymbolInfo[]> } = {
  symbols: () => binance.symbols(),
  history: (symbol, tf, opts) => (isMarket(symbol) ? marketFeed : binance).history(symbol, tf, opts),
  subscribeBars: (symbol, tf, onBar, onStatus?: (s: FeedStatus) => void) => (isMarket(symbol) ? marketFeed : binance).subscribeBars(symbol, tf, onBar, onStatus),
  subscribeTickers(symbols, onTicker: (t: Ticker) => void) {
    const ours = symbols.filter(isMarket);
    const theirs = symbols.filter((s) => !isMarket(s));
    const a = binance.subscribeTickers(theirs, onTicker);
    const b = marketFeed.subscribeTickers(ours, onTicker);
    return () => (a(), b());
  },
};

/** Price formatter for a symbol: pip precision for forex, magnitude-based otherwise. */
export function priceFmt(symbol: string) {
  const d = symbolDecimals(symbol);
  return d === undefined ? fmtPrice : (p: number) => p.toFixed(d);
}
