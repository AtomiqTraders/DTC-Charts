import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type SeriesMarker,
  type SeriesType,
  type Time,
} from "lightweight-charts";
import { TimeMap } from "../chart/timeMap";
import type { Bar } from "../lib/binance";
import { BandFill, BarBackground } from "./BandFill";
import type { ScriptObjects, ScriptResult } from "./pine/interp";
import { ScriptObjectsPrimitive } from "./ScriptObjects";
import { useScriptMeta } from "./pine/meta";
import { scriptRunner, staticOverlay } from "./pine/runner";
import { notifyAlert } from "../lib/alerts";
import { displaySymbol } from "../lib/markets";
import { indicatorById, instanceLabel, type Ctx, type IndicatorDef, type IndicatorInstance } from "./registry";

interface LiveBase {
  inst: IndicatorInstance;
  pane: number;
  series: Map<string, ISeriesApi<SeriesType>>;
  values: Record<string, ArrayLike<number>>;
}

interface LiveBuiltin extends LiveBase {
  kind: "builtin";
  def: IndicatorDef;
  bands: { fill: BandFill; a: string; b: string }[];
}

interface LiveScript extends LiveBase {
  kind: "script";
  overlay: boolean;
  result: ScriptResult | null;
  /** Plot layout the series were built for; rebuilt when it changes. */
  shape: string;
  running: boolean;
  dirty: boolean;
  /** Index of the first chart bar the script saw (scripts run on the latest bars only). */
  base: number;
  extras: { fills: BandFill[]; bg: BarBackground | null; lines: IPriceLine[]; host: ISeriesApi<SeriesType> | null; objs: ScriptObjectsPrimitive | null };
}

type Live = LiveBuiltin | LiveScript;

export interface LegendValue {
  title: string;
  color: string;
  value: number;
}

export interface IndicatorLegend {
  uid: string;
  label: string;
  pane: number;
  hidden: boolean;
  values: LegendValue[];
  error?: string;
  script?: boolean;
}

export interface LayerHooks {
  onPanesChanged(): void;
  /** Merged script markers (plotshape/plotchar) for the main series. */
  setMarkers(m: SeriesMarker<Time>[]): void;
  /** Main series, for overlay script backgrounds with nothing else to attach to. */
  main(): ISeriesApi<SeriesType>;
  scaleId(): string;
  context(): { symbol: string; tf: string };
  /** Pine tables per script (rendered as HTML over the chart). */
  setTables(uid: string, t: ScriptObjects["tables"]): void;
  /** Pine barcolor() per bar time; null clears. */
  setBarColors(uid: string, colors: Map<number, string> | null): void;
}

const fmt = (v: number) => {
  const a = Math.abs(v);
  return a >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : a >= 1000 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toPrecision(4);
};
export const formatIndicatorValue = (v: number) => (Number.isFinite(v) ? fmt(v) : "—");

const TRANSPARENT = "#00000000";
const SCRIPT_MAX_BARS = 5000;

const MARKER_SHAPE: Record<string, SeriesMarker<Time>["shape"]> = {
  triangleup: "arrowUp", arrowup: "arrowUp", labelup: "arrowUp",
  triangledown: "arrowDown", arrowdown: "arrowDown", labeldown: "arrowDown",
  circle: "circle", xcross: "circle", cross: "circle", char: "circle",
  square: "square", diamond: "square", flag: "square",
};

export class IndicatorLayer {
  private live: Live[] = [];
  private bars: Bar[] = [];
  private timer = 0;
  private generation = 0;
  private time: TimeMap;
  private overlayHints = new Map<string, boolean>();
  private instances: IndicatorInstance[] = [];

  constructor(
    private chart: IChartApi,
    private hooks: LayerHooks,
  ) {
    this.time = new TimeMap(() => this.bars);
  }

