import { AnimatePresence, motion } from "motion/react";
import { createPortal } from "react-dom";
import { DrawingSettings } from "../ui/DrawingSettings";
import { ContextMenu, type MenuItem } from "../ui/ContextMenu";
import { CoinIcon } from "../ui/CoinIcon";
import { TemplateMenu } from "../ui/TemplateMenu";
import { displaySymbol, instrument, priceFmt, sourceOf, symbolDecimals } from "../lib/markets";
import { useEffect, useRef, useState } from "react";
import { straightenable, type Selection } from "../drawings/engine";
import { TOOL_ICONS } from "../drawings/toolIcons";
import { DRAW_COLORS, lineStyleOf, TOOL_INFO } from "../drawings/types";
import { formatIndicatorValue, type IndicatorLegend } from "../indicators/layer";
import { askNotificationPermission, toast } from "../lib/alerts";
import { priceDecimals } from "../lib/binance";
import type { ScriptObjects } from "../indicators/pine/interp";
import { resolveTheme, useStore, type PaneConfig } from "../state/store";
import type { AlertDraft } from "../ui/Alerts";
import { Icon } from "../ui/icons";
import { spring } from "../ui/motion/presets";
import { ChartController, type Legend, type PaneStatus, type ReplayState } from "./controller";

interface Props {
  index: number;
  config: PaneConfig;
  active: boolean;
  /** Registers this pane's controller so toolbars can drive it. */
  onController(index: number, c: ChartController | null): void;
  onEditIndicator(uid: string): void;
  onCreateAlert(d: AlertDraft): void;
  onOpenPicker(): void;
  onOpenEditor(): void;
  onOpenSettings(): void;
}

const STATUS_LABEL: Record<PaneStatus, string> = {
  loading: "Loading",
  connecting: "Connecting",
  live: "Live",
  reconnecting: "Reconnecting",
  error: "Offline",
};

function IndicatorRows({ rows, onEdit, onMenu }: { rows: IndicatorLegend[]; onEdit(uid: string): void; onMenu(e: React.MouseEvent, r: IndicatorLegend): void }) {
  const setIndicators = useStore((s) => s.setIndicators);
  const toggle = (uid: string) => setIndicators((l) => l.map((i) => (i.uid === uid ? { ...i, hidden: !i.hidden } : i)));
  const remove = (uid: string) => setIndicators((l) => l.filter((i) => i.uid !== uid));
  return (
    <AnimatePresence initial={false}>
      {rows.map((r) => (
        <motion.div
          key={r.uid}
          className={`ind ${r.hidden ? "is-hidden" : ""}`}
          initial={{ opacity: 0, x: -8 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -8 }}
          transition={spring.soft}
          onContextMenu={(e) => onMenu(e, r)}
        >
          <span className="ind__label" onDoubleClick={() => onEdit(r.uid)}>
            {r.label}
          </span>
          {r.error && <span className="ind__err" title={r.error}>{r.error}</span>}
          {!r.hidden &&
            !r.error &&
            r.values.map((v, i) => (
              <span key={i} className="ind__val" style={{ color: v.color }}>
                {formatIndicatorValue(v.value)}
              </span>
            ))}
          <span className="ind__actions">
            <button title={r.hidden ? "Show" : "Hide"} onClick={() => toggle(r.uid)}>
              {r.hidden ? TOOL_ICONS.eyeOff : TOOL_ICONS.eye}
            </button>
            <button title="Settings" onClick={() => onEdit(r.uid)}>
              <Icon.settings />
            </button>
            <button title="Remove" onClick={() => remove(r.uid)}>
              <Icon.x />
            </button>
          </span>
        </motion.div>
      ))}
    </AnimatePresence>
  );
}

