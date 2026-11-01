import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, SeriesAttachedParameter, Time } from "lightweight-charts";
import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type { ScriptObjects } from "./pine/interp";

const FONT_PX: Record<string, number> = { tiny: 9, small: 11, normal: 12, auto: 12, large: 16, huge: 22 };
const DASH: Record<string, number[]> = { dashed: [6, 4], dotted: [2, 3] };

interface Ctx {
  /** bar index or time(ms) → x pixel */
  x(v: number, xloc: string): number | null;
  y(price: number): number | null;
  /** high/low of a bar index, for yloc.abovebar / belowbar */
  bar(index: number): { high: number; low: number } | null;
  w: number;
  h: number;
}

function extendSeg(x1: number, y1: number, x2: number, y2: number, ext: string, w: number, h: number): [number, number, number, number] {
  if (ext === "none") return [x1, y1, x2, y2];
  if (Math.abs(x2 - x1) < 0.5) {
    // Vertical line: extend up/down along its direction (both = full height).
    const down = y2 >= y1;
    const toEnd = ext === "right" || ext === "both";
    const toStart = ext === "left" || ext === "both";
    return [x1, toStart ? (down ? 0 : h) : y1, x2, toEnd ? (down ? h : 0) : y2];
  }
  const slope = (y2 - y1) / (x2 - x1);
  const at = (x: number) => y1 + slope * (x - x1);
  const [lx, rx] = x1 < x2 ? [x1, x2] : [x2, x1];
  const nl = ext === "left" || ext === "both" ? 0 : lx;
  const nr = ext === "right" || ext === "both" ? w : rx;
  return [nl, at(nl), nr, at(nr)];
}

