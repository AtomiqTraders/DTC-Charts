import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import { INDICATORS, newInstance, type IndicatorDef } from "../indicators/registry";
import { useStore } from "../state/store";
import { Icon } from "./icons";
import { spring } from "./motion/presets";

const CATEGORIES = ["All", "Trend", "Momentum", "Volatility", "Volume"] as const;

export function IndicatorPicker({ onClose, onOpenEditor }: { onClose(): void; onOpenEditor(): void }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<(typeof CATEGORIES)[number]>("All");
  const [flash, setFlash] = useState<string | null>(null);
  const setIndicators = useStore((s) => s.setIndicators);
  const active = useStore((s) => s.panes[s.activePane]);

  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    return INDICATORS.filter((d) => (cat === "All" || d.category === cat) && (!query || `${d.name} ${d.short} ${d.description}`.toLowerCase().includes(query)));
  }, [q, cat]);

  const add = (d: IndicatorDef) => {
    setIndicators((l) => [...l, newInstance(d)]);
    setFlash(d.id);
    setTimeout(() => setFlash((f) => (f === d.id ? null : f)), 900);
  };

  const countOf = (id: string) => active.indicators.filter((i) => i.type === id).length;

  return (
    <motion.div className="overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onPointerDown={onClose}>
      <motion.div className="modal glass-strong" initial={{ opacity: 0, y: -20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -12, scale: 0.98 }} transition={spring.panel} onPointerDown={(e) => e.stopPropagation()}>
        <header className="modal__head">
          <div>
            <h3>Indicators</h3>
            <p>
              Adding to <b>{active.symbol}</b> · {active.tf}
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon.x />
          </button>
        </header>
        <div className="search__input">
          <Icon.search />
          <input autoFocus value={q} placeholder="Search indicators: RSI, bands, trend…" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && onClose()} />
        </div>
        <div className="chips">
          {CATEGORIES.map((c) => (
            <button key={c} className={`chip-btn ${c === cat ? "on" : ""}`} onClick={() => setCat(c)}>
              {c === cat && <motion.span layoutId="cat-pill" className="pills__bg" transition={spring.snappy} />}
              <span className="pills__label">{c}</span>
            </button>
          ))}
        </div>
        <div className="ind-list">
          {list.map((d, i) => (
            <motion.button key={d.id} className="ind-row" onClick={() => add(d)} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: i * 0.015 }}>
              <span className={`ind-row__badge ind-row__badge--${d.category.toLowerCase()}`}>{d.short.slice(0, 4)}</span>
              <span className="ind-row__text">
                <b>{d.name}</b>
                <small>{d.description}</small>
              </span>
              <span className="ind-row__meta">{d.overlay ? "On chart" : "New pane"}</span>
              <span className="ind-row__add">
                <AnimatePresence mode="wait" initial={false}>
                  {flash === d.id ? (
                    <motion.span key="ok" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }} className="ind-row__ok">
                      Added
                    </motion.span>
                  ) : countOf(d.id) ? (
                    <motion.span key="n" className="ind-row__count" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                      {countOf(d.id)} on chart · add
                    </motion.span>
                  ) : (
                    <motion.span key="plus" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                      <Icon.plus />
                    </motion.span>
                  )}
                </AnimatePresence>
              </span>
            </motion.button>
          ))}
          {!list.length && <div className="search__empty">No indicators match “{q}”.</div>}
        </div>
        <footer className="modal__foot modal__foot--actions">
          <span>Need something custom? Write or paste a Pine Script indicator.</span>
          <button className="text-btn text-btn--strong" onClick={onOpenEditor}>
            <Icon.code /> Open Pine editor
          </button>
        </footer>
      </motion.div>
    </motion.div>
  );
}
