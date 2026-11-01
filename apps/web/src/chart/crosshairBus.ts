// Lets chart panes mirror each other's crosshair in multi-chart layouts.

type Listener = (from: number, time: number | null) => void;
const listeners = new Set<Listener>();

export const crosshairBus = {
  emit(from: number, time: number | null) {
    listeners.forEach((l) => l(from, time));
  },
  on(l: Listener) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

/** Index of the last bar whose time is <= t (bars sorted ascending). */
export function barIndexAtOrBefore(times: { time: number }[], t: number) {
  let lo = 0;
  let hi = times.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid].time <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}
