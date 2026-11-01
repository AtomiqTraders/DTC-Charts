import { DEFAULT_FIB, DEFAULT_POSITION, DEFAULT_TEXT, lineStyleOf, type Drawing, type TextStyle } from "./types";

/** Converts chart space to screen space for one pane. */
export interface Projector {
  x(t: number): number;
  y(p: number): number;
  w: number;
  h: number;
  fmt(p: number): string;
  fmtTime(t: number): string;
  /** Signed bar count between two times. */
  bars(t1: number, t2: number): number;
  /** Chart candles (oldest first), for tools that react to price. */
  candles(): readonly { time: number; high: number; low: number; close: number }[];
  bg: string;
  up: string;
  down: string;
}

interface XY {
  x: number;
  y: number;
}

export type Hit = { kind: "handle"; index: number } | { kind: "body" };

const HANDLE_R = 5;
const HIT_TOL = 6;

const alpha = (hex: string, a: number) => hex.slice(0, 7) + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0");
const DASHES = { solid: [], dashed: [7, 5], dotted: [2, 4] } as const;

/** Extends segment a→b to the pane edges on the chosen sides. */
function extend(a: XY, b: XY, w: number, h: number, left: boolean, right: boolean): [XY, XY] {
  if (!left && !right) return [a, b];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return [a, b];
  const ts: number[] = [];
  const check = (t: number) => {
    const x = a.x + dx * t;
    const y = a.y + dy * t;
    if (x >= -1 && x <= w + 1 && y >= -1 && y <= h + 1) ts.push(t);
  };
  if (dx) (check(-a.x / dx), check((w - a.x) / dx));
  if (dy) (check(-a.y / dy), check((h - a.y) / dy));
  // "Right" means toward increasing time, whichever point was placed first.
  const forward = dx >= 0;
  const extEnd = forward ? right : left;
  const extStart = forward ? left : right;
  const tMax = extEnd ? Math.max(1, ...ts) : 1;
  const tMin = extStart ? Math.min(0, ...ts) : 0;
  return [
    { x: a.x + dx * tMin, y: a.y + dy * tMin },
    { x: a.x + dx * tMax, y: a.y + dy * tMax },
  ];
}

function distToSeg(p: XY, a: XY, b: XY) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

const inRect = (p: XY, a: XY, b: XY, pad = 0) =>
  p.x >= Math.min(a.x, b.x) - pad && p.x <= Math.max(a.x, b.x) + pad && p.y >= Math.min(a.y, b.y) - pad && p.y <= Math.max(a.y, b.y) + pad;

/** Trend-line family: explicit flags win; older saves fall back to the tool type. */
const extFlags = (d: Drawing) => ({
  left: d.style.extendLeft ?? d.type === "extended",
  right: d.style.extendRight ?? (d.type === "ray" || d.type === "extended"),
});

/** Long/short positions always have 3 points once placed; derive the target while previewing. */
export function positionPoints(d: Drawing) {
  const [e, s] = d.pts;
  const t = d.pts[2] ?? { t: s.t, p: e.p + 2 * (e.p - s.p) };
  return { entry: e, stop: s, target: t };
}

function screenPts(d: Drawing, pr: Projector): XY[] {
  return d.pts.map((q) => ({ x: pr.x(q.t), y: pr.y(q.p) }));
}

/** The second channel line, offset so it passes through the third point. */
function channelOffset(s: XY[]) {
  const [a, b, c] = s;
  if (!c) return 0;
  const yOnLine = Math.abs(b.x - a.x) < 1e-9 ? a.y : a.y + ((b.y - a.y) * (c.x - a.x)) / (b.x - a.x);
  return c.y - yOnLine;
}

function pill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, fill: string, ink = "#fff", align: "left" | "center" | "right" = "center") {
  ctx.font = "500 11px 'JetBrains Mono', ui-monospace, monospace";
  const lines = text.split("\n");
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 14;
  const h = lines.length * 15 + 8;
  const left = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(left, y - h / 2, w, h, 6);
  ctx.fill();
  ctx.fillStyle = ink;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  lines.forEach((l, i) => ctx.fillText(l, left + 7, y - h / 2 + 4 + 7.5 + i * 15));
}

const fontOf = (ts: TextStyle) => `${ts.italic ? "italic " : ""}${ts.bold ? "700" : "500"} ${ts.size}px Inter, system-ui, sans-serif`;