function text(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: string, color: string, align: CanvasTextAlign = "center") {
  const px = FONT_PX[size] ?? 12;
  ctx.font = `500 ${px}px Inter, system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  const lines = s.split("\n");
  lines.forEach((l, i) => ctx.fillText(l, x, y + (i - (lines.length - 1) / 2) * px * 1.25));
}

function measure(ctx: CanvasRenderingContext2D, s: string, size: string) {
  const px = FONT_PX[size] ?? 12;
  ctx.font = `500 ${px}px Inter, system-ui, sans-serif`;
  const lines = s.split("\n");
  return { w: Math.max(0, ...lines.map((l) => ctx.measureText(l).width)), h: lines.length * px * 1.25, px };
}

function shape(ctx: CanvasRenderingContext2D, kind: string, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  switch (kind) {
    case "circle":
      ctx.arc(x, y, r, 0, Math.PI * 2);
      return ctx.fill();
    case "square":
      return ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    case "diamond":
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r, y);
      return ctx.fill();
    case "triangleup":
    case "arrowup":
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y + r);
      ctx.lineTo(x - r, y + r);
      return ctx.fill();
    case "triangledown":
    case "arrowdown":
      ctx.moveTo(x, y + r);
      ctx.lineTo(x + r, y - r);
      ctx.lineTo(x - r, y - r);
      return ctx.fill();
    case "xcross":
      ctx.moveTo(x - r, y - r);
      ctx.lineTo(x + r, y + r);
      ctx.moveTo(x + r, y - r);
      ctx.lineTo(x - r, y + r);
      return ctx.stroke();
    case "cross":
      ctx.moveTo(x - r, y);
      ctx.lineTo(x + r, y);
      ctx.moveTo(x, y - r);
      ctx.lineTo(x, y + r);
      return ctx.stroke();
    case "flag":
      ctx.moveTo(x - r / 2, y + r);
      ctx.lineTo(x - r / 2, y - r);
      ctx.lineTo(x + r, y - r / 2);
      ctx.lineTo(x - r / 2, y);
      return ctx.fill();
  }
}

/** Renders Pine line/label/box/linefill objects for one script. */
export class ScriptObjectsPrimitive implements ISeriesPrimitive<Time> {
  private param: SeriesAttachedParameter<Time> | null = null;
  private data: ScriptObjects | null = null;

  constructor(private coords: (p: SeriesAttachedParameter<Time>, w: number, h: number) => Ctx) {}

  attached(p: SeriesAttachedParameter<Time>) {
    this.param = p;
  }
  detached() {
    this.param = null;
  }
  setData(d: ScriptObjects) {
    this.data = d;
    this.param?.requestUpdate();
  }
  updateAllViews() {}

  private readonly view: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: (): IPrimitivePaneRenderer => ({ draw: (t: CanvasRenderingTarget2D) => this.draw(t) }),
  };
  paneViews() {
    return [this.view];
  }

  private draw(target: CanvasRenderingTarget2D) {
    const p = this.param;
    const d = this.data;
    if (!p || !d) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const c = this.coords(p, mediaSize.width, mediaSize.height);
      const pt = (x: number, xloc: string, y: number) => {
        const px = c.x(x, xloc);
        const py = c.y(y);
        return px === null || py === null || !Number.isFinite(px) || !Number.isFinite(py) ? null : { x: px, y: py };
      };
      ctx.save();

      // Fills sit underneath everything else.
      for (const f of d.linefills) {
        if (!f.color) continue;
        const a1 = pt(f.a.x1, f.a.xloc, f.a.y1), a2 = pt(f.a.x2, f.a.xloc, f.a.y2), b1 = pt(f.b.x1, f.b.xloc, f.b.y1), b2 = pt(f.b.x2, f.b.xloc, f.b.y2);
        if (!a1 || !a2 || !b1 || !b2) continue;
        const A = extendSeg(a1.x, a1.y, a2.x, a2.y, f.a.extend, c.w, c.h);
        const B = extendSeg(b1.x, b1.y, b2.x, b2.y, f.b.extend, c.w, c.h);
        ctx.fillStyle = f.color;
        ctx.beginPath();
        ctx.moveTo(A[0], A[1]);
        ctx.lineTo(A[2], A[3]);
        ctx.lineTo(B[2], B[3]);
        ctx.lineTo(B[0], B[1]);
        ctx.closePath();
        ctx.fill();
      }

      for (const b of d.boxes) {
        const tl = pt(b.left, b.xloc, b.top);
        const br = pt(b.right, b.xloc, b.bottom);
        if (!tl || !br) continue;
        let x0 = Math.min(tl.x, br.x);
        let x1 = Math.max(tl.x, br.x);
        if (b.extend === "left" || b.extend === "both") x0 = 0;
        if (b.extend === "right" || b.extend === "both") x1 = c.w;
        const y0 = Math.min(tl.y, br.y);
        const y1 = Math.max(tl.y, br.y);
        if (b.bgcolor) {
          ctx.fillStyle = b.bgcolor;
          ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        }
        if (b.borderColor && b.borderWidth > 0) {
          ctx.strokeStyle = b.borderColor;
          ctx.lineWidth = b.borderWidth;
          ctx.setLineDash(DASH[b.borderStyle] ?? []);
          ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
          ctx.setLineDash([]);
        }
        if (b.text) {
          const tx = b.halign === "left" ? x0 + 6 : b.halign === "right" ? x1 - 6 : (x0 + x1) / 2;
          const ty = b.valign === "top" ? y0 + 10 : b.valign === "bottom" ? y1 - 10 : (y0 + y1) / 2;
          text(ctx, b.text, tx, ty, b.textSize, b.textColor ?? "#000", b.halign === "left" ? "left" : b.halign === "right" ? "right" : "center");
        }
      }

      for (const pl of d.polylines ?? []) {
        const pts = pl.points.map((q) => pt(q.x, pl.xloc, q.y)).filter((q): q is { x: number; y: number } => !!q);
        if (pts.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        if (pl.curved && pts.length > 2) {
          // Smooth curve through the points: quadratic segments between midpoints.
          for (let k = 1; k < pts.length - 1; k++) {
            const mx = (pts[k].x + pts[k + 1].x) / 2;
            const my = (pts[k].y + pts[k + 1].y) / 2;
            ctx.quadraticCurveTo(pts[k].x, pts[k].y, mx, my);
          }
          ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
        } else for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
        if (pl.closed) ctx.closePath();
        if (pl.fillColor) {
          ctx.fillStyle = pl.fillColor;
          ctx.fill();
        }
        if (pl.lineColor && pl.width > 0) {
          ctx.strokeStyle = pl.lineColor;
          ctx.lineWidth = pl.width;
          ctx.setLineDash(DASH[pl.style] ?? []);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      for (const l of d.lines) {
        const a = pt(l.x1, l.xloc, l.y1);
        const b = pt(l.x2, l.xloc, l.y2);
        if (!a || !b || !l.color) continue;
        const [x1, y1, x2, y2] = extendSeg(a.x, a.y, b.x, b.y, l.extend, c.w, c.h);
        ctx.strokeStyle = l.color;
        ctx.lineWidth = l.width;
        ctx.setLineDash(DASH[l.style] ?? []);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      for (const lb of d.labels) {
        let y = lb.y;
        const bar = c.bar(lb.xloc === "bar_index" ? lb.x : NaN);
        if (lb.yloc === "abovebar" && bar) y = bar.high;
        if (lb.yloc === "belowbar" && bar) y = bar.low;
        const at = pt(lb.x, lb.xloc, y);
        if (!at) continue;
        const gap = lb.yloc === "abovebar" ? -6 : lb.yloc === "belowbar" ? 6 : 0;
        const ay = at.y + gap;
        const style = lb.style;
        const fg = lb.textcolor ?? "#000";
        const bg = lb.color;
        if (["circle", "square", "diamond", "triangleup", "triangledown", "arrowup", "arrowdown", "xcross", "cross", "flag"].includes(style)) {
          const r = (FONT_PX[lb.size] ?? 12) / 2.4;
          if (bg) shape(ctx, style, at.x, ay, r, bg);
          if (lb.text) text(ctx, lb.text, at.x, ay + (lb.yloc === "abovebar" ? -r - 10 : r + 10), lb.size, fg);
          continue;
        }
        if (style === "none" || style === "text_outline") {
          if (lb.text) text(ctx, lb.text, at.x, ay, lb.size, style === "none" ? fg : (bg ?? fg));
          continue;
        }
        // Speech-bubble labels pointing at the anchor.
        const m = measure(ctx, lb.text || " ", lb.size);
        const bw = m.w + 12;
        const bh = m.h + 6;
        const tip = 6;
        let bx = at.x - bw / 2;
        let by = ay - bh - tip;
        if (style === "label_up" || style === "label_upper_left" || style === "label_upper_right") by = ay + tip;
        else if (style === "label_left") (bx = at.x + tip), (by = ay - bh / 2);
        else if (style === "label_right") (bx = at.x - bw - tip), (by = ay - bh / 2);
        else if (style === "label_center") by = ay - bh / 2;
        if (style.endsWith("_left") && style.startsWith("label_upper")) bx = at.x;
        if (style.endsWith("_right") && style.startsWith("label_upper")) bx = at.x - bw;
        if (style === "label_lower_left") bx = at.x;
        if (style === "label_lower_right") bx = at.x - bw;
        if (bg) {
          ctx.fillStyle = bg;
          ctx.beginPath();
          ctx.roundRect(bx, by, bw, bh, 4);
          ctx.fill();
          ctx.beginPath();
          if (style === "label_down" || style.startsWith("label_lower")) (ctx.moveTo(at.x - tip, by + bh), ctx.lineTo(at.x, ay), ctx.lineTo(at.x + tip, by + bh));
          else if (style === "label_up" || style.startsWith("label_upper")) (ctx.moveTo(at.x - tip, by), ctx.lineTo(at.x, ay), ctx.lineTo(at.x + tip, by));
          else if (style === "label_left") (ctx.moveTo(bx, ay - tip), ctx.lineTo(at.x, ay), ctx.lineTo(bx, ay + tip));
          else if (style === "label_right") (ctx.moveTo(bx + bw, ay - tip), ctx.lineTo(at.x, ay), ctx.lineTo(bx + bw, ay + tip));
          ctx.fill();
        }
        if (lb.text) text(ctx, lb.text, bx + bw / 2, by + bh / 2, lb.size, fg);
      }
      ctx.restore();
    });
  }
}
