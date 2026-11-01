import type { Bar } from "../lib/binance";

/**
 * Maps between unix time and the chart's logical (bar index) axis,
 * interpolating between bars and extrapolating past either end so drawings
 * can extend into empty space on the right.
 */
export class TimeMap {
  constructor(private bars: () => Bar[]) {}

  /** Typical bar spacing in seconds. */
  step() {
    const b = this.bars();
    const n = b.length;
    return n > 1 ? b[n - 1].time - b[n - 2].time : 60;
  }

  timeToLogical(t: number): number {
    const b = this.bars();
    const n = b.length;
    if (!n) return 0;
    const step = this.step();
    if (t <= b[0].time) return (t - b[0].time) / step;
    if (t >= b[n - 1].time) return n - 1 + (t - b[n - 1].time) / step;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (b[mid].time <= t) lo = mid;
      else hi = mid;
    }
    return lo + (t - b[lo].time) / (b[hi].time - b[lo].time);
  }

  logicalToTime(l: number): number {
    const b = this.bars();
    const n = b.length;
    if (!n) return 0;
    const step = this.step();
    if (l <= 0) return b[0].time + l * step;
    if (l >= n - 1) return b[n - 1].time + (l - (n - 1)) * step;
    const i = Math.floor(l);
    return b[i].time + (l - i) * (b[i + 1].time - b[i].time);
  }

  /** Time of the bar `k` steps after the last one (for projected plots). */
  future(k: number) {
    const b = this.bars();
    return (b[b.length - 1]?.time ?? 0) + k * this.step();
  }
}
