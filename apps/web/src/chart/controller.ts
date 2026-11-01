import {
  createChart,
  createSeriesMarkers,
  createTextWatermark,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type ITextWatermarkPluginApi,
  type MouseEventParams,
  type SeriesMarker,
  type SeriesType,
  type Time,
} from "lightweight-charts";
import { DrawingEngine, type Selection } from "../drawings/engine";
import { IndicatorLayer, type IndicatorLegend } from "../indicators/layer";
import type { IndicatorInstance } from "../indicators/registry";
import type { ScriptObjects } from "../indicators/pine/interp";
import { type Bar, type Datafeed, type FeedStatus, type Timeframe } from "../lib/binance";
import { displaySymbol, market, priceFmt, symbolDecimals } from "../lib/markets";
import type { Alert, ChartPrefs, ChartType } from "../state/store";
import type { Theme } from "../state/themes";
import { barIndexAtOrBefore, crosshairBus } from "./crosshairBus";
import { TimeMap } from "./timeMap";
import { factoryTemplate } from "../drawings/types";
import { useStore } from "../state/store";
import { addMainSeries, addVolumeSeries, chartOptions, priceFormatFor, seriesData, volumeData } from "./series";

export type PaneStatus = "loading" | "error" | FeedStatus;

export interface Legend {
  bar: Bar;
  changePct: number;
  live: boolean; // true when showing the latest bar (not hovering history)
  indicators: IndicatorLegend[];
}

export interface ReplayState {
  picking: boolean;
  active: boolean;
  playing: boolean;
  speed: number;
  index: number;
  total: number;
}

export interface ControllerCallbacks {
  onLegend(l: Legend | null): void;
  onStatus(s: PaneStatus): void;
  onReplay(r: ReplayState): void;
  /** Fires on every new or updated bar (live or replay). */
  onBar?(bar: Bar): void;
  /** Top offset of each chart pane (price pane first), for per-pane legends. */
  onLayout(tops: number[]): void;
  onSelect(s: Selection | null): void;
  onTables?(t: ScriptObjects["tables"]): void;
  /** Double-click on a drawing (or its gear button) asks for its settings dialog. */
  onDrawingSettings?(id: string): void;
  /** Crosshair position over the price pane, for the one-click alert button. */
  onCrosshair?(c: { y: number; price: number; plotLeft: number; plotWidth: number } | null): void;
}

interface Options {
  index: number;
  theme: Theme;
  prefs: ChartPrefs;
  type: ChartType;
  logScale: boolean;
  showVolume: boolean;
  animate: boolean;
  syncCrosshair: boolean;
}

const MAX_BARS = 20000;

export class ChartController {
  readonly chart: IChartApi;
  private main: ISeriesApi<SeriesType>;
  private vol: ISeriesApi<"Histogram"> | null = null;
  private bars: Bar[] = [];
  private symbol = "";
  private tf: Timeframe = "15m";
  private unsubFeed: (() => void) | null = null;
  private loadSeq = 0;
  private loadingOlder = false;
  private exhausted = false;
  private applyingSync = false;
  private replay: { index: number; playing: boolean; speed: number; timer: number } | null = null;
  private picking = false;
  private disposers: (() => void)[] = [];
  readonly indicators: IndicatorLayer;
  readonly drawings: DrawingEngine;
  private time = new TimeMap(() => this.visible());
  private markers: ISeriesMarkersPluginApi<Time>;
  private markerList: SeriesMarker<Time>[] = [];
  private watermark: ITextWatermarkPluginApi<Time> | null = null;
  private alerts: Alert[] = [];
  private alertLines: IPriceLine[] = [];
  private tables = new Map<string, ScriptObjects["tables"]>();
  private barColorSets = new Map<string, Map<number, string>>();
  /** Price under the crosshair, for "create alert here". */
  crosshairPrice: number | null = null;