/** Draws user text with its style; (x, y) is the anchor, rotated by `angle`. */
function styledText(ctx: CanvasRenderingContext2D, text: string, ts: TextStyle, x: number, y: number, angle = 0, gap = 6) {
  if (!text) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.font = fontOf(ts);
  const lines = text.split("\n");
  const lh = ts.size * 1.3;
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const h = lines.length * lh;
  const left = ts.align === "left" ? 0 : ts.align === "right" ? -w : -w / 2;
  const top = ts.vpos === "top" ? -h - gap : ts.vpos === "bottom" ? gap : -h / 2;
  if (ts.bg || ts.border) {
    ctx.beginPath();
    ctx.roundRect(left - 6, top - 3, w + 12, h + 6, 6);
    if (ts.bg) {
      ctx.fillStyle = ts.bg;
      ctx.fill();
    }
    if (ts.border) {
      ctx.strokeStyle = ts.border;
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.stroke();
    }
  }
  ctx.fillStyle = ts.color;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  lines.forEach((l, i) => ctx.fillText(l, left, top + i * lh + (lh - ts.size) / 2));
  ctx.restore();
}

/** Angle that keeps text upright along a line. */
const uprightAngle = (a: XY, b: XY) => {
  let ang = Math.atan2(b.y - a.y, b.x - a.x);
  if (ang > Math.PI / 2) ang -= Math.PI;
  if (ang < -Math.PI / 2) ang += Math.PI;
  return ang;
};

