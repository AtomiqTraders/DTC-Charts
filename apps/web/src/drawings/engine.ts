import type {
  IChartApi,
  ISeriesApi,
  ISeriesPrimitive,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  PrimitiveHoveredItem,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from "lightweight-charts";
import type { CanvasRenderingTarget2D } from "fancy-canvas";
import type { Bar } from "../lib/binance";
import { loadLocal, loadRemote, save } from "../lib/persist";
import type { TimeMap } from "../chart/timeMap";
import { useStore } from "../state/store";
import { draw, hitTest, positionPoints, type Hit, type Projector } from "./render";
import { cleanDrawings } from "./clean";
import { POINTS, type Drawing, type DrawingStyle, type DrawingTemplate, type DrawingType, type Pt } from "./types";


export interface Selection {
  id: string;
  type: DrawingType;
  style: DrawingStyle;
  text?: string;
  locked: boolean;
  /** Price of horizontal lines/rays, so they can become alerts. */
  price?: number;
  /** How many drawings are selected (Ctrl/⌘+click adds more). */
  count: number;
}

interface Deps {
  chart: IChartApi;
  host: HTMLElement;
  time: TimeMap;
  bars(): Bar[];
  fmt(p: number): string;
  fmtTime(t: number): string;
  /** Current chart timeframe, for per-timeframe visibility. */
  tf(): string;
  /** The tool's style template: the user's saved default or the factory one. */
  template(type: DrawingType): DrawingTemplate;
  onOpenSettings(id: string): void;
  colors(): { bg: string; up: string; down: string; accent: string };
  onSelect(s: Selection | null): void;
}

const MAGNET_PX = 28;
const uid = () => Math.random().toString(36).slice(2, 10);

/**
 * Owns all drawings for one chart: rendering (as a series primitive),
 * mouse interaction, selection, undo/redo and per-symbol persistence.
 */
/** Tools whose ends Shift can straighten (horizontal / vertical / 45°). */
const STRAIGHTENABLE = new Set<DrawingType>(["trend", "ray", "extended", "channel", "fib", "measure", "path", "gann"]);
/** Press-and-drag tools that record every mouse move. */
const isFreehand = (t: DrawingType) => t === "brush" || t === "highlighter";
export const straightenable = (t: DrawingType) => STRAIGHTENABLE.has(t);

/** Liang–Barsky: does segment a→b pass through the box? */
function segmentHitsBox(a: { x: number; y: number }, c: { x: number; y: number }, b: { x0: number; y0: number; x1: number; y1: number }) {
  const dx = c.x - a.x;
  const dy = c.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return clip(-dx, a.x - b.x0) && clip(dx, b.x1 - a.x) && clip(-dy, a.y - b.y0) && clip(dy, b.y1 - a.y);
}

export class DrawingEngine implements ISeriesPrimitive<Time> {
  private series: ISeriesApi<SeriesType> | null = null;
  private requestUpdate: () => void = () => {};
  private drawings: Drawing[] = [];
  private draft: Drawing | null = null;
  private measure: Drawing | null = null;
  /** Primary (most recently selected) drawing; the style bar shows its values. */
  private selectedId: string | null = null;
  /** Every selected drawing; Ctrl/⌘+click toggles membership. */
  private selected = new Set<string>();
  private hoveredId: string | null = null;
  private drag: {
    id: string;
    hit: Hit;
    start: Pt;
    startLogical: number;
    orig: Pt[];
    moved: boolean;
    before: string;
    /** Original points of every drawing moving together (multi-selection). */
    group?: Map<string, Pt[]>;
  } | null = null;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private symbol = "";
  private loadSeq = 0;
  private disposers: (() => void)[] = [];
  /** Where the mouse went down to start a drawing, for press-drag-release drawing. */
  private pressAt: { x: number; y: number } | null = null;
  /** Ctrl/⌘ + drag selection box (screen coords) and the selection it started from. */
  private marquee: { x0: number; y0: number; x1: number; y1: number; base: Set<string> } | null = null;
  /** Last pointer position over the chart, so Shift can re-snap without a mouse move. */
  private lastMouse: { x: number; y: number } | null = null;

  constructor(private d: Deps) {
    const down = (e: MouseEvent) => this.onDown(e);
    const dbl = (e: MouseEvent) => this.onDouble(e);
    d.host.addEventListener("dblclick", dbl, true);
    this.disposers.push(() => d.host.removeEventListener("dblclick", dbl, true));
    const move = (e: MouseEvent) => this.onMove(e);
    const up = (e: MouseEvent) => this.onUp(e);
    // Pressing/releasing Shift mid-draw re-snaps the preview immediately.
    const shiftKey = (e: KeyboardEvent) => {
      if (e.key !== "Shift" || !this.draft || !this.lastMouse || isFreehand(this.draft.type)) return;
      const last = this.draft.pts.length - 1;
      const pt = this.livePoint(this.draft, last, this.lastMouse, e.type === "keydown");
      if (pt) this.draft.pts[last] = pt;
      this.refresh();
    };
    window.addEventListener("keydown", shiftKey);
    window.addEventListener("keyup", shiftKey);
    this.disposers.push(() => window.removeEventListener("keydown", shiftKey), () => window.removeEventListener("keyup", shiftKey));
    d.host.addEventListener("mousedown", down, true);
    window.addEventListener("mousemove", move, true);
    window.addEventListener("mouseup", up, true);
    const unsub = useStore.subscribe((s, prev) => {
      if (s.drawingsHidden !== prev.drawingsHidden) this.refresh();
      if (s.activeTool !== prev.activeTool) {
        this.draft = null;
        if (s.activeTool !== "cursor") this.select(null);
        this.refresh();
      }
    });
    this.disposers.push(
      () => d.host.removeEventListener("mousedown", down, true),
      () => window.removeEventListener("mousemove", move, true),
      () => window.removeEventListener("mouseup", up, true),
      unsub,
    );
  }

  // ---------- primitive plumbing ----------

  /** Attach to (or move to) the chart's main series. */
  attachTo(series: ISeriesApi<SeriesType>) {
    if (this.series === series) return;
    this.series?.detachPrimitive(this);
    series.attachPrimitive(this);
  }

  attached(p: SeriesAttachedParameter<Time>) {
    this.series = p.series as ISeriesApi<SeriesType>;
    this.requestUpdate = p.requestUpdate;
  }

  detached() {
    this.series = null;
  }

  updateAllViews() {}

  private readonly view: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: (): IPrimitivePaneRenderer => ({ draw: (t: CanvasRenderingTarget2D) => this.render(t) }),
  };

  paneViews() {
    return [this.view];
  }

  /** Lets the chart show a pointer/move cursor when hovering a drawing. */
  hitTest(x: number, y: number): PrimitiveHoveredItem | null {
    if (useStore.getState().activeTool !== "cursor" || this.hidden()) return null;
    const found = this.find({ x, y });
    if (!found) return null;
    return { externalId: found.d.id, zOrder: "top", cursorStyle: found.hit.kind === "handle" || this.selected.has(found.d.id) ? "move" : "pointer" };
  }

  private hidden() {
    return useStore.getState().drawingsHidden;
  }

  private refresh() {
    this.requestUpdate();
  }

  // ---------- coordinates ----------

  private projector(w: number, h: number): Projector {
    const ts = this.d.chart.timeScale();
    const c = this.d.colors();
    return {
      x: (t) => ts.logicalToCoordinate(this.d.time.timeToLogical(t) as never) ?? NaN,
      y: (p) => this.series?.priceToCoordinate(p) ?? NaN,
      w,
      h,
      fmt: this.d.fmt,
      fmtTime: this.d.fmtTime,
      bars: (a, b) => this.d.time.timeToLogical(b) - this.d.time.timeToLogical(a),
      candles: this.d.bars,
      bg: c.bg,
      up: c.up,
      down: c.down,
    };
  }

  private paneSize() {
    return { w: this.d.chart.timeScale().width(), h: this.d.chart.panes()[0]?.getHeight() ?? 0 };
  }

  private local(e: MouseEvent) {
    const r = this.d.host.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private inPricePane(m: { x: number; y: number }) {
    const { w, h } = this.paneSize();
    return m.x >= 0 && m.x <= w && m.y >= 0 && m.y <= h;
  }

  private toPt(m: { x: number; y: number }, snap = useStore.getState().magnet): Pt | null {
    const logical = this.d.chart.timeScale().coordinateToLogical(m.x);
    const price = this.series?.coordinateToPrice(m.y);
    if (logical === null || price === null || price === undefined) return null;
    if (snap) {
      const bars = this.d.bars();
      const i = Math.round(logical);
      const bar = bars[i];
      if (bar && this.series) {
        let best: number | null = null;
        let bestDist = MAGNET_PX;
        for (const v of [bar.open, bar.high, bar.low, bar.close]) {
          const y = this.series.priceToCoordinate(v);
          if (y !== null && Math.abs(y - m.y) < bestDist) {
            bestDist = Math.abs(y - m.y);
            best = v;
          }
        }
        if (best !== null) return { t: bar.time, p: best };
      }
    }
    return { t: this.d.time.logicalToTime(logical), p: price };
  }

  // ---------- Shift = straight lines ----------

  /**
   * Snaps `m` so the segment from `anchor` is horizontal, vertical or 45°
   * (in screen space, like holding Shift in design tools).
   */
  private constrained(anchor: Pt, m: { x: number; y: number }): Pt | null {
    const ax = this.d.chart.timeScale().logicalToCoordinate(this.d.time.timeToLogical(anchor.t) as never);
    const ay = this.series?.priceToCoordinate(anchor.p);
    if (ax === null || ay === null || ay === undefined) return this.toPt(m, false);
    const dx = m.x - ax;
    const dy = m.y - ay;
    const step = Math.PI / 4;
    const ang = Math.round(Math.atan2(dy, dx) / step) * step;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const len = dx * cos + dy * sin;
    const pt = this.toPt({ x: ax + len * cos, y: ay + len * sin }, false);
    if (!pt) return null;
    // Exact values for flat/upright lines, so they don't drift by a pixel's worth.
    if (Math.abs(sin) < 1e-6) pt.p = anchor.p;
    if (Math.abs(cos) < 1e-6) pt.t = anchor.t;
    return pt;
  }

  /** Point for the live end of a drawing, honouring Shift. */
  private livePoint(d: Drawing, index: number, m: { x: number; y: number }, shift: boolean): Pt | null {
    if (shift && straightenable(d.type) && index > 0 && (index < 2 || d.type === "path")) return this.constrained(d.pts[index - 1], m);
    if (shift && straightenable(d.type) && index === 0 && d.pts[1]) return this.constrained(d.pts[1], m);
    return this.toPt(m);
  }

  // ---------- rendering ----------

  private render(target: CanvasRenderingTarget2D) {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const pr = this.projector(mediaSize.width, mediaSize.height);
      if (!this.hidden()) {
        for (const dr of this.drawings) if (this.shown(dr)) draw(ctx, dr, pr, { selected: this.selected.has(dr.id), hovered: dr.id === this.hoveredId });
      }
      if (this.draft) draw(ctx, this.draft, pr, { selected: true, hovered: false });
      if (this.measure) draw(ctx, this.measure, pr, { selected: false, hovered: false });
      const mq = this.marquee;
      if (mq) {
        const x = Math.min(mq.x0, mq.x1);
        const y = Math.min(mq.y0, mq.y1);
        const w = Math.abs(mq.x1 - mq.x0);
        const h = Math.abs(mq.y1 - mq.y0);
        const accent = this.d.colors().accent;
        ctx.save();
        ctx.fillStyle = accent.slice(0, 7) + "1f";
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(x + 0.5, y + 0.5, w, h);
        ctx.restore();
      }
    });
  }

  private find(m: { x: number; y: number }): { d: Drawing; hit: Hit } | null {
    const { w, h } = this.paneSize();
    const pr = this.projector(w, h);
    // Selected drawing first (its handles), then topmost-last.
    const order = [...this.drawings].reverse().sort((a, b) => Number(this.selected.has(b.id)) - Number(this.selected.has(a.id)));
    for (const dr of order) {
      if (!this.shown(dr)) continue;
      const hit = hitTest(dr, pr, m);
      if (hit) return { d: dr, hit };
    }
    return null;
  }

  // ---------- mouse ----------

  private consume(e: MouseEvent) {
    // Keeps the chart from panning while we place or drag a drawing.
    e.stopPropagation();
    e.preventDefault();
  }

  private onDown(e: MouseEvent) {
    if (e.button !== 0) return;
    const m = this.local(e);
    if (!this.inPricePane(m)) return;
    const tool = useStore.getState().activeTool;
    this.measure = null;

    if (tool !== "cursor") {
      this.consume(e);
      // Shift while clicking the second point keeps the line straight.
      const pt = this.draft && this.draft.pts.length === 2 ? this.livePoint(this.draft, 1, m, e.shiftKey) : this.toPt(m);
      if (!pt) return;
      const starting = !this.draft;
      this.placePoint(tool, pt);
      this.pressAt = starting && this.draft ? m : null;
      return;
    }

    if (this.hidden()) return;
    const found = this.find(m);
    const additive = e.ctrlKey || e.metaKey;
    if (!found) {
      if (additive) {
        // Ctrl/⌘ + drag on empty space: rubber-band selection (and no chart panning).
        this.consume(e);
        this.marquee = { x0: m.x, y0: m.y, x1: m.x, y1: m.y, base: new Set(this.selected) };
        return;
      }
      if (this.selected.size) this.select(null);
      return;
    }
    this.consume(e);
    if (additive) {
      // Ctrl/⌘+click adds or removes a drawing from the selection.
      this.toggleSelect(found.d.id);
      return;
    }
    // Pressing a drawing that's already part of a group moves the whole group.
    const groupMove = this.selected.size > 1 && this.selected.has(found.d.id) && found.hit.kind === "body";
    if (!groupMove) this.select(found.d.id);
    if (found.d.locked && !groupMove) return;
    const pt = this.toPt(m, false)!;
    this.drag = {
      id: found.d.id,
      hit: found.hit,
      start: pt,
      startLogical: this.d.time.timeToLogical(pt.t),
      orig: found.d.pts.map((q) => ({ ...q })),
      moved: false,
      before: JSON.stringify(this.drawings),
      group: groupMove ? new Map(this.drawings.filter((d) => this.selected.has(d.id) && !d.locked).map((d) => [d.id, d.pts.map((q) => ({ ...q }))])) : undefined,
    };
  }

  /** Visibility tab: drawings can be hidden on chosen timeframes. */
  private shown(d: Drawing) {
    return !d.hiddenOn?.includes(this.d.tf());
  }

  private onDouble(e: MouseEvent) {
    if (this.draft?.type === "path") {
      this.consume(e);
      this.finishDraft();
      return;
    }
    if (useStore.getState().activeTool !== "cursor" || this.hidden()) return;
    const m = this.local(e);
    if (!this.inPricePane(m)) return;
    const found = this.find(m);
    if (!found) return;
    this.consume(e);
    this.select(found.d.id);
    this.d.onOpenSettings(found.d.id);
  }

  private placePoint(tool: DrawingType, pt: Pt) {
    const tpl = structuredClone(this.d.template(tool));
    const style = tool === "measure" ? { ...tpl.style, color: this.d.colors().accent } : tpl.style;
    const base = { style, textStyle: tpl.textStyle, fib: tpl.fib, position: tpl.position };
    const need = POINTS[tool];

    if (isFreehand(tool)) {
      this.draft = { id: uid(), type: tool, pts: [pt], ...base };
      this.drag = { id: this.draft.id, hit: { kind: "body" }, start: pt, startLogical: 0, orig: [], moved: false, before: "" };
      return this.refresh();
    }
    if (!this.draft) {
      this.draft = { id: uid(), type: tool, pts: need === 1 ? [pt] : [pt, { ...pt }], ...base };
      if (need === 1) return this.commit();
      return this.refresh();
    }
    const pts = this.draft.pts;
    pts[pts.length - 1] = pt;
    if (pts.length < need) pts.push({ ...pt });
    else this.commit();
    this.refresh();
  }

  private commit() {
    const dr = this.draft;
    this.draft = null;
    if (!dr) return;
    useStore.getState().set({ activeTool: "cursor" });
    if (dr.type === "measure") {
      this.measure = dr;
      return this.refresh();
    }
    if (dr.type === "long" || dr.type === "short") {
      // Second click is the stop; if it's on the profit side, treat it as the target.
      const [e, s] = dr.pts;
      const dir = dr.type === "long" ? 1 : -1;
      if ((s.p - e.p) * dir > 0) dr.pts = [e, { t: s.t, p: e.p - (s.p - e.p) / 2 }, s];
      else dr.pts = [e, s, positionPoints(dr).target];
    }
    if (dr.type === "text") dr.text = "Text";
    this.checkpoint();
    this.drawings.push(dr);
    this.persist();
    this.select(dr.id);
  }

  private onMove(e: MouseEvent) {
    const m = this.local(e);
    this.lastMouse = m;
    const tool = useStore.getState().activeTool;

    if (this.draft && isFreehand(this.draft.type) && this.drag) {
      const pt = this.toPt(m, false);
      if (pt) this.draft.pts.push(pt);
      return this.refresh();
    }
    if (this.draft) {
      const last = this.draft.pts.length - 1;
      const pt = this.livePoint(this.draft, last, m, e.shiftKey);
      if (pt) this.draft.pts[last] = pt;
      return this.refresh();
    }
    if (this.drag) return this.dragTo(m, e.shiftKey);
    if (this.marquee) {
      const { w, h } = this.paneSize();
      this.marquee.x1 = Math.max(0, Math.min(w, m.x));
      this.marquee.y1 = Math.max(0, Math.min(h, m.y));
      this.applyMarquee();
      return;
    }

    if (tool === "cursor" && !this.hidden() && this.inPricePane(m)) {
      const id = this.find(m)?.d.id ?? null;
      if (id !== this.hoveredId) {
        this.hoveredId = id;
        this.refresh();
      }
    }
  }

  private dragTo(m: { x: number; y: number }, shift = false) {
    const dg = this.drag!;
    const dr = this.drawings.find((x) => x.id === dg.id);
    if (!dr) return;
    const raw = this.toPt(m, false);
    if (!raw) return;
    dg.moved = true;
    const o = dg.orig;

    if (dg.hit.kind === "handle") {
      const i = dg.hit.index;
      // Shift while dragging an end keeps it straight relative to the other end.
      const other = i === 0 ? o[1] : o[0];
      const pt = (shift && other && i < 2 && straightenable(dr.type) ? this.constrained(other, m) : this.toPt(m)) ?? raw;
      if (dr.type === "long" || dr.type === "short") {
        if (i === 0) dr.pts[0] = pt;
        else {
          dr.pts[i] = { t: pt.t, p: pt.p };
          dr.pts[i === 1 ? 2 : 1] = { ...dr.pts[i === 1 ? 2 : 1], t: pt.t };
        }
      } else dr.pts[i] = pt;
    } else {
      // Move the whole drawing: shift in bar units so it keeps its shape across gaps.
      let dl = this.d.time.timeToLogical(raw.t) - dg.startLogical;
      let dp = raw.p - dg.start.p;
      if (shift) {
        // Shift while moving: slide along time only or price only, whichever is larger on screen.
        const sx = Math.abs(m.x - (this.d.chart.timeScale().logicalToCoordinate(dg.startLogical as never) ?? m.x));
        const sy = Math.abs(m.y - (this.series?.priceToCoordinate(dg.start.p) ?? m.y));
        if (sx >= sy) dp = 0;
        else dl = 0;
      }
      const move = (pts: Pt[]) => pts.map((q) => ({ t: this.d.time.logicalToTime(this.d.time.timeToLogical(q.t) + dl), p: q.p + dp }));
      if (dg.group) {
        for (const d of this.drawings) {
          const orig = dg.group.get(d.id);
          if (orig) d.pts = move(orig);
        }
      } else dr.pts = move(o);
    }
    this.refresh();
  }

  /** Selection = what the box started with + every drawing the box touches. */
  private applyMarquee() {
    const mq = this.marquee!;
    const box = { x0: Math.min(mq.x0, mq.x1), y0: Math.min(mq.y0, mq.y1), x1: Math.max(mq.x0, mq.x1), y1: Math.max(mq.y0, mq.y1) };
    const next = new Set(mq.base);
    if (box.x1 - box.x0 > 3 || box.y1 - box.y0 > 3) for (const d of this.drawings) if (this.shown(d) && this.touches(d, box)) next.add(d.id);
    this.selected = next;
    if (!this.selectedId || !next.has(this.selectedId)) this.selectedId = [...next].at(-1) ?? null;
    this.emitSelection();
  }

  /** Does a drawing intersect a screen-space box? Lines test their real path. */
  private touches(d: Drawing, b: { x0: number; y0: number; x1: number; y1: number }) {
    const { w, h } = this.paneSize();
    const pr = this.projector(w, h);
    const pts = d.pts.map((q) => ({ x: pr.x(q.t), y: pr.y(q.p) })).filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y));
    if (!pts.length) return false;
    const inside = (q: { x: number; y: number }) => q.x >= b.x0 && q.x <= b.x1 && q.y >= b.y0 && q.y <= b.y1;
    const overlaps = (x0: number, y0: number, x1: number, y1: number) => Math.min(x0, x1) <= b.x1 && Math.max(x0, x1) >= b.x0 && Math.min(y0, y1) <= b.y1 && Math.max(y0, y1) >= b.y0;
    switch (d.type) {
      case "hline":
        return pts[0].y >= b.y0 && pts[0].y <= b.y1;
      case "hray":
        return pts[0].y >= b.y0 && pts[0].y <= b.y1 && b.x1 >= pts[0].x;
      case "vline":
        return pts[0].x >= b.x0 && pts[0].x <= b.x1;
      case "text":
        return inside(pts[0]) || overlaps(pts[0].x, pts[0].y - 10, pts[0].x + 60, pts[0].y + 10);
      case "circle": {
        if (!pts[1]) return inside(pts[0]);
        const r = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        return overlaps(pts[0].x - r, pts[0].y - r, pts[0].x + r, pts[0].y + r);
      }
      case "gann":
      case "rect":
      case "fib":
      case "measure":
      case "long":
      case "short": {
        const xs = pts.map((q) => q.x);
        const ys = pts.map((q) => q.y);
        if (d.type === "long" || d.type === "short") {
          const t = positionPoints(d).target;
          ys.push(pr.y(t.p));
        }
        return overlaps(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
      }
      default:
        // Polyline types (trend, ray, channel, brush…): any segment crossing the box.
        if (pts.some(inside)) return true;
        for (let i = 1; i < pts.length; i++) if (segmentHitsBox(pts[i - 1], pts[i], b)) return true;
        return false;
    }
  }

  private onUp(e: MouseEvent) {
    if (this.marquee) {
      this.applyMarquee();
      this.marquee = null;
      this.refresh();
      return;
    }
    // Press-drag-release: finishing the drag places the next point, like a second click.
    const press = this.pressAt;
    this.pressAt = null;
    if (press && this.draft && !isFreehand(this.draft.type)) {
      const m = this.local(e);
      if (Math.hypot(m.x - press.x, m.y - press.y) > 5) {
        const pts = this.draft.pts;
        const pt = this.livePoint(this.draft, pts.length - 1, m, e.shiftKey);
        if (pt) this.placePoint(this.draft.type, pt);
        return;
      }
    }
    if (this.draft && isFreehand(this.draft.type)) {
      const dr = this.draft;
      this.draft = null;
      this.drag = null;
      if (dr.pts.length > 1) {
        this.draft = dr;
        this.commit();
      }
      return this.refresh();
    }
    const dg = this.drag;
    this.drag = null;
    if (dg?.moved) {
      this.undoStack.push(dg.before);
      this.redoStack = [];
      this.persist();
    }
  }

  // ---------- selection + editing (called from React) ----------

  private select(id: string | null) {
    this.selected = new Set(id ? [id] : []);
    this.selectedId = id;
    this.emitSelection();
  }

  private toggleSelect(id: string) {
    if (this.selected.has(id)) {
      this.selected.delete(id);
      if (this.selectedId === id) this.selectedId = [...this.selected].at(-1) ?? null;
    } else {
      this.selected.add(id);
      this.selectedId = id;
    }
    this.emitSelection();
  }

  /** Ctrl+A: select every drawing visible on this timeframe. */
  selectAll() {
    const visible = this.drawings.filter((d) => this.shown(d));
    if (!visible.length || this.hidden()) return false;
    this.selected = new Set(visible.map((d) => d.id));
    this.selectedId = visible.at(-1)!.id;
    this.emitSelection();
    return true;
  }

  get selectionCount() {
    return this.selected.size;
  }

  isSelected(id: string) {
    return this.selected.has(id);
  }

  private emitSelection() {
    // Drop ids of drawings that no longer exist.
    for (const id of this.selected) if (!this.drawings.some((d) => d.id === id)) this.selected.delete(id);
    if (this.selectedId && !this.selected.has(this.selectedId)) this.selectedId = [...this.selected].at(-1) ?? null;
    const dr = this.selectedId ? this.drawings.find((x) => x.id === this.selectedId) : null;
    this.d.onSelect(
      dr
        ? {
            id: dr.id,
            type: dr.type,
            style: { ...dr.style },
            text: dr.text,
            locked: [...this.selected].every((id) => this.drawings.find((d) => d.id === id)?.locked),
            price: dr.type === "hline" || dr.type === "hray" ? dr.pts[0].p : undefined,
            count: this.selected.size,
          }
        : null,
    );
    this.refresh();
  }

  /** Applies a change to every selected drawing; text only to a single selection. */
  updateSelected(patch: { style?: Partial<DrawingStyle>; text?: string; locked?: boolean }) {
    const targets = this.drawings.filter((d) => this.selected.has(d.id));
    if (!targets.length) return;
    this.checkpoint();
    for (const dr of targets) {
      if (patch.style) dr.style = { ...dr.style, ...patch.style };
      if (patch.text !== undefined && targets.length === 1) dr.text = patch.text.slice(0, 500);
      if (patch.locked !== undefined) dr.locked = patch.locked;
    }
    this.persist();
    this.emitSelection();
  }

  /** The style of one drawing as a template (for "save as template"). */
  templateOf(id: string): DrawingTemplate | null {
    const d = this.drawings.find((x) => x.id === id);
    return d ? structuredClone({ style: d.style, textStyle: d.textStyle, fib: d.fib, position: d.position }) : null;
  }

  /** Applies a saved template to every selected drawing of that tool. */
  applyTemplateToSelected(type: DrawingType, tpl: DrawingTemplate) {
    const targets = this.drawings.filter((d) => this.selected.has(d.id) && d.type === type);
    if (!targets.length) return;
    this.checkpoint();
    for (const dr of targets) {
      const t = structuredClone(tpl);
      dr.style = t.style;
      if (t.textStyle) dr.textStyle = t.textStyle;
      if (t.fib) dr.fib = t.fib;
      if (t.position) dr.position = t.position;
    }
    this.persist();
    this.emitSelection();
  }

  /** Clone every selected drawing; the copies become the selection. */
  cloneSelected() {
    const targets = this.drawings.filter((d) => this.selected.has(d.id));
    if (!targets.length) return;
    this.checkpoint();
    const shift = this.d.time.step() * 3;
    const copies = targets.map((d) => ({ ...structuredClone(d), id: uid(), locked: false, pts: d.pts.map((q) => ({ t: q.t + shift, p: q.p })) }));
    this.drawings.push(...copies);
    this.persist();
    this.selected = new Set(copies.map((c) => c.id));
    this.selectedId = copies.at(-1)!.id;
    this.emitSelection();
  }

  /** Visual order for the whole selection, keeping their relative order. */
  reorderSelected(where: "front" | "back") {
    if (!this.selected.size) return;
    this.checkpoint();
    const picked = this.drawings.filter((d) => this.selected.has(d.id));
    const rest = this.drawings.filter((d) => !this.selected.has(d.id));
    this.drawings = where === "front" ? [...rest, ...picked] : [...picked, ...rest];
    this.persist();
    this.refresh();
  }

  /** A copy of a drawing, for the settings dialog. */
  getDrawing(id: string): Drawing | null {
    const d = this.drawings.find((x) => x.id === id);
    return d ? structuredClone(d) : null;
  }

  /** Call once when a settings dialog opens, so the whole edit is one undo step. */
  beginEdit() {
    this.checkpoint();
  }

  /** Replaces a drawing while its settings dialog is open (live preview, no extra undo steps). */
  applyEdit(d: Drawing) {
    const i = this.drawings.findIndex((x) => x.id === d.id);
    if (i < 0) return;
    this.drawings[i] = cleanDrawings([d])[0] ?? this.drawings[i];
    this.persist();
    this.select(d.id);
  }

  /** Puts back the snapshot taken when the dialog opened (Cancel). */
  revertEdit(snapshot: Drawing) {
    this.applyEdit(snapshot);
    this.undoStack.pop();
  }

  // ---------- context-menu actions ----------

  /** Drawing under a viewport point (selecting it), or null. */
  hitAt(clientX: number, clientY: number): Drawing | null {
    if (this.hidden()) return null;
    const r = this.d.host.getBoundingClientRect();
    const m = { x: clientX - r.left, y: clientY - r.top };
    if (!this.inPricePane(m)) return null;
    const found = this.find(m);
    if (!found) return null;
    if (!this.selected.has(found.d.id)) this.select(found.d.id);
    return structuredClone(found.d);
  }

  /** Places a one-point drawing (horizontal/vertical line) directly. */
  addQuick(type: "hline" | "vline", pt: Pt) {
    const tpl = structuredClone(this.d.template(type));
    this.checkpoint();
    const dr: Drawing = { id: uid(), type, pts: [pt], style: tpl.style, textStyle: tpl.textStyle };
    this.drawings.push(dr);
    this.persist();
    this.select(dr.id);
  }

  clone(id: string) {
    const d = this.drawings.find((x) => x.id === id);
    if (!d) return;
    this.checkpoint();
    // Offset the copy a little so it doesn't sit exactly on top.
    const shift = this.d.time.step() * 3;
    const copy: Drawing = { ...structuredClone(d), id: uid(), locked: false, pts: d.pts.map((q) => ({ t: q.t + shift, p: q.p })) };
    this.drawings.push(copy);
    this.persist();
    this.select(copy.id);
  }

  setLocked(id: string, locked: boolean) {
    const d = this.drawings.find((x) => x.id === id);
    if (!d) return;
    this.checkpoint();
    d.locked = locked;
    this.persist();
    this.select(id);
  }

  /** Visual order: later drawings paint on top. */
  reorder(id: string, where: "front" | "back") {
    const i = this.drawings.findIndex((x) => x.id === id);
    if (i < 0) return;
    this.checkpoint();
    const [d] = this.drawings.splice(i, 1);
    if (where === "front") this.drawings.push(d);
    else this.drawings.unshift(d);
    this.persist();
    this.refresh();
  }

  remove(id: string) {
    if (!this.drawings.some((x) => x.id === id)) return;
    this.checkpoint();
    this.drawings = this.drawings.filter((x) => x.id !== id);
    this.persist();
    this.selected.delete(id);
    this.emitSelection();
  }

  /** Chart point under a viewport position. */
  pointAt(clientX: number, clientY: number): Pt | null {
    const r = this.d.host.getBoundingClientRect();
    return this.toPt({ x: clientX - r.left, y: clientY - r.top }, false);
  }

  deleteSelected() {
    if (!this.selected.size) return false;
    this.checkpoint();
    this.drawings = this.drawings.filter((x) => !this.selected.has(x.id));
    this.persist();
    this.select(null);
    return true;
  }

  clearAll() {
    if (!this.drawings.length) return;
    this.checkpoint();
    this.drawings = [];
    this.persist();
    this.select(null);
  }

  /** Enter / double-click: finish a multi-point Path. Returns true if it did. */
  finishDraft() {
    const d = this.draft;
    if (!d || d.type !== "path") return false;
    d.pts.pop(); // the point following the mouse
    // Double-clicking adds the last point twice; drop near-duplicates.
    const { w, h } = this.paneSize();
    const pr = this.projector(w, h);
    d.pts = d.pts.filter((q, i, a) => i === 0 || Math.hypot(pr.x(q.t) - pr.x(a[i - 1].t), pr.y(q.p) - pr.y(a[i - 1].p)) > 3);
    if (d.pts.length < 2) {
      this.draft = null;
      useStore.getState().set({ activeTool: "cursor" });
      this.refresh();
      return true;
    }
    this.commit();
    return true;
  }

  /** Esc: cancel a drawing in progress, otherwise deselect. */
  cancel() {
    if (this.draft || this.measure) {
      this.draft = null;
      this.measure = null;
      this.refresh();
      return true;
    }
    if (this.selected.size) {
      this.select(null);
      return true;
    }
    return false;
  }

  private checkpoint() {
    this.undoStack.push(JSON.stringify(this.drawings));
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
  }

  undo() {
    const prev = this.undoStack.pop();
    if (prev === undefined) return;
    this.redoStack.push(JSON.stringify(this.drawings));
    this.drawings = JSON.parse(prev);
    this.persist();
    this.select(null);
  }

  redo() {
    const next = this.redoStack.pop();
    if (next === undefined) return;
    this.undoStack.push(JSON.stringify(this.drawings));
    this.drawings = JSON.parse(next);
    this.persist();
    this.select(null);
  }

  get count() {
    return this.drawings.length;
  }

  // ---------- persistence ----------

  private key() {
    // Market tickers can contain ^ = ! which storage keys don't allow.
    return `drawings:${this.symbol.replace(/[^a-z0-9:._-]/gi, "_")}`.slice(0, 64);
  }

  private persist() {
    if (this.symbol) save(this.key(), this.drawings, 400);
  }

  async load(symbol: string) {
    this.symbol = symbol;
    this.draft = null;
    this.measure = null;
    this.undoStack = [];
    this.redoStack = [];
    this.select(null);
    this.drawings = cleanDrawings(loadLocal<unknown>(this.key()));
    this.refresh();
    const seq = ++this.loadSeq;
    const remote = await loadRemote<unknown>(this.key());
    if (seq === this.loadSeq && remote) {
      this.drawings = cleanDrawings(remote);
      this.refresh();
    }
  }

  destroy() {
    this.disposers.forEach((f) => f());
    this.series?.detachPrimitive(this);
  }
}
