import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { ChartController } from "../chart/controller";
import { positionPoints } from "../drawings/render";
import { TOOL_ICONS } from "../drawings/toolIcons";
import {
  DEFAULT_FIB,
  DEFAULT_POSITION,
  DEFAULT_TEXT,
  factoryTemplate,
  lineStyleOf,
  SETTINGS_TABS,
  TOOL_INFO,
  type Drawing,
  type DrawingStyle,
  type FibSettings,
  type LineStyle,
  type PositionSettings,
  type TextStyle,
} from "../drawings/types";
import { toast } from "../lib/alerts";
import { fmtPrice } from "../lib/binance";
import { resolveTheme, useStore } from "../state/store";
import { Icon } from "./icons";
import { TemplateMenu } from "./TemplateMenu";
import { spring } from "./motion/presets";

type Tab = (typeof SETTINGS_TABS)[keyof typeof SETTINGS_TABS][number];
const TAB_LABEL: Record<Tab, string> = { style: "Style", text: "Text", coords: "Coordinates", visibility: "Visibility" };

const TF_GROUPS: { label: string; tfs: string[] }[] = [
  { label: "Minutes", tfs: ["1m", "3m", "5m", "15m", "30m"] },
  { label: "Hours", tfs: ["1h", "2h", "4h", "6h", "12h"] },
  { label: "Days", tfs: ["1d", "3d"] },
  { label: "Weeks", tfs: ["1w"] },
  { label: "Months", tfs: ["1M"] },
];

// ---------- small controls ----------

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="ds-row">
      <span>{label}</span>
      <div className="ds-row__ctl">{children}</div>
    </div>
  );
}

function Check({ label, on, onChange }: { label: string; on: boolean; onChange(v: boolean): void }) {
  return (
    <label className="ds-check">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function Color({ value, onChange, title }: { value: string; onChange(v: string): void; title?: string }) {
  return (
    <span className="color" title={title}>
      <input type="color" value={(value || "#7aa7ff").slice(0, 7)} onChange={(e) => onChange(e.target.value + (value.length === 9 ? value.slice(7) : ""))} />
      <i style={{ background: value || "transparent" }} />
    </span>
  );
}

function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: { v: T; l: React.ReactNode; t?: string }[]; onChange(v: T): void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={String(o.v)} title={o.t} className={o.v === value ? "on" : ""} onClick={() => onChange(o.v)}>
          {o.l}
        </button>
      ))}
    </div>
  );
}

function Num({ value, onChange, step = 1, min, max, width = 90 }: { value: number; onChange(v: number): void; step?: number; min?: number; max?: number; width?: number }) {
  return (
    <input
      type="number"
      className="num"
      style={{ width }}
      value={Number.isFinite(value) ? value : ""}
      step={step}
      min={min}
      max={max}
      onChange={(e) => {
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v)) onChange(min !== undefined || max !== undefined ? Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v)) : v);
      }}
    />
  );
}

const LineIcon = ({ style, width = 2 }: { style: LineStyle; width?: number }) => (
  <svg width="22" height="10">
    <line x1="2" y1="5" x2="20" y2="5" stroke="currentColor" strokeWidth={width} strokeDasharray={style === "dashed" ? "5 3" : style === "dotted" ? "1.5 3" : undefined} strokeLinecap="round" />
  </svg>
);

function LineControls({ st, set, label = "Line" }: { st: DrawingStyle; set(p: Partial<DrawingStyle>): void; label?: string }) {
  return (
    <Row label={label}>
      <Color value={st.color} onChange={(color) => set({ color })} />
      <Seg value={st.width} onChange={(width) => set({ width })} options={[1, 2, 3, 4].map((w) => ({ v: w, l: <LineIcon style="solid" width={w} />, t: `${w}px` }))} />
      <Seg value={lineStyleOf(st)} onChange={(lineStyle) => set({ lineStyle, dashed: undefined })} options={(["solid", "dashed", "dotted"] as const).map((s) => ({ v: s, l: <LineIcon style={s} />, t: s }))} />
    </Row>
  );
}

