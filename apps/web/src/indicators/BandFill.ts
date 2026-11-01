import type { ISeriesPrimitive, SeriesAttachedParameter, Time, IPrimitivePaneView, IPrimitivePaneRenderer } from "lightweight-charts";
import type { CanvasRenderingTarget2D } from "fancy-canvas";

export interface BandPoint {
  time: number;
  a: number;
  b: number;
  /** Optional per-bar colour (scripts); null leaves that segment unfilled. */
  color?: string | null;
}

/** Shades the area between two lines (Bollinger, Keltner, Ichimoku cloud, script fill()). */
export class BandFill implements ISeriesPrimitive<Time> {
  private param: SeriesAttachedParameter<Time> | null = null;
  private points: BandPoint[] = [];

  constructor(
    private color: string,
    private colorBelow?: string,
  ) {}

  attached(p: SeriesAttachedParameter<Time>) {
    this.param = p;
  }
  detached() {
    this.param = null;
  }

  setData(points: BandPoint[]) {
    this.points = points;
    this.param?.requestUpdate();
  }

  updateAllViews() {}

  private readonly view: IPrimitivePaneView = {
    zOrder: () => "bottom",
    renderer: (): IPrimitivePaneRenderer => ({
      draw: () => {},
      drawBackground: (target: CanvasRenderingTarget2D) => this.draw(target),
    }),
  };

  paneViews() {
    return [this.view];
  }

  private draw(target: CanvasRenderingTarget2D) {
    const p = this.param;
    if (!p || this.points.length < 2) return;
    const ts = p.chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    if (!range) return;

    const pts: { x: number; ya: number; yb: number; above: boolean; color?: string | null }[] = [];
    for (const q of this.points) {
      const x = ts.timeToCoordinate(q.time as Time);
      const ya = p.series.priceToCoordinate(q.a);
      const yb = p.series.priceToCoordinate(q.b);
      if (x === null || ya === null || yb === null) continue;
      pts.push({ x, ya, yb, above: q.a >= q.b, color: q.color });
    }
    if (pts.length < 2) return;
    const perPoint = pts.some((q) => q.color !== undefined);

    target.useMediaCoordinateSpace(({ context: ctx }) => {
      if (perPoint) {
        // Each segment takes the colour of its left bar.
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1];
          const b = pts[i];
          if (!a.color) continue;
          ctx.beginPath();
          ctx.moveTo(a.x, a.ya);
          ctx.lineTo(b.x, b.ya);
          ctx.lineTo(b.x, b.yb);
          ctx.lineTo(a.x, a.yb);
          ctx.closePath();
          ctx.fillStyle = a.color;
          ctx.fill();
        }
        return;
      }
      let start = 0;
      const flush = (end: number) => {
        if (end - start < 1) return;
        ctx.beginPath();
        ctx.moveTo(pts[start].x, pts[start].ya);
        for (let i = start + 1; i <= end; i++) ctx.lineTo(pts[i].x, pts[i].ya);
        for (let i = end; i >= start; i--) ctx.lineTo(pts[i].x, pts[i].yb);
        ctx.closePath();
        ctx.fillStyle = pts[start].above || !this.colorBelow ? this.color : this.colorBelow;
        ctx.fill();
      };
      for (let i = 1; i < pts.length; i++) {
        if (this.colorBelow && pts[i].above !== pts[start].above) {
          flush(i);
          start = i;
        }
      }
      flush(pts.length - 1);
    });
  }
}

/** Full-height background stripes per bar (script bgcolor()). */
export class BarBackground implements ISeriesPrimitive<Time> {
  private param: SeriesAttachedParameter<Time> | null = null;
  private bars: { time: number; color: string }[] = [];

  attached(p: SeriesAttachedParameter<Time>) {
    this.param = p;
  }
  detached() {
    this.param = null;
  }
  setData(bars: { time: number; color: string }[]) {
    this.bars = bars;
    this.param?.requestUpdate();
  }
  updateAllViews() {}

  private readonly view: IPrimitivePaneView = {
    zOrder: () => "bottom",
    renderer: (): IPrimitivePaneRenderer => ({
      draw: () => {},
      drawBackground: (target: CanvasRenderingTarget2D) => {
        const p = this.param;
        if (!p || !this.bars.length) return;
        const ts = p.chart.timeScale();
        const w = Math.max(1, ts.options().barSpacing);
        target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
          for (const b of this.bars) {
            const x = ts.timeToCoordinate(b.time as Time);
            if (x === null) continue;
            ctx.fillStyle = b.color;
            ctx.fillRect(x - w / 2, 0, w, mediaSize.height);
          }
        });
      },
    }),
  };
  paneViews() {
    return [this.view];
  }
}
