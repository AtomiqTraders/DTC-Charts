import { create } from "zustand";
import { cleanTemplate } from "../drawings/clean";
import { TOOL_INFO, type DrawingTemplate, type ToolId } from "../drawings/types";
import { indicatorById, newInstance, type IndicatorInstance } from "../indicators/registry";
import { TIMEFRAMES, type Timeframe } from "../lib/binance";
import { loadLocal, loadRemote, save } from "../lib/persist";
import { arr, bool, hexOr, isSymbol, num, obj, oneOf, optHex, str } from "../lib/sanitize";
import { THEMES, type Theme } from "./themes";

export type ChartType = "candles" | "hollow" | "bars" | "heikin" | "line" | "area";
export type LayoutKind = 1 | 2 | 3 | 4;
export type WallpaperKind = "none" | "image" | "video" | "aurora" | "particles" | "waves";
export type AlertCondition = "crossUp" | "crossDown" | "cross" | "above" | "below";

export interface PaneConfig {
  symbol: string;
  tf: Timeframe;
  indicators: IndicatorInstance[];
}

/** Chart rendering preferences. Empty colour strings mean "follow the theme". */
export interface ChartPrefs {
  upColor: string;
  downColor: string;
  wickUp: string;
  wickDown: string;
  borderUp: string;
  borderDown: string;
  grid: "both" | "vert" | "horz" | "none";
  gridColor: string;
  gridStyle: "solid" | "dashed" | "dotted";
  crosshair: "normal" | "magnet" | "hidden";
  crosshairColor: string;
  fontSize: number;
  priceScale: "right" | "left";
  timezone: string;
  showOHLC: boolean;
  volumeOpacity: number;
  lastPriceLine: boolean;
  watermark: boolean;
  barSpacing: number;
  rightOffset: number;
  percentScale: boolean;
  invertScale: boolean;
}

export interface UiPrefs {
  toolbarSide: "left" | "right";
  scale: number;
  radius: number;
  gap: number;
  font: "Inter" | "System" | "Mono";
  /** Real refraction on glass surfaces (Chromium). */
  liquid: "off" | "panels" | "everywhere";
  refraction: number;
  /** Logo motion graphic when the app opens. */
  intro: boolean;
  /** The guided tour has been offered once already. */
  tourSeen: boolean;
}

export interface Alert {
  id: string;
  symbol: string;
  condition: AlertCondition;
  price: number;
  message: string;
  repeat: boolean;
  active: boolean;
  sound: boolean;
  createdAt: number;
  triggeredAt?: number;
}

export interface Settings {
  theme: string;
  customTheme: Theme;
  chartType: ChartType;
  logScale: boolean;
  showVolume: boolean;
  layout: LayoutKind;
  panes: PaneConfig[];
  activePane: number;
  syncCrosshair: boolean;
  /** Symbols and section dividers ("#<id>:<title>") in display order. */
  watchlist: string[];
  /** Ids of collapsed watchlist sections. */
  watchCollapsed: string[];
  showWatchlist: boolean;
  wallpaper: {
    kind: WallpaperKind;
    /** IndexedDB id for uploaded image/video */
    blobId: string | null;
    dim: number;
    blur: number;
    parallax: boolean;
  };
  glassOpacity: number;
  glassBlur: number;
  performanceMode: boolean;
  activeTool: ToolId;
  magnet: boolean;
  drawingsHidden: boolean;
  drawColor: string;
  chart: ChartPrefs;
  ui: UiPrefs;
  alerts: Alert[];
  /** Starred drawing tools shown in the floating favourites bar. */
  favTools: ToolId[];
  favBar: { visible: boolean; x: number; y: number };
  /** Per-tool "Save as default" templates from the drawing settings dialog. */
  drawDefaults: Record<string, DrawingTemplate>;
  /** Named templates per tool, applied in one click. */
  drawTemplates: Record<string, { name: string; tpl: DrawingTemplate }[]>;
}