const opacityPct = (v: number | undefined, def: number) => Math.round((v ?? def) * 100);

// ---------- tabs ----------

function StyleTab({ d, set }: { d: Drawing; set(p: Partial<Drawing>): void }) {
  const st = d.style;
  const setSt = (p: Partial<DrawingStyle>) => set({ style: { ...st, ...p } });
  const extend = (
    <Row label="Extend">
      <Check label="Left" on={!!st.extendLeft} onChange={(extendLeft) => setSt({ extendLeft })} />
      <Check label="Right" on={!!st.extendRight} onChange={(extendRight) => setSt({ extendRight })} />
    </Row>
  );
  const fill = (def: number) => (
    <Row label="Background">
      <Check label="" on={st.showFill ?? true} onChange={(showFill) => setSt({ showFill })} />
      <Color value={st.fill || st.color} onChange={(fill) => setSt({ fill })} />
      <input type="range" className="ds-range" min={0} max={100} value={opacityPct(st.fillOpacity, def)} onChange={(e) => setSt({ fillOpacity: +e.target.value / 100 })} style={{ "--p": `${opacityPct(st.fillOpacity, def)}%` } as React.CSSProperties} />
      <small>{opacityPct(st.fillOpacity, def)}%</small>
    </Row>
  );

  switch (d.type) {
    case "trend":
    case "ray":
    case "extended":
      return (
        <>
          <LineControls st={st} set={setSt} />
          {extend}
          <Row label="Show">
            <Check label="Middle point" on={!!st.middle} onChange={(middle) => setSt({ middle })} />
            <Check label="Price labels" on={!!st.showPrice} onChange={(showPrice) => setSt({ showPrice })} />
          </Row>
          <Row label="Stats">
            <Check label="Price change, %, bars and angle" on={!!st.showStats} onChange={(showStats) => setSt({ showStats })} />
          </Row>
        </>
      );
    case "hline":
    case "hray":
    case "vline":
      return (
        <>
          <LineControls st={st} set={setSt} />
          <Row label={d.type === "vline" ? "Time label" : "Price label"}>
            <Check label="Show on the line" on={st.showPrice ?? true} onChange={(showPrice) => setSt({ showPrice })} />
          </Row>
        </>
      );
    case "rect":
      return (
        <>
          <LineControls st={st} set={setSt} label="Border" />
          {fill(0.14)}
          {extend}
        </>
      );
    case "channel":
      return (
        <>
          <LineControls st={st} set={setSt} />
          {fill(0.1)}
          <Row label="Middle line">
            <Check label="Show" on={st.middle ?? true} onChange={(middle) => setSt({ middle })} />
          </Row>
          {extend}
        </>
      );
    case "fib":
      return <FibStyle d={d} set={set} />;
    case "long":
    case "short":
      return <PositionStyle d={d} set={set} />;
    case "circle":
      return (
        <>
          <LineControls st={st} set={setSt} label="Border" />
          {fill(0.12)}
        </>
      );
    case "gann":
      return (
        <>
          <LineControls st={st} set={setSt} />
          <Row label="Bands">
            <Check label="" on={st.showFill ?? true} onChange={(showFill) => setSt({ showFill })} />
            <input type="range" className="ds-range" min={0} max={40} value={opacityPct(st.fillOpacity, 0.08)} onChange={(e) => setSt({ fillOpacity: +e.target.value / 100 })} style={{ "--p": `${opacityPct(st.fillOpacity, 0.08) * 2.5}%` } as React.CSSProperties} />
            <small>{opacityPct(st.fillOpacity, 0.08)}%</small>
          </Row>
          <Row label="Show">
            <Check label="Level labels" on={st.showPrice ?? true} onChange={(showPrice) => setSt({ showPrice })} />
            <Check label="Angles" on={st.middle ?? true} onChange={(middle) => setSt({ middle })} />
          </Row>
        </>
      );
    case "highlighter":
      return (
        <>
          <Row label="Marker">
            <Color value={st.color} onChange={(color) => setSt({ color })} />
            <Seg value={st.width} onChange={(width) => setSt({ width })} options={[8, 16, 24, 32].map((w) => ({ v: w, l: `${w}`, t: `${w}px` }))} />
          </Row>
          <Row label="Opacity">
            <input type="range" className="ds-range" min={10} max={80} value={opacityPct(st.fillOpacity, 0.35)} onChange={(e) => setSt({ fillOpacity: +e.target.value / 100 })} style={{ "--p": `${((opacityPct(st.fillOpacity, 0.35) - 10) / 70) * 100}%` } as React.CSSProperties} />
            <small>{opacityPct(st.fillOpacity, 0.35)}%</small>
          </Row>
        </>
      );
    case "text":
      return <TextControls ts={d.textStyle ?? DEFAULT_TEXT} text={d.text ?? ""} onText={(text) => set({ text })} onStyle={(textStyle) => set({ textStyle })} />;
    default:
      return <LineControls st={st} set={setSt} />;
  }
}

