import * as ta from "./ta";

export interface Input {
  key: string;
  label: string;
  default: number;
  min?: number;
  max?: number;
  step?: number;
}

export interface Plot {
  key: string;
  title: string;
  color: string;
  kind?: "line" | "histogram";
  width?: 1 | 2 | 3;
  dashed?: boolean;
}

/** A shaded area between two plots. `colorBelow` is used where `a` < `b`. */
export interface Band {
  a: string;
  b: string;
  color: string;
  colorBelow?: string;
}

export interface Ctx {
  time: number[];
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: number[];
}

export interface IndicatorDef {
  id: string;
  name: string;
  short: string;
  category: "Trend" | "Momentum" | "Volatility" | "Volume";
  description: string;
  /** Overlay indicators draw on the price chart; others get their own pane. */
  overlay: boolean;
  inputs: Input[];
  plots: Plot[];
  bands?: Band[];
  levels?: number[];
  /** Arrays may be longer than the bars (projected into the future, e.g. Ichimoku). */
  compute(ctx: Ctx, input: Record<string, number>): Record<string, number[]>;
  /** Histogram colouring per bar. */
  histColor?(key: string, value: number, prev: number): string | undefined;
}

const len = (d: number, label = "Length"): Input => ({ key: "length", label, default: d, min: 1, max: 1000, step: 1 });

