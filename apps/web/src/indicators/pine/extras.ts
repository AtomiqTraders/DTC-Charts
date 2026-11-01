// The rest of the Pine v6 library: maps, matrices, polylines, logs,
// request.*(), ticker.*(), enums in inputs, extra TA, and every remaining
// constant and built-in variable from the v6 reference.

import {
  anyNa, arg, arrOf, BUILTINS, colorOrNull, CONSTANTS, input, Interp, isColor, isNa, K, lenArg, nArg, need, num, nums, PArr, PBox, PEnum, PFill, PLabel,
  PMap, PMatrix, period, parseTf, PPoint, PPoly, PTable, prune, str, strFormat, toStr, truthy, VARIABLES, windowOf,
  type Args, type BarsIn, type Builtin, type CandleOut, type Val,
} from "./interp";
import { STRATEGY_CONSTANTS, STRATEGY_FNS, STRATEGY_VARS, StrategyEngine } from "./strategy";
import { PineError } from "./parser";

// =====================================================================
// Declarations
// =====================================================================

function declare(it: Interp, a: Args, kind: "indicator" | "strategy" | "library") {
  if (it.meta.seen) return;
  it.meta.seen = true;
  it.meta.kind = kind;
  it.meta.title = String(arg(a, 0, "title", "Script"));
  it.meta.shortTitle = kind === "library" ? "" : String(arg(a, 1, "shorttitle", ""));
  it.meta.overlay = truthy(arg(a, kind === "library" ? 1 : 2, "overlay", false));
  it.meta.format = String(arg(a, -1, "format", "inherit"));
  it.meta.precision = nArg(a, -1, "precision");
  const lim = (k: string) => Math.max(1, Math.min(500, nArg(a, -1, k, 50) || 50));
  it.limits = { lines: lim("max_lines_count"), labels: lim("max_labels_count"), boxes: lim("max_boxes_count"), polylines: Math.max(1, Math.min(100, nArg(a, -1, "max_polylines_count", 50) || 50)) };
  if (kind === "strategy") {
    it.strategy = new StrategyEngine(it);
    it.strategy.configure(a);
  }
}

// =====================================================================
// Maps
// =====================================================================

const mapOf = (a: Args) => {
  const v = arg(a, 0, "id");
  if (!(v instanceof PMap)) throw new Error(isNa(v) ? "map is na (not created yet)" : "expected a map");
  return v;
};
const MAX_MAP = 50_000;

const MAP_FNS: Record<string, Builtin> = {
  "map.new": () => new PMap(),
  "map.put": (_it, a) => {
    const m = mapOf(a);
    const k = arg(a, 1, "key");
    if (isNa(k)) throw new Error("map keys can't be na");
    const prev = m.m.has(k) ? m.m.get(k)! : NaN;
    m.m.set(k, arg(a, 2, "value"));
    if (m.m.size > MAX_MAP) throw new Error(`maps are limited to ${MAX_MAP} keys`);
    return prev;
  },
  "map.get": (_it, a) => {
    const m = mapOf(a);
    const k = arg(a, 1, "key");
    return m.m.has(k) ? m.m.get(k)! : NaN;
  },
  "map.contains": (_it, a) => mapOf(a).m.has(arg(a, 1, "key")),
  "map.remove": (_it, a) => {
    const m = mapOf(a);
    const k = arg(a, 1, "key");
    const prev = m.m.has(k) ? m.m.get(k)! : NaN;
    m.m.delete(k);
    return prev;
  },
  "map.size": (_it, a) => mapOf(a).m.size,
  "map.keys": (_it, a) => new PArr([...mapOf(a).m.keys()] as Val[]),
  "map.values": (_it, a) => new PArr([...mapOf(a).m.values()]),
  "map.clear": (_it, a) => (mapOf(a).m.clear(), NaN),
  "map.copy": (_it, a) => {
    const c = new PMap();
    c.m = new Map(mapOf(a).m);
    return c;
  },
  "map.put_all": (_it, a) => {
    const m = mapOf(a);
    const other = arg(a, 1, "id2");
    if (!(other instanceof PMap)) throw new Error("expected a map");
    for (const [k, v] of other.m) m.m.set(k, v);
    return NaN;
  },
};

// =====================================================================
// Matrices
// =====================================================================

const matOf = (a: Args, i = 0, name = "id") => {
  const v = arg(a, i, name);
  if (!(v instanceof PMatrix)) throw new Error(isNa(v) ? "matrix is na (not created yet)" : "expected a matrix");
  return v;
};
const MAX_MAT = 100_000;
const newMat = (rows: number, cols: number, fill: Val) => {
  rows = Math.max(0, Math.trunc(rows) || 0);
  cols = Math.max(0, Math.trunc(cols) || 0);
  if (rows * cols > MAX_MAT) throw new Error(`matrices are limited to ${MAX_MAT} elements`);
  return new PMatrix(rows, cols, new Array(rows * cols).fill(fill));
};
const fromRows = (rows: number[][]) => new PMatrix(rows.length, rows[0]?.length ?? 0, rows.flat());
const toRows = (m: PMatrix) => Array.from({ length: m.rows }, (_, r) => m.row(r).map(num));
const checkRC = (m: PMatrix, r: number, c: number) => {
  if (!(r >= 0 && r < m.rows && c >= 0 && c < m.cols)) throw new Error(`index (${r}, ${c}) is outside the ${m.rows}×${m.cols} matrix`);
};
const square = (m: PMatrix) => {
  if (m.rows !== m.cols) throw new Error("the matrix must be square");
};

function multiply(x: number[][], y: number[][]) {
  if ((x[0]?.length ?? 0) !== y.length) throw new Error("matrix sizes don't allow multiplication");
  return x.map((row) => y[0].map((_, c) => row.reduce((s, v, k) => s + v * y[k][c], 0)));
}
const identity = (n: number): number[][] => Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => (r === c ? 1 : 0)));
const transposeRows = (x: number[][]) => (x[0] ?? []).map((_, c) => x.map((r) => r[c]));

/** LU-based determinant. */
function det(x: number[][]) {
  const n = x.length;
  const a = x.map((r) => r.slice());
  let d = 1;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-14) return 0;
    if (p !== c) {
      [a[p], a[c]] = [a[c], a[p]];
      d = -d;
    }
    d *= a[c][c];
    for (let r = c + 1; r < n; r++) {
      const f = a[r][c] / a[c][c];
      for (let k = c; k < n; k++) a[r][k] -= f * a[c][k];
    }
  }
  return d;
}

/** Gauss-Jordan inverse, or null when singular. */
function inverse(x: number[][]): number[][] | null {
  const n = x.length;
  const a = x.map((r, i) => [...r, ...identity(n)[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-14) return null;
    [a[p], a[c]] = [a[c], a[p]];
    const pv = a[c][c];
    for (let k = 0; k < 2 * n; k++) a[c][k] /= pv;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = a[r][c];
      for (let k = 0; k < 2 * n; k++) a[r][k] -= f * a[c][k];
    }
  }
  return a.map((r) => r.slice(n));
}

function rank(x: number[][]) {
  const a = x.map((r) => r.slice());
  const rows = a.length;
  const cols = a[0]?.length ?? 0;
  let rk = 0;
  for (let c = 0; c < cols && rk < rows; c++) {
    let p = rk;
    for (let r = rk + 1; r < rows; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-10) continue;
    [a[p], a[rk]] = [a[rk], a[p]];
    for (let r = rk + 1; r < rows; r++) {
      const f = a[r][c] / a[rk][c];
      for (let k = c; k < cols; k++) a[r][k] -= f * a[rk][k];
    }
    rk++;
  }
  return rk;
}

/** Moore–Penrose pseudo-inverse via the normal equations (full rank) with a ridge fallback. */
function pinv(x: number[][]) {
  const t = transposeRows(x);
  const rows = x.length;
  const cols = x[0]?.length ?? 0;
  if (rows >= cols) {
    const inv = inverse(multiply(t, x)) ?? inverse(multiply(t, x).map((r, i) => r.map((v, j) => v + (i === j ? 1e-10 : 0))));
    return inv ? multiply(inv, t) : null;
  }
  const inv = inverse(multiply(x, t)) ?? inverse(multiply(x, t).map((r, i) => r.map((v, j) => v + (i === j ? 1e-10 : 0))));
  return inv ? multiply(t, inv) : null;
}