function FibStyle({ d, set }: { d: Drawing; set(p: Partial<Drawing>): void }) {
  const fib = d.fib ?? DEFAULT_FIB();
  const st = d.style;
  const setFib = (p: Partial<FibSettings>) => set({ fib: { ...fib, ...p } });
  const setLevel = (i: number, p: Partial<FibSettings["levels"][number]>) => setFib({ levels: fib.levels.map((l, j) => (j === i ? { ...l, ...p } : l)) });
  return (
    <>
      <Row label="Trend line">
        <Check label="" on={fib.trendLine} onChange={(trendLine) => setFib({ trendLine })} />
        <Color value={st.color} onChange={(color) => set({ style: { ...st, color } })} />
      </Row>
      <Row label="Levels line">
        <Seg value={st.width} onChange={(width) => set({ style: { ...st, width } })} options={[1, 2, 3].map((w) => ({ v: w, l: <LineIcon style="solid" width={w} /> }))} />
        <Seg value={lineStyleOf(st)} onChange={(lineStyle) => set({ style: { ...st, lineStyle, dashed: undefined } })} options={(["solid", "dashed", "dotted"] as const).map((s) => ({ v: s, l: <LineIcon style={s} /> }))} />
      </Row>
      <div className="fib-levels">
        {fib.levels.map((l, i) => (
          <div key={i} className={`fib-level ${l.on ? "" : "is-off"}`}>
            <input type="checkbox" checked={l.on} onChange={(e) => setLevel(i, { on: e.target.checked })} />
            <Num value={l.v} step={0.001} onChange={(v) => setLevel(i, { v })} width={78} />
            <Color value={l.color} onChange={(color) => setLevel(i, { color })} />
            <button className="icon-btn" title="Remove level" onClick={() => setFib({ levels: fib.levels.filter((_, j) => j !== i) })}>
              <Icon.x />
            </button>
          </div>
        ))}
        <button className="text-btn fib-add" onClick={() => setFib({ levels: [...fib.levels, { v: 1.272, color: "#7aa7ff", on: true }] })}>
          <Icon.plus /> Add level
        </button>
      </div>
      <Row label="Background">
        <Check label="" on={fib.background} onChange={(background) => setFib({ background })} />
        <input type="range" className="ds-range" min={0} max={50} value={Math.round(fib.bgOpacity * 100)} onChange={(e) => setFib({ bgOpacity: +e.target.value / 100 })} style={{ "--p": `${fib.bgOpacity * 200}%` } as React.CSSProperties} />
        <small>{Math.round(fib.bgOpacity * 100)}%</small>
      </Row>
      <Row label="Labels">
        <Check label="Levels" on={fib.showLevels} onChange={(showLevels) => setFib({ showLevels })} />
        <Check label="Prices" on={fib.showPrices} onChange={(showPrices) => setFib({ showPrices })} />
        <Seg value={fib.labelsLeft ? "l" : "r"} onChange={(v) => setFib({ labelsLeft: v === "l" })} options={[{ v: "l", l: "Left" }, { v: "r", l: "Right" }]} />
      </Row>
      <Row label="Extend">
        <Check label="Left" on={!!st.extendLeft} onChange={(extendLeft) => set({ style: { ...st, extendLeft } })} />
        <Check label="Right" on={!!st.extendRight} onChange={(extendRight) => set({ style: { ...st, extendRight } })} />
      </Row>
      <Row label="Direction">
        <Check label="Reverse" on={fib.reverse} onChange={(reverse) => setFib({ reverse })} />
      </Row>
    </>
  );
}