export const TIMEZONES = ["local", "UTC", "America/New_York", "America/Chicago", "Europe/London", "Europe/Berlin", "Asia/Dubai", "Asia/Kolkata", "Asia/Singapore", "Asia/Tokyo", "Australia/Sydney"] as const;

const starter = () => [newInstance(indicatorById("ema")!, { length: 21 }), newInstance(indicatorById("ema")!, { length: 55 }), newInstance(indicatorById("rsi")!)];

export const DEFAULT_CHART: ChartPrefs = {
  upColor: "",
  downColor: "",
  wickUp: "",
  wickDown: "",
  borderUp: "",
  borderDown: "",
  grid: "both",
  gridColor: "",
  gridStyle: "solid",
  crosshair: "normal",
  crosshairColor: "",
  fontSize: 11,
  priceScale: "right",
  timezone: "local",
  showOHLC: true,
  volumeOpacity: 0.35,
  lastPriceLine: true,
  watermark: false,
  barSpacing: 8,
  rightOffset: 8,
  percentScale: false,
  invertScale: false,
};

export const DEFAULT_UI: UiPrefs = { toolbarSide: "left", scale: 1, radius: 18, gap: 12, font: "Inter", liquid: "everywhere", refraction: 48, intro: true, tourSeen: false };

const DEFAULTS: Settings = {
  theme: "Nebula",
  customTheme: { ...THEMES[0], name: "Custom" },
  chartType: "candles",
  logScale: false,
  showVolume: true,
  layout: 1,
  panes: [
    { symbol: "BTCUSDT", tf: "15m", indicators: starter() },
    { symbol: "ETHUSDT", tf: "15m", indicators: [] },
    { symbol: "SOLUSDT", tf: "15m", indicators: [] },
    { symbol: "BNBUSDT", tf: "15m", indicators: [] },
  ],
  activePane: 0,
  syncCrosshair: true,
  watchlist: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "PAXGUSDT", "ADAUSDT"],
  watchCollapsed: [],
  showWatchlist: true,
  wallpaper: { kind: "aurora", blobId: null, dim: 0.35, blur: 0, parallax: true },
  glassOpacity: 0.55,
  glassBlur: 18,
  performanceMode: false,
  activeTool: "cursor",
  magnet: false,
  drawingsHidden: false,
  drawColor: "#7aa7ff",
  chart: DEFAULT_CHART,
  ui: DEFAULT_UI,
  alerts: [],
  drawDefaults: {},
  drawTemplates: {},
  favTools: ["trend", "hline", "rect", "long"],
  favBar: { visible: true, x: 80, y: 9999 },
};

const KEY = "settings";

// ---------- validation of loaded data ----------

/** Watchlist section divider: "#<id>:<title>". */
export const isSection = (x: unknown): x is string => typeof x === "string" && /^#[a-z0-9]{1,12}:[^\n]{0,40}$/.test(x);
export const sectionId = (x: string) => x.slice(1, x.indexOf(":"));
export const sectionTitle = (x: string) => x.slice(x.indexOf(":") + 1);

function cleanTheme(v: unknown): Theme {
  const t = obj(v);
  const d = DEFAULTS.customTheme;
  return {
    name: "Custom",
    up: hexOr(t.up, d.up),
    down: hexOr(t.down, d.down),
    accent: hexOr(t.accent, d.accent),
    accent2: hexOr(t.accent2, d.accent2),
    ink: hexOr(t.ink, d.ink),
    dim: hexOr(t.dim, d.dim),
    glass: hexOr(t.glass, d.glass),
    line: hexOr(t.line, d.line),
    bg: hexOr(t.bg, d.bg),
    dark: bool(t.dark, true),
  };
}

