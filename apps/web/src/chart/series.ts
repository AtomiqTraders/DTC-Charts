import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LastPriceAnimationMode,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  TickMarkType,
  type ChartOptions,
  type DeepPartial,
  type IChartApi,
  type ISeriesApi,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Bar } from "../lib/binance";
import { priceDecimals } from "../lib/binance";
import type { ChartPrefs, ChartType } from "../state/store";
import { hexA, type Theme } from "../state/themes";

export function heikinAshi(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const close = (b.open + b.high + b.low + b.close) / 4;
    const prev = out[i - 1];
    const open = prev ? (prev.open + prev.close) / 2 : (b.open + b.close) / 2;
    out.push({ time: b.time, open, close, high: Math.max(b.high, open, close), low: Math.min(b.low, open, close), volume: b.volume });
  }
  return out;
}

const t = (s: number) => s as UTCTimestamp;

/** Resolved candle colours: user overrides, falling back to the theme. */
export function candleColors(theme: Theme, p: ChartPrefs) {
  const up = p.upColor || theme.up;
  const down = p.downColor || theme.down;
  return { up, down, wickUp: p.wickUp || up, wickDown: p.wickDown || down, borderUp: p.borderUp || up, borderDown: p.borderDown || down };
}

/** Converts raw bars to what the main series of the given type expects. */
export function seriesData(type: ChartType, bars: Bar[]) {
  const src = type === "heikin" ? heikinAshi(bars) : bars;
  if (type === "line" || type === "area") return src.map((b) => ({ time: t(b.time), value: b.close }));
  return src.map((b) => ({ time: t(b.time), open: b.open, high: b.high, low: b.low, close: b.close }));
}

export function volumeData(bars: Bar[], theme: Theme, p: ChartPrefs) {
  const c = candleColors(theme, p);
  const up = hexA(c.up, p.volumeOpacity);
  const down = hexA(c.down, p.volumeOpacity);
  return bars.map((b) => ({ time: t(b.time), value: b.volume, color: b.close >= b.open ? up : down }));
}

export function addMainSeries(chart: IChartApi, type: ChartType, theme: Theme, p: ChartPrefs, animate: boolean): ISeriesApi<SeriesType> {
  const c = candleColors(theme, p);
  const common = {
    priceScaleId: p.priceScale,
    priceLineStyle: LineStyle.Dotted,
    priceLineColor: theme.accent,
    priceLineVisible: p.lastPriceLine,
    lastValueVisible: p.lastPriceLine,
  };
  const anim = animate ? LastPriceAnimationMode.Continuous : LastPriceAnimationMode.Disabled;
  switch (type) {
    case "line":
      return chart.addSeries(LineSeries, { ...common, color: theme.accent, lineWidth: 2, lastPriceAnimation: anim });
    case "area":
      return chart.addSeries(AreaSeries, {
        ...common,
        lineColor: theme.accent,
        topColor: hexA(theme.accent, 0.45),
        bottomColor: hexA(theme.accent2, 0.02),
        lineWidth: 2,
        lastPriceAnimation: anim,
      });
    case "bars":
      return chart.addSeries(BarSeries, { ...common, upColor: c.up, downColor: c.down, thinBars: false });
    case "hollow":
      return chart.addSeries(CandlestickSeries, {
        ...common,
        upColor: "rgba(0,0,0,0)",
        downColor: c.down,
        borderUpColor: c.borderUp,
        borderDownColor: c.borderDown,
        wickUpColor: c.wickUp,
        wickDownColor: c.wickDown,
      });
    default:
      return chart.addSeries(CandlestickSeries, {
        ...common,
        upColor: c.up,
        downColor: c.down,
        borderVisible: !!(p.borderUp || p.borderDown),
        borderUpColor: c.borderUp,
        borderDownColor: c.borderDown,
        wickUpColor: c.wickUp,
        wickDownColor: c.wickDown,
      });
  }
}

