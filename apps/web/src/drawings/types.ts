export type ToolId =
  | "cursor"
  | "trend"
  | "ray"
  | "extended"
  | "hline"
  | "hray"
  | "vline"
  | "rect"
  | "channel"
  | "fib"
  | "long"
  | "short"
  | "text"
  | "brush"
  | "highlighter"
  | "path"
  | "circle"
  | "gann"
  | "measure";

export type DrawingType = Exclude<ToolId, "cursor">;

/** A point in chart space: unix time (may be fractional / in the future) and price. */
export interface Pt {
  t: number;
  p: number;
}

export type LineStyle = "solid" | "dashed" | "dotted";

export interface DrawingStyle {
  color: string;
  width: number;
  /** Legacy flag from older saves; `lineStyle` wins when set. */
  dashed?: boolean;
  lineStyle?: LineStyle;
  /** Background fill (rectangle, channel, Fib). */
  fill?: string;
  fillOpacity?: number;
  showFill?: boolean;
  extendLeft?: boolean;
  extendRight?: boolean;
  /** Price labels at the line's ends (or the time label for vertical lines). */
  showPrice?: boolean;
  /** Price change, %, bars and angle next to a trend line. */
  showStats?: boolean;
  /** Marker at the midpoint / dashed centre line for channels. */
  middle?: boolean;
}

export interface TextStyle {
  color: string;
  size: number;
  bold: boolean;
  italic: boolean;
  align: "left" | "center" | "right";
  vpos: "top" | "middle" | "bottom";
  /** Background behind the text; "" = none. */
  bg: string;
  border: string;
}

export interface FibLevel {
  v: number;
  color: string;
  on: boolean;
}

export interface FibSettings {
  levels: FibLevel[];
  background: boolean;
  bgOpacity: number;
  showPrices: boolean;
  showLevels: boolean;
  labelsLeft: boolean;
  reverse: boolean;
  trendLine: boolean;
}

export interface PositionSettings {
  account: number;
  risk: number;
  riskMode: "pct" | "money";
  profitColor: string;
  stopColor: string;
  textColor: string;
  /** Price / P&L / R:R labels on the tool. */
  showLabels: boolean;
  /** Line from entry to where price hit target or stop (or to now while running). */
  showPath: boolean;
}

export interface Drawing {
  id: string;
  type: DrawingType;
  pts: Pt[];
  style: DrawingStyle;
  text?: string;
  textStyle?: TextStyle;
  fib?: FibSettings;
  position?: PositionSettings;
  /** Timeframes this drawing is hidden on (Visibility tab). */
  hiddenOn?: string[];
  locked?: boolean;
}

/** The parts of a drawing a user can save as the tool's default. */
export type DrawingTemplate = Pick<Drawing, "style" | "textStyle" | "fib" | "position">;

/** Clicks needed to place each tool (brush is press-drag-release). */
export const POINTS: Record<DrawingType, number> = {
  trend: 2,
  ray: 2,
  extended: 2,
  hline: 1,
  hray: 1,
  vline: 1,
  rect: 2,
  channel: 3,
  fib: 2,
  long: 2,
  short: 2,
  text: 1,
  brush: 0,
  highlighter: 0,
  /** Path: any number of clicks; double-click or Enter finishes. */
  path: 99,
  circle: 2,
  gann: 2,
  measure: 2,
};

export const TOOL_INFO: Record<ToolId, { name: string; key?: string }> = {
  cursor: { name: "Cursor", key: "Esc" },
  trend: { name: "Trend line", key: "Alt+T" },
  ray: { name: "Ray" },
  extended: { name: "Extended line" },
  hline: { name: "Horizontal line", key: "Alt+H" },
  hray: { name: "Horizontal ray" },
  vline: { name: "Vertical line", key: "Alt+V" },
  rect: { name: "Rectangle", key: "Alt+G" },
  channel: { name: "Parallel channel" },
  fib: { name: "Fib retracement", key: "Alt+F" },
  long: { name: "Long position", key: "Alt+L" },
  short: { name: "Short position", key: "Alt+S" },
  text: { name: "Text", key: "Alt+X" },
  brush: { name: "Brush", key: "Alt+B" },
  highlighter: { name: "Highlighter", key: "Alt+I" },
  path: { name: "Path", key: "Alt+P" },
  circle: { name: "Circle", key: "Alt+C" },
  gann: { name: "Gann box", key: "Alt+N" },
  measure: { name: "Measure", key: "Alt+M" },
};

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618, 3.618, 4.236];
export const FIB_COLORS = ["#8a93a8", "#ff5c7a", "#ffb547", "#2ee6a6", "#58c4ff", "#7aa7ff", "#8a93a8", "#c38bff", "#ff5c7a", "#c38bff", "#ff7ab6"];
/** Levels shown by default; the rest are available in settings. */
const FIB_DEFAULT_ON = new Set([0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618]);