function PositionStyle({ d, set }: { d: Drawing; set(p: Partial<Drawing>): void }) {
  const pos = d.position ?? DEFAULT_POSITION();
  const setPos = (p: Partial<PositionSettings>) => set({ position: { ...pos, ...p } });
  const { entry, stop, target } = positionPoints(d);
  const risk = Math.abs(entry.p - stop.p);
  const riskMoney = pos.riskMode === "pct" ? (pos.account * pos.risk) / 100 : pos.risk;
  const qty = risk ? riskMoney / risk : 0;
  const theme = useStore((s) => resolveTheme(s));
  return (
    <>
      <Row label="Account size">
        <Num value={pos.account} min={0} step={100} onChange={(account) => setPos({ account })} width={120} />
      </Row>
      <Row label="Risk">
        <Num value={pos.risk} min={0} step={pos.riskMode === "pct" ? 0.1 : 10} onChange={(r) => setPos({ risk: r })} />
        <Seg value={pos.riskMode} onChange={(riskMode) => setPos({ riskMode })} options={[{ v: "pct", l: "%" }, { v: "money", l: "$" }]} />
      </Row>
      <div className="ds-summary">
        <span>
          Risking <b>${riskMoney.toFixed(2)}</b> → quantity <b>{qty >= 1 ? qty.toFixed(3) : qty.toPrecision(3)}</b>
        </span>
        <span>
          Reward <b>${(qty * Math.abs(target.p - entry.p)).toFixed(2)}</b> · R:R <b>{risk ? (Math.abs(target.p - entry.p) / risk).toFixed(2) : "—"}</b>
        </span>
      </div>
      <Row label="Show">
        <Check label="Labels (prices, P&L, R:R)" on={pos.showLabels ?? true} onChange={(showLabels) => setPos({ showLabels })} />
      </Row>
      <Row label="Trade path">
        <Check label="Line from entry to TP / SL hit (or to now)" on={pos.showPath ?? true} onChange={(showPath) => setPos({ showPath })} />
      </Row>
      <Row label="Colours">
        <span className="ds-inline">
          Profit <Color value={pos.profitColor || theme.up} onChange={(profitColor) => setPos({ profitColor })} />
        </span>
        <span className="ds-inline">
          Stop <Color value={pos.stopColor || theme.down} onChange={(stopColor) => setPos({ stopColor })} />
        </span>
        <span className="ds-inline">
          Text <Color value={pos.textColor} onChange={(textColor) => setPos({ textColor })} />
        </span>
      </Row>
    </>
  );
}

