import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { TIMEFRAMES, type Timeframe } from "../lib/binance";
import { useStore, type ChartType, type LayoutKind } from "../state/store";
import { CoinIcon } from "./CoinIcon";
import { getSession, signOut } from "../lib/session";
import { displaySymbol } from "../lib/markets";
import { Icon } from "./icons";
import { spring } from "./motion/presets";

const QUICK_TF: Timeframe[] = ["1m", "5m", "15m", "1h", "4h", "1d", "1w"];
const TF_LABEL = (tf: string) => tf.replace("d", "D").replace("w", "W");

const TYPES: { id: ChartType; label: string; icon: keyof typeof Icon }[] = [
  { id: "candles", label: "Candles", icon: "candles" },
  { id: "hollow", label: "Hollow candles", icon: "hollow" },
  { id: "heikin", label: "Heikin Ashi", icon: "heikin" },
  { id: "bars", label: "Bars", icon: "bars" },
  { id: "line", label: "Line", icon: "line" },
  { id: "area", label: "Area", icon: "area" },
];

const LAYOUTS: LayoutKind[] = [1, 2, 3, 4];

export type PanelId = "watchlist" | "settings" | "alerts" | null;

interface Props {
  /** False while the intro plays; the logo then flies in from the intro. */
  brandReady: boolean;
  /** Starts the live guided tour. */
  onHelp(): void;
  panel: PanelId;
  onPanel(p: PanelId): void;
  onSearch(): void;
  onIndicators(): void;
  onEditor(): void;
  onReplay(): void;
}

/** A segmented control with a sliding glass "pill" behind the selected item. */
function Pills<T extends string | number>({ id, items, value, onChange, render, title }: { id: string; items: T[]; value: T; onChange(v: T): void; render(v: T): React.ReactNode; title?(v: T): string }) {
  return (
    <div className="pills">
      {items.map((it) => (
        <button key={String(it)} className={it === value ? "on" : ""} onClick={() => onChange(it)} title={title?.(it)}>
          {it === value && <motion.span layoutId={`pill-${id}`} className="pills__bg" transition={spring.snappy} />}
          <span className="pills__label">{render(it)}</span>
        </button>
      ))}
    </div>
  );
}