  /** Replaces the indicator set. Rebuilds every series; cheap at this scale. */
  setInstances(instances: IndicatorInstance[]) {
    this.instances = instances;
    this.clear();
    const gen = ++this.generation;
    let nextPane = 1;
    const scale = this.hooks.scaleId();
    for (const inst of instances) {
      if (inst.type === "script") {
        if (!inst.script?.source) continue;
        const overlay = this.overlayHints.get(inst.uid) ?? staticOverlay(inst.script.source);
        const pane = overlay ? 0 : nextPane++;
        this.live.push({
          kind: "script", inst, pane, overlay, series: new Map(), values: {}, result: null, shape: "", running: false, dirty: false, base: 0,
          extras: { fills: [], bg: null, lines: [], host: null, objs: null },
        });
        continue;
      }
      const def = indicatorById(inst.type);
      if (!def) continue;
      const pane = def.overlay ? 0 : nextPane++;
      const series = new Map<string, ISeriesApi<SeriesType>>();
      for (const plot of def.plots) {
        const color = inst.colors[plot.key] ?? plot.color;
        const common = { priceLineVisible: false, lastValueVisible: !def.overlay, visible: !inst.hidden, title: "", priceScaleId: scale };
        const s =
          plot.kind === "histogram"
            ? this.chart.addSeries(HistogramSeries, { ...common, color }, pane)
            : this.chart.addSeries(
                LineSeries,
                { ...common, color, lineWidth: plot.width ?? 1, lineStyle: plot.dashed ? LineStyle.Dashed : LineStyle.Solid, crosshairMarkerVisible: false },
                pane,
              );
        series.set(plot.key, s);
      }
      const first = series.values().next().value!;
      for (const lvl of def.levels ?? []) {
        first.createPriceLine({ price: lvl, color: "#ffffff30", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: "" });
      }
      const bands = (def.bands ?? []).map((b) => {
        const fill = new BandFill(b.color, b.colorBelow);
        series.get(b.a)!.attachPrimitive(fill);
        return { fill, a: b.a, b: b.b };
      });
      this.live.push({ kind: "builtin", inst, def, pane, series, bands, values: {} });
    }
    // Reserve script panes up front so pane indices are stable.
    for (const l of this.live) if (l.kind === "script" && l.pane > 0) this.ensurePane(l.pane);
    this.layoutPanes();
    this.compute(gen);
  }

  private ensurePane(index: number) {
    while (this.chart.panes().length <= index) {
      // A pane exists once something is in it; an invisible placeholder keeps it.
      this.chart.addSeries(LineSeries, { visible: false, priceLineVisible: false, lastValueVisible: false }, this.chart.panes().length);
    }
  }

  private layoutPanes() {
    this.chart.panes().forEach((p, i) => p.setStretchFactor(i === 0 ? 3 : 1));
    this.hooks.onPanesChanged();
  }

  setBars(bars: Bar[], immediate = false) {
    this.bars = bars;
    if (immediate) {
      clearTimeout(this.timer);
      this.timer = 0;
      this.compute(this.generation);
    } else if (!this.timer) {
      // Ticks can arrive many times a second; indicators don't need to.
      this.timer = window.setTimeout(() => {
        this.timer = 0;
        this.compute(this.generation);
      }, 300);
    }
  }

  private timeAt = (i: number) => (i < this.bars.length ? this.bars[i].time : this.time.future(i - this.bars.length + 1));

  private compute(gen: number) {
    const bars = this.bars;
    if (!bars.length) return;
    const ctx: Ctx = {
      time: bars.map((b) => b.time),
      open: bars.map((b) => b.open),
      high: bars.map((b) => b.high),
      low: bars.map((b) => b.low),
      close: bars.map((b) => b.close),
      volume: bars.map((b) => b.volume),
    };
    for (const l of this.live) {
      if (l.kind === "script") {
        this.runScript(l, gen);
        continue;
      }
      let out: Record<string, number[]>;
      try {
        out = l.def.compute(ctx, l.inst.inputs as Record<string, number>);
      } catch {
        continue;
      }
      l.values = out;
      for (const plot of l.def.plots) {
        const arr = out[plot.key] ?? [];
        const data = [];
        for (let i = 0; i < arr.length; i++) {
          const v = arr[i];
          const time = this.timeAt(i) as Time;
          if (!Number.isFinite(v)) data.push({ time });
          else if (plot.kind === "histogram") data.push({ time, value: v, color: l.def.histColor?.(plot.key, v, arr[i - 1] ?? v) });
          else data.push({ time, value: v });
        }
        l.series.get(plot.key)!.setData(data);
      }
      for (const band of l.bands) {
        const a = out[band.a] ?? [];
        const b = out[band.b] ?? [];
        const pts = [];
        for (let i = 0; i < Math.min(a.length, b.length); i++) if (Number.isFinite(a[i]) && Number.isFinite(b[i])) pts.push({ time: this.timeAt(i), a: a[i], b: b[i] });
        band.fill.setData(l.inst.hidden ? [] : pts);
      }
    }
  }