function cleanInstance(v: unknown): IndicatorInstance | null {
  const i = obj(v);
  const type = str(i.type, 40);
  if (type !== "script" && !indicatorById(type)) return null;
  const inputs: IndicatorInstance["inputs"] = {};
  for (const [k, val] of Object.entries(obj(i.inputs)).slice(0, 50)) {
    if (typeof val === "number" && Number.isFinite(val)) inputs[k.slice(0, 40)] = val;
    else if (typeof val === "boolean") inputs[k.slice(0, 40)] = val;
    else if (typeof val === "string") inputs[k.slice(0, 40)] = val.slice(0, 2000);
  }
  const colors: Record<string, string> = {};
  for (const [k, val] of Object.entries(obj(i.colors)).slice(0, 50)) if (typeof val === "string" && /^#[0-9a-f]{6,8}$/i.test(val)) colors[k.slice(0, 40)] = val;
  const sc = obj(i.script);
  const script = type === "script" ? { id: str(sc.id, 40), name: str(sc.name, 60, "Script"), source: str(sc.source, 64 * 1024) } : undefined;
  if (type === "script" && !script?.source) return null;
  const alerts = type === "script" && Array.isArray(i.alerts) ? i.alerts.filter((x): x is string => typeof x === "string").slice(0, 30).map((x) => x.slice(0, 80)) : undefined;
  return { uid: str(i.uid, 20) || Math.random().toString(36).slice(2, 10), type, inputs, colors, hidden: bool(i.hidden, false), script, ...(alerts?.length ? { alerts } : {}) };
}

function cleanPane(v: unknown, d: PaneConfig): PaneConfig {
  const p = obj(v);
  return {
    symbol: isSymbol(p.symbol) ? p.symbol : d.symbol,
    tf: oneOf(p.tf, TIMEFRAMES, d.tf),
    indicators: Array.isArray(p.indicators) ? arr(p.indicators, 30, cleanInstance) : d.indicators,
  };
}

function cleanAlert(v: unknown): Alert | null {
  const a = obj(v);
  if (!isSymbol(a.symbol) || typeof a.price !== "number" || !Number.isFinite(a.price)) return null;
  return {
    id: str(a.id, 20) || Math.random().toString(36).slice(2, 10),
    symbol: a.symbol,
    condition: oneOf(a.condition, ["crossUp", "crossDown", "cross", "above", "below"] as const, "cross"),
    price: a.price,
    message: str(a.message, 200),
    repeat: bool(a.repeat, false),
    active: bool(a.active, true),
    sound: bool(a.sound, true),
    createdAt: num(a.createdAt, 0, 1e13, Date.now()),
    triggeredAt: typeof a.triggeredAt === "number" ? a.triggeredAt : undefined,
  };
}

/** Turns anything loaded from storage into valid settings, filling gaps with defaults. */
export function cleanSettings(raw: unknown): Settings {
  const s = obj(raw);
  const w = obj(s.wallpaper);
  const c = obj(s.chart);
  const u = obj(s.ui);
  const D = DEFAULTS;
  const DC = DEFAULT_CHART;
  const theme = str(s.theme, 40);
  return {
    theme: theme === "Custom" || THEMES.some((t) => t.name === theme) ? theme : D.theme,
    customTheme: s.customTheme ? cleanTheme(s.customTheme) : D.customTheme,
    chartType: oneOf(s.chartType, ["candles", "hollow", "bars", "heikin", "line", "area"] as const, D.chartType),
    logScale: bool(s.logScale, D.logScale),
    showVolume: bool(s.showVolume, D.showVolume),
    layout: oneOf(s.layout, [1, 2, 3, 4] as const, D.layout),
    panes: D.panes.map((d, i) => cleanPane(Array.isArray(s.panes) ? s.panes[i] : undefined, d)),
    activePane: num(s.activePane, 0, 3, 0) | 0,
    syncCrosshair: bool(s.syncCrosshair, D.syncCrosshair),
    watchlist: Array.isArray(s.watchlist) ? [...new Set(arr(s.watchlist, 300, (x) => (isSymbol(x) || isSection(x) ? x : null)))] : D.watchlist,
    watchCollapsed: arr(s.watchCollapsed, 100, (x) => (typeof x === "string" && /^[a-z0-9]{1,12}$/.test(x) ? x : null)),
    showWatchlist: bool(s.showWatchlist, D.showWatchlist),
    wallpaper: {
      kind: oneOf(w.kind, ["none", "image", "video", "aurora", "particles", "waves"] as const, D.wallpaper.kind),
      blobId: typeof w.blobId === "string" && /^wall-\d+$/.test(w.blobId) ? w.blobId : null,
      dim: num(w.dim, 0, 0.9, D.wallpaper.dim),
      blur: num(w.blur, 0, 30, D.wallpaper.blur),
      parallax: bool(w.parallax, D.wallpaper.parallax),
    },
    glassOpacity: num(s.glassOpacity, 0.05, 1, D.glassOpacity),
    glassBlur: num(s.glassBlur, 0, 40, D.glassBlur),
    performanceMode: bool(s.performanceMode, D.performanceMode),
    activeTool: "cursor",
    magnet: bool(s.magnet, D.magnet),
    drawingsHidden: bool(s.drawingsHidden, D.drawingsHidden),
    drawColor: hexOr(s.drawColor, D.drawColor),
    chart: {
      upColor: optHex(c.upColor),
      downColor: optHex(c.downColor),
      wickUp: optHex(c.wickUp),
      wickDown: optHex(c.wickDown),
      borderUp: optHex(c.borderUp),
      borderDown: optHex(c.borderDown),
      grid: oneOf(c.grid, ["both", "vert", "horz", "none"] as const, DC.grid),
      gridColor: optHex(c.gridColor),
      gridStyle: oneOf(c.gridStyle, ["solid", "dashed", "dotted"] as const, DC.gridStyle),
      crosshair: oneOf(c.crosshair, ["normal", "magnet", "hidden"] as const, DC.crosshair),
      crosshairColor: optHex(c.crosshairColor),
      fontSize: num(c.fontSize, 9, 16, DC.fontSize),
      priceScale: oneOf(c.priceScale, ["right", "left"] as const, DC.priceScale),
      timezone: oneOf(c.timezone, TIMEZONES, "local"),
      showOHLC: bool(c.showOHLC, DC.showOHLC),
      volumeOpacity: num(c.volumeOpacity, 0.05, 1, DC.volumeOpacity),
      lastPriceLine: bool(c.lastPriceLine, DC.lastPriceLine),
      watermark: bool(c.watermark, DC.watermark),
      barSpacing: num(c.barSpacing, 2, 40, DC.barSpacing),
      rightOffset: num(c.rightOffset, 0, 60, DC.rightOffset),
      percentScale: bool(c.percentScale, DC.percentScale),
      invertScale: bool(c.invertScale, DC.invertScale),
    },
    ui: {
      toolbarSide: oneOf(u.toolbarSide, ["left", "right"] as const, DEFAULT_UI.toolbarSide),
      scale: num(u.scale, 0.8, 1.3, DEFAULT_UI.scale),
      radius: num(u.radius, 0, 28, DEFAULT_UI.radius),
      gap: num(u.gap, 0, 24, DEFAULT_UI.gap),
      font: oneOf(u.font, ["Inter", "System", "Mono"] as const, DEFAULT_UI.font),
      liquid: oneOf(u.liquid, ["off", "panels", "everywhere"] as const, DEFAULT_UI.liquid),
      refraction: num(u.refraction, 0, 100, DEFAULT_UI.refraction),
      intro: bool(u.intro, DEFAULT_UI.intro),
      tourSeen: bool(u.tourSeen, DEFAULT_UI.tourSeen),
    },
    alerts: arr(s.alerts, 200, cleanAlert),
    favTools: Array.isArray(s.favTools)
      ? [...new Set(arr(s.favTools, 30, (x) => (typeof x === "string" && x in TOOL_INFO && x !== "cursor" ? (x as ToolId) : null)))]
      : D.favTools,
    favBar: {
      visible: bool(obj(s.favBar).visible, D.favBar.visible),
      x: num(obj(s.favBar).x, 0, 10000, D.favBar.x),
      y: num(obj(s.favBar).y, 0, 10000, D.favBar.y),
    },
    drawTemplates: Object.fromEntries(
      Object.entries(obj(s.drawTemplates))
        .slice(0, 40)
        .flatMap(([k, v]) => {
          if (!(k in TOOL_INFO) || !Array.isArray(v)) return [];
          const list = v.slice(0, 30).flatMap((x) => {
            const o = obj(x);
            const tpl = cleanTemplate(o.tpl);
            const name = str(o.name, 40);
            return tpl && name ? [{ name, tpl }] : [];
          });
          return list.length ? [[k, list]] : [];
        }),
    ),
    drawDefaults: Object.fromEntries(
      Object.entries(obj(s.drawDefaults))
        .slice(0, 20)
        .flatMap(([k, v]) => {
          const t = cleanTemplate(v);
          return t ? [[k.slice(0, 20), t]] : [];
        }),
    ),
  };
}

// ---------- store ----------

interface Store extends Settings {
  set: (patch: Partial<Settings>) => void;
  setWallpaper: (patch: Partial<Settings["wallpaper"]>) => void;
  setChart: (patch: Partial<ChartPrefs>) => void;
  setUi: (patch: Partial<UiPrefs>) => void;
  setPane: (i: number, patch: Partial<PaneConfig>) => void;
  /** Applies symbol/timeframe to whichever pane is active. */
  setActive: (patch: Partial<PaneConfig>) => void;
  /** Edits the indicator list of the active pane. */
  setIndicators: (f: (list: IndicatorInstance[]) => IndicatorInstance[]) => void;
  /** Applies a change to every chart's indicator list (e.g. a saved script). */
  updateAllIndicators: (f: (i: IndicatorInstance) => IndicatorInstance) => void;
  setAlerts: (f: (list: Alert[]) => Alert[]) => void;
}

export const useStore = create<Store>((set, get) => ({
  ...cleanSettings(loadLocal<unknown>(KEY)),
  set: (patch) => set(patch),
  setWallpaper: (patch) => set({ wallpaper: { ...get().wallpaper, ...patch } }),
  setChart: (patch) => set({ chart: { ...get().chart, ...patch } }),
  setUi: (patch) => set({ ui: { ...get().ui, ...patch } }),
  setPane: (i, patch) => set({ panes: get().panes.map((p, j) => (j === i ? { ...p, ...patch } : p)) }),
  setActive: (patch) => get().setPane(get().activePane, patch),
  setIndicators: (f) => get().setPane(get().activePane, { indicators: f(get().panes[get().activePane].indicators) }),
  updateAllIndicators: (f) => set({ panes: get().panes.map((p) => ({ ...p, indicators: p.indicators.map(f) })) }),
  setAlerts: (f) => set({ alerts: f(get().alerts) }),
}));

const snapshot = (s: Store): Settings => {
  const { set: _a, setWallpaper: _b, setChart: _c, setUi: _d, setPane: _e, setActive: _f, setIndicators: _g, updateAllIndicators: _h, setAlerts: _i, ...rest } = s;
  return { ...rest, activeTool: "cursor" };
};

/** The effective theme: a preset, or the user's custom one. */
export const resolveTheme = (s: Pick<Settings, "theme" | "customTheme">): Theme => (s.theme === "Custom" ? s.customTheme : (THEMES.find((t) => t.name === s.theme) ?? THEMES[0]));

/** The server copy wins on startup; afterwards every change is saved. */
export async function initSettingsSync() {
  // The cache read at startup wasn't scoped to the user yet; read the right one now.
  useStore.setState(cleanSettings(loadLocal<unknown>(KEY)));
  const remote = await loadRemote<unknown>(KEY);
  if (remote) useStore.setState(cleanSettings(remote));
  useStore.subscribe((s, prev) => {
    // Picking a drawing tool isn't a setting worth a network round trip.
    const { activeTool: _a, ...a } = s;
    const { activeTool: _b, ...b } = prev;
    if (Object.keys(a).some((k) => a[k as keyof typeof a] !== b[k as keyof typeof b])) save(KEY, snapshot(s));
  });
}