export const INDICATORS: IndicatorDef[] = [
  {
    id: "sma",
    name: "Simple Moving Average",
    short: "SMA",
    category: "Trend",
    description: "Average close over the last N bars.",
    overlay: true,
    inputs: [len(20)],
    plots: [{ key: "ma", title: "SMA", color: "#ffb547", width: 2 }],
    compute: (c, i) => ({ ma: ta.sma(c.close, i.length) }),
  },
  {
    id: "ema",
    name: "Exponential Moving Average",
    short: "EMA",
    category: "Trend",
    description: "Moving average that weighs recent bars more.",
    overlay: true,
    inputs: [len(21)],
    plots: [{ key: "ma", title: "EMA", color: "#58c4ff", width: 2 }],
    compute: (c, i) => ({ ma: ta.ema(c.close, i.length) }),
  },
  {
    id: "wma",
    name: "Weighted Moving Average",
    short: "WMA",
    category: "Trend",
    description: "Linearly weighted moving average.",
    overlay: true,
    inputs: [len(20)],
    plots: [{ key: "ma", title: "WMA", color: "#c38bff", width: 2 }],
    compute: (c, i) => ({ ma: ta.wma(c.close, i.length) }),
  },
  {
    id: "vwap",
    name: "VWAP",
    short: "VWAP",
    category: "Volume",
    description: "Volume-weighted average price, resets each UTC day.",
    overlay: true,
    inputs: [],
    plots: [{ key: "vwap", title: "VWAP", color: "#ff6fd8", width: 2 }],
    compute: (c) => ({ vwap: ta.vwap(c.time, c.high, c.low, c.close, c.volume) }),
  },
  {
    id: "bb",
    name: "Bollinger Bands",
    short: "BB",
    category: "Volatility",
    description: "SMA with bands N standard deviations away.",
    overlay: true,
    inputs: [len(20), { key: "mult", label: "Std dev", default: 2, min: 0.1, max: 10, step: 0.1 }],
    plots: [
      { key: "upper", title: "Upper", color: "#7aa7ff" },
      { key: "basis", title: "Basis", color: "#ffb547", dashed: true },
      { key: "lower", title: "Lower", color: "#7aa7ff" },
    ],
    bands: [{ a: "upper", b: "lower", color: "#7aa7ff14" }],
    compute: (c, i) => ta.bollinger(c.close, i.length, i.mult),
  },
  {
    id: "keltner",
    name: "Keltner Channels",
    short: "KC",
    category: "Volatility",
    description: "EMA with bands a multiple of ATR away.",
    overlay: true,
    inputs: [len(20), { key: "mult", label: "Multiplier", default: 2, min: 0.1, max: 10, step: 0.1 }, { key: "atr", label: "ATR length", default: 10, min: 1, max: 500, step: 1 }],
    plots: [
      { key: "upper", title: "Upper", color: "#4fd1c5" },
      { key: "basis", title: "Basis", color: "#4fd1c5", dashed: true },
      { key: "lower", title: "Lower", color: "#4fd1c5" },
    ],
    bands: [{ a: "upper", b: "lower", color: "#4fd1c512" }],
    compute: (c, i) => ta.keltner(c.high, c.low, c.close, i.length, i.mult, i.atr),
  },
  {
    id: "supertrend",
    name: "Supertrend",
    short: "ST",
    category: "Trend",
    description: "ATR-based trailing stop that flips with the trend.",
    overlay: true,
    inputs: [len(10, "ATR length"), { key: "mult", label: "Factor", default: 3, min: 0.1, max: 20, step: 0.1 }],
    plots: [
      { key: "up", title: "Up", color: "#2ee6a6", width: 2 },
      { key: "down", title: "Down", color: "#ff5c7a", width: 2 },
    ],
    compute: (c, i) => ta.supertrend(c.high, c.low, c.close, i.length, i.mult),
  },
  {
    id: "ichimoku",
    name: "Ichimoku Cloud",
    short: "Ichimoku",
    category: "Trend",
    description: "Conversion, base, lagging span and a cloud projected ahead.",
    overlay: true,
    inputs: [
      { key: "conv", label: "Conversion", default: 9, min: 1, max: 200, step: 1 },
      { key: "base", label: "Base", default: 26, min: 1, max: 200, step: 1 },
      { key: "spanB", label: "Span B", default: 52, min: 1, max: 400, step: 1 },
      { key: "disp", label: "Displacement", default: 26, min: 1, max: 200, step: 1 },
    ],
    plots: [
      { key: "tenkan", title: "Conversion", color: "#58c4ff" },
      { key: "kijun", title: "Base", color: "#ff7a59" },
      { key: "lagging", title: "Lagging", color: "#a3a3ff" },
      { key: "spanA", title: "Span A", color: "#2ee6a6" },
      { key: "spanB", title: "Span B", color: "#ff5c7a" },
    ],
    bands: [{ a: "spanA", b: "spanB", color: "#2ee6a61f", colorBelow: "#ff5c7a1f" }],
    compute: (c, i) => ta.ichimoku(c.high, c.low, c.close, i.conv, i.base, i.spanB, i.disp),
  },
  {
    id: "rsi",
    name: "Relative Strength Index",
    short: "RSI",
    category: "Momentum",
    description: "Speed of price moves on a 0–100 scale.",
    overlay: false,
    inputs: [len(14)],
    plots: [{ key: "rsi", title: "RSI", color: "#b38bff", width: 2 }],
    levels: [70, 50, 30],
    compute: (c, i) => ({ rsi: ta.rsi(c.close, i.length) }),
  },
  {
    id: "macd",
    name: "MACD",
    short: "MACD",
    category: "Momentum",
    description: "Difference between two EMAs, with a signal line.",
    overlay: false,
    inputs: [
      { key: "fast", label: "Fast", default: 12, min: 1, max: 500, step: 1 },
      { key: "slow", label: "Slow", default: 26, min: 1, max: 500, step: 1 },
      { key: "signal", label: "Signal", default: 9, min: 1, max: 500, step: 1 },
    ],
    plots: [
      { key: "hist", title: "Histogram", color: "#2ee6a6", kind: "histogram" },
      { key: "line", title: "MACD", color: "#58c4ff", width: 2 },
      { key: "signal", title: "Signal", color: "#ffb547", width: 2 },
    ],
    levels: [0],
    compute: (c, i) => ta.macd(c.close, i.fast, i.slow, i.signal),
    histColor: (_k, v, prev) => (v >= 0 ? (v >= prev ? "#2ee6a6" : "#2ee6a680") : v <= prev ? "#ff5c7a" : "#ff5c7a80"),
  },
  {
    id: "stoch",
    name: "Stochastic",
    short: "Stoch",
    category: "Momentum",
    description: "Where the close sits within the recent high–low range.",
    overlay: false,
    inputs: [
      { key: "k", label: "%K length", default: 14, min: 1, max: 500, step: 1 },
      { key: "smooth", label: "%K smoothing", default: 3, min: 1, max: 100, step: 1 },
      { key: "d", label: "%D length", default: 3, min: 1, max: 100, step: 1 },
    ],
    plots: [
      { key: "k", title: "%K", color: "#58c4ff", width: 2 },
      { key: "d", title: "%D", color: "#ffb547" },
    ],
    levels: [80, 20],
    compute: (c, i) => ta.stochastic(c.high, c.low, c.close, i.k, i.smooth, i.d),
  },
  {
    id: "cci",
    name: "Commodity Channel Index",
    short: "CCI",
    category: "Momentum",
    description: "Deviation of typical price from its average.",
    overlay: false,
    inputs: [len(20)],
    plots: [{ key: "cci", title: "CCI", color: "#4fd1c5", width: 2 }],
    levels: [100, 0, -100],
    compute: (c, i) => ({ cci: ta.cci(c.high, c.low, c.close, i.length) }),
  },
  {
    id: "adx",
    name: "ADX / DMI",
    short: "ADX",
    category: "Trend",
    description: "Trend strength, with +DI and −DI direction lines.",
    overlay: false,
    inputs: [len(14)],
    plots: [
      { key: "adx", title: "ADX", color: "#ffb547", width: 2 },
      { key: "plus", title: "+DI", color: "#2ee6a6" },
      { key: "minus", title: "−DI", color: "#ff5c7a" },
    ],
    levels: [25],
    compute: (c, i) => ta.adx(c.high, c.low, c.close, i.length),
  },
  {
    id: "atr",
    name: "Average True Range",
    short: "ATR",
    category: "Volatility",
    description: "Average size of each bar's full range.",
    overlay: false,
    inputs: [len(14)],
    plots: [{ key: "atr", title: "ATR", color: "#ff7a59", width: 2 }],
    compute: (c, i) => ({ atr: ta.atr(c.high, c.low, c.close, i.length) }),
  },
  {
    id: "obv",
    name: "On-Balance Volume",
    short: "OBV",
    category: "Volume",
    description: "Running total of volume signed by close direction.",
    overlay: false,
    inputs: [],
    plots: [{ key: "obv", title: "OBV", color: "#58c4ff", width: 2 }],
    compute: (c) => ({ obv: ta.obv(c.close, c.volume) }),
  },
];

export const indicatorById = (id: string) => INDICATORS.find((d) => d.id === id);

export type InputValue = number | string | boolean;

export interface IndicatorInstance {
  uid: string;
  /** A built-in indicator id, or "script" for user Pine scripts. */
  type: string;
  inputs: Record<string, InputValue>;
  /** Per-plot colour overrides. */
  colors: Record<string, string>;
  hidden?: boolean;
  /** For scripts: a copy of the source so charts work without a server round trip. */
  script?: { id: string; name: string; source: string };
  /** For scripts: titles of alertcondition()s the user switched on. */
  alerts?: string[];
}

export function newInstance(def: IndicatorDef, inputs?: Record<string, InputValue>): IndicatorInstance {
  return {
    uid: Math.random().toString(36).slice(2, 10),
    type: def.id,
    inputs: { ...Object.fromEntries(def.inputs.map((i) => [i.key, i.default])), ...inputs },
    colors: {},
  };
}

export const instanceLabel = (def: IndicatorDef, inst: IndicatorInstance) =>
  def.inputs.length ? `${def.short} ${def.inputs.map((i) => inst.inputs[i.key] ?? i.default).join(" ")}` : def.short;
