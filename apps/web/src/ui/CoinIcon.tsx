import { memo, useState } from "react";
import { instrument, type Instrument } from "../lib/markets";

const QUOTES = ["FDUSD", "USDT", "USDC", "TUSD", "BUSD", "DAI", "BTC", "ETH", "BNB", "TRY", "EUR", "BRL", "JPY", "USD"];

/** BTCUSDT → { base: "BTC", quote: "USDT" }; FX:EURUSD → { base: "EUR", quote: "USD" }; INDEX:SPX → { base: "SPX", quote: "" } */
export function splitPair(symbol: string) {
  const inst = instrument(symbol);
  if (inst) return inst.cat === "forex" ? { base: inst.ticker.slice(0, 3), quote: inst.ticker.slice(3) } : { base: inst.ticker, quote: "" };
  for (const q of QUOTES) if (symbol.endsWith(q) && symbol.length > q.length) return { base: symbol.slice(0, -q.length), quote: q };
  return { base: symbol, quote: "" };
}

// Crypto icon sources, tried in order. Wide coverage first, then a second set; if both
// miss (new or tiny coins) we show a lettered badge instead.
const coinSources = (c: string) => [
  `https://assets.coincap.io/assets/icons/${c}@2x.png`,
  `https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/${c}.png`,
];

const CCY_FLAG: Record<string, string> = {
  EUR: "eu", USD: "us", GBP: "gb", JPY: "jp", CHF: "ch", AUD: "au", CAD: "ca", NZD: "nz", CNH: "cn", CNY: "cn", HKD: "hk", SGD: "sg", SEK: "se",
  NOK: "no", DKK: "dk", PLN: "pl", HUF: "hu", CZK: "cz", TRY: "tr", ZAR: "za", MXN: "mx", INR: "in", THB: "th", ILS: "il", BRL: "br", KRW: "kr",
};
const flag = (cc: string) => `https://flagcdn.com/w80/${cc}.png`;

// Commodities get a chemical symbol / short mark on a tinted disc.
const MARK: Record<string, [label: string, color: string]> = {
  XAUUSD: ["Au", "#e6b422"], XAGUSD: ["Ag", "#b8c0cc"], XPTUSD: ["Pt", "#9fb3c8"], XPDUSD: ["Pd", "#c9b8a8"], COPPER: ["Cu", "#d9773b"], ALUMINUM: ["Al", "#a9b4c2"],
  USOIL: ["WTI", "#3a3f4a"], UKOIL: ["BR", "#3a3f4a"], NATGAS: ["NG", "#4f8cff"], GASOLINE: ["RB", "#e85d4a"], HEATOIL: ["HO", "#ff8f3a"],
  CORN: ["Co", "#f2c94c"], WHEAT: ["Wh", "#d9b26f"], SOYBEAN: ["Sb", "#a5c46b"], SOYOIL: ["SO", "#c8c46b"], SOYMEAL: ["SM", "#b59a6b"], OATS: ["Oa", "#cdb68a"],
  RICE: ["Ri", "#e8e2cf"], COFFEE: ["Cf", "#7a4b2a"], COCOA: ["Cc", "#5a3a26"], OJ: ["OJ", "#ff9f1c"], CATTLE: ["LC", "#9c6b4e"], HOGS: ["LH", "#e59ab0"],
};

/** Remembers misses so we don't re-request images that don't exist. */
const missing = new Map<string, number>();

function Img({ id, sources, letter, size, round = true }: { id: string; sources: string[]; letter: string; size: number; round?: boolean }) {
  const [src, setSrc] = useState(() => missing.get(id) ?? 0);
  if (src >= sources.length)
    return (
      <span className="coin coin--letter" style={{ width: size, height: size, fontSize: size * 0.42 }}>
        {letter.slice(0, 1)}
      </span>
    );
  return (
    <img
      className={`coin coin--img ${round ? "" : "coin--square"}`}
      src={sources[src]}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => {
        missing.set(id, src + 1);
        setSrc(src + 1);
      }}
    />
  );
}

function Logo({ coin, size }: { coin: string; size: number }) {
  const c = coin.toLowerCase().replace(/^\d+/, ""); // 1000PEPE → pepe
  if (!c) return <Img id="" sources={[]} letter={coin} size={size} />;
  return <Img id={`c:${c}`} sources={coinSources(c)} letter={coin.replace(/^\d+/, "")} size={size} />;
}

function Flag({ cc, size, letter }: { cc?: string; size: number; letter: string }) {
  return <Img id={`f:${cc}`} sources={cc ? [flag(cc)] : []} letter={letter} size={size} />;
}

function Mark({ label, color, size }: { label: string; color: string; size: number }) {
  return (
    <span className="coin coin--mark" style={{ width: size, height: size, fontSize: size * (label.length > 2 ? 0.3 : 0.4), ["--mark" as string]: color }}>
      {label}
    </span>
  );
}

function MarketLogo({ inst, size }: { inst: Instrument; size: number }) {
  switch (inst.cat) {
    case "forex":
      return <Flag cc={CCY_FLAG[inst.ticker.slice(0, 3)]} size={size} letter={inst.ticker} />;
    case "indices":
    case "futures":
      if (inst.country) return <Flag cc={inst.country} size={size} letter={inst.ticker} />;
      if (inst.ticker === "BTC1") return <Logo coin="BTC" size={size} />;
      return <Img id={`s:${inst.yahoo}`} sources={[]} letter={inst.ticker} size={size} />;
    case "stocks":
    case "etf":
      return <Img id={`s:${inst.yahoo}`} sources={[`https://financialmodelingprep.com/image-stock/${encodeURIComponent(inst.yahoo)}.png`]} letter={inst.ticker} size={size} />;
    default: {
      const m = MARK[inst.ticker];
      return m ? <Mark label={m[0]} color={m[1]} size={size} /> : <Img id={`s:${inst.yahoo}`} sources={[]} letter={inst.ticker} size={size} />;
    }
  }
}

/** Instrument logo: coin with quote badge for crypto, flags for forex/indices, logos for stocks, marks for commodities. */
export const CoinIcon = memo(function CoinIcon({ symbol, base, quote, size = 26 }: { symbol?: string; base?: string; quote?: string; size?: number }) {
  const inst = symbol ? instrument(symbol) : null;
  if (inst) {
    const quoteCc = inst.cat === "forex" ? CCY_FLAG[inst.ticker.slice(3)] : undefined;
    return (
      <span className="pair-icon" style={{ width: size, height: size }} title={inst.name}>
        <MarketLogo inst={inst} size={size} />
        {quoteCc && size >= 18 && (
          <span className="pair-icon__quote">
            <Flag cc={quoteCc} size={Math.round(size * 0.48)} letter={inst.ticker.slice(3)} />
          </span>
        )}
      </span>
    );
  }
  const pair = symbol ? splitPair(symbol) : { base: base ?? "", quote: quote ?? "" };
  return (
    <span className="pair-icon" style={{ width: size, height: size }} title={pair.quote ? `${pair.base}/${pair.quote}` : pair.base}>
      <Logo coin={pair.base} size={size} />
      {pair.quote && size >= 18 && (
        <span className="pair-icon__quote">
          <Logo coin={pair.quote} size={Math.round(size * 0.48)} />
        </span>
      )}
    </span>
  );
});