/** Eigen-decomposition. Symmetric matrices use Jacobi (exact vectors); others the shifted QR algorithm for real eigenvalues. */
function eigen(x: number[][]): { values: number[]; vectors: number[][] } {
  const n = x.length;
  const symmetric = x.every((r, i) => r.every((v, j) => Math.abs(v - x[j][i]) < 1e-12));
  if (symmetric) {
    const a = x.map((r) => r.slice());
    const v = identity(n);
    for (let sweep = 0; sweep < 100; sweep++) {
      let off = 0;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] ** 2;
      if (off < 1e-20) break;
      for (let p = 0; p < n; p++)
        for (let q = p + 1; q < n; q++) {
          if (Math.abs(a[p][q]) < 1e-300) continue;
          const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
          const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
          const c = 1 / Math.sqrt(t * t + 1);
          const s = t * c;
          for (let k = 0; k < n; k++) {
            const akp = a[k][p], akq = a[k][q];
            a[k][p] = c * akp - s * akq;
            a[k][q] = s * akp + c * akq;
          }
          for (let k = 0; k < n; k++) {
            const apk = a[p][k], aqk = a[q][k];
            a[p][k] = c * apk - s * aqk;
            a[q][k] = s * apk + c * aqk;
          }
          for (let k = 0; k < n; k++) {
            const vkp = v[k][p], vkq = v[k][q];
            v[k][p] = c * vkp - s * vkq;
            v[k][q] = s * vkp + c * vkq;
          }
        }
    }
    const order = a.map((r, i) => [r[i], i] as const).sort((p, q) => q[0] - p[0]);
    return { values: order.map((o) => o[0]), vectors: v.map((row) => order.map((o) => row[o[1]])) };
  }
  // QR iterations (Gram-Schmidt) with Wilkinson-style shift; real parts only.
  let a = x.map((r) => r.slice());
  for (let it = 0; it < 500; it++) {
    const mu = a[n - 1][n - 1];
    const shifted = a.map((r, i) => r.map((v, j) => v - (i === j ? mu : 0)));
    const { q, r } = qr(shifted);
    a = multiply(r, q).map((row, i) => row.map((v, j) => v + (i === j ? mu : 0)));
    let low = 0;
    for (let i = 1; i < n; i++) low += Math.abs(a[i][i - 1]);
    if (low < 1e-12) break;
  }
  const values = a.map((r, i) => r[i]).sort((p, q2) => q2 - p);
  // Eigenvectors by inverse iteration.
  const vectors = values.map((lam) => {
    const m = x.map((r, i) => r.map((v, j) => v - (i === j ? lam + 1e-10 : 0)));
    const inv = inverse(m);
    let b = Array.from({ length: n }, () => 1);
    if (inv)
      for (let k = 0; k < 50; k++) {
        b = inv.map((r) => r.reduce((s, v, j) => s + v * b[j], 0));
        const norm = Math.hypot(...b) || 1;
        b = b.map((v) => v / norm);
      }
    return b;
  });
  return { values, vectors: transposeRows(vectors) };
}

function qr(a: number[][]) {
  const n = a.length;
  const q = Array.from({ length: n }, () => new Array(n).fill(0));
  const r = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let j = 0; j < n; j++) {
    const v = a.map((row) => row[j]);
    for (let i = 0; i < j; i++) {
      r[i][j] = q.reduce((s, row, k) => s + row[i] * a[k][j], 0);
      for (let k = 0; k < n; k++) v[k] -= r[i][j] * q[k][i];
    }
    r[j][j] = Math.hypot(...v);
    for (let k = 0; k < n; k++) q[k][j] = r[j][j] ? v[k] / r[j][j] : 0;
  }
  return { q, r };
}

const statOf = (xs: number[], kind: "avg" | "max" | "min" | "median" | "mode") => {
  const v = xs.filter((x) => !Number.isNaN(x));
  if (!v.length) return NaN;
  if (kind === "avg") return v.reduce((s, x) => s + x, 0) / v.length;
  if (kind === "max") return Math.max(...v);
  if (kind === "min") return Math.min(...v);
  const s = v.slice().sort((p, q) => p - q);
  if (kind === "median") return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  return modeOf(s);
};
function modeOf(sorted: number[]) {
  let best = NaN, bestN = 0, cur = NaN, n = 0;
  for (const x of sorted) {
    n = x === cur ? n + 1 : 1;
    cur = x;
    if (n > bestN) [best, bestN] = [x, n];
  }
  return best;
}