/** Anchor along a segment for left/centre/right text alignment. */
const along = (a: XY, b: XY, align: TextStyle["align"]) => {
  const [l, r] = a.x <= b.x ? [a, b] : [b, a];
  return align === "left" ? l : align === "right" ? r : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

export function draw(ctx: CanvasRenderingContext2D, d: Drawing, pr: Projector, state: { selected: boolean; hovered: boolean }) {
  const s = screenPts(d, pr);
  if (!s.length) return;
  const st = d.style;
  const color = st.color;
  const ts = d.textStyle ?? DEFAULT_TEXT;
  const lw = st.width + (state.hovered && !state.selected ? 1 : 0);
  ctx.save();
  ctx.lineWidth = lw;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const dash = [...DASHES[lineStyleOf(st)]];
  ctx.setLineDash(dash);

  const line = (a: XY, b: XY) => {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  };

  switch (d.type) {
    case "trend":
    case "ray":
    case "extended": {
      if (!s[1]) break;
      const { left, right } = extFlags(d);
      line(...extend(s[0], s[1], pr.w, pr.h, left, right));
      ctx.setLineDash([]);
      if (st.middle) {
        ctx.beginPath();
        ctx.arc((s[0].x + s[1].x) / 2, (s[0].y + s[1].y) / 2, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }
      if (st.showPrice) {
        pill(ctx, pr.fmt(d.pts[0].p), s[0].x, s[0].y + (s[0].y < s[1].y ? -14 : 14), color, pr.bg);
        pill(ctx, pr.fmt(d.pts[1].p), s[1].x, s[1].y + (s[1].y < s[0].y ? -14 : 14), color, pr.bg);
      }
      if (st.showStats) {
        const diff = d.pts[1].p - d.pts[0].p;
        const bars = Math.round(pr.bars(d.pts[0].t, d.pts[1].t));
        const ang = (Math.atan2(-(s[1].y - s[0].y), s[1].x - s[0].x) * 180) / Math.PI;
        // Opposite side of the line from the end-price label so they never overlap.
        const side = s[1].y < s[0].y ? 1 : -1;
        pill(ctx, `${diff >= 0 ? "+" : ""}${pr.fmt(diff)} (${((diff / d.pts[0].p) * 100).toFixed(2)}%)\n${bars} bars · ${ang.toFixed(1)}°`, s[1].x + 12, s[1].y + side * 26, alpha(color, 0.9), pr.bg, "left");
      }
      if (d.text) {
        const at = along(s[0], s[1], ts.align);
        styledText(ctx, d.text, { ...ts, align: "center" }, at.x, at.y, uprightAngle(s[0], s[1]));
      }
      break;
    }
    case "hline":
    case "hray": {
      const x0 = d.type === "hline" ? 0 : s[0].x;
      line({ x: x0, y: s[0].y }, { x: pr.w, y: s[0].y });
      ctx.setLineDash([]);
      if (st.showPrice ?? true) pill(ctx, pr.fmt(d.pts[0].p), pr.w - 4, s[0].y, color, pr.bg, "right");
      if (d.text) {
        const x = ts.align === "left" ? x0 + 8 : ts.align === "right" ? pr.w - 90 : (x0 + pr.w) / 2;
        styledText(ctx, d.text, ts, x, s[0].y, 0, 5);
      }
      break;
    }
    case "vline": {
      line({ x: s[0].x, y: 0 }, { x: s[0].x, y: pr.h });
      ctx.setLineDash([]);
      if (st.showPrice ?? true) pill(ctx, pr.fmtTime(d.pts[0].t), s[0].x, pr.h - 14, color, pr.bg);
      if (d.text) styledText(ctx, d.text, { ...ts, align: "center", vpos: "middle" }, s[0].x - 8, ts.vpos === "top" ? 60 : ts.vpos === "bottom" ? pr.h - 60 : pr.h / 2, -Math.PI / 2);
      break;
    }
    case "rect": {
      if (!s[1]) break;
      let x0 = Math.min(s[0].x, s[1].x);
      let x1 = Math.max(s[0].x, s[1].x);
      if (st.extendLeft) x0 = 0;
      if (st.extendRight) x1 = pr.w;
      const y0 = Math.min(s[0].y, s[1].y);
      const y1 = Math.max(s[0].y, s[1].y);
      if (st.showFill ?? true) {
        ctx.fillStyle = alpha(st.fill || color, st.fillOpacity ?? 0.14);
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
      if (st.width > 0) ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      ctx.setLineDash([]);
      if (d.text) {
        const x = ts.align === "left" ? x0 + 8 : ts.align === "right" ? x1 - 8 : (x0 + x1) / 2;
        const y = ts.vpos === "top" ? y0 + 6 : ts.vpos === "bottom" ? y1 - 6 : (y0 + y1) / 2;
        // Text sits inside the box.
        styledText(ctx, d.text, { ...ts, vpos: ts.vpos === "top" ? "bottom" : ts.vpos === "bottom" ? "top" : "middle" }, x, y, 0, 0);
      }
      break;
    }
    case "channel": {
      if (!s[1]) break;
      const off = channelOffset(s);
      const { left, right } = { left: !!st.extendLeft, right: !!st.extendRight };
      const [a1, b1] = extend(s[0], s[1], pr.w, pr.h, left, right);
      const [a2, b2] = extend({ x: s[0].x, y: s[0].y + off }, { x: s[1].x, y: s[1].y + off }, pr.w, pr.h, left, right);
      if (s[2] && (st.showFill ?? true)) {
        ctx.fillStyle = alpha(st.fill || color, st.fillOpacity ?? 0.1);
        ctx.beginPath();
        ctx.moveTo(a1.x, a1.y);
        ctx.lineTo(b1.x, b1.y);
        ctx.lineTo(b2.x, b2.y);
        ctx.lineTo(a2.x, a2.y);
        ctx.closePath();
        ctx.fill();
      }
      line(a1, b1);
      if (s[2]) {
        line(a2, b2);
        if (st.middle ?? true) {
          ctx.setLineDash([4, 4]);
          ctx.globalAlpha = 0.6;
          line({ x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 }, { x: (b1.x + b2.x) / 2, y: (b1.y + b2.y) / 2 });
          ctx.globalAlpha = 1;
        }
      }
      ctx.setLineDash([]);
      if (d.text) {
        const at = along(s[0], s[1], ts.align);
        styledText(ctx, d.text, { ...ts, align: "center" }, at.x, at.y, uprightAngle(s[0], s[1]));
      }
      break;
    }
    case "fib": {
      if (!s[1]) break;
      const fib = d.fib ?? DEFAULT_FIB();
      const [p0, p1] = fib.reverse ? [d.pts[1], d.pts[0]] : d.pts;
      let x0 = Math.min(s[0].x, s[1].x);
      let x1 = Math.max(s[0].x, s[1].x);
      if (st.extendLeft) x0 = 0;
      if (st.extendRight) x1 = pr.w;
      const levels = fib.levels.filter((l) => l.on).sort((a, b) => a.v - b.v);
      let prevY: number | null = null;
      let prevColor = "";
      for (const lvl of levels) {
        const price = p1.p + (p0.p - p1.p) * lvl.v;
        const y = pr.y(price);
        if (fib.background && prevY !== null) {
          ctx.fillStyle = alpha(prevColor, fib.bgOpacity);
          ctx.fillRect(x0, prevY, x1 - x0, y - prevY);
        }
        prevY = y;
        prevColor = lvl.color;
        ctx.strokeStyle = lvl.color;
        ctx.lineWidth = st.width;
        ctx.setLineDash(dash);
        line({ x: x0, y }, { x: x1, y });
        ctx.setLineDash([]);
        const parts = [fib.showLevels ? String(lvl.v) : "", fib.showPrices ? `(${pr.fmt(price)})` : ""].filter(Boolean).join(" ");
        if (parts) {
          ctx.font = "500 10.5px 'JetBrains Mono', ui-monospace, monospace";
          ctx.fillStyle = lvl.color;
          ctx.textAlign = fib.labelsLeft ? "right" : "left";
          ctx.textBaseline = "middle";
          ctx.fillText(parts, fib.labelsLeft ? x0 - 6 : x1 + 6, y);
        }
      }
      if (fib.trendLine) {
        ctx.strokeStyle = alpha(color, 0.5);
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        line(s[0], s[1]);
      }
      break;
    }
    case "long":
    case "short": {
      if (!s[1]) break;
      const pos = d.position ?? DEFAULT_POSITION();
      const profit = pos.profitColor || pr.up;
      const loss = pos.stopColor || pr.down;
      const { entry, stop, target } = positionPoints(d);
      const xl = pr.x(entry.t);
      const xr = pr.x(stop.t);
      const ye = pr.y(entry.p);
      const ys = pr.y(stop.p);
      const yt = pr.y(target.p);
      const w = xr - xl;
      ctx.setLineDash([]);
      ctx.fillStyle = alpha(profit, 0.18);
      ctx.fillRect(xl, Math.min(ye, yt), w, Math.abs(yt - ye));
      ctx.fillStyle = alpha(loss, 0.18);
      ctx.fillRect(xl, Math.min(ye, ys), w, Math.abs(ys - ye));
      ctx.strokeStyle = "#ffffffa0";
      ctx.lineWidth = 1;
      line({ x: xl, y: ye }, { x: xr, y: ye });
      const risk = Math.abs(entry.p - stop.p);
      const reward = Math.abs(target.p - entry.p);
      const rr = risk ? reward / risk : 0;
      const riskMoney = pos.riskMode === "pct" ? (pos.account * pos.risk) / 100 : pos.risk;
      const qty = risk ? riskMoney / risk : 0;
      const money = (v: number) => `${v < 0 ? "-" : ""}$${Math.abs(v) >= 1000 ? Math.abs(v).toFixed(0) : Math.abs(v).toFixed(2)}`;
      const pct = (p: number) => `${(((p - entry.p) / entry.p) * 100).toFixed(2)}%`;
      const cx = xl + w / 2;
      const tLabelY = yt + (yt < ye ? -16 : 16);
      const sLabelY = ys + (ys > ye ? 16 : -16);
      const ink = pos.textColor || "#fff";

      // Trade path: from entry to the first bar that touched target or stop,
      // or to the latest bar while the trade is still running.
      if (pos.showPath ?? true) {
        const out = tradeOutcome(d.type, entry, stop, target, pr.candles());
        if (out) {
          const ex = pr.x(out.t);
          const ey = pr.y(out.p);
          const won = out.kind === "target" || (out.kind === "open" && (d.type === "long" ? out.p >= entry.p : out.p <= entry.p));
          const c = won ? profit : loss;
          ctx.save();
          ctx.strokeStyle = c;
          ctx.lineWidth = 2;
          ctx.setLineDash(out.kind === "open" ? [6, 4] : []);
          line({ x: xl, y: ye }, { x: ex, y: ey });
          ctx.setLineDash([]);
          ctx.fillStyle = c;
          ctx.beginPath();
          ctx.arc(ex, ey, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          if (pos.showLabels ?? true) {
            const pnl = (d.type === "long" ? out.p - entry.p : entry.p - out.p) * qty;
            const tag = out.kind === "target" ? "✓ TP hit" : out.kind === "stop" ? "✕ SL hit" : "Running";
            pill(ctx, `${tag} · ${pnl >= 0 ? "+" : "-"}${money(Math.abs(pnl))}`, ex + 8, ey + (ey < ye ? -14 : 14), c, ink, "left");
          }
        }
      }

      if (pos.showLabels ?? true) {
        pill(ctx, `Target ${pr.fmt(target.p)} (${pct(target.p)}) · +${money(qty * reward)}`, cx, tLabelY, profit, ink);
        pill(ctx, `Stop ${pr.fmt(stop.p)} (${pct(stop.p)}) · -${money(qty * risk)}`, cx, sLabelY, loss, ink);
        const qtyText = qty >= 100 ? qty.toFixed(0) : qty >= 1 ? qty.toFixed(2) : qty.toPrecision(3);
        pill(ctx, `${d.type === "long" ? "Long" : "Short"} ${pr.fmt(entry.p)} · Qty ${qtyText} · R:R ${rr.toFixed(2)}`, cx, ye, "#0b0f1acc", ink);
      }
      break;
    }
    case "text": {
      styledText(ctx, d.text || "Text", { ...ts, align: "left", vpos: "middle" }, s[0].x, s[0].y, 0, 0);
      break;
    }
    case "brush":
      if (s.length > 1) {
        ctx.beginPath();
        ctx.moveTo(s[0].x, s[0].y);
        for (let i = 1; i < s.length; i++) ctx.lineTo(s[i].x, s[i].y);
        ctx.stroke();
      }
      break;
    case "highlighter":
      if (s.length > 1) {
        // Marker stroke: wide, round, see-through; never dashed.
        ctx.setLineDash([]);
        ctx.strokeStyle = alpha(color, st.fillOpacity ?? 0.35);
        ctx.lineWidth = Math.max(4, st.width);
        ctx.globalCompositeOperation = "source-over";
        ctx.beginPath();
        ctx.moveTo(s[0].x, s[0].y);
        for (let i = 1; i < s.length; i++) ctx.lineTo(s[i].x, s[i].y);
        ctx.stroke();
      }
      break;
    case "path": {
      if (s.length < 2) break;
      ctx.beginPath();
      ctx.moveTo(s[0].x, s[0].y);
      for (let i = 1; i < s.length; i++) ctx.lineTo(s[i].x, s[i].y);
      ctx.stroke();
      // Arrow head at the end.
      const a = s[s.length - 2];
      const b = s[s.length - 1];
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const len = 8 + lw * 2;
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - len * Math.cos(ang - 0.45), b.y - len * Math.sin(ang - 0.45));
      ctx.lineTo(b.x - len * Math.cos(ang + 0.45), b.y - len * Math.sin(ang + 0.45));
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "circle": {
      if (!s[1]) break;
      const r = Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y);
      ctx.beginPath();
      ctx.arc(s[0].x, s[0].y, r, 0, Math.PI * 2);
      if (st.showFill ?? true) {
        ctx.fillStyle = alpha(st.fill || color, st.fillOpacity ?? 0.12);
        ctx.fill();
      }
      if (st.width > 0) ctx.stroke();
      break;
    }
    case "gann": {
      if (!s[1]) break;
      const GANN = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1];
      const BAND = ["#ff7a59", "#ffb547", "#2ee6a6", "#58c4ff", "#7aa7ff", "#c38bff"];
      const [x0, x1] = [s[0].x, s[1].x];
      const [y0, y1] = [s[0].y, s[1].y];
      const xs = GANN.map((l) => x0 + (x1 - x0) * l);
      const ys = GANN.map((l) => y0 + (y1 - y0) * l);
      if (st.showFill ?? true) {
        for (let i = 1; i < GANN.length; i++) {
          ctx.fillStyle = alpha(BAND[i - 1], st.fillOpacity ?? 0.08);
          ctx.fillRect(Math.min(x0, x1), Math.min(ys[i - 1], ys[i]), Math.abs(x1 - x0), Math.abs(ys[i] - ys[i - 1]));
        }
      }
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.75;
      for (let i = 1; i < GANN.length - 1; i++) {
        line({ x: xs[i], y: y0 }, { x: xs[i], y: y1 });
        line({ x: x0, y: ys[i] }, { x: x1, y: ys[i] });
      }
      ctx.globalAlpha = 1;
      ctx.lineWidth = lw;
      ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      if (st.middle ?? true) {
        // The two main Gann angles across the box.
        ctx.setLineDash([6, 4]);
        ctx.globalAlpha = 0.7;
        line({ x: x0, y: y0 }, { x: x1, y: y1 });
        line({ x: x0, y: y1 }, { x: x1, y: y0 });
        ctx.globalAlpha = 1;
        ctx.setLineDash([]);
      }
      if (st.showPrice ?? true) {
        ctx.font = "500 10px 'JetBrains Mono', ui-monospace, monospace";
        ctx.fillStyle = color;
        ctx.textBaseline = "middle";
        const left = Math.min(x0, x1);
        const top = Math.min(y0, y1);
        GANN.forEach((l, i) => {
          ctx.textAlign = "right";
          ctx.fillText(String(l), left - 5, ys[i]);
          ctx.textAlign = "center";
          ctx.fillText(String(l), xs[i], top - 8);
        });
      }
      break;
    }
    case "measure": {
      if (!s[1]) break;
      const [p0, p1] = d.pts;
      const upMove = p1.p >= p0.p;
      const c = upMove ? pr.up : pr.down;
      ctx.setLineDash([]);
      ctx.fillStyle = alpha(c, 0.16);
      ctx.fillRect(s[0].x, s[0].y, s[1].x - s[0].x, s[1].y - s[0].y);
      ctx.strokeStyle = c;
      ctx.lineWidth = 1;
      const midX = (s[0].x + s[1].x) / 2;
      const midY = (s[0].y + s[1].y) / 2;
      line({ x: midX, y: s[0].y }, { x: midX, y: s[1].y });
      line({ x: s[0].x, y: midY }, { x: s[1].x, y: midY });
      const diff = p1.p - p0.p;
      const bars = Math.round(pr.bars(p0.t, p1.t));
      const secs = Math.abs(p1.t - p0.t);
      const dur = secs >= 86400 ? `${(secs / 86400).toFixed(1)}d` : secs >= 3600 ? `${(secs / 3600).toFixed(1)}h` : `${Math.round(secs / 60)}m`;
      pill(ctx, `${diff >= 0 ? "+" : ""}${pr.fmt(diff)} (${((diff / p0.p) * 100).toFixed(2)}%)\n${bars} bars, ${dur}`, midX, Math.max(s[0].y, s[1].y) + 26, c, pr.bg);
      break;
    }
  }

  if (state.selected) {
    ctx.setLineDash([]);
    const handles = d.type === "long" || d.type === "short" ? positionHandles(d, pr) : d.type === "brush" || d.type === "highlighter" ? [] : s;
    for (const hpt of handles) {
      ctx.beginPath();
      ctx.arc(hpt.x, hpt.y, HANDLE_R, 0, Math.PI * 2);
      ctx.fillStyle = pr.bg;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * Walks the candles from the entry bar: the first bar whose range reaches the
 * stop or target ends the trade. If one bar touches both, the stop is assumed
 * first (the cautious read, as most platforms do). Untriggered = running to now.
 */
export function tradeOutcome(
  type: "long" | "short" | string,
  entry: { t: number; p: number },
  stop: { t: number; p: number },
  target: { t: number; p: number },
  candles: readonly { time: number; high: number; low: number; close: number }[],
): { kind: "target" | "stop" | "open"; t: number; p: number } | null {
  if (!candles.length) return null;
  const long = type === "long";
  // Only bars inside the tool's time span count, like the drawn box.
  const end = Math.max(stop.t, target.t);
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time < entry.t) lo = mid + 1;
    else hi = mid;
  }
  if (candles[lo].time < entry.t) return null;
  let last: (typeof candles)[number] | null = null;
  for (let i = lo; i < candles.length && candles[i].time <= end; i++) {
    const c = candles[i];
    const hitStop = long ? c.low <= stop.p : c.high >= stop.p;
    const hitTarget = long ? c.high >= target.p : c.low <= target.p;
    if (hitStop) return { kind: "stop", t: c.time, p: stop.p };
    if (hitTarget) return { kind: "target", t: c.time, p: target.p };
    last = c;
  }
  return last ? { kind: "open", t: last.time, p: last.close } : null;
}

function positionHandles(d: Drawing, pr: Projector): XY[] {
  const { entry, stop, target } = positionPoints(d);
  const xr = pr.x(stop.t);
  return [
    { x: pr.x(entry.t), y: pr.y(entry.p) },
    { x: xr, y: pr.y(stop.p) },
    { x: xr, y: pr.y(target.p) },
  ];
}

export function hitTest(d: Drawing, pr: Projector, m: XY): Hit | null {
  const s = screenPts(d, pr);
  if (!s.length) return null;

  const handles = d.type === "long" || d.type === "short" ? positionHandles(d, pr) : d.type === "brush" || d.type === "highlighter" ? [] : s;
  for (let i = 0; i < handles.length; i++) if (Math.hypot(m.x - handles[i].x, m.y - handles[i].y) <= HANDLE_R + 3) return { kind: "handle", index: i };

  const near = (a: XY, b: XY) => distToSeg(m, a, b) <= HIT_TOL;
  const body: Hit = { kind: "body" };
  const st = d.style;
  switch (d.type) {
    case "trend":
    case "ray":
    case "extended": {
      if (!s[1]) return null;
      const { left, right } = extFlags(d);
      return near(...extend(s[0], s[1], pr.w, pr.h, left, right)) ? body : null;
    }
    case "hline":
      return Math.abs(m.y - s[0].y) <= HIT_TOL ? body : null;
    case "hray":
      return Math.abs(m.y - s[0].y) <= HIT_TOL && m.x >= s[0].x - HIT_TOL ? body : null;
    case "vline":
      return Math.abs(m.x - s[0].x) <= HIT_TOL ? body : null;
    case "rect":
    case "fib": {
      if (!s[1]) return null;
      const a = { x: st.extendLeft ? 0 : s[0].x, y: s[0].y };
      const b = { x: st.extendRight ? pr.w : s[1].x, y: s[1].y };
      if (st.extendLeft || st.extendRight) {
        a.x = st.extendLeft ? 0 : Math.min(s[0].x, s[1].x);
        b.x = st.extendRight ? pr.w : Math.max(s[0].x, s[1].x);
      }
      return inRect(m, a, b, HIT_TOL) ? body : null;
    }
    case "measure":
      return s[1] && inRect(m, s[0], s[1], HIT_TOL) ? body : null;
    case "channel": {
      if (!s[1]) return null;
      const off = channelOffset(s);
      const l = !!st.extendLeft;
      const r = !!st.extendRight;
      if (near(...extend(s[0], s[1], pr.w, pr.h, l, r)) || near(...extend({ x: s[0].x, y: s[0].y + off }, { x: s[1].x, y: s[1].y + off }, pr.w, pr.h, l, r))) return body;
      return null;
    }
    case "long":
    case "short": {
      const [e, stp, t] = positionHandles(d, pr);
      return inRect(m, e, { x: stp.x, y: stp.y }) || inRect(m, e, { x: t.x, y: t.y }) ? body : null;
    }
    case "text": {
      const ts = d.textStyle ?? DEFAULT_TEXT;
      const lines = (d.text || "Text").split("\n");
      const w = Math.max(...lines.map((l) => l.length)) * ts.size * 0.6 + 12;
      const h = lines.length * ts.size * 1.3 + 6;
      return m.x >= s[0].x - 6 && m.x <= s[0].x + w && Math.abs(m.y - s[0].y) <= h / 2 ? body : null;
    }
    case "brush":
    case "path":
      for (let i = 1; i < s.length; i++) if (near(s[i - 1], s[i])) return body;
      return null;
    case "highlighter": {
      const tol = Math.max(HIT_TOL, st.width / 2 + 2);
      for (let i = 1; i < s.length; i++) if (distToSeg(m, s[i - 1], s[i]) <= tol) return body;
      return null;
    }
    case "circle": {
      if (!s[1]) return null;
      const r = Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y);
      const dist = Math.hypot(m.x - s[0].x, m.y - s[0].y);
      return Math.abs(dist - r) <= HIT_TOL || ((st.showFill ?? true) && dist < r) ? body : null;
    }
    case "gann":
      return s[1] && inRect(m, s[0], s[1], HIT_TOL) ? body : null;
  }
}
