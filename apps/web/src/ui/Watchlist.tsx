import { AnimatePresence, motion, Reorder } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { fmtPrice, type Ticker } from "../lib/binance";
import { market, symbolDecimals } from "../lib/markets";
import { isSection, sectionId, sectionTitle, useStore } from "../state/store";
import { CoinIcon, splitPair } from "./CoinIcon";
import { Icon } from "./icons";
import { NumberTicker } from "./motion/NumberTicker";
import { panelVariants, spring } from "./motion/presets";

const newSectionId = () => Math.random().toString(36).slice(2, 8);

function SectionRow({ item, count, collapsed, onToggle, editing, onEdited }: { item: string; count: number; collapsed: boolean; onToggle(): void; editing: boolean; onEdited(): void }) {
  const list = useStore((s) => s.watchlist);
  const set = useStore((s) => s.set);
  const [renaming, setRenaming] = useState(editing);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (renaming) input.current?.select();
  }, [renaming]);
  const rename = (title: string) => {
    const clean = title.replace(/\n/g, " ").trim().slice(0, 40) || "Section";
    set({ watchlist: list.map((x) => (x === item ? `#${sectionId(item)}:${clean}` : x)) });
    setRenaming(false);
    onEdited();
  };
  return (
    <div className="watch__section" onDoubleClick={() => setRenaming(true)}>
      <button className={`watch__caret ${collapsed ? "is-collapsed" : ""}`} onClick={onToggle} aria-label={collapsed ? "Expand section" : "Collapse section"} aria-expanded={!collapsed}>
        ▾
      </button>
      {renaming ? (
        <input
          ref={input}
          className="watch__rename"
          defaultValue={sectionTitle(item)}
          maxLength={40}
          onBlur={(e) => rename(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") rename(e.currentTarget.value);
            if (e.key === "Escape") (setRenaming(false), onEdited());
          }}
          onPointerDown={(e) => e.stopPropagation()}
        />
      ) : (
        <span className="watch__title" title="Double-click to rename">
          {sectionTitle(item) || "Section"}
        </span>
      )}
      <span className="watch__count">{count}</span>
      <button
        className="icon-btn watch__rm"
        title="Remove divider (keeps its symbols)"
        onClick={(e) => {
          e.stopPropagation();
          set({ watchlist: list.filter((x) => x !== item) });
        }}
      >
        <Icon.x />
      </button>
    </div>
  );
}

export function Watchlist({ onAdd }: { onAdd(): void }) {
  const items = useStore((s) => s.watchlist);
  const collapsed = useStore((s) => s.watchCollapsed);
  const panes = useStore((s) => s.panes);
  const activePane = useStore((s) => s.activePane);
  const setActive = useStore((s) => s.setActive);
  const set = useStore((s) => s.set);
  const [tickers, setTickers] = useState<Record<string, Ticker>>({});
  const [menu, setMenu] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const symbols = items.filter((x) => !isSection(x));

  useEffect(() => {
    // Batch ticks into one render per frame; miniTicker can be chatty.
    let pending: Record<string, Ticker> = {};
    let raf = 0;
    const unsub = market.subscribeTickers(symbols, (t) => {
      pending[t.symbol] = t;
      raf ||= requestAnimationFrame(() => {
        const batch = pending;
        pending = {};
        raf = 0;
        setTickers((prev) => ({ ...prev, ...batch }));
      });
    });
    return () => {
      unsub();
      cancelAnimationFrame(raf);
    };
  }, [symbols.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = panes[activePane]?.symbol;

  // Which section each row belongs to, and how many symbols each section holds.
  const owner: Record<string, string | null> = {};
  const counts: Record<string, number> = {};
  let sec: string | null = null;
  for (const x of items) {
    if (isSection(x)) {
      sec = sectionId(x);
      counts[sec] = 0;
    } else {
      owner[x] = sec;
      if (sec) counts[sec]++;
    }
  }
  const isHidden = (x: string) => !isSection(x) && owner[x] !== null && collapsed.includes(owner[x]!);

  const toggle = (id: string) => set({ watchCollapsed: collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id] });
  const addSection = () => {
    const id = newSectionId();
    set({ watchlist: [...items, `#${id}:New section`] });
    setEditingId(id);
    setMenu(false);
  };

  return (
    <motion.aside className="side glass" {...panelVariants("right")} transition={spring.panel}>
      <header className="side__head">
        <span>Watchlist</span>
        <div className="dropdown" onMouseLeave={() => setMenu(false)}>
          <button className={`icon-btn ${menu ? "on" : ""}`} title="Add" onClick={() => setMenu((v) => !v)} aria-haspopup="menu">
            <Icon.plus />
          </button>
          <AnimatePresence>
            {menu && (
              <motion.div className="menu menu--list watch__menu glass-strong" role="menu" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring.snappy}>
                <button
                  onClick={() => {
                    setMenu(false);
                    onAdd();
                  }}
                >
                  <Icon.search />
                  <span>Add symbol</span>
                </button>
                <button onClick={addSection}>
                  <Icon.list />
                  <span>Add section</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </header>
      <Reorder.Group axis="y" values={items} onReorder={(watchlist) => set({ watchlist })} className="watch" as="div">
        {items.map((item) => {
          if (isSection(item)) {
            const id = sectionId(item);
            return (
              <Reorder.Item key={item.slice(0, item.indexOf(":"))} value={item} as="div" className="watch__item" transition={spring.soft}>
                <SectionRow item={item} count={counts[id] ?? 0} collapsed={collapsed.includes(id)} onToggle={() => toggle(id)} editing={editingId === id} onEdited={() => setEditingId(null)} />
              </Reorder.Item>
            );
          }
          const t = tickers[item];
          const up = (t?.changePct ?? 0) >= 0;
          const { base, quote } = splitPair(item);
          const hidden = isHidden(item);
          return (
            <Reorder.Item key={item} value={item} as="div" className={`watch__item ${hidden ? "is-collapsed" : ""}`} transition={spring.soft} aria-hidden={hidden}>
              <div className={`watch__row ${item === current ? "is-current" : ""}`} onClick={() => setActive({ symbol: item })}>
                <CoinIcon symbol={item} />
                <span className="watch__sym">
                  {base}
                  <em>{quote}</em>
                </span>
                <span className="watch__px">{t ? <NumberTicker value={t.last} format={(p) => { const d = symbolDecimals(item); return d === undefined ? fmtPrice(p) : p.toFixed(d); }} /> : "—"}</span>
                <span className={`watch__chg ${up ? "is-up" : "is-down"}`}>{t ? `${up ? "+" : ""}${t.changePct.toFixed(2)}%` : ""}</span>
                <button
                  className="icon-btn watch__rm"
                  title="Remove"
                  onClick={(e) => {
                    e.stopPropagation();
                    set({ watchlist: items.filter((s) => s !== item) });
                  }}
                >
                  <Icon.x />
                </button>
              </div>
            </Reorder.Item>
          );
        })}
      </Reorder.Group>
    </motion.aside>
  );
}