const MATRIX_FNS: Record<string, Builtin> = {
  "matrix.new": (_it, a) => newMat(nArg(a, 0, "rows", 0), nArg(a, 1, "columns", 0), arg(a, 2, "initial_value", NaN)),
  "matrix.get": (_it, a) => {
    const m = matOf(a);
    const r = Math.trunc(nArg(a, 1, "row")), c = Math.trunc(nArg(a, 2, "column"));
    checkRC(m, r, c);
    return m.get(r, c);
  },
  "matrix.set": (_it, a) => {
    const m = matOf(a);
    const r = Math.trunc(nArg(a, 1, "row")), c = Math.trunc(nArg(a, 2, "column"));
    checkRC(m, r, c);
    m.set(r, c, arg(a, 3, "value"));
    return NaN;
  },
  "matrix.rows": (_it, a) => matOf(a).rows,
  "matrix.columns": (_it, a) => matOf(a).cols,
  "matrix.elements_count": (_it, a) => matOf(a).rows * matOf(a).cols,
  "matrix.row": (_it, a) => {
    const m = matOf(a);
    const r = Math.trunc(nArg(a, 1, "row"));
    checkRC(m, r, 0);
    return new PArr(m.row(r));
  },
  "matrix.col": (_it, a) => {
    const m = matOf(a);
    const c = Math.trunc(nArg(a, 1, "column"));
    checkRC(m, 0, c);
    return new PArr(m.col(c));
  },
  "matrix.add_row": (_it, a) => {
    const m = matOf(a);
    const at = Math.trunc(nArg(a, 1, "row", m.rows));
    const src = arg(a, 2, "array_id", null);
    const vals = src instanceof PArr ? src.a.slice() : new Array(m.cols || 0).fill(NaN);
    if (m.rows === 0 && m.cols === 0) m.cols = vals.length;
    if (vals.length !== m.cols) throw new Error(`the array has ${vals.length} elements but the matrix has ${m.cols} columns`);
    if (!(at >= 0 && at <= m.rows)) throw new Error("row index out of range");
    m.d.splice(at * m.cols, 0, ...vals);
    m.rows++;
    return NaN;
  },
  "matrix.add_col": (_it, a) => {
    const m = matOf(a);
    const at = Math.trunc(nArg(a, 1, "column", m.cols));
    const src = arg(a, 2, "array_id", null);
    const vals = src instanceof PArr ? src.a.slice() : new Array(m.rows || 0).fill(NaN);
    if (m.rows === 0 && m.cols === 0) m.rows = vals.length;
    if (vals.length !== m.rows) throw new Error(`the array has ${vals.length} elements but the matrix has ${m.rows} rows`);
    if (!(at >= 0 && at <= m.cols)) throw new Error("column index out of range");
    const rows = Array.from({ length: m.rows }, (_, r) => m.row(r));
    rows.forEach((row, r) => row.splice(at, 0, vals[r]));
    m.cols++;
    m.d = rows.flat();
    return NaN;
  },
  "matrix.remove_row": (_it, a) => {
    const m = matOf(a);
    const r = Math.trunc(nArg(a, 1, "row", m.rows - 1));
    checkRC(m, r, 0);
    const out = m.d.splice(r * m.cols, m.cols);
    m.rows--;
    return new PArr(out);
  },
  "matrix.remove_col": (_it, a) => {
    const m = matOf(a);
    const c = Math.trunc(nArg(a, 1, "column", m.cols - 1));
    checkRC(m, 0, c);
    const out = m.col(c);
    m.d = Array.from({ length: m.rows }, (_, r) => m.row(r).filter((_, k) => k !== c)).flat();
    m.cols--;
    return new PArr(out);
  },
  "matrix.swap_rows": (_it, a) => {
    const m = matOf(a);
    const r1 = Math.trunc(nArg(a, 1, "row1")), r2 = Math.trunc(nArg(a, 2, "row2"));
    checkRC(m, r1, 0);
    checkRC(m, r2, 0);
    const x = m.row(r1), y = m.row(r2);
    m.d.splice(r1 * m.cols, m.cols, ...y);
    m.d.splice(r2 * m.cols, m.cols, ...x);
    return NaN;
  },
  "matrix.swap_columns": (_it, a) => {
    const m = matOf(a);
    const c1 = Math.trunc(nArg(a, 1, "column1")), c2 = Math.trunc(nArg(a, 2, "column2"));
    checkRC(m, 0, c1);
    checkRC(m, 0, c2);
    for (let r = 0; r < m.rows; r++) {
      const t = m.get(r, c1);
      m.set(r, c1, m.get(r, c2));
      m.set(r, c2, t);
    }
    return NaN;
  },
  "matrix.fill": (_it, a) => {
    const m = matOf(a);
    const v = arg(a, 1, "value");
    const r0 = Math.trunc(nArg(a, 2, "from_row", 0)), r1 = Math.trunc(nArg(a, 3, "to_row", m.rows));
    const c0 = Math.trunc(nArg(a, 4, "from_column", 0)), c1 = Math.trunc(nArg(a, 5, "to_column", m.cols));
    for (let r = Math.max(0, r0); r < Math.min(m.rows, r1); r++) for (let c = Math.max(0, c0); c < Math.min(m.cols, c1); c++) m.set(r, c, v);
    return NaN;
  },
  "matrix.copy": (_it, a) => {
    const m = matOf(a);
    return new PMatrix(m.rows, m.cols, m.d.slice());
  },
  "matrix.submatrix": (_it, a) => {
    const m = matOf(a);
    const r0 = Math.trunc(nArg(a, 1, "from_row", 0)), r1 = Math.trunc(nArg(a, 2, "to_row", m.rows));
    const c0 = Math.trunc(nArg(a, 3, "from_column", 0)), c1 = Math.trunc(nArg(a, 4, "to_column", m.cols));
    if (!(r0 >= 0 && r1 <= m.rows && r0 < r1 && c0 >= 0 && c1 <= m.cols && c0 < c1)) throw new Error("submatrix range is out of bounds");
    const rows = [];
    for (let r = r0; r < r1; r++) rows.push(m.row(r).slice(c0, c1));
    return new PMatrix(r1 - r0, c1 - c0, rows.flat());
  },
  "matrix.reshape": (_it, a) => {
    const m = matOf(a);
    const r = Math.trunc(nArg(a, 1, "rows")), c = Math.trunc(nArg(a, 2, "columns"));
    if (r * c !== m.rows * m.cols) throw new Error(`can't reshape ${m.rows}×${m.cols} into ${r}×${c}`);
    m.rows = r;
    m.cols = c;
    return NaN;
  },
  "matrix.reverse": (_it, a) => {
    const m = matOf(a);
    m.d.reverse();
    return NaN;
  },
  "matrix.transpose": (_it, a) => {
    const m = matOf(a);
    const out = new PMatrix(m.cols, m.rows, new Array(m.rows * m.cols));
    for (let r = 0; r < m.rows; r++) for (let c = 0; c < m.cols; c++) out.set(c, r, m.get(r, c));
    return out;
  },
  "matrix.concat": (_it, a) => {
    const m1 = matOf(a), m2 = matOf(a, 1, "id2");
    if (m1.cols !== m2.cols && m1.rows) throw new Error("matrices must have the same number of columns");
    if (!m1.rows) m1.cols = m2.cols;
    m1.d.push(...m2.d);
    m1.rows += m2.rows;
    return m1;
  },
  "matrix.sum": (_it, a) => {
    const m = matOf(a);
    const o = arg(a, 1, "id2");
    if (o instanceof PMatrix) {
      if (o.rows !== m.rows || o.cols !== m.cols) throw new Error("matrices must be the same size");
      return new PMatrix(m.rows, m.cols, m.d.map((v, i) => num(v) + num(o.d[i])));
    }
    return new PMatrix(m.rows, m.cols, m.d.map((v) => num(v) + num(o)));
  },
  "matrix.diff": (_it, a) => {
    const m = matOf(a);
    const o = arg(a, 1, "id2");
    if (o instanceof PMatrix) {
      if (o.rows !== m.rows || o.cols !== m.cols) throw new Error("matrices must be the same size");
      return new PMatrix(m.rows, m.cols, m.d.map((v, i) => num(v) - num(o.d[i])));
    }
    return new PMatrix(m.rows, m.cols, m.d.map((v) => num(v) - num(o)));
  },
  "matrix.mult": (_it, a) => {
    const m = matOf(a);
    const o = arg(a, 1, "id2");
    if (o instanceof PMatrix) return fromRows(multiply(toRows(m), toRows(o)));
    if (o instanceof PArr) {
      if (o.a.length !== m.cols) throw new Error("array size must equal the number of columns");
      return new PArr(toRows(m).map((row) => row.reduce((s, v, k) => s + v * num(o.a[k]), 0)));
    }
    return new PMatrix(m.rows, m.cols, m.d.map((v) => num(v) * num(o)));
  },
  "matrix.pow": (_it, a) => {
    const m = matOf(a);
    square(m);
    const p = Math.trunc(nArg(a, 1, "power"));
    if (p < 0) throw new Error("power must be 0 or more");
    let out = identity(m.rows);
    let base = toRows(m);
    for (let e = p; e > 0; e >>= 1) {
      if (e & 1) out = multiply(out, base);
      base = multiply(base, base);
    }
    return fromRows(out);
  },
  "matrix.det": (_it, a) => {
    const m = matOf(a);
    square(m);
    return det(toRows(m));
  },
  "matrix.inv": (_it, a) => {
    const m = matOf(a);
    square(m);
    const r = inverse(toRows(m));
    return r ? fromRows(r) : newMat(m.rows, m.cols, NaN);
  },
  "matrix.pinv": (_it, a) => {
    const m = matOf(a);
    const r = pinv(toRows(m));
    return r ? fromRows(r) : newMat(m.cols, m.rows, NaN);
  },
  "matrix.rank": (_it, a) => rank(toRows(matOf(a))),
  "matrix.trace": (_it, a) => {
    const m = matOf(a);
    square(m);
    let s = 0;
    for (let i = 0; i < m.rows; i++) s += num(m.get(i, i));
    return s;
  },
  "matrix.eigenvalues": (_it, a) => {
    const m = matOf(a);
    square(m);
    return new PArr(eigen(toRows(m)).values);
  },
  "matrix.eigenvectors": (_it, a) => {
    const m = matOf(a);
    square(m);
    return fromRows(eigen(toRows(m)).vectors);
  },
  "matrix.kron": (_it, a) => {
    const x = matOf(a), y = matOf(a, 1, "id2");
    const out = new PMatrix(x.rows * y.rows, x.cols * y.cols, new Array(x.rows * y.rows * x.cols * y.cols));
    for (let r1 = 0; r1 < x.rows; r1++)
      for (let c1 = 0; c1 < x.cols; c1++)
        for (let r2 = 0; r2 < y.rows; r2++) for (let c2 = 0; c2 < y.cols; c2++) out.set(r1 * y.rows + r2, c1 * y.cols + c2, num(x.get(r1, c1)) * num(y.get(r2, c2)));
    return out;
  },
  "matrix.avg": (_it, a) => statOf(matOf(a).d.map(num), "avg"),
  "matrix.max": (_it, a) => statOf(matOf(a).d.map(num), "max"),
  "matrix.min": (_it, a) => statOf(matOf(a).d.map(num), "min"),
  "matrix.median": (_it, a) => statOf(matOf(a).d.map(num), "median"),
  "matrix.mode": (_it, a) => statOf(matOf(a).d.map(num), "mode"),
  "matrix.sort": (_it, a) => {
    const m = matOf(a);
    const c = Math.trunc(nArg(a, 1, "column", 0));
    const desc = arg(a, 2, "order", "ascending") === "descending";
    const rows = Array.from({ length: m.rows }, (_, r) => m.row(r));
    rows.sort((p, q) => (desc ? -1 : 1) * cmpVals(p[c], q[c]));
    m.d = rows.flat();
    return NaN;
  },
  "matrix.is_square": (_it, a) => matOf(a).rows === matOf(a).cols,
  "matrix.is_zero": (_it, a) => matOf(a).d.every((v) => num(v) === 0),
  "matrix.is_binary": (_it, a) => matOf(a).d.every((v) => num(v) === 0 || num(v) === 1),
  "matrix.is_identity": (_it, a) => {
    const m = matOf(a);
    return m.rows === m.cols && m.d.every((v, i) => num(v) === (Math.floor(i / m.cols) === i % m.cols ? 1 : 0));
  },
  "matrix.is_diagonal": (_it, a) => {
    const m = matOf(a);
    return m.rows === m.cols && m.d.every((v, i) => Math.floor(i / m.cols) === i % m.cols || num(v) === 0);
  },
  "matrix.is_antidiagonal": (_it, a) => {
    const m = matOf(a);
    return m.rows === m.cols && m.d.every((v, i) => Math.floor(i / m.cols) + (i % m.cols) === m.cols - 1 || num(v) === 0);
  },
  "matrix.is_symmetric": (_it, a) => {
    const m = matOf(a);
    if (m.rows !== m.cols) return false;
    for (let r = 0; r < m.rows; r++) for (let c = 0; c < r; c++) if (num(m.get(r, c)) !== num(m.get(c, r))) return false;
    return true;
  },
  "matrix.is_antisymmetric": (_it, a) => {
    const m = matOf(a);
    if (m.rows !== m.cols) return false;
    for (let r = 0; r < m.rows; r++) for (let c = 0; c <= r; c++) if (num(m.get(r, c)) !== -num(m.get(c, r))) return false;
    return true;
  },
  "matrix.is_triangular": (_it, a) => {
    const m = matOf(a);
    if (m.rows !== m.cols) return false;
    let upper = true, lower = true;
    for (let r = 0; r < m.rows; r++)
      for (let c = 0; c < m.cols; c++) {
        if (r > c && num(m.get(r, c)) !== 0) upper = false;
        if (r < c && num(m.get(r, c)) !== 0) lower = false;
      }
    return upper || lower;
  },
  "matrix.is_stochastic": (_it, a) => {
    const m = matOf(a);
    return m.d.every((v) => num(v) >= 0) && toRows(m).every((row) => Math.abs(row.reduce((s, v) => s + v, 0) - 1) < 1e-9);
  },
};