function TextControls({ ts, text, onText, onStyle }: { ts: TextStyle; text: string; onText(t: string): void; onStyle(t: TextStyle): void }) {
  const set = (p: Partial<TextStyle>) => onStyle({ ...ts, ...p });
  return (
    <>
      <textarea className="ds-text" value={text} maxLength={500} rows={3} placeholder="Text" onChange={(e) => onText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      <Row label="Font">
        <Color value={ts.color} onChange={(color) => set({ color })} />
        <Num value={ts.size} min={8} max={48} onChange={(size) => set({ size })} width={64} />
        <button className={`icon-btn ${ts.bold ? "on" : ""}`} title="Bold" onClick={() => set({ bold: !ts.bold })}>
          <b>B</b>
        </button>
        <button className={`icon-btn ${ts.italic ? "on" : ""}`} title="Italic" onClick={() => set({ italic: !ts.italic })}>
          <i>I</i>
        </button>
      </Row>
      <Row label="Position">
        <Seg value={ts.align} onChange={(align) => set({ align })} options={[{ v: "left", l: "Left" }, { v: "center", l: "Center" }, { v: "right", l: "Right" }]} />
        <Seg value={ts.vpos} onChange={(vpos) => set({ vpos })} options={[{ v: "top", l: "Top" }, { v: "middle", l: "Middle" }, { v: "bottom", l: "Bottom" }]} />
      </Row>
      <Row label="Background">
        <Check label="" on={!!ts.bg} onChange={(on) => set({ bg: on ? "#0b0f1acc" : "" })} />
        {ts.bg && <Color value={ts.bg} onChange={(bg) => set({ bg })} />}
        <span className="ds-inline">Border</span>
        <Check label="" on={!!ts.border} onChange={(on) => set({ border: on ? "#ffffff80" : "" })} />
        {ts.border && <Color value={ts.border} onChange={(border) => set({ border })} />}
      </Row>
    </>
  );
}

// ---------- coordinates ----------

const toLocalInput = (t: number) => {
  const d = new Date(t * 1000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const fromLocalInput = (v: string) => new Date(v).getTime() / 1000;

function CoordsTab({ d, set }: { d: Drawing; set(p: Partial<Drawing>): void }) {
  const setPt = (i: number, p: Partial<{ t: number; p: number }>) => set({ pts: d.pts.map((q, j) => (j === i ? { ...q, ...p } : q)) });
  const price = (i: number, label: string) => (
    <Row key={`p${i}`} label={label}>
      <Num value={+d.pts[i].p.toPrecision(10)} step={Number(`1e${Math.floor(Math.log10(Math.abs(d.pts[i].p) || 1)) - 3}`)} onChange={(p) => setPt(i, { p })} width={140} />
    </Row>
  );
  const time = (i: number, label: string, sync?: number) => (
    <Row key={`t${i}`} label={label}>
      <input
        type="datetime-local"
        className="num"
        style={{ width: 200 }}
        value={toLocalInput(d.pts[i].t)}
        onChange={(e) => {
          const t = fromLocalInput(e.target.value);
          if (!Number.isFinite(t)) return;
          if (sync === undefined) setPt(i, { t });
          else set({ pts: d.pts.map((q, j) => (j === i || j === sync ? { ...q, t } : q)) });
        }}
      />
    </Row>
  );

  if (d.type === "hline") return price(0, "Price");
  if (d.type === "vline") return time(0, "Time");
  if (d.type === "hray" || d.type === "text") return <>{[price(0, "Price"), time(0, "Time")]}</>;
  if (d.type === "long" || d.type === "short")
    return (
      <>
        {price(0, "Entry price")}
        {price(1, "Stop price")}
        {d.pts[2] && price(2, "Target price")}
        {time(0, "Start")}
        {time(1, "End", 2)}
      </>
    );
  return <>{d.pts.flatMap((_, i) => [price(i, `Point ${i + 1} price`), time(i, `Point ${i + 1} time`)])}</>;
}

function VisibilityTab({ d, set }: { d: Drawing; set(p: Partial<Drawing>): void }) {
  const hidden = new Set(d.hiddenOn ?? []);
  const update = (h: Set<string>) => set({ hiddenOn: [...h] });
  return (
    <div className="vis">
      <p className="hint">Choose the timeframes this drawing shows on.</p>
      {TF_GROUPS.map((g) => {
        const shownCount = g.tfs.filter((t) => !hidden.has(t)).length;
        return (
          <div key={g.label} className="vis__group">
            <label className="ds-check">
              <input
                type="checkbox"
                checked={shownCount === g.tfs.length}
                ref={(el) => {
                  if (el) el.indeterminate = shownCount > 0 && shownCount < g.tfs.length;
                }}
                onChange={(e) => {
                  const h = new Set(hidden);
                  g.tfs.forEach((t) => (e.target.checked ? h.delete(t) : h.add(t)));
                  update(h);
                }}
              />
              <span>{g.label}</span>
            </label>
            <div className="vis__tfs">
              {g.tfs.map((t) => (
                <button
                  key={t}
                  className={`chip-toggle ${hidden.has(t) ? "" : "on"}`}
                  onClick={() => {
                    const h = new Set(hidden);
                    if (h.has(t)) h.delete(t);
                    else h.add(t);
                    update(h);
                  }}
                >
                  {t.replace("d", "D").replace("w", "W")}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------- dialog ----------

export function DrawingSettings({ ctrl, id, onClose }: { ctrl: ChartController; id: string; onClose(): void }) {
  const snapshot = useRef<Drawing | null>(null);
  const [d, setD] = useState<Drawing | null>(null);
  const [tab, setTab] = useState<Tab>("style");
  const [menu, setMenu] = useState(false);
  const set = useStore((s) => s.set);
  const drawColor = useStore((s) => s.drawColor);

  useEffect(() => {
    const got = ctrl.drawings.getDrawing(id);
    if (!got) return onClose();
    snapshot.current = got;
    ctrl.drawings.beginEdit();
    setD(got);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!d) return null;
  const tabs = SETTINGS_TABS[d.type];

  const patch = (p: Partial<Drawing>) => {
    const next = { ...d, ...p };
    setD(next);
    ctrl.drawings.applyEdit(next);
  };
  const cancel = () => {
    if (snapshot.current) ctrl.drawings.revertEdit(snapshot.current);
    onClose();
  };
  const resetFactory = () => {
    const f = factoryTemplate(d.type, drawColor);
    const { [d.type]: _, ...rest } = useStore.getState().drawDefaults;
    set({ drawDefaults: rest });
    patch({ style: f.style, textStyle: f.textStyle ?? d.textStyle, fib: f.fib ?? d.fib, position: f.position ?? d.position });
  };

  return (
    <motion.div className="overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onPointerDown={cancel}>
      <motion.div
        className="modal modal--draw glass-strong"
        initial={{ opacity: 0, y: -20, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -12, scale: 0.98 }}
        transition={spring.panel}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") cancel();
          if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "TEXTAREA") onClose();
        }}
      >
        <header className="modal__head">
          <div className="ds-title">
            <span className="ds-title__icon">{TOOL_ICONS[d.type]}</span>
            <h3>{TOOL_INFO[d.type].name}</h3>
          </div>
          <button className="icon-btn" onClick={cancel} aria-label="Close">
            <Icon.x />
          </button>
        </header>
        <div className="tabs tabs--draw">
          {tabs.map((t) => (
            <button key={t} className={t === tab ? "on" : ""} onClick={() => setTab(t)}>
              {t === tab && <motion.span layoutId="draw-tab" className="pills__bg" transition={spring.snappy} />}
              <span className="pills__label">{TAB_LABEL[t]}</span>
            </button>
          ))}
        </div>
        <div className="form ds-body">
          {tab === "style" && <StyleTab d={d} set={patch} />}
          {tab === "text" && <TextControls ts={d.textStyle ?? DEFAULT_TEXT} text={d.text ?? ""} onText={(text) => patch({ text })} onStyle={(textStyle) => patch({ textStyle })} />}
          {tab === "coords" && <CoordsTab d={d} set={patch} />}
          {tab === "visibility" && <VisibilityTab d={d} set={patch} />}
          {d.type === "hline" && tab === "coords" && <p className="hint">Current price: {fmtPrice(d.pts[0].p)}</p>}
        </div>
        <footer className="modal__foot modal__foot--actions">
          <TemplateMenu
            type={d.type}
            up
            current={() => ({ style: d.style, textStyle: d.textStyle, fib: d.fib, position: d.position })}
            onApply={(t) => patch({ style: t.style, textStyle: t.textStyle ?? d.textStyle, fib: t.fib ?? d.fib, position: t.position ?? d.position })}
            onResetFactory={resetFactory}
          />
          <span className="ide__spacer" />
          <button className="text-btn" onClick={cancel}>
            Cancel
          </button>
          <button className="primary-btn" onClick={onClose}>
            Ok
          </button>
        </footer>
      </motion.div>
    </motion.div>
  );
}
