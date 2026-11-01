import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { binance, type SymbolInfo } from "../lib/binance";
import { CATALOGUE, CATEGORIES, searchRemote, type Category, type Instrument } from "../lib/markets";
import { useStore } from "../state/store";
import { CoinIcon } from "./CoinIcon";
import { Icon } from "./icons";
import { spring } from "./motion/presets";

type Tab = Category | "all";

interface Row {
  symbol: string;
  title: string;
  quote: string;
  name: string;
  exchange: string;
  cat: Category;
}

const QUOTE_RANK: Record<string, number> = { USDT: 0, USDC: 1, FDUSD: 2, BTC: 3, ETH: 4 };
const CAT_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label])) as Record<Tab, string>;

const cryptoRow = (s: SymbolInfo): Row => ({ symbol: s.symbol, title: s.base, quote: s.quote, name: "", exchange: "Binance · Spot", cat: "crypto" });
const marketRow = (i: Instrument): Row => ({
  symbol: i.id,
  title: i.cat === "forex" ? i.ticker.slice(0, 3) : i.ticker,
  quote: i.cat === "forex" ? i.ticker.slice(3) : "",
  name: i.name,
  exchange: i.exchange,
  cat: i.cat,
});

function rankCrypto(s: SymbolInfo, q: string) {
  const sym = s.symbol;
  let score = 0;
  if (s.base === q) score -= 100;
  else if (sym.startsWith(q)) score -= 60;
  else if (s.base.startsWith(q)) score -= 50;
  else if (sym.includes(q)) score -= 10;
  else return null;
  return score + (QUOTE_RANK[s.quote] ?? 9) * 2 + sym.length * 0.1;
}

function rankMarket(i: Instrument, q: string, words: string) {
  const t = i.ticker.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const name = i.name.toUpperCase();
  if (t === q) return -110;
  if (t.startsWith(q)) return -70 + t.length * 0.1;
  if (words && name.startsWith(words)) return -55;
  if (words && name.includes(words)) return -30;
  if (t.includes(q)) return -15;
  return null;
}