function cmpVals(p: Val, q: Val) {
  if (typeof p === "string" && typeof q === "string") return p < q ? -1 : p > q ? 1 : 0;
  const x = num(p), y = num(q);
  if (Number.isNaN(x)) return 1;
  if (Number.isNaN(y)) return -1;
  return x - y;
}

// =====================================================================
// Polylines
// =====================================================================

const POLY_FNS: Record<string, Builtin> = {
  "polyline.new": (it, a) => {
    const pts = arg(a, 0, "points");
    if (!(pts instanceof PArr)) throw new Error("polyline.new needs an array of chart.point");
    const points = pts.a.filter((p): p is PPoint => p instanceof PPoint);
    if (points.length > 10_000) throw new Error("polylines are limited to 10,000 points");
    const p = new PPoly(
      points.map((q) => new PPoint(q.index, q.time, q.price)),
      truthy(arg(a, 1, "curved", false)),
      truthy(arg(a, 2, "closed", false)),
      str(arg(a, 3, "xloc", "bar_index")),
      colorOrNull(arg(a, 4, "line_color", "#2962ff")),
      colorOrNull(arg(a, 5, "fill_color", null)),
      str(arg(a, 6, "line_style", "solid")),
      nArg(a, 7, "line_width", 1) || 1,
    );
    it.polylines.push(p);
    prune(it.polylines, it.limits.polylines);
    return p;
  },
  "polyline.delete": (_it, a) => {
    const p = need(arg(a, 0, "id"), PPoly, "polyline");
    if (p) p.deleted = true;
    return NaN;
  },
};

// =====================================================================
// Logs & alerts
// =====================================================================

function logFn(level: "info" | "warning" | "error"): Builtin {
  return (it, a) => {
    const fmt = arg(a, 0, "message", "");
    const msg = a.pos.length > 1 ? strFormat(String(fmt), a.pos.slice(1)) : toStr(fmt);
    it.logs.push({ i: it.i, time: it.series("time", it.i), level, msg });
    if (it.logs.length > 6000) it.logs.splice(0, 2000);
    return NaN;
  };
}

// =====================================================================
// request.*: other symbols and timeframes
// =====================================================================

/** "BINANCE:BTCUSDT" / "BTCUSDT" / syminfo.tickerid → whether it's the chart's own symbol. */
function sameSymbol(it: Interp, sym: string) {
  if (!sym) return true;
  const base = sym.split("#")[0];
  const own = it.req.symbol;
  const ownId = String(it.constant("syminfo.tickerid"));
  return base === own || base === ownId || base === `BINANCE:${own}` || base.replace(/^BINANCE:/, "") === own;
}

const tfSecondsOf = (tf: string, chartTf: string) => {
  const t = parseTf(tf, chartTf);
  const per = { s: 1, m: 60, D: 86_400, W: 604_800, M: 2_592_000 }[t.unit];
  return per * t.n;
};

/** Heikin Ashi bars from regular bars. */
function heikinAshi(b: BarsIn): BarsIn {
  const n = b.close.length;
  const o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    c[i] = (b.open[i] + b.high[i] + b.low[i] + b.close[i]) / 4;
    o[i] = i ? (o[i - 1] + c[i - 1]) / 2 : (b.open[i] + b.close[i]) / 2;
    h[i] = Math.max(b.high[i], o[i], c[i]);
    l[i] = Math.min(b.low[i], o[i], c[i]);
  }
  return { time: b.time, open: o, high: h, low: l, close: c, volume: b.volume };
}

/** Builds higher-timeframe bars from the chart's own bars (exact and always current). */
function resample(b: BarsIn, tf: string, chartTf: string): BarsIn {
  const t = parseTf(tf, chartTf);
  const out = { time: [] as number[], open: [] as number[], high: [] as number[], low: [] as number[], close: [] as number[], volume: [] as number[] };
  let cur = NaN;
  for (let i = 0; i < b.close.length; i++) {
    const start = period(b.time[i] * 1000, t, "UTC")[0] / 1000;
    if (start !== cur) {
      cur = start;
      out.time.push(start);
      out.open.push(b.open[i]);
      out.high.push(b.high[i]);
      out.low.push(b.low[i]);
      out.close.push(b.close[i]);
      out.volume.push(b.volume[i]);
    } else {
      const k = out.time.length - 1;
      out.high[k] = Math.max(out.high[k], b.high[i]);
      out.low[k] = Math.min(out.low[k], b.low[i]);
      out.close[k] = b.close[i];
      out.volume[k] += b.volume[i];
    }
  }
  return out;
}

const chartSec = (it: Interp) => tfSecondsOf(it.req.tf, it.req.tf);

/**
 * Finds (or runs) the secondary evaluation for a symbol/timeframe context.
 * Returns null while the runner still has to fetch its bars.
 */