export function addVolumeSeries(chart: IChartApi) {
  const s = chart.addSeries(HistogramSeries, {
    priceFormat: { type: "volume" },
    priceScaleId: "vol",
    lastValueVisible: false,
    priceLineVisible: false,
  });
  chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  return s;
}

const GRID_STYLE = { solid: LineStyle.Solid, dashed: LineStyle.Dashed, dotted: LineStyle.Dotted } as const;
const CROSSHAIR = { normal: CrosshairMode.Normal, magnet: CrosshairMode.Magnet, hidden: CrosshairMode.Hidden } as const;

export function chartOptions(theme: Theme, p: ChartPrefs, logScale: boolean): DeepPartial<ChartOptions> {
  const grid = p.gridColor || theme.line;
  const cross = p.crosshairColor || theme.accent;
  const tz = p.timezone === "local" ? undefined : p.timezone;
  const fmt = timeFormatters(tz);
  const mode = p.percentScale ? PriceScaleMode.Percentage : logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal;
  const scale = { borderColor: theme.line, mode, invertScale: p.invertScale };
  return {
    autoSize: true,
    layout: {
      // Transparent so the wallpaper and glass show through.
      background: { type: ColorType.Solid, color: "rgba(0,0,0,0)" },
      textColor: theme.dim,
      fontFamily: "'JetBrains Mono', ui-monospace, monospace",
      fontSize: p.fontSize,
      // Required attribution for TradingView's Lightweight Charts library.
      attributionLogo: true,
    },
    grid: {
      vertLines: { color: grid, style: GRID_STYLE[p.gridStyle], visible: p.grid === "both" || p.grid === "vert" },
      horzLines: { color: grid, style: GRID_STYLE[p.gridStyle], visible: p.grid === "both" || p.grid === "horz" },
    },
    crosshair: {
      mode: CROSSHAIR[p.crosshair],
      vertLine: { color: hexA(cross, 0.6), labelBackgroundColor: cross, style: LineStyle.Dashed },
      horzLine: { color: hexA(cross, 0.6), labelBackgroundColor: cross, style: LineStyle.Dashed },
    },
    rightPriceScale: { ...scale, visible: p.priceScale === "right" },
    leftPriceScale: { ...scale, visible: p.priceScale === "left" },
    timeScale: {
      borderColor: theme.line,
      timeVisible: true,
      secondsVisible: false,
      rightOffset: p.rightOffset,
      barSpacing: p.barSpacing,
      tickMarkFormatter: fmt.tick,
    },
    localization: { timeFormatter: fmt.full },
  };
}

// Lightweight Charts labels in UTC by default; show the chosen time zone instead.
const fmtCache = new Map<string, ReturnType<typeof buildFormatters>>();
function timeFormatters(tz: string | undefined) {
  const key = tz ?? "local";
  let f = fmtCache.get(key);
  if (!f) fmtCache.set(key, (f = buildFormatters(tz)));
  return f;
}

function buildFormatters(timeZone: string | undefined) {
  const mk = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, { ...o, timeZone });
  const full = mk({ weekday: "short", day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const ticks = {
    [TickMarkType.Year]: mk({ year: "numeric" }),
    [TickMarkType.Month]: mk({ month: "short" }),
    [TickMarkType.DayOfMonth]: mk({ day: "numeric", month: "short" }),
    [TickMarkType.Time]: mk({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    [TickMarkType.TimeWithSeconds]: mk({ hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }),
  };
  const toDate = (time: Time) => new Date((time as number) * 1000);
  return {
    full: (time: Time) => full.format(toDate(time)),
    tick: (time: Time, type: TickMarkType) => ticks[type].format(toDate(time)),
  };
}

export function priceFormatFor(price: number, decimals?: number) {
  const precision = decimals ?? priceDecimals(price);
  return { type: "price" as const, precision, minMove: 1 / 10 ** precision };
}