  constructor(
    el: HTMLElement,
    private opts: Options,
    private cb: ControllerCallbacks,
    private feed: Datafeed = market,
  ) {
    this.chart = createChart(el, chartOptions(opts.theme, opts.prefs, opts.logScale));
    this.main = addMainSeries(this.chart, opts.type, opts.theme, opts.prefs, opts.animate);
    this.markers = createSeriesMarkers(this.main, []);
    if (opts.showVolume) this.vol = addVolumeSeries(this.chart);
    this.indicators = new IndicatorLayer(this.chart, {
      onPanesChanged: () => {
        this.emitLayout();
        this.emitLegend(null);
      },
      setMarkers: (m) => {
        this.markerList = m;
        this.markers.setMarkers(m);
      },
      main: () => this.main,
      scaleId: () => this.opts.prefs.priceScale,
      context: () => ({ symbol: this.symbol, tf: this.tf }),
      setTables: (uid, t) => {
        if (t.length) this.tables.set(uid, t);
        else this.tables.delete(uid);
        this.cb.onTables?.([...this.tables.values()].flat());
      },
      setBarColors: (uid, colors) => {
        if (!colors && !this.barColorSets.has(uid)) return;
        if (colors) this.barColorSets.set(uid, colors);
        else this.barColorSets.delete(uid);
        // Repaint candles only; a full redraw would re-run the scripts.
        this.main.setData(this.colored(seriesData(this.opts.type, this.visible())));
      },
    });
    this.drawings = new DrawingEngine({
      chart: this.chart,
      host: el,
      time: this.time,
      bars: () => this.visible(),
      fmt: (p) => (p < 0 ? "-" : "") + priceFmt(this.symbol)(Math.abs(p)),
      fmtTime: (t) => {
        const tz = this.opts.prefs.timezone === "local" ? undefined : this.opts.prefs.timezone;
        return new Date(t * 1000).toLocaleString(undefined, { timeZone: tz, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
      },
      tf: () => this.tf,
      template: (type) => useStore.getState().drawDefaults[type] ?? factoryTemplate(type, useStore.getState().drawColor),
      onOpenSettings: (id) => this.cb.onDrawingSettings?.(id),
      colors: () => ({ bg: this.opts.theme.bg, up: this.opts.theme.up, down: this.opts.theme.down, accent: this.opts.theme.accent }),
      onSelect: (sel) => this.cb.onSelect(sel),
    });
    this.drawings.attachTo(this.main);
    const ro = new ResizeObserver(() => this.emitLayout());
    ro.observe(el);
    this.disposers.push(() => ro.disconnect());

    const onMove = (p: MouseEventParams<Time>) => this.handleCrosshair(p);
    const onClick = (p: MouseEventParams<Time>) => this.handleClick(p);
    const onRange = () => this.maybeLoadOlder();
    this.chart.subscribeCrosshairMove(onMove);
    this.chart.subscribeClick(onClick);
    this.chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    this.disposers.push(
      () => this.chart.unsubscribeCrosshairMove(onMove),
      () => this.chart.unsubscribeClick(onClick),
      () => this.chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange),
      crosshairBus.on((from, time) => this.applyRemoteCrosshair(from, time)),
    );
  }

  // ---------- data ----------

  async load(symbol: string, tf: Timeframe) {
    this.stopReplay(false);
    this.unsubFeed?.();
    this.unsubFeed = null;
    this.symbol = symbol;
    this.tf = tf;
    this.exhausted = false;
    const seq = ++this.loadSeq;
    this.cb.onStatus("loading");
    this.drawings.load(symbol);
    this.updateWatermark();
    this.applyAlertLines();
    try {
      const bars = await this.feed.history(symbol, tf);
      if (seq !== this.loadSeq) return;
      this.bars = bars;
      this.redraw();
      this.chart.timeScale().scrollToRealTime();
      this.unsubFeed = this.feed.subscribeBars(symbol, tf, (b) => seq === this.loadSeq && this.pushLive(b), (s) => seq === this.loadSeq && this.cb.onStatus(s));
    } catch {
      if (seq === this.loadSeq) this.cb.onStatus("error");
    }
  }

  private pushLive(bar: Bar) {
    const last = this.bars[this.bars.length - 1];
    if (last && bar.time < last.time) return;
    if (last && last.time === bar.time) this.bars[this.bars.length - 1] = bar;
    else this.bars.push(bar);
    if (this.replay) return; // keep collecting, but don't reveal the future
    this.drawLast();
    this.cb.onBar?.(bar);
  }

  private visible() {
    return this.replay ? this.bars.slice(0, this.replay.index + 1) : this.bars;
  }

  private redraw() {
    const bars = this.visible();
    this.main.setData(this.colored(seriesData(this.opts.type, bars)));
    this.vol?.setData(volumeData(bars, this.opts.theme, this.opts.prefs));
    const last = bars[bars.length - 1];
    if (last) this.main.applyOptions({ priceFormat: priceFormatFor(last.close, symbolDecimals(this.symbol)) });
    this.indicators.setBars(bars, true);
    this.emitLegend(null);
  }

  /** Applies Pine barcolor() overrides to candles/bars (last script wins). */
  private colored(data: ReturnType<typeof seriesData>): ReturnType<typeof seriesData> {
    if (!this.barColorSets.size || this.opts.type === "line" || this.opts.type === "area") return data;
    const sets = [...this.barColorSets.values()];
    return (data as { time: unknown }[]).map((d) => {
      let c: string | undefined;
      for (const s of sets) c = s.get(d.time as number) ?? c;
      return c ? { ...d, color: c, wickColor: c, borderColor: c } : d;
    }) as ReturnType<typeof seriesData>;
  }

  /** Updates only the newest bar: cheap enough to run on every tick. */
  private drawLast() {
    const bars = this.visible();
    const n = bars.length;
    if (!n) return;
    // Heikin Ashi depends on the previous HA bar, so convert a short tail.
    const tail = this.opts.type === "heikin" ? seriesData("heikin", bars).slice(-1) : seriesData(this.opts.type, bars.slice(-1));
    this.main.update(this.colored(tail)[0]);
    this.vol?.update(volumeData(bars.slice(-1), this.opts.theme, this.opts.prefs)[0]);
    this.indicators.setBars(bars);
    this.emitLegend(null);
  }

  private async maybeLoadOlder() {
    const range = this.chart.timeScale().getVisibleLogicalRange();
    if (!range || range.from > 30 || this.loadingOlder || this.exhausted || this.replay || !this.bars.length) return;
    if (this.bars.length >= MAX_BARS) return;
    this.loadingOlder = true;
    const seq = this.loadSeq;
    try {
      const older = await this.feed.history(this.symbol, this.tf, { endTime: this.bars[0].time });
      if (seq !== this.loadSeq) return;
      const fresh = older.filter((b) => b.time < this.bars[0].time);
      if (!fresh.length) {
        this.exhausted = true;
        return;
      }
      const before = this.chart.timeScale().getVisibleLogicalRange();
      this.bars = fresh.concat(this.bars);
      this.redraw();
      if (before) this.chart.timeScale().setVisibleLogicalRange({ from: before.from + fresh.length, to: before.to + fresh.length });
    } catch {
      /* try again on the next scroll */
    } finally {
      this.loadingOlder = false;
    }
  }

  // ---------- appearance ----------

  setType(type: ChartType) {
    if (type === this.opts.type) return;
    this.opts.type = type;
    this.rebuildMain();
  }

  setTheme(theme: Theme) {
    this.opts.theme = theme;
    this.chart.applyOptions(chartOptions(theme, this.opts.prefs, this.opts.logScale));
    this.updateWatermark();
    this.rebuildMain();
  }

  setPrefs(prefs: ChartPrefs) {
    const scaleMoved = prefs.priceScale !== this.opts.prefs.priceScale;
    this.opts.prefs = prefs;
    this.chart.applyOptions(chartOptions(this.opts.theme, prefs, this.opts.logScale));
    this.updateWatermark();
    this.rebuildMain();
    // Indicators must share the main series' price scale.
    if (scaleMoved) this.indicators.setInstances(this.indicatorList);
  }

  private updateWatermark() {
    const show = this.opts.prefs.watermark && !!this.symbol;
    if (!show) {
      this.watermark?.detach();
      this.watermark = null;
      return;
    }
    const opts = {
      horzAlign: "center" as const,
      vertAlign: "center" as const,
      lines: [
        { text: displaySymbol(this.symbol), color: this.opts.theme.ink + "14", fontSize: 72, fontStyle: "700" },
        { text: this.tf, color: this.opts.theme.ink + "10", fontSize: 28 },
      ],
    };
    if (this.watermark) this.watermark.applyOptions(opts);
    else this.watermark = createTextWatermark(this.chart.panes()[0], opts);
  }

  /** Shows the user's active alerts for this symbol as lines on the chart. */
  setAlerts(alerts: Alert[]) {
    this.alerts = alerts;
    this.applyAlertLines();
  }

  private applyAlertLines() {
    for (const l of this.alertLines) this.main.removePriceLine(l);
    this.alertLines = this.alerts
      .filter((a) => a.active && a.symbol === this.symbol)
      .map((a) =>
        this.main.createPriceLine({
          price: a.price,
          color: this.opts.theme.accent2,
          lineWidth: 1,
          lineStyle: LineStyle.LargeDashed,
          axisLabelVisible: true,
          title: `🔔 ${a.message || "Alert"}`.slice(0, 28),
        }),
      );
  }

  /** Current data for running scripts against this chart. */
  snapshot() {
    return { bars: this.visible().slice(), symbol: this.symbol, tf: this.tf };
  }

  /** What's under a viewport point, for the right-click menu. */
  regionAt(clientX: number, clientY: number, host: HTMLElement) {
    const r = host.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    const left = this.opts.prefs.priceScale === "left" ? this.chart.priceScale("left").width() : 0;
    const plotW = this.chart.timeScale().width();
    const panes = this.chart.panes();
    let top = 0;
    let pane = -1;
    for (let i = 0; i < panes.length; i++) {
      const h = panes[i].getHeight();
      if (y >= top && y <= top + h) pane = i;
      top += h + 1;
    }
    const inPlotX = x >= left && x <= left + plotW;
    const kind = pane < 0 ? "time" : !inPlotX ? "price" : pane === 0 ? "plot" : "pane";
    const price = pane === 0 ? this.main.coordinateToPrice(y) : null;
    const logical = this.chart.timeScale().coordinateToLogical(x - left);
    return { kind: kind as "plot" | "price" | "time" | "pane", pane, price, time: logical === null ? null : this.time.logicalToTime(logical) };
  }

  /** Back to auto-scaled prices, default zoom and the latest bar. */
  resetView() {
    this.chart.priceScale(this.opts.prefs.priceScale).applyOptions({ autoScale: true });
    this.chart.panes().forEach((_, i) => i > 0 && this.chart.priceScale(this.opts.prefs.priceScale, i).applyOptions({ autoScale: true }));
    this.chart.timeScale().applyOptions({ barSpacing: this.opts.prefs.barSpacing, rightOffset: this.opts.prefs.rightOffset });
    this.chart.timeScale().scrollToRealTime();
  }

  resetPriceScale() {
    this.chart.priceScale(this.opts.prefs.priceScale).applyOptions({ autoScale: true });
  }

  resetTimeScale() {
    this.chart.timeScale().applyOptions({ barSpacing: this.opts.prefs.barSpacing, rightOffset: this.opts.prefs.rightOffset });
    this.chart.timeScale().scrollToRealTime();
  }

  lastPrice() {
    const b = this.bars[this.bars.length - 1];
    return b ? b.close : null;
  }

  get currentSymbol() {
    return this.symbol;
  }

  setAnimate(animate: boolean) {
    if (animate === this.opts.animate) return;
    this.opts.animate = animate;
    this.rebuildMain();
  }

  setLogScale(on: boolean) {
    this.opts.logScale = on;
    this.chart.applyOptions(chartOptions(this.opts.theme, this.opts.prefs, on));
  }

  setVolume(on: boolean) {
    if (on === !!this.vol) return;
    if (this.vol) {
      this.chart.removeSeries(this.vol);
      this.vol = null;
    } else {
      this.vol = addVolumeSeries(this.chart);
      this.vol.setData(volumeData(this.visible(), this.opts.theme, this.opts.prefs));
    }
  }

  setSyncCrosshair(on: boolean) {
    this.opts.syncCrosshair = on;
  }

  private indicatorList: IndicatorInstance[] = [];

  setIndicators(list: IndicatorInstance[]) {
    this.indicatorList = list;
    this.indicators.setInstances(list);
    this.emitLegend(null);
  }

  private emitLayout() {
    // Pane heights settle after layout; read them on the next frame.
    requestAnimationFrame(() => this.cb.onLayout(this.indicators.paneTops()));
  }

  private rebuildMain() {
    this.markers.detach();
    this.chart.removeSeries(this.main);
    this.alertLines = [];
    this.main = addMainSeries(this.chart, this.opts.type, this.opts.theme, this.opts.prefs, this.opts.animate);
    this.markers = createSeriesMarkers(this.main, this.markerList);
    this.drawings.attachTo(this.main);
    this.applyAlertLines();
    // Keep volume drawn beneath the price series.
    if (this.vol) {
      this.chart.removeSeries(this.vol);
      this.vol = addVolumeSeries(this.chart);
    }
    // Script drawings, tables and backgrounds can hang off the main series; it was
    // just replaced, so rebuild the indicators against the new one.
    this.indicators.setInstances(this.indicatorList);
    this.redraw();
  }

  // ---------- crosshair + legend ----------

  private emitLegend(hover: Bar | null) {
    const bars = this.visible();
    const i = hover ? bars.indexOf(hover) : bars.length - 1;
    const bar = bars[i];
    if (!bar) return this.cb.onLegend(null);
    const prev = bars[i - 1];
    const base = prev ? prev.close : bar.open;
    this.cb.onLegend({ bar, changePct: base ? ((bar.close - base) / base) * 100 : 0, live: !hover, indicators: this.indicators.legend(hover ? i : -1) });
  }

  private handleCrosshair(p: MouseEventParams<Time>) {
    const t = typeof p.time === "number" ? p.time : null;
    const bars = this.visible();
    const i = t === null ? -1 : barIndexAtOrBefore(bars, t);
    this.crosshairPrice = p.point ? this.main.coordinateToPrice(p.point.y) : null;
    const paneH = this.chart.panes()[0]?.getHeight() ?? 0;
    const inPrice = !!p.point && p.point.y >= 0 && p.point.y <= paneH && this.crosshairPrice !== null;
    this.cb.onCrosshair?.(
      inPrice
        ? {
            y: p.point!.y,
            price: this.crosshairPrice!,
            plotLeft: this.opts.prefs.priceScale === "left" ? this.chart.priceScale("left").width() : 0,
            plotWidth: this.chart.timeScale().width(),
          }
        : null,
    );
    this.emitLegend(i >= 0 ? bars[i] : null);
    if (this.applyingSync || !this.opts.syncCrosshair) return;
    crosshairBus.emit(this.opts.index, p.point ? t : null);
  }

  private applyRemoteCrosshair(from: number, time: number | null) {
    if (from === this.opts.index || !this.opts.syncCrosshair) return;
    this.applyingSync = true;
    try {
      const bars = this.visible();
      const i = time === null ? -1 : barIndexAtOrBefore(bars, time);
      if (i < 0) this.chart.clearCrosshairPosition();
      else this.chart.setCrosshairPosition(bars[i].close, bars[i].time as Time, this.main);
    } finally {
      this.applyingSync = false;
    }
  }

  // ---------- replay ----------

  private replayState(): ReplayState {
    return {
      picking: this.picking,
      active: !!this.replay,
      playing: !!this.replay?.playing,
      speed: this.replay?.speed ?? 1,
      index: this.replay?.index ?? 0,
      total: this.bars.length,
    };
  }

  /** Next click on the chart chooses the replay start bar. */
  pickReplayStart() {
    this.picking = true;
    this.cb.onReplay(this.replayState());
  }

  private handleClick(p: MouseEventParams<Time>) {
    if (!this.picking || typeof p.time !== "number") return;
    this.picking = false;
    const i = Math.max(10, barIndexAtOrBefore(this.bars, p.time));
    this.replay = { index: Math.min(i, this.bars.length - 1), playing: false, speed: 1, timer: 0 };
    this.redraw();
    this.cb.onReplay(this.replayState());
  }

  replayStep(dir: 1 | -1) {
    const r = this.replay;
    if (!r) return;
    const next = r.index + dir;
    if (next < 1 || next >= this.bars.length) return this.replayPlay(false);
    r.index = next;
    if (dir > 0) {
      this.drawLast();
      this.cb.onBar?.(this.bars[next]);
    } else this.redraw();
    this.cb.onReplay(this.replayState());
  }

  replayPlay(on: boolean) {
    const r = this.replay;
    if (!r) return;
    clearInterval(r.timer);
    r.playing = on;
    if (on) r.timer = window.setInterval(() => this.replayStep(1), 1000 / r.speed);
    this.cb.onReplay(this.replayState());
  }

  setReplaySpeed(speed: number) {
    if (!this.replay) return;
    this.replay.speed = speed;
    this.replayPlay(this.replay.playing);
  }

  stopReplay(redraw = true) {
    this.picking = false;
    if (this.replay) clearInterval(this.replay.timer);
    const was = !!this.replay;
    this.replay = null;
    if (was && redraw) {
      this.redraw();
      this.chart.timeScale().scrollToRealTime();
    }
    this.cb.onReplay(this.replayState());
  }

  destroy() {
    this.loadSeq++;
    this.stopReplay(false);
    this.unsubFeed?.();
    this.drawings.destroy();
    this.indicators.clear();
    this.disposers.forEach((d) => d());
    this.chart.remove();
  }
}