export function SymbolSearch({ initial, onClose }: { initial: string; onClose(): void }) {
  const [q, setQ] = useState(initial);
  const [tab, setTab] = useState<Tab>("all");
  const [crypto, setCrypto] = useState<SymbolInfo[]>([]);
  const [cryptoError, setCryptoError] = useState(false);
  const [remote, setRemote] = useState<Instrument[]>([]);
  const [searching, setSearching] = useState(false);
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const setActive = useStore((s) => s.setActive);
  const watchlist = useStore((s) => s.watchlist);
  const set = useStore((s) => s.set);

  useEffect(() => {
    binance.symbols().then(setCrypto, () => setCryptoError(true));
  }, []);

  const query = q.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const words = q.trim().toUpperCase();

  // Anything not in our lists (any stock, ETF, index…) comes from a live search.
  useEffect(() => {
    setRemote([]);
    if (q.trim().length < 2 || tab === "crypto") return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setSearching(true);
      searchRemote(q.trim(), ctrl.signal)
        .then(setRemote, () => {})
        .finally(() => !ctrl.signal.aborted && setSearching(false));
    }, 300);
    return () => (clearTimeout(t), ctrl.abort(), setSearching(false));
  }, [q, tab]);

  const results = useMemo(() => {
    const inTab = (c: Category) => tab === "all" || tab === c;
    const out: { r: Row; score: number }[] = [];
    if (!query) {
      if (tab === "all") {
        // A taste of every market.
        out.push(...crypto.filter((s) => s.quote === "USDT").slice(0, 8).map((s, k) => ({ r: cryptoRow(s), score: k })));
        for (const c of CATEGORIES.slice(2)) out.push(...CATALOGUE.filter((i) => i.cat === c.id).slice(0, 6).map((i, k) => ({ r: marketRow(i), score: k })));
        return out.map((x) => x.r);
      }
      if (tab === "crypto") return crypto.filter((s) => s.quote === "USDT").slice(0, 80).map(cryptoRow);
      return CATALOGUE.filter((i) => i.cat === tab).map(marketRow);
    }
    if (inTab("crypto"))
      for (const s of crypto) {
        const score = rankCrypto(s, query);
        if (score !== null) out.push({ r: cryptoRow(s), score });
      }
    for (const i of CATALOGUE) {
      if (!inTab(i.cat)) continue;
      const score = rankMarket(i, query, words);
      if (score !== null) out.push({ r: marketRow(i), score: score - 5 }); // a hair ahead of same-ranked crypto
    }
    const seen = new Set(out.map((x) => x.r.symbol));
    remote.forEach((i, k) => {
      if (!seen.has(i.id) && inTab(i.cat)) out.push({ r: marketRow(i), score: 1000 + k });
    });
    return out
      .sort((a, b) => a.score - b.score)
      .slice(0, 80)
      .map((x) => x.r);
  }, [query, words, tab, crypto, remote]);

  useEffect(() => setSel(0), [q, tab]);
  useEffect(() => {
    listRef.current?.querySelectorAll(".search__row")[sel]?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const choose = (r: Row) => {
    setActive({ symbol: r.symbol });
    onClose();
  };
  const toggleWatch = (sym: string) =>
    set({ watchlist: watchlist.includes(sym) ? watchlist.filter((w) => w !== sym) : [...watchlist, sym] });

  const cycleTab = (dir: number) => {
    const ids = CATEGORIES.map((c) => c.id);
    setTab(ids[(ids.indexOf(tab) + dir + ids.length) % ids.length]);
  };

  // Group headings on the "All" tab so mixed results stay scannable.
  let lastCat: Category | null = null;

  return (
    <motion.div className="overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onPointerDown={onClose}>
      <motion.div
        className="search glass-strong"
        initial={{ opacity: 0, y: -20, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -12, scale: 0.98 }}
        transition={spring.panel}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="search__input">
          <Icon.search />
          <input
            autoFocus
            value={q}
            placeholder="Search: BTC, EURUSD, gold, SPX, Apple…"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") (e.preventDefault(), setSel((i) => Math.min(results.length - 1, i + 1)));
              else if (e.key === "ArrowUp") (e.preventDefault(), setSel((i) => Math.max(0, i - 1)));
              else if (e.key === "Tab") (e.preventDefault(), cycleTab(e.shiftKey ? -1 : 1));
              else if (e.key === "Enter" && results[sel]) choose(results[sel]);
              else if (e.key === "Escape") onClose();
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="search__tabs" role="tablist">
          {CATEGORIES.map((c) => (
            <button key={c.id} role="tab" aria-selected={tab === c.id} className={`search__tab ${tab === c.id ? "is-on" : ""}`} onClick={() => setTab(c.id)}>
              {tab === c.id && <motion.span layoutId="search-tab" className="search__tab-bg" transition={spring.snappy} />}
              <span>{c.label}</span>
            </button>
          ))}
        </div>
        <div className="search__list" ref={listRef}>
          {tab === "crypto" && cryptoError && <div className="search__empty">Couldn't reach Binance. Check your connection.</div>}
          {tab === "crypto" && !cryptoError && !crypto.length && <div className="search__empty">Loading markets…</div>}
          {!results.length && !(tab === "crypto" && (cryptoError || !crypto.length)) && (
            <div className="search__empty">{searching ? "Searching…" : "No matches"}</div>
          )}
          {results.map((r, i) => {
            const head = tab === "all" && r.cat !== lastCat ? CAT_LABEL[r.cat] : null;
            lastCat = r.cat;
            return (
              <div key={r.symbol} className="search__group">
                {head && <div className="search__head">{head}</div>}
                <div className={`search__row ${i === sel ? "is-sel" : ""}`} onMouseEnter={() => setSel(i)} onClick={() => choose(r)}>
                  {r.cat === "crypto" ? <CoinIcon base={r.title} quote={r.quote} /> : <CoinIcon symbol={r.symbol} />}
                  <span className="search__sym">
                    {r.title}
                    {r.quote && <em>/{r.quote}</em>}
                    {r.name && <small>{r.name}</small>}
                  </span>
                  <span className="search__ex">{r.exchange}</span>
                  <button
                    className={`icon-btn ${watchlist.includes(r.symbol) ? "is-starred" : ""}`}
                    title="Watchlist"
                    onClick={(e) => (e.stopPropagation(), toggleWatch(r.symbol))}
                  >
                    <Icon.star />
                  </button>
                </div>
              </div>
            );
          })}
          {searching && results.length > 0 && <div className="search__more">Searching more markets…</div>}
        </div>
        <div className="search__foot">
          <span>
            <kbd>Tab</kbd> switch market
          </span>
          <span>Forex, indices, commodities and stocks via Yahoo Finance (may be delayed)</span>
        </div>
      </motion.div>
    </motion.div>
  );
}
