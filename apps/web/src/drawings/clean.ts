import { arr, bool, hexOr, num, obj, str } from "../lib/sanitize";
import { POINTS, type Drawing, type DrawingStyle, type DrawingTemplate, type DrawingType, type FibSettings, type PositionSettings, type TextStyle } from "./types";

const uid = () => Math.random().toString(36).slice(2, 10);

const optHexStr = (v: unknown) => (typeof v === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v) ? v : undefined);
const optBool = (v: unknown) => (typeof v === "boolean" ? v : undefined);

function cleanStyle(v: unknown): DrawingStyle {
  const st = obj(v);
  return {
    color: hexOr(st.color, "#7aa7ff"),
    width: num(st.width, 0, 40, 2),
    dashed: optBool(st.dashed),
    lineStyle: st.lineStyle === "solid" || st.lineStyle === "dashed" || st.lineStyle === "dotted" ? st.lineStyle : undefined,
    fill: optHexStr(st.fill),
    fillOpacity: typeof st.fillOpacity === "number" ? num(st.fillOpacity, 0, 1, 0.14) : undefined,
    showFill: optBool(st.showFill),
    extendLeft: optBool(st.extendLeft),
    extendRight: optBool(st.extendRight),
    showPrice: optBool(st.showPrice),
    showStats: optBool(st.showStats),
    middle: optBool(st.middle),
  };
}

function cleanText(v: unknown): TextStyle | undefined {
  if (!v) return undefined;
  const t = obj(v);
  return {
    color: hexOr(t.color, "#ffffff"),
    size: num(t.size, 8, 48, 13),
    bold: bool(t.bold, false),
    italic: bool(t.italic, false),
    align: t.align === "left" || t.align === "right" ? t.align : "center",
    vpos: t.vpos === "middle" || t.vpos === "bottom" ? t.vpos : "top",
    bg: optHexStr(t.bg) ?? "",
    border: optHexStr(t.border) ?? "",
  };
}

function cleanFib(v: unknown): FibSettings | undefined {
  if (!v) return undefined;
  const f = obj(v);
  return {
    levels: arr(f.levels, 24, (x) => {
      const l = obj(x);
      return typeof l.v === "number" && Number.isFinite(l.v) ? { v: num(l.v, -10, 10, 0), color: hexOr(l.color, "#8a93a8"), on: bool(l.on, true) } : null;
    }),
    background: bool(f.background, true),
    bgOpacity: num(f.bgOpacity, 0, 1, 0.08),
    showPrices: bool(f.showPrices, true),
    showLevels: bool(f.showLevels, true),
    labelsLeft: bool(f.labelsLeft, true),
    reverse: bool(f.reverse, false),
    trendLine: bool(f.trendLine, true),
  };
}

function cleanPosition(v: unknown): PositionSettings | undefined {
  if (!v) return undefined;
  const p = obj(v);
  return {
    account: num(p.account, 0, 1e12, 1000),
    risk: num(p.risk, 0, 1e12, 1),
    riskMode: p.riskMode === "money" ? "money" : "pct",
    profitColor: optHexStr(p.profitColor) ?? "",
    stopColor: optHexStr(p.stopColor) ?? "",
    textColor: hexOr(p.textColor, "#ffffff"),
    showLabels: bool(p.showLabels, true),
    showPath: bool(p.showPath, true),
  };
}

/** Validates a saved "default" template for a tool. */
export function cleanTemplate(v: unknown): DrawingTemplate | null {
  const t = obj(v);
  if (!t.style) return null;
  return { style: cleanStyle(t.style), textStyle: cleanText(t.textStyle), fib: cleanFib(t.fib), position: cleanPosition(t.position) };
}

/** Validates drawings loaded from storage; drops anything malformed. */
export function cleanDrawings(raw: unknown): Drawing[] {
  return arr(raw, 1000, (v) => {
    const d = obj(v);
    const type = d.type as DrawingType;
    if (!(type in POINTS)) return null;
    const pts = arr(d.pts, 5000, (q) => {
      const o = obj(q);
      return typeof o.t === "number" && Number.isFinite(o.t) && typeof o.p === "number" && Number.isFinite(o.p) ? { t: o.t, p: o.p } : null;
    });
    if (!pts.length) return null;
    return {
      id: str(d.id, 20) || uid(),
      type,
      pts,
      style: cleanStyle(d.style),
      text: typeof d.text === "string" ? d.text.slice(0, 500) : undefined,
      textStyle: cleanText(d.textStyle),
      fib: cleanFib(d.fib),
      position: cleanPosition(d.position),
      hiddenOn: Array.isArray(d.hiddenOn) ? arr(d.hiddenOn, 20, (x) => (typeof x === "string" ? x.slice(0, 4) : null)) : undefined,
      locked: bool(d.locked, false),
    };
  });
}