function context(it: Interp, symRaw: string, tfRaw: string): { sub: Interp; times: ArrayLike<number>; tfSec: number } | null {
  const [sym, mod = ""] = symRaw.split("#");
  const same = sameSymbol(it, sym);
  const tf = tfRaw || it.req.tf;
  const ctxKey = `${same ? "" : sym}|${tf}|${mod}`;
  const hit = it.secCache.get(ctxKey);
  if (hit) return hit;
  const subSec = tfSecondsOf(tf, it.req.tf);
  const cSec = chartSec(it);
  let bars: BarsIn | undefined;
  if (same && subSec >= cSec && subSec % cSec === 0) bars = subSec === cSec ? it.bars : resample(it.bars, tf, it.req.tf);
  else {
    const key = `${same ? it.req.symbol : sym}|${tf}|`;
    bars = it.req.extra?.[key];
    if (!bars) {
      it.needs.add(key);
      return null;
    }
  }
  if (mod === "ha") bars = heikinAshi(bars);
  else if (mod) it.warn(`${mod} bars aren't available; request.security() used standard bars`);
  if (it.depth >= 2) throw new PineError("request.security() calls are nested too deeply", 0);
  const sub = new Interp({ ...it.req, bars, symbol: same ? it.req.symbol : sym.replace(/^BINANCE:/, ""), tf }, bars, it.depth + 1);
  sub.secRecords = new Map();
  try {
    sub.run();
  } catch (e) {
    it.warn(`request.security(${sym || "chart"}, ${tf}) failed: ${(e as Error).message}`);
  }
  for (const n of sub.needs) it.needs.add(n);
  const entry = { sub, times: bars.time, tfSec: subSec };
  it.secCache.set(ctxKey, entry);
  return entry;
}

/** Index of the secondary bar whose value is visible on chart bar i. */
function mapIndex(it: Interp, ctx: { times: ArrayLike<number>; tfSec: number }, i: number, lookahead: boolean) {
  const t = it.bars.time[i];
  const closeT = t + chartSec(it);
  const times = ctx.times;
  // binary search: last j with times[j] <= x
  const lastAtOrBefore = (x: number) => {
    let lo = 0, hi = times.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= x) (ans = mid), (lo = mid + 1);
      else hi = mid - 1;
    }
    return ans;
  };
  if (lookahead || i === it.n - 1) return lastAtOrBefore(t);
  // Without lookahead, a bar's value appears once that bar has closed.
  return lastAtOrBefore(closeT - ctx.tfSec);
}

function security(it: Interp, a: Args, lower: boolean): Val {
  const symRaw = str(arg(a, 0, "symbol", ""));
  const tfRaw = str(arg(a, 1, "timeframe", ""));
  const expr = arg(a, 2, "expression");
  const siteKey = K(it, a);
  const [sym, mod = ""] = symRaw.split("#");
  const same = sameSymbol(it, sym);
  const tf = tfRaw || it.req.tf;
  // Inside a secondary run the argument already is the value in that context: record it.
  if (it.secRecords) {
    let rec = it.secRecords.get(siteKey);
    if (!rec) it.secRecords.set(siteKey, (rec = []));
    rec[it.i] = expr;
    return lower ? new PArr([expr]) : expr;
  }
  // Same symbol, same timeframe: nothing to look up.
  if (same && !mod && tfSecondsOf(tf, it.req.tf) === chartSec(it)) return lower ? new PArr([expr]) : expr;
  const ctx = context(it, symRaw, tfRaw);
  if (!ctx) return lower ? new PArr([]) : naLike(expr);
  const rec = ctx.sub.secRecords?.get(siteKey);
  if (!rec) return lower ? new PArr([]) : naLike(expr);
  if (lower) {
    const t0 = it.bars.time[it.i];
    const t1 = t0 + chartSec(it);
    const out: Val[] = [];
    for (let j = 0; j < ctx.times.length; j++) if (ctx.times[j] >= t0 && ctx.times[j] < t1 && rec[j] !== undefined) out.push(rec[j]);
    return new PArr(out);
  }
  const lookahead = str(arg(a, 4, "lookahead", "lookahead_off")) === "lookahead_on";
  const gaps = str(arg(a, 3, "gaps", "gaps_off")) === "gaps_on";
  const j = mapIndex(it, ctx, it.i, lookahead);
  if (j < 0) return naLike(expr);
  if (gaps) {
    const prevJ = it.i ? mapIndex(it, ctx, it.i - 1, lookahead) : -1;
    if (prevJ === j) return naLike(expr);
  }
  return rec[j] ?? naLike(expr);
}

const naLike = (v: Val): Val => (Array.isArray(v) ? v.map(() => NaN) : NaN);

function currencyRate(it: Interp, a: Args): Val {
  const norm = (c: string) => (c === "USDT" || c === "USDC" || c === "BUSD" || c === "FDUSD" ? "USD" : c);
  const from = norm(str(arg(a, 0, "from")).toUpperCase());
  const to = norm(str(arg(a, 1, "to")).toUpperCase());
  if (!from || !to || from === to) return 1;
  const key = `FX:${from}${to}|1d|`;
  const bars = it.req.extra?.[key];
  if (!bars) {
    it.needs.add(key);
    return NaN;
  }
  const t = it.bars.time[it.i];
  let ans = NaN;
  for (let j = 0; j < bars.time.length && bars.time[j] <= t; j++) ans = bars.close[j];
  return ans;
}

const noData = (name: string, why = "this data isn't available from DTC Charts' market data"): Builtin => (it, a) => {
  it.warn(`${name}(): ${why}; it returns na`);
  return naLike(arg(a, 2, "expression", NaN));
};

const REQUEST_FNS: Record<string, Builtin> = {
  "request.security": (it, a) => security(it, a, false),
  "request.security_lower_tf": (it, a) => security(it, a, true),
  "request.currency_rate": currencyRate,
  "request.financial": noData("request.financial", "company financials aren't in the data feed"),
  "request.economic": noData("request.economic", "economic series aren't in the data feed"),
  "request.earnings": noData("request.earnings", "earnings data isn't in the data feed"),
  "request.dividends": noData("request.dividends", "dividend data isn't in the data feed"),
  "request.splits": noData("request.splits", "split data isn't in the data feed"),
  "request.quandl": noData("request.quandl", "Nasdaq Data Link isn't connected"),
  "request.seed": noData("request.seed", "Pine Seeds repositories aren't connected"),
  "request.footprint": (it) => (it.warn("request.footprint(): footprint data needs tick volume, which the data feed doesn't provide; it returns na"), NaN),
  "ticker.new": (_it, a) => `${str(arg(a, 0, "prefix"))}:${str(arg(a, 1, "ticker"))}`,
  "ticker.modify": (_it, a) => str(arg(a, 0, "tickerid")),
  "ticker.standard": (_it, a) => str(arg(a, 0, "symbol")).split("#")[0],
  "ticker.inherit": (_it, a) => str(arg(a, 1, "symbol")),
  "ticker.heikinashi": (_it, a) => `${str(arg(a, 0, "symbol")).split("#")[0]}#ha`,
  "ticker.renko": (_it, a) => `${str(arg(a, 0, "symbol")).split("#")[0]}#renko`,
  "ticker.linebreak": (_it, a) => `${str(arg(a, 0, "symbol")).split("#")[0]}#linebreak`,
  "ticker.kagi": (_it, a) => `${str(arg(a, 0, "symbol")).split("#")[0]}#kagi`,
  "ticker.pointfigure": (_it, a) => `${str(arg(a, 0, "symbol")).split("#")[0]}#pnf`,
  "syminfo.prefix": (_it, a) => {
    const s = str(arg(a, 0, "symbol"));
    return s.includes(":") ? s.slice(0, s.indexOf(":")) : "";
  },
  "syminfo.ticker": (_it, a) => {
    const s = str(arg(a, 0, "symbol")).split("#")[0];
    return s.includes(":") ? s.slice(s.indexOf(":") + 1) : s;
  },
};
// footprint / volume_row accessors (no footprint data → na)
for (const f of ["buy_volume", "sell_volume", "total_volume", "delta", "poc", "vah", "val", "rows", "get_row_by_price"]) REQUEST_FNS[`footprint.${f}`] = () => NaN;
for (const f of ["buy_volume", "sell_volume", "total_volume", "delta", "up_price", "down_price", "has_buy_imbalance", "has_sell_imbalance"]) REQUEST_FNS[`volume_row.${f}`] = () => NaN;

// =====================================================================
// Inputs: enum and text area
// =====================================================================