/** Compact icon button that opens a small menu of options. */
function IconMenu<T extends string | number>({ items, value, onChange, label, icon, title }: { items: T[]; value: T; onChange(v: T): void; label(v: T): string; icon(v: T): React.ReactNode; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="dropdown" onMouseLeave={() => setOpen(false)}>
      <button className={`icon-btn icon-btn--menu ${open ? "on" : ""}`} onClick={() => setOpen((v) => !v)} title={title} aria-haspopup="menu" aria-expanded={open}>
        {icon(value)}
        <i className="chev" />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="menu menu--list glass-strong" role="menu" initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.97 }} transition={spring.snappy}>
            {items.map((it) => (
              <button
                key={String(it)}
                role="menuitemradio"
                aria-checked={it === value}
                className={it === value ? "on" : ""}
                onClick={() => {
                  onChange(it);
                  setOpen(false);
                }}
              >
                {icon(it)}
                <span>{label(it)}</span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function TopBar({ panel, onPanel, onSearch, onIndicators, onEditor, onReplay, brandReady, onHelp }: Props) {
  const s = useStore();
  const pane = s.panes[s.activePane];
  const [moreTf, setMoreTf] = useState(false);
  const alertCount = useStore((st) => st.alerts.filter((a) => a.active).length);
  const quick = QUICK_TF.includes(pane.tf) ? QUICK_TF : [...QUICK_TF, pane.tf];

  return (
    <motion.header className="topbar glass" initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={spring.panel}>
      <div className="brand" title="DTC Charts">
        <span className="brand__slot">
          {brandReady && (
            <motion.span layoutId="dtc-logo" className="brand__logo" transition={{ type: "spring", stiffness: 140, damping: 20, mass: 0.9 }}>
              <img src="/dtc-logo-192.png" alt="" draggable={false} />
            </motion.span>
          )}
        </span>
        <span className="brand__name">DTC Charts</span>
      </div>

      <button className="symbol-btn" onClick={onSearch} title="Search symbol (or just start typing)">
        <CoinIcon symbol={pane.symbol} size={20} />
        <span>{displaySymbol(pane.symbol)}</span>
      </button>

      <span className="sep" />

      <Pills<Timeframe> id="tf" items={quick} value={pane.tf} onChange={(tf) => s.setActive({ tf })} render={TF_LABEL} />
      <div className="dropdown">
        <button className="icon-btn" onClick={() => setMoreTf((v) => !v)} title="More timeframes">
          ⋯
        </button>
        <AnimatePresence>
          {moreTf && (
            <motion.div className="menu glass-strong" initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.97 }} transition={spring.snappy} onMouseLeave={() => setMoreTf(false)}>
              {TIMEFRAMES.map((tf) => (
                <button key={tf} className={tf === pane.tf ? "on" : ""} onClick={() => (s.setActive({ tf }), setMoreTf(false))}>
                  {TF_LABEL(tf)}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <span className="sep" />

      <IconMenu
        title="Chart type"
        items={TYPES.map((t) => t.id)}
        value={s.chartType}
        onChange={(chartType) => s.set({ chartType })}
        label={(id) => TYPES.find((t) => t.id === id)!.label}
        icon={(id) => {
          const I = Icon[TYPES.find((t) => t.id === id)!.icon];
          return <I />;
        }}
      />

      <span className="sep" />

      <button className="text-btn text-btn--strong" onClick={onIndicators} title="Indicators (/)">
        <Icon.fx /> <span className="lbl">Indicators</span>
      </button>
      <button className="text-btn text-btn--strong" onClick={onEditor} title="Pine Script editor">
        <Icon.code /> <span className="lbl">Pine editor</span>
      </button>
      <button className={`text-btn ${s.showVolume ? "on" : ""}`} onClick={() => s.set({ showVolume: !s.showVolume })}>
        Vol
      </button>
      <button className={`text-btn ${s.logScale ? "on" : ""}`} onClick={() => s.set({ logScale: !s.logScale })} title="Logarithmic scale">
        Log
      </button>
      <button className="text-btn" onClick={onReplay} title="Bar replay">
        <Icon.replay /> <span className="lbl">Replay</span>
      </button>

      <div className="topbar__right">
        <IconMenu
          title="Layout"
          items={LAYOUTS}
          value={s.layout}
          onChange={(layout) => s.set({ layout, activePane: Math.min(s.activePane, layout - 1) })}
          label={(n) => (n === 1 ? "1 chart" : n === 3 ? "3 charts (1 big)" : `${n} charts`)}
          icon={(n) => {
            const I = Icon[`layout${n}` as const];
            return <I />;
          }}
        />
        <span className="sep" />
        <button className="text-btn help-btn" onClick={onHelp} title="How to use DTC Charts: a live guided tour (press ? for shortcuts)">
          <span className="help-btn__q">?</span> <span className="lbl">How to use?</span>
        </button>
        <button className={`icon-btn ${s.performanceMode ? "on" : ""}`} onClick={() => s.set({ performanceMode: !s.performanceMode })} title="Performance mode">
          <Icon.bolt />
        </button>
        <button className={`icon-btn ${panel === "alerts" ? "on" : ""}`} onClick={() => onPanel(panel === "alerts" ? null : "alerts")} title="Alerts">
          <Icon.bell />
          {alertCount > 0 && <span className="badge">{alertCount}</span>}
        </button>
        <button className={`icon-btn ${panel === "watchlist" ? "on" : ""}`} onClick={() => onPanel(panel === "watchlist" ? null : "watchlist")} title="Watchlist">
          <Icon.list />
        </button>
        <button className={`icon-btn ${panel === "settings" ? "on" : ""}`} onClick={() => onPanel(panel === "settings" ? null : "settings")} title="Settings">
          <Icon.settings />
        </button>
        <AccountMenu />
      </div>
    </motion.header>
  );
}

/** Avatar with Home / Sign out. */
function AccountMenu() {
  const [open, setOpen] = useState(false);
  const { mode, user } = getSession();
  return (
    <div className="dropdown account">
      <button className="icon-btn account__btn" onClick={() => setOpen((v) => !v)} title={user ? `Signed in as ${user.name}` : "Account"} aria-expanded={open}>
        {user?.avatar ? <img src={user.avatar} alt="" width={24} height={24} referrerPolicy="no-referrer" /> : <span className="account__initial">{(user?.name ?? "?").slice(0, 1).toUpperCase()}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="menu menu--list glass-strong" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} onMouseLeave={() => setOpen(false)}>
            {user && <small className="account__who">{user.name}</small>}
            <a href="/" className="account__link">
              Home page
            </a>
            {mode === "discord" && <button onClick={signOut}>Sign out</button>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