const TABLE_POS: Record<string, React.CSSProperties> = {
  top_left: { top: 54, left: 14 },
  top_center: { top: 54, left: "50%", translate: "-50% 0" },
  top_right: { top: 54, right: 84 },
  middle_left: { top: "50%", left: 14, translate: "0 -50%" },
  middle_center: { top: "50%", left: "50%", translate: "-50% -50%" },
  middle_right: { top: "50%", right: 84, translate: "0 -50%" },
  bottom_left: { bottom: 40, left: 14 },
  bottom_center: { bottom: 40, left: "50%", translate: "-50% 0" },
  bottom_right: { bottom: 40, right: 84 },
};
const CELL_PX: Record<string, number> = { tiny: 9, small: 11, normal: 12, auto: 12, large: 15, huge: 20 };

/** Pine table.new() dashboards, drawn as HTML over the chart. */
function ScriptTables({ tables }: { tables: ScriptObjects["tables"] }) {
  return (
    <>
      {tables.map((t, ti) => (
        <table
          key={ti}
          className="pine-table"
          style={{ ...TABLE_POS[t.position], background: t.bgcolor ?? undefined, outline: t.frameWidth && t.frameColor ? `${t.frameWidth}px solid ${t.frameColor}` : undefined }}
        >
          <tbody>
            {Array.from({ length: t.rows }, (_, r) => (
              <tr key={r}>
                {Array.from({ length: t.cols }, (_, c) => {
                  // Merged cells: the top-left cell spans; the others are skipped.
                  const m = t.merges?.find(([c0, r0, c1, r1]) => c >= c0 && c <= c1 && r >= r0 && r <= r1);
                  if (m && (m[0] !== c || m[1] !== r)) return null;
                  const cell = t.cells.find((x) => x.col === c && x.row === r);
                  return (
                    <td
                      key={c}
                      colSpan={m ? m[2] - m[0] + 1 : undefined}
                      rowSpan={m ? m[3] - m[1] + 1 : undefined}
                      title={cell?.tooltip || undefined}
                      style={{
                        background: cell?.bg ?? undefined,
                        color: cell?.color ?? undefined,
                        textAlign: (cell?.halign as "left" | "center" | "right") ?? "center",
                        verticalAlign: (cell?.valign as "top" | "middle" | "bottom" | undefined) ?? undefined,
                        width: cell?.width ? `${cell.width}vw` : undefined,
                        height: cell?.height ? `${cell.height}vh` : undefined,
                        fontSize: CELL_PX[cell?.size ?? "normal"],
                        whiteSpace: "pre",
                        border: t.borderWidth && t.borderColor ? `${t.borderWidth}px solid ${t.borderColor}` : undefined,
                      }}
                    >
                      {cell?.text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </>
  );
}

function StyleBar({ sel, ctrl, onAlert, onSettings }: { sel: Selection; ctrl: ChartController; onAlert(d: AlertDraft): void; onSettings(): void }) {
  const set = useStore((s) => s.set);
  const update = (p: Parameters<ChartController["drawings"]["updateSelected"]>[0]) => ctrl.drawings.updateSelected(p);
  return (
    <motion.div className="stylebar glass-strong" initial={{ opacity: 0, y: -10, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10, scale: 0.97 }} transition={spring.snappy} onMouseDown={(e) => e.stopPropagation()}>
      <span className="stylebar__name">
        {TOOL_ICONS[sel.type]}
        {sel.count > 1 ? `${sel.count} drawings` : TOOL_INFO[sel.type].name}
      </span>
      <span className="sep" />
      <div className="swatches">
        {DRAW_COLORS.map((c) => (
          <button
            key={c}
            className={`swatch ${sel.style.color === c ? "on" : ""}`}
            style={{ background: c }}
            aria-label={`Colour ${c}`}
            onClick={() => {
              update({ style: { color: c } });
              set({ drawColor: c });
            }}
          />
        ))}
      </div>
      <span className="sep" />
      <div className="seg">
        {[1, 2, 3].map((w) => (
          <button key={w} className={sel.style.width === w ? "on" : ""} onClick={() => update({ style: { width: w } })} title={`${w}px`}>
            <i className="lw" style={{ height: w }} />
          </button>
        ))}
        <button
          className={lineStyleOf(sel.style) !== "solid" ? "on" : ""}
          onClick={() => update({ style: { dashed: undefined, lineStyle: lineStyleOf(sel.style) === "solid" ? "dashed" : "solid" } })}
          title="Dashed"
        >
          <i className="lw lw--dash" />
        </button>
      </div>
      {sel.type === "text" && sel.count === 1 && (
        <>
          <span className="sep" />
          <input className="stylebar__text" defaultValue={sel.text} key={sel.id} placeholder="Label" onChange={(e) => update({ text: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
        </>
      )}
      {sel.price !== undefined && sel.count === 1 && (
        <>
          <span className="sep" />
          <button className="text-btn" title="Create a price alert at this line" onClick={() => onAlert({ symbol: ctrl.currentSymbol, price: sel.price!, condition: "cross" })}>
            🔔 Alert
          </button>
        </>
      )}
      <span className="sep" />
      <TemplateMenu
        type={sel.type}
        compact
        current={() => ctrl.drawings.templateOf(sel.id) ?? { style: sel.style }}
        onApply={(t) => ctrl.drawings.applyTemplateToSelected(sel.type, t)}
      />
      {sel.count === 1 && (
        <button className="icon-btn" title="Settings (double-click the drawing)" onClick={onSettings}>
          <Icon.settings />
        </button>
      )}
      <button className={`icon-btn ${sel.locked ? "on" : ""}`} title={sel.locked ? "Unlock" : "Lock"} onClick={() => update({ locked: !sel.locked })}>
        {sel.locked ? TOOL_ICONS.lock : TOOL_ICONS.unlock}
      </button>
      <button className="icon-btn icon-btn--danger" title={sel.count > 1 ? `Delete ${sel.count} drawings (Del)` : "Delete (Del)"} onClick={() => ctrl.drawings.deleteSelected()}>
        {TOOL_ICONS.trash}
      </button>
    </motion.div>
  );
}

export function ChartPane({ index, config, active, onController, onEditIndicator, onCreateAlert, onOpenPicker, onOpenEditor, onOpenSettings }: Props) {
  const fmtP = priceFmt(config.symbol);
  const host = useRef<HTMLDivElement>(null);
  const ctrl = useRef<ChartController | null>(null);
  const [legend, setLegend] = useState<Legend | null>(null);
  const [status, setStatus] = useState<PaneStatus>("loading");
  const [source, setSource] = useState("");
  useEffect(() => {
    let live = true;
    sourceOf(config.symbol).then((s) => live && setSource(s), () => {});
    return () => void (live = false);
  }, [config.symbol, status]);
  const [replay, setReplay] = useState<ReplayState | null>(null);
  const [tops, setTops] = useState<number[]>([0]);
  const [sel, setSel] = useState<Selection | null>(null);
  const [tables, setTables] = useState<ScriptObjects["tables"]>([]);
  const [settingsId, setSettingsId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [cross, setCross] = useState<{ y: number; price: number; plotLeft: number; plotWidth: number } | null>(null);
  const overQuick = useRef(false);
  const hideTimer = useRef(0);
  const setAlerts = useStore((s) => s.setAlerts);

  const theme = useStore((s) => resolveTheme(s));
  const prefs = useStore((s) => s.chart);
  const alerts = useStore((s) => s.alerts);
  const chartType = useStore((s) => s.chartType);
  const logScale = useStore((s) => s.logScale);
  const showVolume = useStore((s) => s.showVolume);
  const perf = useStore((s) => s.performanceMode);
  const sync = useStore((s) => s.syncCrosshair);
  const tool = useStore((s) => s.activeTool);
  const isActivePane = useStore((s) => s.activePane === index);
  const set = useStore((s) => s.set);

  // Create once; later prop changes go through setters, not a rebuild.
  useEffect(() => {
    const s = useStore.getState();
    const c = new ChartController(
      host.current!,
      {
        index,
        theme: resolveTheme(s),
        prefs: s.chart,
        type: s.chartType,
        logScale: s.logScale,
        showVolume: s.showVolume,
        animate: !s.performanceMode,
        syncCrosshair: s.syncCrosshair,
      },
      {
        onLegend: setLegend,
        onStatus: setStatus,
        onReplay: setReplay,
        onLayout: setTops,
        onSelect: setSel,
        onTables: setTables,
        onDrawingSettings: setSettingsId,
        onCrosshair: (c) => {
          clearTimeout(hideTimer.current);
          if (c) setCross(c);
          // Linger briefly so the pointer can travel onto the alert button.
          else hideTimer.current = window.setTimeout(() => !overQuick.current && setCross(null), 160);
        },
      },
    );
    ctrl.current = c;
    onController(index, c);
    return () => {
      onController(index, null);
      c.destroy();
      ctrl.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  useEffect(() => void ctrl.current?.load(config.symbol, config.tf), [config.symbol, config.tf]);
  useEffect(() => ctrl.current?.setIndicators(config.indicators), [config.indicators]);
  useEffect(() => ctrl.current?.setType(chartType), [chartType]);
  useEffect(() => ctrl.current?.setTheme(theme), [theme]);
  useEffect(() => ctrl.current?.setLogScale(logScale), [logScale]);
  useEffect(() => ctrl.current?.setVolume(showVolume), [showVolume]);
  useEffect(() => ctrl.current?.setAnimate(!perf), [perf]);
  useEffect(() => ctrl.current?.setSyncCrosshair(sync), [sync]);
  useEffect(() => ctrl.current?.setPrefs(prefs), [prefs]);
  useEffect(() => ctrl.current?.setAlerts(alerts), [alerts]);

  // Keyboard: replay controls and drawing edits act on the active pane only.
  useEffect(() => {
    if (!isActivePane) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea,select,[contenteditable]")) return;
      const c = ctrl.current!;
      const mod = e.ctrlKey || e.metaKey;
      if (replay?.active || replay?.picking) {
        if (e.code === "Space") {
          e.preventDefault();
          return c.replayPlay(!replay.playing);
        }
        if (e.key === "ArrowRight") return c.replayStep(1);
        if (e.key === "ArrowLeft") return c.replayStep(-1);
        if (e.key === "Escape" && !sel) return c.stopReplay();
      }
      if (e.key === "Enter" && c.drawings.finishDraft()) {
        e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        if (!c.drawings.cancel()) set({ activeTool: "cursor" });
      } else if ((e.key === "Delete" || e.key === "Backspace") && c.drawings.deleteSelected()) e.preventDefault();
      else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) c.drawings.redo();
        else c.drawings.undo();
      } else if (mod && e.key.toLowerCase() === "a") {
        if (c.drawings.selectAll()) e.preventDefault();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        c.drawings.redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isActivePane, replay, sel, set]);

  // ---------- right-click menus ----------

  const copy = (text: string) =>
    navigator.clipboard?.writeText(text).then(
      () => toast({ title: "Copied", body: text, tone: "info" }),
      () => toast({ title: "Couldn't copy", body: "Clipboard access was blocked.", tone: "error" }),
    );

  function openIndicatorMenu(e: React.MouseEvent, r: IndicatorLegend) {
    e.preventDefault();
    e.stopPropagation();
    const setInd = useStore.getState().setIndicators;
    const items: MenuItem[] = [
      { header: r.label },
      { label: "Settings…", icon: <Icon.settings />, hint: "Dbl-click", onSelect: () => onEditIndicator(r.uid) },
      { label: r.hidden ? "Show" : "Hide", icon: r.hidden ? TOOL_ICONS.eye : TOOL_ICONS.eyeOff, onSelect: () => setInd((l) => l.map((i) => (i.uid === r.uid ? { ...i, hidden: !i.hidden } : i))) },
    ];
    if (r.script) items.push({ label: "Open Pine editor", icon: <Icon.code />, onSelect: onOpenEditor });
    items.push("sep", { label: "Remove", icon: TOOL_ICONS.trash, danger: true, onSelect: () => setInd((l) => l.filter((i) => i.uid !== r.uid)) });
    setMenu({ x: e.clientX, y: e.clientY, items });
  }

  function openChartMenu(e: React.MouseEvent) {
    const c = ctrl.current;
    if (!c || (e.target as HTMLElement).closest(".legend, .stylebar, .replay, .quick-alert, .pine-table")) return;
    e.preventDefault();
    if (!isActivePane) set({ activePane: index });
    const st = useStore.getState();
    const region = c.regionAt(e.clientX, e.clientY, host.current!);
    const price = region.price;
    const priceTxt = price !== null ? fmtP(price) : "";
    let items: MenuItem[];

    const drawing = region.kind === "plot" ? c.drawings.hitAt(e.clientX, e.clientY) : null;
    const groupSize = drawing && c.drawings.isSelected(drawing.id) ? c.drawings.selectionCount : 0;
    if (drawing && groupSize > 1) {
      items = [
        { header: `${groupSize} drawings selected` },
        { label: "Clone all", icon: <Icon.plus />, onSelect: () => c.drawings.cloneSelected() },
        { label: "Lock all", icon: TOOL_ICONS.lock, onSelect: () => c.drawings.updateSelected({ locked: true }) },
        { label: "Unlock all", icon: TOOL_ICONS.unlock, onSelect: () => c.drawings.updateSelected({ locked: false }) },
        "sep",
        { label: "Bring to front", onSelect: () => c.drawings.reorderSelected("front") },
        { label: "Send to back", onSelect: () => c.drawings.reorderSelected("back") },
        "sep",
        { label: `Remove ${groupSize} drawings`, icon: TOOL_ICONS.trash, hint: "Del", danger: true, onSelect: () => c.drawings.deleteSelected() },
      ];
    } else if (drawing) {
      const dp = drawing.type === "hline" || drawing.type === "hray" ? drawing.pts[0].p : null;
      items = [
        { header: TOOL_INFO[drawing.type].name },
        { label: "Settings…", icon: <Icon.settings />, hint: "Dbl-click", onSelect: () => setSettingsId(drawing.id) },
        ...(dp !== null ? [{ label: `Add alert at ${fmtP(dp)}`, icon: <Icon.bell />, onSelect: () => onCreateAlert({ symbol: config.symbol, price: dp, condition: "cross" }) } as MenuItem] : []),
        { label: "Clone", icon: <Icon.plus />, onSelect: () => c.drawings.clone(drawing.id) },
        { label: drawing.locked ? "Unlock" : "Lock", icon: drawing.locked ? TOOL_ICONS.unlock : TOOL_ICONS.lock, onSelect: () => c.drawings.setLocked(drawing.id, !drawing.locked) },
        "sep",
        { label: "Bring to front", onSelect: () => c.drawings.reorder(drawing.id, "front") },
        { label: "Send to back", onSelect: () => c.drawings.reorder(drawing.id, "back") },
        "sep",
        { label: "Remove", icon: TOOL_ICONS.trash, hint: "Del", danger: true, onSelect: () => c.drawings.remove(drawing.id) },
      ];
    } else if (region.kind === "price") {
      const scaleSide = st.chart.priceScale;
      items = [
        { label: "Reset price scale", hint: "Dbl-click", onSelect: () => c.resetPriceScale() },
        "sep",
        { label: "Logarithmic", checked: st.logScale && !st.chart.percentScale, onSelect: () => (st.setChart({ percentScale: false }), st.set({ logScale: !st.logScale })) },
        { label: "Percentage", checked: st.chart.percentScale, onSelect: () => st.setChart({ percentScale: !st.chart.percentScale }) },
        { label: "Invert scale", checked: st.chart.invertScale, onSelect: () => st.setChart({ invertScale: !st.chart.invertScale }) },
        "sep",
        { label: `Move scale to the ${scaleSide === "right" ? "left" : "right"}`, onSelect: () => st.setChart({ priceScale: scaleSide === "right" ? "left" : "right" }) },
        { label: "Last price line", checked: st.chart.lastPriceLine, onSelect: () => st.setChart({ lastPriceLine: !st.chart.lastPriceLine }) },
      ];
      if (price !== null) items.push("sep", { label: `Copy price ${priceTxt}`, onSelect: () => copy(priceTxt) });
    } else if (region.kind === "time") {
      items = [
        { label: "Reset time scale", onSelect: () => c.resetTimeScale() },
        { label: "Go to latest bar", onSelect: () => c.chart.timeScale().scrollToRealTime() },
        "sep",
        { label: "Time zone…", onSelect: onOpenSettings },
      ];
    } else {
      const nDraw = c.drawings.count;
      const nInd = config.indicators.length;
      const t = region.time;
      items = [
        { label: "Reset chart view", hint: "Alt+R", onSelect: () => c.resetView() },
        "sep",
        ...(price !== null && t !== null
          ? ([
              { label: `Copy price ${priceTxt}`, onSelect: () => copy(priceTxt) },
              { label: `Add alert on ${config.symbol} at ${priceTxt}`, icon: <Icon.bell />, hint: "Alt+A", onSelect: () => onCreateAlert({ symbol: config.symbol, price, condition: "cross" }) },
              { label: `Draw horizontal line at ${priceTxt}`, icon: TOOL_ICONS.hline, onSelect: () => c.drawings.addQuick("hline", { t, p: price }) },
              { label: "Draw vertical line here", icon: TOOL_ICONS.vline, onSelect: () => c.drawings.addQuick("vline", { t, p: price }) },
              "sep",
            ] as MenuItem[])
          : []),
        { label: "Add indicator…", icon: <Icon.fx />, hint: "/", onSelect: onOpenPicker },
        { label: "Open Pine editor", icon: <Icon.code />, onSelect: onOpenEditor },
        "sep",
        { label: st.drawingsHidden ? "Show all drawings" : "Hide all drawings", icon: st.drawingsHidden ? TOOL_ICONS.eye : TOOL_ICONS.eyeOff, onSelect: () => st.set({ drawingsHidden: !st.drawingsHidden }) },
        { label: nDraw ? `Remove ${nDraw} drawing${nDraw > 1 ? "s" : ""}` : "Remove drawings", icon: TOOL_ICONS.trash, danger: true, disabled: !nDraw, onSelect: () => c.drawings.clearAll() },
        { label: nInd ? `Remove ${nInd} indicator${nInd > 1 ? "s" : ""}` : "Remove indicators", icon: TOOL_ICONS.trash, danger: true, disabled: !nInd, onSelect: () => st.setPane(index, { indicators: [] }) },
        "sep",
        { label: "Chart settings…", icon: <Icon.settings />, onSelect: onOpenSettings },
      ];
    }
    setMenu({ x: e.clientX, y: e.clientY, items });
  }

  const b = legend?.bar;
  const up = b ? b.close >= b.open : true;
  const rows = legend?.indicators ?? [];
  const lowerPanes = [...new Set(rows.filter((r) => r.pane > 0).map((r) => r.pane))];

  return (
    <div
      className={`pane glass ${active ? "pane--active" : ""} ${replay?.picking || tool !== "cursor" ? "pane--picking" : ""}`}
      onPointerDown={() => !isActivePane && set({ activePane: index })}
      onContextMenu={openChartMenu}
    >
      <div ref={host} className="pane__chart" />

      <ScriptTables tables={tables} />
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      {createPortal(
        <AnimatePresence>{settingsId && ctrl.current && <DrawingSettings key={settingsId} ctrl={ctrl.current} id={settingsId} onClose={() => setSettingsId(null)} />}</AnimatePresence>,
        document.body,
      )}

      {cross && tool === "cursor" && !replay?.picking && (
        <button
          className="quick-alert"
          style={{ top: cross.y + 6 - 11, left: 6 + cross.plotLeft + cross.plotWidth - 30 }}
          title={`Alert when ${displaySymbol(config.symbol)} crosses ${fmtP(cross.price)} (Shift+click for options)`}
          aria-label="Add alert at this price"
          onMouseEnter={() => (overQuick.current = true)}
          onMouseLeave={() => {
            overQuick.current = false;
            setCross(null);
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            const price = +cross.price.toFixed(symbolDecimals(config.symbol) ?? priceDecimals(cross.price));
            if (e.shiftKey) return onCreateAlert({ symbol: config.symbol, price, condition: "cross" });
            askNotificationPermission();
            setAlerts((l) => [
              ...l,
              { id: Math.random().toString(36).slice(2, 10), symbol: config.symbol, price, condition: "cross", message: "", repeat: false, sound: true, active: true, createdAt: Date.now() },
            ]);
            toast({ title: "Alert created", body: `${displaySymbol(config.symbol)} crossing ${fmtP(price)}`, tone: "info" });
          }}
        >
          🔔<b>+</b>
        </button>
      )}

      <div className="legend">
        <div className="legend__title">
          <CoinIcon symbol={config.symbol} size={20} />
          <span className="legend__symbol" title={instrument(config.symbol)?.name}>{displaySymbol(config.symbol)}</span>
          <span className="chip">{config.tf}</span>
          <span className={`status status--${status}`} title={STATUS_LABEL[status]}>
            <i />
            {replay?.active ? "Replay" : STATUS_LABEL[status]}
          </span>
          {source && source !== "Binance" && <span className="legend__src" title="Data source">{source}</span>}
        </div>
        {b && prefs.showOHLC && (
          <div className={`legend__ohlc ${up ? "is-up" : "is-down"}`}>
            <span>O {fmtP(b.open)}</span>
            <span>H {fmtP(b.high)}</span>
            <span>L {fmtP(b.low)}</span>
            <span>C {fmtP(b.close)}</span>
            <span className="legend__chg">
              {legend!.changePct >= 0 ? "+" : ""}
              {legend!.changePct.toFixed(2)}%
            </span>
          </div>
        )}
        <IndicatorRows rows={rows.filter((r) => r.pane === 0)} onEdit={onEditIndicator} onMenu={openIndicatorMenu} />
      </div>

      {lowerPanes.map((p) => (
        <div key={p} className="legend legend--sub" style={{ top: (tops[p] ?? 0) + 10 }}>
          <IndicatorRows rows={rows.filter((r) => r.pane === p)} onEdit={onEditIndicator} onMenu={openIndicatorMenu} />
        </div>
      ))}

      <AnimatePresence>
        {sel && ctrl.current && <StyleBar key="style" sel={sel} ctrl={ctrl.current} onAlert={onCreateAlert} onSettings={() => setSettingsId(sel.id)} />}
        {!sel && tool !== "cursor" && (
          <motion.div key="toolhint" className="pane__hint glass-strong" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={spring.soft}>
            {TOOL_ICONS[tool]}
            {TOOL_INFO[tool].name}: {tool === "brush" || tool === "highlighter" ? "press and drag" : tool === "path" ? "click to add points · double-click or Enter to finish" : "click on the chart"}
            {straightenable(tool) && " · hold Shift for a straight line"} · Esc to cancel
          </motion.div>
        )}
        {replay?.picking && (
          <motion.div key="replayhint" className="pane__hint glass-strong" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={spring.soft}>
            Click a bar to start replay from there · Esc to cancel
          </motion.div>
        )}
        {replay?.active && (
          <motion.div key="replay" className="replay glass-strong" initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, scale: 0.96 }} transition={spring.snappy}>
            <button className="icon-btn" title="Step back (←)" onClick={() => ctrl.current?.replayStep(-1)}>
              ⏮
            </button>
            <button className="icon-btn icon-btn--accent" title="Play/pause (Space)" onClick={() => ctrl.current?.replayPlay(!replay.playing)}>
              {replay.playing ? "⏸" : "▶"}
            </button>
            <button className="icon-btn" title="Step forward (→)" onClick={() => ctrl.current?.replayStep(1)}>
              ⏭
            </button>
            <div className="seg">
              {[1, 3, 10].map((s) => (
                <button key={s} className={replay.speed === s ? "on" : ""} onClick={() => ctrl.current?.setReplaySpeed(s)}>
                  {s}×
                </button>
              ))}
            </div>
            <div className="replay__progress">
              <motion.div className="replay__fill" animate={{ width: `${(replay.index / Math.max(1, replay.total - 1)) * 100}%` }} transition={spring.soft} />
            </div>
            <button className="icon-btn" title="Exit replay (Esc)" onClick={() => ctrl.current?.stopReplay()}>
              ✕
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