function inputEnum(it: Interp, a: Args): Val {
  const def = arg(a, 0, "defval");
  if (!(def instanceof PEnum)) throw new Error("input.enum needs an enum field as its default (e.g. Signal.buy)");
  const en = def.e;
  let key = it.inputKeys.get(a.node.id);
  if (!key) {
    key = `in${it.inputs.length}`;
    it.inputKeys.set(a.node.id, key);
    const opts = arg(a, -1, "options", null);
    const members = Array.isArray(opts) ? opts.filter((o): o is PEnum => o instanceof PEnum) : en.order;
    it.inputs.push({ key, title: str(arg(a, 1, "title", key)), type: "enum", def: def.title, options: members.map((m) => m.title) });
  }
  const o = it.req.inputs[key];
  const picked = typeof o === "string" ? en.order.find((m) => m.title === o) : undefined;
  return picked ?? def;
}

// =====================================================================
// Outputs: candles, bars, arrows
// =====================================================================

function plotOhlc(it: Interp, a: Args, kind: "candle" | "bar"): Val {
  const key = `${kind}${a.node.id}`;
  let c = it.candles.get(key);
  if (!c) {
    const mk = () => new Float64Array(it.n).fill(NaN);
    c = { key, title: str(arg(a, 4, "title", kind === "candle" ? "Candles" : "Bars")), kind, open: mk(), high: mk(), low: mk(), close: mk(), colors: new Array(it.n).fill(null), wickColors: null, borderColors: null } as CandleOut;
    it.candles.set(key, c);
  }
  c.open[it.i] = nArg(a, 0, "open");
  c.high[it.i] = nArg(a, 1, "high");
  c.low[it.i] = nArg(a, 2, "low");
  c.close[it.i] = nArg(a, 3, "close");
  c.colors[it.i] = colorOrNull(arg(a, 5, "color", null));
  if (kind === "candle") {
    const wick = arg(a, 6, "wickcolor", null);
    const border = arg(a, 9, "bordercolor", null);
    if (isColor(wick)) (c.wickColors ??= new Array(it.n).fill(null))[it.i] = wick;
    if (isColor(border)) (c.borderColors ??= new Array(it.n).fill(null))[it.i] = border;
  }
  return NaN;
}

const OUTPUT_FNS: Record<string, Builtin> = {
  plotcandle: (it, a) => plotOhlc(it, a, "candle"),
  plotbar: (it, a) => plotOhlc(it, a, "bar"),
  plotarrow: (it, a) => {
    const v = nArg(a, 0, "series");
    if (Number.isNaN(v) || v === 0) return NaN;
    const up = v > 0;
    const col = arg(a, up ? 2 : 3, up ? "colorup" : "colordown", up ? "#4caf50" : "#ff5252");
    it.shapes.push({ i: it.i, shape: up ? "arrowup" : "arrowdown", location: up ? "belowbar" : "abovebar", color: isColor(col) ? col : up ? "#4caf50" : "#ff5252", text: "" });
    return NaN;
  },
  alert: (it, a) => {
    if (it.i >= it.n - 2) it.alerts.push({ i: it.i, msg: str(arg(a, 0, "message", "")), freq: str(arg(a, 1, "freq", "once_per_bar")) });
    return NaN;
  },
  indicator: (it, a) => (declare(it, a, "indicator"), NaN),
  strategy: (it, a) => (declare(it, a, "strategy"), NaN),
  library: (it, a) => (declare(it, a, "library"), NaN),
  "input.enum": inputEnum,
  "input.text_area": (it, a) => input(it, a, "text_area"),
  "log.info": logFn("info"),
  "log.warning": logFn("warning"),
  "log.error": logFn("error"),
  polyline: (_it, a) => arg(a, 0, "x"),
  linefill: (_it, a) => arg(a, 0, "x"),
  "linefill.get_line1": (_it, a) => need(arg(a, 0, "id"), PFill, "linefill")?.l1 ?? NaN,
  "linefill.get_line2": (_it, a) => need(arg(a, 0, "id"), PFill, "linefill")?.l2 ?? NaN,
  "math.acos": (_it, a) => Math.acos(nArg(a, 0, "angle")),
  "math.asin": (_it, a) => Math.asin(nArg(a, 0, "angle")),
};

// =====================================================================
// More drawing setters
// =====================================================================

const SET_FNS: Record<string, Builtin> = {
  "box.set_xloc": (_it, a) => {
    const b = need(arg(a, 0, "id"), PBox, "box");
    if (b) [b.left, b.right, b.xloc] = [nArg(a, 1, "left"), nArg(a, 2, "right"), str(arg(a, 3, "xloc", "bar_index"))];
    return NaN;
  },
  "box.set_top_left_point": (_it, a) => {
    const b = need(arg(a, 0, "id"), PBox, "box");
    const p = arg(a, 1, "point");
    if (b && p instanceof PPoint) [b.left, b.top] = [b.xloc === "bar_time" ? p.time : p.index, p.price];
    return NaN;
  },
  "box.set_bottom_right_point": (_it, a) => {
    const b = need(arg(a, 0, "id"), PBox, "box");
    const p = arg(a, 1, "point");
    if (b && p instanceof PPoint) [b.right, b.bottom] = [b.xloc === "bar_time" ? p.time : p.index, p.price];
    return NaN;
  },
  "label.set_tooltip": (_it, a) => {
    const l = need(arg(a, 0, "id"), PLabel, "label");
    if (l) l.tooltip = str(arg(a, 1, "tooltip"));
    return NaN;
  },
  "table.set_border_width": (_it, a) => {
    const t = need(arg(a, 0, "table_id"), PTable, "table");
    if (t) t.borderWidth = nArg(a, 1, "border_width", 0) || 0;
    return NaN;
  },
  "table.set_frame_width": (_it, a) => {
    const t = need(arg(a, 0, "table_id"), PTable, "table");
    if (t) t.frameWidth = nArg(a, 1, "frame_width", 0) || 0;
    return NaN;
  },
  "table.merge_cells": (_it, a) => {
    const t = need(arg(a, 0, "table_id"), PTable, "table");
    if (!t) return NaN;
    const [c0, r0, c1, r1] = [nArg(a, 1, "start_column"), nArg(a, 2, "start_row"), nArg(a, 3, "end_column"), nArg(a, 4, "end_row")].map(Math.trunc);
    (t as PTable & { merges?: number[][] }).merges ??= [];
    (t as PTable & { merges?: number[][] }).merges!.push([c0, r0, c1, r1]);
    return NaN;
  },
};
// Font family / formatting / wrap setters: accepted (styling the renderer doesn't vary).
for (const ns of ["box", "label"]) for (const f of ["text_font_family", "text_formatting"]) SET_FNS[`${ns}.set_${f}`] = () => NaN;
SET_FNS["box.set_text_wrap"] = () => NaN;
for (const [cell, field] of [["text_valign", "valign"], ["width", "width"], ["height", "height"], ["tooltip", "tooltip"], ["text_font_family", ""], ["text_formatting", ""]] as const) {
  SET_FNS[`table.cell_set_${cell}`] = (_it, a) => {
    const t = need(arg(a, 0, "table_id"), PTable, "table");
    if (!t || !field) return NaN;
    const key = `${Math.trunc(nArg(a, 1, "column"))},${Math.trunc(nArg(a, 2, "row"))}`;
    const c = t.cells.get(key) ?? { text: "", bg: null, color: "#000000", size: "normal", halign: "center" };
    (c as Record<string, unknown>)[field] = field === "width" || field === "height" ? nArg(a, 3, cell) : str(arg(a, 3, cell));
    t.cells.set(key, c);
    return NaN;
  };
}

// =====================================================================
// Arrays, TA
// =====================================================================

function percentileLinear(xs: number[], p: number) {
  const s = xs.filter((x) => !Number.isNaN(x)).sort((x, y) => x - y);
  if (!s.length) return NaN;
  const rank = (p / 100) * (s.length - 1);
  const lo = Math.floor(rank), hi = Math.ceil(rank);
  return s[lo] + (s[hi] - s[lo]) * (rank - lo);
}
function percentileNearest(xs: number[], p: number) {
  const s = xs.filter((x) => !Number.isNaN(x)).sort((x, y) => x - y);
  if (!s.length) return NaN;
  const idx = Math.max(0, Math.ceil((p / 100) * s.length) - 1);
  return s[Math.min(idx, s.length - 1)];
}
function binarySearch(arr: number[], v: number, mode: "exact" | "left" | "right") {
  let lo = 0, hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] === v) {
      if (mode === "exact") return mid;
      return mid;
    }
    if (arr[mid] < v) lo = mid + 1;
    else hi = mid - 1;
  }
  if (mode === "exact") return -1;
  return mode === "left" ? lo : hi;
}

