import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { askNotificationPermission, CONDITION_LABEL, useToasts } from "../lib/alerts";
import { fmtPrice } from "../lib/binance";
import { isSymbol } from "../lib/sanitize";
import { useStore, type Alert, type AlertCondition } from "../state/store";
import { Icon } from "./icons";
import { panelVariants, spring } from "./motion/presets";

export interface AlertDraft {
  id?: string;
  symbol: string;
  price: number;
  condition?: AlertCondition;
  message?: string;
}

export function AlertDialog({ draft, onClose }: { draft: AlertDraft; onClose(): void }) {
  const setAlerts = useStore((s) => s.setAlerts);
  const existing = useStore((s) => s.alerts.find((a) => a.id === draft.id));
  const [symbol, setSymbol] = useState(existing?.symbol ?? draft.symbol);
  const [price, setPrice] = useState(String(existing?.price ?? +draft.price.toPrecision(8)));
  const [condition, setCondition] = useState<AlertCondition>(existing?.condition ?? draft.condition ?? "cross");
  const [message, setMessage] = useState(existing?.message ?? draft.message ?? "");
  const [repeat, setRepeat] = useState(existing?.repeat ?? false);
  const [sound, setSound] = useState(existing?.sound ?? true);
  const p = parseFloat(price);
  const valid = isSymbol(symbol) && Number.isFinite(p) && p > 0;

  const submit = () => {
    if (!valid) return;
    askNotificationPermission();
    const a: Alert = {
      id: existing?.id ?? Math.random().toString(36).slice(2, 10),
      symbol,
      price: p,
      condition,
      message: message.slice(0, 200),
      repeat,
      sound,
      active: true,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    setAlerts((l) => (existing ? l.map((x) => (x.id === a.id ? a : x)) : [...l, a]));
    onClose();
  };

  return (
    <motion.div className="overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onPointerDown={onClose}>
      <motion.div className="modal modal--small glass-strong" initial={{ opacity: 0, y: -20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -12, scale: 0.98 }} transition={spring.panel} onPointerDown={(e) => e.stopPropagation()}>
        <header className="modal__head">
          <div>
            <h3>{existing ? "Edit alert" : "New price alert"}</h3>
            <p>Checked live while DTC Charts is open in a tab.</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon.x />
          </button>
        </header>
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <label className="form__row">
            <span>Symbol</span>
            <input className="num num--wide" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} />
          </label>
          <label className="form__row">
            <span>Condition</span>
            <select className="num num--wide" value={condition} onChange={(e) => setCondition(e.target.value as AlertCondition)}>
              {Object.entries(CONDITION_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="form__row">
            <span>Price</span>
            <input className="num num--wide" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} autoFocus />
          </label>
          <label className="form__row form__row--col">
            <span>Message (optional)</span>
            <input className="num num--full" value={message} maxLength={200} placeholder="e.g. Retest of the breakout level" onChange={(e) => setMessage(e.target.value)} />
          </label>
          <label className="form__check">
            <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
            Keep active after it fires (at most once a minute)
          </label>
          <label className="form__check">
            <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} />
            Play a sound
          </label>
        </form>
        <footer className="modal__foot modal__foot--actions">
          <span className="hint">{!valid && "Enter a symbol and a price above 0."}</span>
          <button className="primary-btn" onClick={submit} disabled={!valid}>
            {existing ? "Save alert" : "Create alert"}
          </button>
        </footer>
      </motion.div>
    </motion.div>
  );
}

export function AlertsPanel({ onNew, onEdit }: { onNew(): void; onEdit(id: string): void }) {
  const alerts = useStore((s) => s.alerts);
  const setAlerts = useStore((s) => s.setAlerts);
  const setActive = useStore((s) => s.setActive);
  const sorted = [...alerts].sort((a, b) => Number(b.active) - Number(a.active) || b.createdAt - a.createdAt);

  return (
    <motion.aside className="side glass" {...panelVariants("right")} transition={spring.panel}>
      <header className="side__head">
        <span>Alerts</span>
        <button className="icon-btn" title="New alert (Alt+A)" onClick={onNew}>
          <Icon.plus />
        </button>
      </header>
      <div className="watch">
        {!alerts.length && (
          <p className="hint side__empty">
            No alerts yet. Press <kbd>Alt+A</kbd> on a chart to set one at the crosshair, or use <b>+</b>.
          </p>
        )}
        <AnimatePresence initial={false}>
          {sorted.map((a) => (
            <motion.div key={a.id} layout className={`alert-row ${a.active ? "" : "is-off"}`} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 12, height: 0 }} transition={spring.soft}>
              <button className="alert-row__main" onClick={() => setActive({ symbol: a.symbol })}>
                <b>{a.symbol}</b>
                <span>
                  {CONDITION_LABEL[a.condition]} {fmtPrice(a.price)}
                </span>
                {a.message && <em>{a.message}</em>}
                <small>{a.triggeredAt ? `Last fired ${new Date(a.triggeredAt).toLocaleString()}` : a.active ? "Waiting" : "Paused"}</small>
              </button>
              <div className="alert-row__actions">
                <button className={`switch ${a.active ? "is-on" : ""}`} role="switch" aria-checked={a.active} title={a.active ? "Pause" : "Resume"} onClick={() => setAlerts((l) => l.map((x) => (x.id === a.id ? { ...x, active: !x.active } : x)))}>
                  <motion.i layout transition={spring.snappy} />
                </button>
                <button className="icon-btn" title="Edit" onClick={() => onEdit(a.id)}>
                  <Icon.settings />
                </button>
                <button className="icon-btn icon-btn--danger" title="Delete" onClick={() => setAlerts((l) => l.filter((x) => x.id !== a.id))}>
                  <Icon.x />
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </motion.aside>
  );
}

export function Toasts() {
  const list = useToasts((s) => s.list);
  const dismiss = useToasts((s) => s.dismiss);
  return (
    <div className="toasts" aria-live="polite">
      <AnimatePresence>
        {list.map((t) => (
          <motion.div key={t.id} layout className={`toast glass-strong toast--${t.tone}`} initial={{ opacity: 0, y: 20, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 40 }} transition={spring.snappy} onClick={() => dismiss(t.id)}>
            <span className="toast__icon">{t.tone === "alert" ? "🔔" : t.tone === "error" ? "⚠" : "✓"}</span>
            <span>
              <b>{t.title}</b>
              <small>{t.body}</small>
            </span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