export const DEFAULT_TEXT: TextStyle = { color: "#ffffff", size: 13, bold: false, italic: false, align: "center", vpos: "top", bg: "", border: "" };

export const DEFAULT_FIB = (): FibSettings => ({
  levels: FIB_LEVELS.map((v, i) => ({ v, color: FIB_COLORS[i], on: FIB_DEFAULT_ON.has(v) })),
  background: true,
  bgOpacity: 0.08,
  showPrices: true,
  showLevels: true,
  labelsLeft: true,
  reverse: false,
  trendLine: true,
});

export const DEFAULT_POSITION = (): PositionSettings => ({ account: 1000, risk: 1, riskMode: "pct", profitColor: "", stopColor: "", textColor: "#ffffff", showLabels: true, showPath: true });

/** Factory defaults per tool (users can override with "Save as default"). */
export function factoryTemplate(type: DrawingType, color: string): DrawingTemplate {
  const base: DrawingStyle = { color, width: 2, lineStyle: "solid" };
  switch (type) {
    case "trend":
      return { style: { ...base, extendLeft: false, extendRight: false, showPrice: false, showStats: false, middle: false }, textStyle: { ...DEFAULT_TEXT } };
    case "ray":
      return { style: { ...base, extendLeft: false, extendRight: true, showPrice: false, showStats: false }, textStyle: { ...DEFAULT_TEXT } };
    case "extended":
      return { style: { ...base, extendLeft: true, extendRight: true, showPrice: false }, textStyle: { ...DEFAULT_TEXT } };
    case "hline":
    case "hray":
      return { style: { ...base, width: 1, showPrice: true }, textStyle: { ...DEFAULT_TEXT, align: "right", size: 12 } };
    case "vline":
      return { style: { ...base, width: 1, showPrice: true }, textStyle: { ...DEFAULT_TEXT, size: 12 } };
    case "rect":
      return { style: { ...base, width: 1, fill: color, fillOpacity: 0.14, showFill: true, extendLeft: false, extendRight: false }, textStyle: { ...DEFAULT_TEXT, vpos: "middle" } };
    case "channel":
      return { style: { ...base, fill: color, fillOpacity: 0.1, showFill: true, middle: true, extendLeft: false, extendRight: false }, textStyle: { ...DEFAULT_TEXT } };
    case "fib":
      return { style: { ...base, width: 1, extendLeft: false, extendRight: false }, fib: DEFAULT_FIB() };
    case "long":
    case "short":
      return { style: { ...base, width: 1 }, position: DEFAULT_POSITION() };
    case "text":
      return { style: { ...base, width: 1 }, textStyle: { ...DEFAULT_TEXT, color: "#ffffff", bg: color + "38", border: color + "b3" } };
    case "brush":
      return { style: { ...base } };
    case "highlighter":
      return { style: { ...base, color: "#ffd84d", width: 16, fillOpacity: 0.35 } };
    case "path":
      return { style: { ...base } };
    case "circle":
      return { style: { ...base, width: 1, fill: color, fillOpacity: 0.12, showFill: true } };
    case "gann":
      return { style: { ...base, width: 1, fillOpacity: 0.08, showFill: true, showPrice: true, middle: true } };
    case "measure":
      return { style: { ...base, width: 1 } };
  }
}

export const lineStyleOf = (s: DrawingStyle): LineStyle => s.lineStyle ?? (s.dashed ? "dashed" : "solid");

/** Which settings tabs each tool has, like the pro charting apps. */
export const SETTINGS_TABS: Record<DrawingType, ("style" | "text" | "coords" | "visibility")[]> = {
  trend: ["style", "text", "coords", "visibility"],
  ray: ["style", "text", "coords", "visibility"],
  extended: ["style", "text", "coords", "visibility"],
  hline: ["style", "text", "coords", "visibility"],
  hray: ["style", "text", "coords", "visibility"],
  vline: ["style", "text", "coords", "visibility"],
  rect: ["style", "text", "coords", "visibility"],
  channel: ["style", "text", "coords", "visibility"],
  fib: ["style", "coords", "visibility"],
  long: ["style", "coords", "visibility"],
  short: ["style", "coords", "visibility"],
  text: ["style", "coords", "visibility"],
  brush: ["style", "visibility"],
  highlighter: ["style", "visibility"],
  path: ["style", "coords", "visibility"],
  circle: ["style", "coords", "visibility"],
  gann: ["style", "coords", "visibility"],
  measure: ["style"],
};

export const DRAW_COLORS = ["#7aa7ff", "#58c4ff", "#2ee6a6", "#ffb547", "#ff7a59", "#ff5c7a", "#c38bff", "#e6e9f2"];