const EXTRA_TA: Record<string, Builtin> = {
  "array.binary_search": (_it, a) => binarySearch(arrOf(a).a.map(num), nArg(a, 1, "val"), "exact"),
  "array.binary_search_leftmost": (_it, a) => {
    const xs = arrOf(a).a.map(num);
    const v = nArg(a, 1, "val");
    const i = xs.findIndex((x) => x >= v);
    return i < 0 ? xs.length - 1 : xs[i] === v ? i : i - 1;
  },
  "array.binary_search_rightmost": (_it, a) => {
    const xs = arrOf(a).a.map(num);
    const v = nArg(a, 1, "val");
    let i = -1;
    xs.forEach((x, k) => x <= v && (i = k));
    return i >= 0 && xs[i] === v ? i : i + 1;
  },
  "array.covariance": (_it, a) => {
    const x = arrOf(a).a.map(num);
    const yv = arg(a, 1, "id2");
    if (!(yv instanceof PArr)) throw new Error("expected an array");
    const y = yv.a.map(num);
    const n = Math.min(x.length, y.length);
    if (!n) return NaN;
    const mx = x.slice(0, n).reduce((s, v) => s + v, 0) / n;
    const my = y.slice(0, n).reduce((s, v) => s + v, 0) / n;
    const biased = arg(a, 2, "biased", true) !== false;
    let s = 0;
    for (let i = 0; i < n; i++) s += (x[i] - mx) * (y[i] - my);
    return s / (biased ? n : Math.max(1, n - 1));
  },
  "array.mode": (_it, a) => modeOf(nums(arrOf(a)).sort((x, y) => x - y)),
  "array.percentile_linear_interpolation": (_it, a) => percentileLinear(arrOf(a).a.map(num), nArg(a, 1, "percentage")),
  "array.percentile_nearest_rank": (_it, a) => percentileNearest(arrOf(a).a.map(num), nArg(a, 1, "percentage")),
  "array.standardize": (_it, a) => {
    const x = arrOf(a).a.map(num);
    const v = x.filter((y) => !Number.isNaN(y));
    const m = v.reduce((s, y) => s + y, 0) / (v.length || 1);
    const sd = Math.sqrt(v.reduce((s, y) => s + (y - m) ** 2, 0) / (v.length || 1));
    return new PArr(x.map((y) => (sd ? (y - m) / sd : 0)));
  },
  "ta.cog": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    if (!w || anyNa(w)) return NaN;
    let num_ = 0, den = 0;
    const len = w.length;
    for (let i = 0; i < len; i++) {
      const x = w[len - 1 - i];
      num_ += x * (i + 1);
      den += x;
    }
    return den ? -num_ / den : NaN;
  },
  "ta.kcw": (it, a) => {
    const len = lenArg(a, 1);
    const mult = nArg(a, 2, "mult");
    const useTr = arg(a, 3, "useTrueRange", true) !== false;
    const kc = BUILTINS["ta.kc"](it, { ...a, pos: [arg(a, 0, "series"), len, mult, useTr], named: {} }) as Val[];
    const [mid, up, lo] = kc.map(num);
    return mid ? (up - lo) / mid : NaN;
  },
  "ta.mode": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    return !w ? NaN : modeOf(w.filter((x) => !Number.isNaN(x)).sort((x, y) => x - y));
  },
  "ta.rci": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    if (!w || anyNa(w)) return NaN;
    const n = w.length;
    // Rank of time (newest = 1) vs rank of price (highest = 1).
    const order = w.map((v, i) => ({ v, t: n - i })).sort((p, q) => q.v - p.v);
    const priceRank = new Map<number, number>();
    let k = 0;
    while (k < order.length) {
      let j = k;
      while (j + 1 < order.length && order[j + 1].v === order[k].v) j++;
      const r = (k + j) / 2 + 1;
      for (let m = k; m <= j; m++) priceRank.set(order[m].t, r);
      k = j + 1;
    }
    let d2 = 0;
    for (let t = 1; t <= n; t++) d2 += (t - (priceRank.get(t) ?? t)) ** 2;
    return (1 - (6 * d2) / (n * (n * n - 1))) * 100;
  },
  "ta.pivot_point_levels": (it, a) => {
    const type = str(arg(a, 0, "type", "Traditional"));
    const anchor = truthy(arg(a, 1, "anchor"));
    const k = K(it, a);
    const st = it.step(k, () => ({ h: NaN, l: NaN, c: NaN, o: NaN, levels: [] as number[] }), (s) => {
      const H = it.series("high", it.i), L = it.series("low", it.i), C = it.series("close", it.i), O = it.series("open", it.i);
      if (anchor && !Number.isNaN(s.h)) s.levels = pivotLevels(type, s.h, s.l, s.c, s.o);
      if (anchor || Number.isNaN(s.h)) [s.h, s.l, s.o] = [H, L, O];
      else [s.h, s.l] = [Math.max(s.h, H), Math.min(s.l, L)];
      s.c = C;
      return s.levels;
    });
    return new PArr(st.length ? st : new Array(11).fill(NaN));
  },
};

function pivotLevels(type: string, h: number, l: number, c: number, o: number): number[] {
  const r = h - l;
  let p = (h + l + c) / 3;
  switch (type) {
    case "Fibonacci":
      return [p, p + 0.382 * r, p - 0.382 * r, p + 0.618 * r, p - 0.618 * r, p + r, p - r, NaN, NaN, NaN, NaN];
    case "Woodie":
      p = (h + l + 2 * o) / 4;
      return [p, 2 * p - l, 2 * p - h, p + r, p - r, h + 2 * (p - l), l - 2 * (h - p), NaN, NaN, NaN, NaN];
    case "Classic":
      return [p, 2 * p - l, 2 * p - h, p + r, p - r, p + 2 * r, p - 2 * r, p + 3 * r, p - 3 * r, NaN, NaN];
    case "DM": {
      const x = c < o ? h + 2 * l + c : c > o ? 2 * h + l + c : h + l + 2 * c;
      return [x / 4, x / 2 - l, x / 2 - h, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN];
    }
    case "Camarilla":
      return [p, c + (r * 1.1) / 12, c - (r * 1.1) / 12, c + (r * 1.1) / 6, c - (r * 1.1) / 6, c + (r * 1.1) / 4, c - (r * 1.1) / 4, c + (r * 1.1) / 2, c - (r * 1.1) / 2, (h / l) * c, c - ((h / l) * c - c)];
    default: // Traditional
      return [p, 2 * p - l, 2 * p - h, p + r, p - r, 2 * p + (h - 2 * l), 2 * p - (2 * h - l), 3 * p + (h - 3 * l), 3 * p - (3 * h - l), 4 * p + (h - 4 * l), 4 * p - (4 * h - l)];
  }
}

// =====================================================================
// Constants & variables
// =====================================================================

const CURRENCIES = "AED ARS AUD BDT BHD BRL BTC CAD CHF CLP CNY COP CZK DKK EGP ETH EUR GBP HKD HUF IDR ILS INR ISK JPY KES KRW KWD LKR MAD MXN MYR NGN NOK NONE NZD PEN PHP PKR PLN QAR RON RSD RUB SAR SEK SGD THB TND TRY TWD USD USDT VES VND ZAR".split(" ");

