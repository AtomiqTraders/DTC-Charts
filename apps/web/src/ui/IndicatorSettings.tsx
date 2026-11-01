import { motion } from "motion/react";
import type { ScriptInputDef } from "../indicators/pine/interp";
import { useScriptMeta } from "../indicators/pine/meta";
import { indicatorById, type IndicatorInstance, type InputValue } from "../indicators/registry";
import { useStore } from "../state/store";
import { askNotificationPermission } from "../lib/alerts";
import { Icon } from "./icons";
import { spring } from "./motion/presets";

const SOURCES = ["open", "high", "low", "close", "hl2", "hlc3", "ohlc4", "hlcc4", "volume"];

function ScriptInput({ def, value, onChange }: { def: ScriptInputDef; value: InputValue | undefined; onChange(v: InputValue): void }) {
  const v = value ?? def.def;
  if (def.type === "bool")
    return <input type="checkbox" className="check" checked={!!v} onChange={(e) => onChange(e.target.checked)} />;
  if (def.type === "source" || ((def.type === "string" || def.type === "enum") && def.options?.length))
    return (
      <select className="num num--wide" value={String(v)} onChange={(e) => onChange(e.target.value)}>
        {(def.type === "source" ? SOURCES : def.options!).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  if (def.type === "color")
    return (
      <span className="color">
        <input type="color" value={String(v).slice(0, 7) || "#3b82f6"} onChange={(e) => onChange(e.target.value)} />
        <i style={{ background: String(v) }} />
      </span>
    );
  if ((def.type === "int" || def.type === "float") && def.options?.length)
    return (
      <select className="num num--wide" value={String(v)} onChange={(e) => onChange(Number(e.target.value))}>
        {def.options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  if (def.type === "text_area")
    return <textarea className="num num--wide num--area" value={String(v)} maxLength={2000} rows={3} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />;
  if (def.type === "string") return <input className="num num--wide" value={String(v)} maxLength={200} onChange={(e) => onChange(e.target.value)} />;
  return (
    <input
      type="number"
      className="num"
      value={Number(v)}
      min={def.min}
      max={def.max}
      step={def.step ?? (def.type === "int" ? 1 : 0.1)}
      onChange={(e) => {
        const n = parseFloat(e.target.value);
        if (Number.isFinite(n)) onChange(def.type === "int" ? Math.round(n) : n);
      }}
    />
  );
}

/** Edits one indicator on the active chart; changes apply live. */
export function IndicatorSettings({ uid, onClose }: { uid: string; onClose(): void }) {
  const inst = useStore((s) => s.panes[s.activePane].indicators.find((i) => i.uid === uid));
  const setIndicators = useStore((s) => s.setIndicators);
  const meta = useScriptMeta((s) => s.byUid[uid]);
  if (!inst) return null;
  const def = inst.type === "script" ? undefined : indicatorById(inst.type);
  if (inst.type !== "script" && !def) return null;

  const patch = (p: Partial<IndicatorInstance>) => setIndicators((l) => l.map((i) => (i.uid === uid ? { ...i, ...p } : i)));
  const reset = () => patch({ inputs: def ? Object.fromEntries(def.inputs.map((i) => [i.key, i.default])) : {}, colors: {} });
  const title = def ? def.name : (meta?.title ?? inst.script?.name ?? "Script");
  const description = def ? def.description : "Pine script. Inputs come from the script's input() calls.";
  const plots = def ? def.plots.map((p) => ({ key: p.key, title: p.title, color: p.color })) : (meta?.plots ?? []);

  return (
    <motion.div className="overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onPointerDown={onClose}>
      <motion.div className="modal modal--small glass-strong" initial={{ opacity: 0, y: -20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -12, scale: 0.98 }} transition={spring.panel} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <header className="modal__head">
          <div>
            <h3>{title}</h3>
            <p>{description}</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon.x />
          </button>
        </header>
        <div className="form">
          {meta?.error && <p className="form__error">Line {meta.error.line}: {meta.error.message}</p>}
          {(def?.inputs.length || meta?.inputs.length) ? <h4>Inputs</h4> : null}
          {def?.inputs.map((input) => (
            <label key={input.key} className="form__row">
              <span>{input.label}</span>
              <input
                type="number"
                className="num"
                value={Number(inst.inputs[input.key] ?? input.default)}
                min={input.min}
                max={input.max}
                step={input.step ?? 1}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (Number.isFinite(v)) patch({ inputs: { ...inst.inputs, [input.key]: Math.min(input.max ?? Infinity, Math.max(input.min ?? -Infinity, v)) } });
                }}
              />
            </label>
          ))}
          {!def &&
            meta?.inputs.map((input) => (
              <label key={input.key} className="form__row">
                <span>{input.title}</span>
                <ScriptInput def={input} value={inst.inputs[input.key]} onChange={(v) => patch({ inputs: { ...inst.inputs, [input.key]: v } })} />
              </label>
            ))}
          {!def && (meta?.alertConds.length || meta?.usesAlert) ? (
            <>
              <h4>Alerts</h4>
              {meta.alertConds.map((c) => (
                <label key={c.title} className="form__row" title={c.message || undefined}>
                  <span>{c.title}</span>
                  <input
                    type="checkbox"
                    className="check"
                    checked={!!inst.alerts?.includes(c.title)}
                    onChange={(e) => {
                      askNotificationPermission();
                      const set = new Set(inst.alerts ?? []);
                      if (e.target.checked) set.add(c.title);
                      else set.delete(c.title);
                      patch({ alerts: [...set] });
                    }}
                  />
                </label>
              ))}
              {meta.usesAlert && <p className="hint">This script calls alert(): those notify you automatically while the chart is open.</p>}
            </>
          ) : null}
          {plots.length > 0 && <h4>Style</h4>}
          {plots.map((plot) => (
            <label key={plot.key} className="form__row">
              <span>{plot.title}</span>
              <span className="color">
                <input type="color" value={(inst.colors[plot.key] ?? plot.color).slice(0, 7)} onChange={(e) => patch({ colors: { ...inst.colors, [plot.key]: e.target.value } })} />
                <i style={{ background: inst.colors[plot.key] ?? plot.color }} />
              </span>
            </label>
          ))}
          {meta?.warnings.map((w) => (
            <p key={w} className="hint">
              ⚠ {w}
            </p>
          ))}
        </div>
        <footer className="modal__foot modal__foot--actions">
          <button className="text-btn" onClick={reset}>
            Reset to defaults
          </button>
          <button className="primary-btn" onClick={onClose}>
            Done
          </button>
        </footer>
      </motion.div>
    </motion.div>
  );
}