  // ---------- scripts ----------

  private async runScript(l: LiveScript, gen: number) {
    if (l.running) {
      l.dirty = true;
      return;
    }
    l.running = true;
    const { symbol, tf } = this.hooks.context();
    // Like most charting platforms, scripts calculate on the most recent bars only.
    const base = Math.max(0, this.bars.length - SCRIPT_MAX_BARS);
    const bars = base ? this.bars.slice(base) : this.bars;
    const out = await scriptRunner.runFull(l.inst.script!.source, bars, l.inst.inputs, symbol, tf);
    l.running = false;
    if (gen !== this.generation) return;
    const meta = useScriptMeta.getState();
    if (!out.ok) {
      meta.put(l.inst.uid, { title: l.inst.script!.name, inputs: l.result?.inputs ?? [], error: out.error, warnings: [], plots: [], logs: [], strategy: null, kind: "indicator", alertConds: [], usesAlert: false });
      this.hooks.onPanesChanged();
    } else {
      const r = out.result;
      meta.put(l.inst.uid, {
        title: r.shortTitle || r.title,
        inputs: r.inputs,
        error: null,
        warnings: r.warnings,
        plots: r.plots.filter((p) => !p.hidden).map((p) => ({ key: p.key, title: p.title, color: l.inst.colors[p.key] ?? p.color })),
        logs: r.logs,
        strategy: r.strategy,
        kind: r.kind,
        alertConds: r.alertConds.map((c) => ({ title: c.title, message: c.message })),
        usesAlert: /\balert\s*\(/.test(l.inst.script!.source),
      });
      this.fireScriptAlerts(l, r, bars, symbol, tf, l.result === null);
      l.result = r;
      l.base = base;
      if (r.overlay !== l.overlay) {
        // The script declared a different pane than the quick scan guessed.
        this.overlayHints.set(l.inst.uid, r.overlay);
        this.setInstances(this.instances);
        return;
      }
      this.applyScript(l, r, bars);
    }
    if (l.dirty) {
      l.dirty = false;
      this.runScript(l, gen);
    }
  }

  /** alert() calls and enabled alertcondition()s become app alerts, once per bar. */
  private fired = new Map<string, Set<string>>();
  private fireScriptAlerts(l: LiveScript, r: ScriptResult, bars: Bar[], symbol: string, tf: string, first: boolean) {
    const seen = this.fired.get(l.inst.uid) ?? new Set<string>();
    this.fired.set(l.inst.uid, seen);
    const n = bars.length;
    const name = r.shortTitle || r.title;
    const fill = (msg: string, i: number) => {
      const b = bars[i];
      const plots = r.plots;
      return msg
        .replace(/\{\{ticker\}\}/g, displaySymbol(symbol))
        .replace(/\{\{exchange\}\}/g, symbol.includes(":") ? symbol.split(":")[0] : "BINANCE")
        .replace(/\{\{interval\}\}/g, tf)
        .replace(/\{\{(open|high|low|close|volume)\}\}/g, (_m, k: "open") => (b ? String(b[k]) : ""))
        .replace(/\{\{time\}\}/g, b ? new Date(b.time * 1000).toISOString() : "")
        .replace(/\{\{timenow\}\}/g, new Date().toISOString())
        .replace(/\{\{plot_(\d+)\}\}/g, (_m, k: string) => String(plots[+k]?.values[i] ?? ""))
        .replace(/\{\{plot\("([^"]+)"\)\}\}/g, (_m, t: string) => String(plots.find((p) => p.title === t)?.values[i] ?? ""));
    };
    const due: { key: string; title: string; body: string }[] = [];
    for (const a of r.alerts) {
      const wantClosed = a.freq === "once_per_bar_close";
      if (wantClosed ? a.i !== n - 2 : a.i !== n - 1) continue;
      due.push({ key: `${bars[a.i]?.time}|a|${a.msg}`, title: `${name} · ${displaySymbol(symbol)}`, body: fill(a.msg, a.i) || "alert() fired" });
    }
    for (const c of r.alertConds) {
      if (!l.inst.alerts?.includes(c.title) || !c.last) continue;
      due.push({ key: `${bars[n - 1]?.time}|c|${c.title}`, title: `${c.title} · ${displaySymbol(symbol)}`, body: fill(c.message, n - 1) || name });
    }
    for (const d of due) {
      if (seen.has(d.key)) continue;
      seen.add(d.key);
      // Conditions already true when the chart loaded don't fire; only new ones do.
      if (!first) notifyAlert(d.title, d.body, `${l.inst.uid}:${d.key}`);
    }
    if (seen.size > 500) this.fired.set(l.inst.uid, new Set([...seen].slice(-200)));
  }

  private applyScript(l: LiveScript, r: ScriptResult, bars: Bar[]) {
    const scale = this.hooks.scaleId();
    // Hidden plots (display.none) only feed fills; they get no series.
    const shown = r.plots.filter((p) => !p.hidden);
    const shape = JSON.stringify([shown.map((p) => [p.key, p.style, p.linewidth]), r.candles.map((c) => [c.key, c.kind])]);
    if (shape !== l.shape) {
      this.dropScriptSeries(l);
      l.shape = shape;
      for (const p of shown) {
        const color = l.inst.colors[p.key] ?? p.color;
        const common = { priceLineVisible: false, lastValueVisible: !l.overlay, visible: !l.inst.hidden, title: "", priceScaleId: scale };
        let s: ISeriesApi<SeriesType>;
        if (p.style === "histogram" || p.style === "columns") s = this.chart.addSeries(HistogramSeries, { ...common, color }, l.pane);
        else if (p.style === "area")
          s = this.chart.addSeries(AreaSeries, { ...common, lineColor: color, topColor: color.slice(0, 7) + "55", bottomColor: color.slice(0, 7) + "05", lineWidth: p.linewidth as 1 }, l.pane);
        else
          s = this.chart.addSeries(
            LineSeries,
            {
              ...common,
              color,
              lineWidth: p.linewidth as 1,
              lineType: p.style === "step" ? LineType.WithSteps : LineType.Simple,
              lineVisible: p.style !== "circles",
              pointMarkersVisible: p.style === "circles",
              pointMarkersRadius: p.style === "circles" ? p.linewidth + 1 : undefined,
              crosshairMarkerVisible: false,
            },
            l.pane,
          );
        l.series.set(p.key, s);
      }
      // plotcandle() / plotbar(): the script draws its own OHLC series.
      for (const c of r.candles) {
        const common = { priceLineVisible: false, lastValueVisible: !l.overlay, visible: !l.inst.hidden, title: "", priceScaleId: scale };
        const s =
          c.kind === "candle"
            ? this.chart.addSeries(CandlestickSeries, { ...common, upColor: "#26a69a", downColor: "#ef5350", wickUpColor: "#26a69a", wickDownColor: "#ef5350", borderVisible: false }, l.pane)
            : this.chart.addSeries(BarSeries, { ...common, upColor: "#26a69a", downColor: "#ef5350", thinBars: false }, l.pane);
        l.series.set(c.key, s);
      }
      l.extras.host = l.series.values().next().value ?? (l.overlay ? this.hooks.main() : null);
    }

    const n = bars.length;
    const base = l.base;
    for (const p of shown) {
      const s = l.series.get(p.key)!;
      const override = l.inst.colors[p.key];
      const data = [];
      for (let i = 0; i < n; i++) {
        const j = i + p.offset;
        if (j < 0) continue;
        const time = this.timeAt(j + base) as Time;
        const v = p.values[i];
        if (!Number.isFinite(v)) data.push({ time });
        else if (p.colors && !override) {
          const c = p.colors[i] ?? TRANSPARENT;
          data.push(p.style === "area" ? { time, value: v, lineColor: c } : { time, value: v, color: c });
        } else data.push({ time, value: v });
      }
      s.setData(data);
    }
    for (const c of r.candles) {
      const s = l.series.get(c.key);
      if (!s) continue;
      const data = [];
      for (let i = 0; i < n; i++) {
        const time = this.timeAt(i + base) as Time;
        const [o, h, lo, cl] = [c.open[i], c.high[i], c.low[i], c.close[i]];
        if (![o, h, lo, cl].every(Number.isFinite)) {
          data.push({ time });
          continue;
        }
        const color = c.colors[i] ?? undefined;
        data.push({
          time, open: o, high: h, low: lo, close: cl,
          ...(color ? { color } : {}),
          ...(c.wickColors?.[i] ? { wickColor: c.wickColors[i]! } : color && c.kind === "candle" ? { wickColor: color } : {}),
          ...(c.borderColors?.[i] ? { borderColor: c.borderColors[i]! } : {}),
        });
      }
      s.setData(data);
    }
    l.values = Object.fromEntries(r.plots.map((p) => [p.key, p.values]));

    // Horizontal lines, fills and background hang off the script's first series.
    const host = l.extras.host;
    for (const pl of l.extras.lines) host?.removePriceLine(pl);
    l.extras.lines = [];
    if (host && host !== this.hooks.main()) {
      for (const h of r.hlines) {
        if (!Number.isFinite(h.price)) continue;
        l.extras.lines.push(
          host.createPriceLine({
            price: h.price,
            color: h.color,
            lineWidth: h.width as 1,
            lineStyle: h.style === "solid" ? LineStyle.Solid : h.style === "dotted" ? LineStyle.Dotted : LineStyle.Dashed,
            axisLabelVisible: false,
            title: h.title,
          }),
        );
      }
    }

    for (const f of l.extras.fills) host?.detachPrimitive(f);
    l.extras.fills = [];
    if (host && !l.inst.hidden) {
      const valuesOf = (key: string): ((i: number) => number) => {
        const p = r.plots.find((x) => x.key === key);
        if (p) return (i) => p.values[i];
        const h = r.hlines.find((x) => x.key === key);
        return () => h?.price ?? NaN;
      };
      for (const f of r.fills) {
        const A = valuesOf(f.a);
        const B = valuesOf(f.b);
        const pts = [];
        for (let i = 0; i < n; i++) {
          const a = A(i);
          const b = B(i);
          if (Number.isFinite(a) && Number.isFinite(b)) pts.push({ time: bars[i].time, a, b, color: f.colors[i] });
        }
        const band = new BandFill(f.color);
        host.attachPrimitive(band);
        band.setData(pts);
        l.extras.fills.push(band);
      }
    }

    if (l.extras.bg) host?.detachPrimitive(l.extras.bg);
    l.extras.bg = null;
    if (r.bg && host && !l.inst.hidden) {
      const bg = new BarBackground();
      host.attachPrimitive(bg);
      bg.setData(r.bg.flatMap((c, i) => (c ? [{ time: bars[i].time, color: c }] : [])));
      l.extras.bg = bg;
    }

    // Pine drawing objects (line.new, label.new, box.new, linefill.new).
    const objHost = host ?? (l.overlay ? this.hooks.main() : null);
    if (l.extras.objs) (l.extras.host ?? this.hooks.main()).detachPrimitive(l.extras.objs);
    l.extras.objs = null;
    const o = r.objects;
    if (objHost && !l.inst.hidden && (o.lines.length || o.labels.length || o.boxes.length || o.linefills.length || o.polylines?.length)) {
      const prim = new ScriptObjectsPrimitive((param, w, h) => ({
        w,
        h,
        x: (v, xloc) => {
          const logical = xloc === "bar_time" ? this.time.timeToLogical(v / 1000) : v + base;
          return Number.isFinite(logical) ? param.chart.timeScale().logicalToCoordinate(logical as never) : null;
        },
        y: (price) => param.series.priceToCoordinate(price),
        bar: (i) => {
          const b = Number.isFinite(i) ? this.bars[Math.round(i) + base] : undefined;
          return b ? { high: b.high, low: b.low } : null;
        },
      }));
      objHost.attachPrimitive(prim);
      prim.setData(o);
      l.extras.objs = prim;
      if (!host) l.extras.host = objHost;
    }
    this.hooks.setTables(l.inst.uid, l.inst.hidden ? [] : o.tables);
    this.hooks.setBarColors(
      l.inst.uid,
      r.barColors && !l.inst.hidden ? new Map(r.barColors.flatMap((c, i) => (c && bars[i] ? [[bars[i].time, c] as [number, string]] : []))) : null,
    );

    this.pushMarkers();
    this.hooks.onPanesChanged();
  }

  private pushMarkers() {
    const markers: SeriesMarker<Time>[] = [];
    for (const l of this.live) {
      if (l.kind !== "script" || !l.result || l.inst.hidden) continue;
      for (const s of l.result.shapes) {
        const bar = this.bars[s.i + l.base];
        if (!bar) continue;
        const below = s.location === "belowbar" || s.location === "bottom";
        markers.push({
          time: bar.time as Time,
          position: below ? "belowBar" : "aboveBar",
          color: s.color,
          shape: MARKER_SHAPE[s.shape] ?? (below ? "arrowUp" : "arrowDown"),
          text: s.text || undefined,
          size: s.shape === "char" ? 0 : 1,
        });
      }
    }
    // Strategy fills, like the Strategy Tester's order marks on the chart.
    for (const l of this.live) {
      if (l.kind !== "script" || !l.result?.strategy || l.inst.hidden) continue;
      for (const f of l.result.strategy.fills.slice(-400)) {
        const bar = this.bars[f.bar + l.base];
        if (!bar) continue;
        const buy = f.side === 1;
        const qty = +f.qty.toFixed(4);
        markers.push({
          time: bar.time as Time,
          position: buy ? "belowBar" : "aboveBar",
          color: buy ? "#2962ff" : "#e040fb",
          shape: buy ? "arrowUp" : "arrowDown",
          text: `${f.comment || f.id} ${buy ? "+" : "-"}${qty}`,
          size: 1,
        });
      }
    }
    markers.sort((a, b) => (a.time as number) - (b.time as number));
    this.hooks.setMarkers(markers);
  }

  private dropScriptSeries(l: LiveScript) {
    for (const f of l.extras.fills) l.extras.host?.detachPrimitive(f);
    if (l.extras.bg) l.extras.host?.detachPrimitive(l.extras.bg);
    if (l.extras.objs) l.extras.host?.detachPrimitive(l.extras.objs);
    this.hooks.setTables(l.inst.uid, []);
    this.hooks.setBarColors(l.inst.uid, null);
    l.extras = { fills: [], bg: null, lines: [], host: null, objs: null };
    for (const s of l.series.values()) this.chart.removeSeries(s);
    l.series.clear();
  }

  /** Values at bar `index` for the legends (last bar when index < 0). */
  legend(index: number): IndicatorLegend[] {
    const i = index < 0 ? this.bars.length - 1 : index;
    const metas = useScriptMeta.getState().byUid;
    return this.live.map((l) => {
      if (l.kind === "script") {
        const m = metas[l.inst.uid];
        const r = l.result;
        return {
          uid: l.inst.uid,
          label: m?.title || l.inst.script!.name,
          pane: l.pane,
          hidden: !!l.inst.hidden,
          script: true,
          error: m?.error ? `Line ${m.error.line}: ${m.error.message}` : undefined,
          values: (r?.plots ?? []).filter((p) => !p.hidden).map((p) => ({ title: p.title, color: l.inst.colors[p.key] ?? p.colors?.[i] ?? p.color, value: p.values[i] ?? NaN })),
        };
      }
      return {
        uid: l.inst.uid,
        label: instanceLabel(l.def, l.inst),
        pane: l.pane,
        hidden: !!l.inst.hidden,
        values: l.def.plots.map((p) => ({ title: p.title, color: l.inst.colors[p.key] ?? p.color, value: (l.values[p.key] as number[] | undefined)?.[i] ?? NaN })),
      };
    });
  }

  /** Top offset (px) of each pane, for positioning per-pane legends. */
  paneTops(): number[] {
    let y = 0;
    return this.chart.panes().map((p) => {
      const top = y;
      y += p.getHeight() + 1; // 1px separator
      return top;
    });
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = 0;
    this.generation++;
    for (const l of this.live) {
      if (l.kind === "script") this.dropScriptSeries(l);
      else for (const s of l.series.values()) this.chart.removeSeries(s);
    }
    this.live = [];
    this.hooks.setMarkers([]);
    // Remove now-empty indicator panes, bottom-up so indices stay valid.
    for (let i = this.chart.panes().length - 1; i > 0; i--) this.chart.removePane(i);
  }
}