const EXTRA_CONSTANTS: Record<string, Val> = {
  ...STRATEGY_CONSTANTS,
  "math.rphi": 0.6180339887498949,
  "alert.freq_all": "all",
  "alert.freq_once_per_bar": "once_per_bar",
  "alert.freq_once_per_bar_close": "once_per_bar_close",
  "backadjustment.inherit": "inherit",
  "backadjustment.on": "on",
  "backadjustment.off": "off",
  "settlement_as_close.inherit": "inherit",
  "settlement_as_close.on": "on",
  "settlement_as_close.off": "off",
  "display.pine_screener": "pine_screener",
  "dividends.gross": "gross",
  "dividends.net": "net",
  "earnings.actual": "actual",
  "earnings.estimate": "estimate",
  "earnings.standardized": "standardized",
  "splits.denominator": "denominator",
  "splits.numerator": "numerator",
  "plot.linestyle_solid": "solid",
  "plot.linestyle_dashed": "dashed",
  "plot.linestyle_dotted": "dotted",
  "plot.style_steplinebr": "step",
  "runtime.calculation.mode.chart": "chart",
  "runtime.calculation.mode.alert": "alert",
  "text.format_none": "none",
  "text.format_bold": "bold",
  "text.format_italic": "italic",
};
for (const c of CURRENCIES) EXTRA_CONSTANTS[`currency.${c}`] = c;

const liveObjs = <T extends { deleted: boolean }>(xs: T[]) => new PArr(xs.filter((x) => !x.deleted) as unknown as Val[]);
const dayOf = (it: Interp, i: number) => Math.floor(it.series("time", i) / 86_400_000);

const EXTRA_VARS: Record<string, (it: Interp) => Val> = {
  ...STRATEGY_VARS,
  ask: () => NaN,
  bid: () => NaN,
  timenow: (it) => it.req.now ?? Date.now(),
  last_bar_time: (it) => it.series("time", it.n - 1),
  "line.all": (it) => liveObjs(it.lines),
  "label.all": (it) => liveObjs(it.labels),
  "box.all": (it) => liveObjs(it.boxes),
  "linefill.all": (it) => liveObjs(it.linefills),
  "table.all": (it) => liveObjs(it.tables),
  "polyline.all": (it) => liveObjs(it.polylines),
  "chart.is_kagi": () => false,
  "chart.is_linebreak": () => false,
  "chart.is_pnf": () => false,
  "chart.is_range": () => false,
  "chart.is_renko": () => false,
  "runtime.calculation.mode": () => "chart",
  "session.isfirstbar": (it) => it.i === 0 || dayOf(it, it.i) !== dayOf(it, it.i - 1),
  "session.isfirstbar_regular": (it) => it.i === 0 || dayOf(it, it.i) !== dayOf(it, it.i - 1),
  "session.islastbar": (it) => it.i === it.n - 1 ? false : dayOf(it, it.i) !== dayOf(it, it.i + 1),
  "session.islastbar_regular": (it) => it.i === it.n - 1 ? false : dayOf(it, it.i) !== dayOf(it, it.i + 1),
  "timeframe.isdwm": (it) => /[dwM]$/.test(it.req.tf),
  "timeframe.isminutes": (it) => /m$/.test(it.req.tf) || /h$/.test(it.req.tf),
  "timeframe.isseconds": (it) => /s$/i.test(it.req.tf),
  "timeframe.isticks": () => false,
  "syminfo.main_tickerid": (it) => it.constant("syminfo.tickerid"),
  "syminfo.root": (it) => String(it.constant("syminfo.ticker")).replace(/\d!?$/, ""),
  "syminfo.mincontract": () => 1e-8,
  "syminfo.minmove": () => 1,
  "syminfo.pricescale": (it) => Math.round(1 / (num(it.constant("syminfo.mintick")) || 0.01)),
  "syminfo.current_contract": (it) => it.constant("syminfo.tickerid"),
  "syminfo.expiration_date": () => NaN,
  "syminfo.country": () => "",
  "syminfo.industry": () => "",
  "syminfo.sector": () => "",
  "syminfo.isin": () => "",
  "syminfo.employees": () => NaN,
  "syminfo.shareholders": () => NaN,
  "syminfo.shares_outstanding_float": () => NaN,
  "syminfo.shares_outstanding_total": () => NaN,
  "dividends.future_amount": () => NaN,
  "dividends.future_ex_date": () => NaN,
  "dividends.future_pay_date": () => NaN,
  "earnings.future_eps": () => NaN,
  "earnings.future_period_end_time": () => NaN,
  "earnings.future_revenue": () => NaN,
  "earnings.future_time": () => NaN,
  // Williams / volume indices (cumulative, stateful)
  "ta.iii": (it) => {
    const h = it.series("high", it.i), l = it.series("low", it.i), c = it.series("close", it.i), v = it.series("volume", it.i);
    return h !== l && v ? (2 * c - h - l) / ((h - l) * v) : NaN;
  },
  "ta.wvad": (it) => {
    const h = it.series("high", it.i), l = it.series("low", it.i), c = it.series("close", it.i), o = it.series("open", it.i);
    return h !== l ? ((c - o) / (h - l)) * it.series("volume", it.i) : 0;
  },
};
for (const k of ["recommendations_buy", "recommendations_buy_strong", "recommendations_date", "recommendations_hold", "recommendations_sell", "recommendations_sell_strong", "recommendations_total", "target_price_average", "target_price_date", "target_price_estimates", "target_price_high", "target_price_low", "target_price_median"])
  EXTRA_VARS[`syminfo.${k}`] = () => NaN;

// Stateful cumulative indicators keyed per reference site.
const cumVar = (fn: (it: Interp, prev: number) => number): ((it: Interp, e: { id: number }) => Val) => (it, e) =>
  it.step(it.key(e), () => ({ v: NaN }), (s) => (s.v = fn(it, s.v)));
const EXTRA_STATEFUL: Record<string, (it: Interp, e: { id: number; k: "id"; name: string; line: number }) => Val> = {
  "ta.nvi": cumVar((it, prev) => {
    const c = it.series("close", it.i), p = it.series("close", it.i - 1), v = it.series("volume", it.i), pv = it.series("volume", it.i - 1);
    const base = Number.isNaN(prev) ? 1 : prev;
    return Number.isNaN(p) || !p ? base : v < pv ? base + ((c - p) / p) * base : base;
  }),
  "ta.pvi": cumVar((it, prev) => {
    const c = it.series("close", it.i), p = it.series("close", it.i - 1), v = it.series("volume", it.i), pv = it.series("volume", it.i - 1);
    const base = Number.isNaN(prev) ? 1 : prev;
    return Number.isNaN(p) || !p ? base : v > pv ? base + ((c - p) / p) * base : base;
  }),
  "ta.wad": cumVar((it, prev) => {
    const c = it.series("close", it.i), p = it.series("close", it.i - 1), h = it.series("high", it.i), l = it.series("low", it.i);
    const base = Number.isNaN(prev) ? 0 : prev;
    if (Number.isNaN(p)) return base;
    const trh = Math.max(h, p), trl = Math.min(l, p);
    return base + (c > p ? c - trl : c < p ? c - trh : 0);
  }),
};

// =====================================================================
// Install
// =====================================================================

export function installExtras() {
  Object.assign(BUILTINS, MAP_FNS, MATRIX_FNS, POLY_FNS, REQUEST_FNS, OUTPUT_FNS, SET_FNS, EXTRA_TA, STRATEGY_FNS);
  Object.assign(CONSTANTS, EXTRA_CONSTANTS);
  Object.assign(CONSTANTS, EXTRA_VARS);
  Object.assign(VARIABLES, EXTRA_STATEFUL);
  // Pine's own spelling of the chart timeframe: "1", "60", "D", "W", "M".
  CONSTANTS["timeframe.period"] = (it: Interp) => pineTf(it.req.tf);
  CONSTANTS["timeframe.main_period"] = (it: Interp) => pineTf(it.req.tf);
  CONSTANTS["timeframe.isminutes"] = (it: Interp) => /^\d+[mh]$/.test(it.req.tf);
}

/** App timeframe ("15m", "4h", "1d", "1w", "1M") → Pine's ("15", "240", "D", "W", "M"). */
export function pineTf(tf: string): string {
  const m = /^(\d+)([mhdwM])$/.exec(tf);
  if (!m) return tf;
  const n = +m[1];
  switch (m[2]) {
    case "m": return String(n);
    case "h": return String(n * 60);
    case "d": return n === 1 ? "D" : `${n}D`;
    case "w": return n === 1 ? "W" : `${n}W`;
    default: return n === 1 ? "M" : `${n}M`;
  }
}

