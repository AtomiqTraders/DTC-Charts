// Technical-analysis primitives. Every function takes and returns plain
// arrays aligned with the bars; NaN means "no value yet" (warm-up period).
// Formulas follow the common charting conventions (EMA seeded with SMA,
// Wilder smoothing for RSI/ATR/ADX, population standard deviation).

export type Num = number[];

const nans = (n: number): Num => new Array<number>(n).fill(NaN);
const firstValid = (src: Num) => src.findIndex((v) => !Number.isNaN(v));

export function sma(src: Num, len: number): Num {
  const out = nans(src.length);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (Number.isNaN(v)) {
      sum = 0;
      count = 0;
      continue;
    }
    sum += v;
    count++;
    if (count > len) sum -= src[i - len];
    if (count >= len) out[i] = sum / len;
  }
  return out;
}

/** Exponential average with smoothing `alpha`, seeded by the SMA of the first `len` values. */
function smoothed(src: Num, len: number, alpha: number): Num {
  const out = nans(src.length);
  const start = firstValid(src);
  if (start < 0 || src.length - start < len) return out;
  let acc = 0;
  for (let i = start; i < start + len; i++) acc += src[i];
  let prev = acc / len;
  out[start + len - 1] = prev;
  for (let i = start + len; i < src.length; i++) {
    const v = src[i];
    if (Number.isNaN(v)) continue;
    prev = alpha * v + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

export const ema = (src: Num, len: number) => smoothed(src, len, 2 / (len + 1));
/** Wilder's moving average (a.k.a. RMA / SMMA). */
export const rma = (src: Num, len: number) => smoothed(src, len, 1 / len);

export function wma(src: Num, len: number): Num {
  const out = nans(src.length);
  const denom = (len * (len + 1)) / 2;
  for (let i = len - 1; i < src.length; i++) {
    let acc = 0;
    let ok = true;
    for (let j = 0; j < len; j++) {
      const v = src[i - j];
      if (Number.isNaN(v)) {
        ok = false;
        break;
      }
      acc += v * (len - j);
    }
    if (ok) out[i] = acc / denom;
  }
  return out;
}

export function stdev(src: Num, len: number): Num {
  const mean = sma(src, len);
  const out = nans(src.length);
  for (let i = len - 1; i < src.length; i++) {
    if (Number.isNaN(mean[i])) continue;
    let acc = 0;
    for (let j = 0; j < len; j++) acc += (src[i - j] - mean[i]) ** 2;
    out[i] = Math.sqrt(acc / len);
  }
  return out;
}

export function highest(src: Num, len: number): Num {
  const out = nans(src.length);
  for (let i = len - 1; i < src.length; i++) {
    let m = -Infinity;
    for (let j = 0; j < len; j++) m = Math.max(m, src[i - j]);
    out[i] = m;
  }
  return out;
}

export function lowest(src: Num, len: number): Num {
  const out = nans(src.length);
  for (let i = len - 1; i < src.length; i++) {
    let m = Infinity;
    for (let j = 0; j < len; j++) m = Math.min(m, src[i - j]);
    out[i] = m;
  }
  return out;
}

export const zip = (a: Num, b: Num, f: (x: number, y: number) => number): Num => a.map((x, i) => f(x, b[i]));

export function trueRange(high: Num, low: Num, close: Num): Num {
  return high.map((h, i) => (i === 0 ? h - low[i] : Math.max(h - low[i], Math.abs(h - close[i - 1]), Math.abs(low[i] - close[i - 1]))));
}

export const atr = (high: Num, low: Num, close: Num, len: number) => rma(trueRange(high, low, close), len);

export function rsi(src: Num, len: number): Num {
  const gain = nans(src.length);
  const loss = nans(src.length);
  for (let i = 1; i < src.length; i++) {
    const d = src[i] - src[i - 1];
    gain[i] = Math.max(d, 0);
    loss[i] = Math.max(-d, 0);
  }
  const g = rma(gain, len);
  const l = rma(loss, len);
  return g.map((gv, i) => (Number.isNaN(gv) ? NaN : l[i] === 0 ? 100 : 100 - 100 / (1 + gv / l[i])));
}

export function macd(src: Num, fast: number, slow: number, signal: number) {
  const line = zip(ema(src, fast), ema(src, slow), (a, b) => a - b);
  const sig = ema(line, signal);
  return { line, signal: sig, hist: zip(line, sig, (a, b) => a - b) };
}

export function bollinger(src: Num, len: number, mult: number) {
  const basis = sma(src, len);
  const dev = stdev(src, len);
  return { basis, upper: zip(basis, dev, (b, d) => b + mult * d), lower: zip(basis, dev, (b, d) => b - mult * d) };
}

export function keltner(high: Num, low: Num, close: Num, len: number, mult: number, atrLen: number) {
  const basis = ema(close, len);
  const range = atr(high, low, close, atrLen);
  return { basis, upper: zip(basis, range, (b, r) => b + mult * r), lower: zip(basis, range, (b, r) => b - mult * r) };
}

export function stochastic(high: Num, low: Num, close: Num, kLen: number, kSmooth: number, dLen: number) {
  const hh = highest(high, kLen);
  const ll = lowest(low, kLen);
  const raw = close.map((c, i) => (hh[i] === ll[i] ? 50 : (100 * (c - ll[i])) / (hh[i] - ll[i])));
  const k = sma(raw, kSmooth);
  return { k, d: sma(k, dLen) };
}

export function adx(high: Num, low: Num, close: Num, len: number) {
  const n = high.length;
  const plusDM = nans(n);
  const minusDM = nans(n);
  for (let i = 1; i < n; i++) {
    const up = high[i] - high[i - 1];
    const down = low[i - 1] - low[i];
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
  }
  const tr = rma(trueRange(high, low, close).map((v, i) => (i === 0 ? NaN : v)), len);
  const plus = zip(rma(plusDM, len), tr, (a, t) => (100 * a) / t);
  const minus = zip(rma(minusDM, len), tr, (a, t) => (100 * a) / t);
  const dx = zip(plus, minus, (p, m) => (p + m === 0 ? 0 : (100 * Math.abs(p - m)) / (p + m)));
  return { adx: rma(dx, len), plus, minus };
}

export function obv(close: Num, volume: Num): Num {
  const out = nans(close.length);
  let acc = 0;
  for (let i = 0; i < close.length; i++) {
    if (i > 0) acc += close[i] > close[i - 1] ? volume[i] : close[i] < close[i - 1] ? -volume[i] : 0;
    out[i] = acc;
  }
  return out;
}

export function cci(high: Num, low: Num, close: Num, len: number): Num {
  const tp = close.map((c, i) => (high[i] + low[i] + c) / 3);
  const mean = sma(tp, len);
  return tp.map((v, i) => {
    if (Number.isNaN(mean[i])) return NaN;
    let dev = 0;
    for (let j = 0; j < len; j++) dev += Math.abs(tp[i - j] - mean[i]);
    dev /= len;
    return dev === 0 ? 0 : (v - mean[i]) / (0.015 * dev);
  });
}

/** VWAP anchored to each UTC day. */
export function vwap(time: Num, high: Num, low: Num, close: Num, volume: Num): Num {
  const out = nans(close.length);
  let pv = 0;
  let vol = 0;
  let day = -1;
  for (let i = 0; i < close.length; i++) {
    const d = Math.floor(time[i] / 86400);
    if (d !== day) {
      day = d;
      pv = 0;
      vol = 0;
    }
    pv += ((high[i] + low[i] + close[i]) / 3) * volume[i];
    vol += volume[i];
    out[i] = vol ? pv / vol : NaN;
  }
  return out;
}

export function supertrend(high: Num, low: Num, close: Num, len: number, mult: number) {
  const n = close.length;
  const range = atr(high, low, close, len);
  const up = nans(n);
  const down = nans(n);
  let upper = NaN;
  let lower = NaN;
  let trend = 1;
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(range[i])) continue;
    const mid = (high[i] + low[i]) / 2;
    const basicUpper = mid + mult * range[i];
    const basicLower = mid - mult * range[i];
    const prevClose = close[i - 1] ?? close[i];
    upper = Number.isNaN(upper) || basicUpper < upper || prevClose > upper ? basicUpper : upper;
    lower = Number.isNaN(lower) || basicLower > lower || prevClose < lower ? basicLower : lower;
    if (trend === 1 && close[i] < lower) trend = -1;
    else if (trend === -1 && close[i] > upper) trend = 1;
    if (trend === 1) up[i] = lower;
    else down[i] = upper;
  }
  return { up, down };
}

export function ichimoku(high: Num, low: Num, close: Num, conv: number, base: number, spanB: number, disp: number) {
  const mid = (len: number) => zip(highest(high, len), lowest(low, len), (h, l) => (h + l) / 2);
  const tenkan = mid(conv);
  const kijun = mid(base);
  const a = zip(tenkan, kijun, (t, k) => (t + k) / 2);
  const b = mid(spanB);
  // Spans are plotted `disp - 1` bars ahead; the lagging line `disp - 1` behind.
  const shift = disp - 1;
  const ahead = (src: Num) => [...nans(shift), ...src];
  const lagging = [...close.slice(shift), ...nans(shift)];
  return { tenkan, kijun, spanA: ahead(a), spanB: ahead(b), lagging };
}
