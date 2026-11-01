// Bar-by-bar evaluator for Pine Script indicators. User code never touches
// JavaScript: it is parsed into an AST and interpreted here, so scripts can't
// reach the network, the DOM, or anything outside the bars they are given.

import { baseType, parse, PineError, type Expr, type Stmt } from "./parser";
import type { StrategyEngine, StrategyReport } from "./strategy";
import { installExtras } from "./extras";

/** syminfo.* for both Binance pairs ("BTCUSDT") and market symbols ("FX:EURUSD", "INDEX:SPX", "COMEX:XAUUSD"). */
function symInfo(symbol: string) {
  const c = symbol.indexOf(":");
  if (c < 0) {
    const m = /(USDT|USDC|FDUSD|BUSD|BTC|ETH)$/.exec(symbol);
    return { prefix: "BINANCE", ticker: symbol, type: "crypto", currency: m?.[1] ?? "USDT", base: m ? symbol.slice(0, -m[1].length) : symbol, mintick: 0.01 };
  }
  const prefix = symbol.slice(0, c);
  const ticker = symbol.slice(c + 1);
  if (prefix === "FX") return { prefix, ticker, type: "forex", currency: ticker.slice(3), base: ticker.slice(0, 3), mintick: /JPY|HUF|KRW|INR|THB/.test(ticker.slice(3)) ? 0.001 : 0.00001 };
  const type = prefix === "INDEX" ? "index" : prefix === "STOCK" ? "stock" : prefix === "ETF" ? "fund" : prefix === "FUT" || /^(COMEX|NYMEX|CBOT|CME|ICE)$/.test(prefix) ? (/^(ES1|NQ1|YM1|RTY1|6E1|BTC1)$/.test(ticker) ? "futures" : "commodity") : "stock";
  return { prefix, ticker, type, currency: "USD", base: ticker, mintick: 0.01 };
}


export interface BarsIn {
  time: ArrayLike<number>;
  open: ArrayLike<number>;
  high: ArrayLike<number>;
  low: ArrayLike<number>;
  close: ArrayLike<number>;
  volume: ArrayLike<number>;
}

export type InputVal = number | string | boolean;

export interface RunRequest {
  source: string;
  bars: BarsIn;
  inputs: Record<string, InputVal>;
  symbol: string;
  tf: string;
  /** Sources of imported libraries, by import path ("user/Name/1"). */
  libs?: Record<string, string>;
  /** Bars of other symbols/timeframes for request.*(), keyed "symbol|tf|mod". */
  extra?: Record<string, BarsIn>;
  /** Wall-clock time of the run (timenow). */
  now?: number;
}

export interface ScriptInputDef {
  key: string;
  title: string;
  type: "int" | "float" | "bool" | "string" | "source" | "color" | "enum" | "text_area";
  def: InputVal;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
}

export type PlotStyle = "line" | "step" | "histogram" | "columns" | "circles" | "area";

export interface PlotOut {
  key: string;
  title: string;
  style: PlotStyle;
  linewidth: number;
  color: string;
  values: Float64Array;
  /** display=display.none: not drawn or listed, but still usable by fill(). */
  hidden?: boolean;
  /** Per-bar colours when the script colours the plot dynamically. */
  colors: (string | null)[] | null;
  offset: number;
}

/** plotcandle() / plotbar(): OHLC drawn by the script itself. */
export interface CandleOut {
  key: string;
  title: string;
  kind: "candle" | "bar";
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  colors: (string | null)[];
  wickColors: (string | null)[] | null;
  borderColors: (string | null)[] | null;
}

export interface ScriptResult {
  title: string;
  shortTitle: string;
  overlay: boolean;
  kind: "indicator" | "strategy" | "library";
  inputs: ScriptInputDef[];
  plots: PlotOut[];
  hlines: { key: string; price: number; title: string; color: string; style: "solid" | "dashed" | "dotted"; width: number }[];
  fills: { a: string; b: string; colors: (string | null)[]; color: string }[];
  shapes: { i: number; location: string; shape: string; color: string; text: string; textcolor?: string; size?: string }[];
  candles: CandleOut[];
  bg: (string | null)[] | null;
  barColors: (string | null)[] | null;
  objects: ScriptObjects;
  warnings: string[];
  logs: LogEntry[];
  needs: string[];
  strategy: StrategyReport | null;
  /** alert() calls on the last two bars (the forming one and the one that just closed). */
  alerts: { i: number; msg: string; freq: string }[];
  /** alertcondition()s and whether they're true on the last / just-closed bar. */
  alertConds: { title: string; message: string; last: boolean; closed: boolean }[];
}

/** Drawing objects alive after the last bar. x is a bar index or a time in ms (xloc). */
export interface ScriptObjects {
  lines: { x1: number; y1: number; x2: number; y2: number; xloc: string; extend: string; color: string | null; style: string; width: number }[];
  labels: { x: number; y: number; text: string; xloc: string; yloc: string; color: string | null; style: string; textcolor: string | null; size: string; align: string; tooltip?: string }[];
  boxes: {
    left: number; top: number; right: number; bottom: number; xloc: string; extend: string; borderColor: string | null; borderWidth: number; borderStyle: string;
    bgcolor: string | null; text: string; textColor: string | null; textSize: string; halign: string; valign: string;
  }[];
  linefills: { a: ScriptObjects["lines"][number]; b: ScriptObjects["lines"][number]; color: string | null }[];
  tables: {
    position: string; cols: number; rows: number; bgcolor: string | null; frameColor: string | null; frameWidth: number; borderColor: string | null; borderWidth: number;
    cells: { col: number; row: number; text: string; bg: string | null; color: string | null; size: string; halign: string; valign?: string; width?: number; height?: number; tooltip?: string }[];
    /** [startCol, startRow, endCol, endRow] from table.merge_cells */
    merges?: number[][];
  }[];
  polylines: {
    points: { x: number; y: number }[]; xloc: string; curved: boolean; closed: boolean;
    lineColor: string | null; fillColor: string | null; style: string; width: number;
  }[];
}

// ---------------- colours ----------------

const NAMED: Record<string, string> = {
  aqua: "#22d3ee", black: "#111318", blue: "#3b82f6", fuchsia: "#e040fb", gray: "#8a8f9c", green: "#22c55e",
  lime: "#84ff3a", maroon: "#9f1239", navy: "#1e3a8a", olive: "#84823b", orange: "#fb923c", purple: "#a855f7",
  red: "#ef4444", silver: "#c0c4cc", teal: "#14b8a6", white: "#ffffff", yellow: "#facc15",
};

export function rgba(c: string): [number, number, number, number] {
  const h = c.slice(1);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
}
const hex2 = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");
export const toHex = (r: number, g: number, b: number, a: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}${hex2(a * 255)}`;
export const isColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v);

// ---------------- runtime values ----------------

export type Val = number | boolean | string | null | Val[] | { plot: string } | { hline: string } | PObj;

export const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : NaN);
export const isNa = (v: unknown) => v === null || v === undefined || (typeof v === "number" && Number.isNaN(v));
export const truthy = (v: unknown) => (typeof v === "boolean" ? v : typeof v === "number" ? !Number.isNaN(v) && v !== 0 : !!v);

export class Box {
  v: Val = NaN;
  inited = false;
  hist: Val[] | null = null;
}

export class BreakSignal {}
export class ContinueSignal {}

export const SERIES = new Set(["open", "high", "low", "close", "volume", "time", "hl2", "hlc3", "ohlc4", "hlcc4", "bar_index"]);
const MAX_OPS = 60_000_000;
const MAX_LOOP = 500_000;

export interface Args {
  pos: Val[];
  named: Record<string, Val>;
  node: Extract<Expr, { k: "call" }>;
}

export type Builtin = (it: Interp, a: Args) => Val;

type FnDef = Extract<Stmt, { k: "fn" }> & { lib?: string };

export interface TypeDef {
  name: string;
  fields: { name: string; type: string; def?: Expr }[];
  lib?: string;
}

export interface EnumDef {
  name: string;
  members: Map<string, PEnum>;
  order: PEnum[];
}

const astCache = new Map<string, Stmt[]>();
function parseCached(src: string) {
  let ast = astCache.get(src);
  if (!ast) {
    ast = parse(src);
    if (astCache.size > 40) astCache.clear();
    astCache.set(src, ast);
  }
  return ast;
}

/** Names that the code reads with history (`x[1]`); only those need per-bar storage. */
const indexedCache = new WeakMap<Stmt[], Set<string>>();
function indexedNames(prog: Stmt[]): Set<string> {
  let out = indexedCache.get(prog);
  if (out) return out;
  const found = new Set<string>();
  const walk = (v: unknown): void => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x);
      return;
    }
    const o = v as { k?: string; obj?: { k: string; name?: string } };
    if (o.k === "index" && o.obj?.k === "id" && o.obj.name) found.add(o.obj.name);
    for (const x of Object.values(o)) if (x && typeof x === "object") walk(x);
  };
  walk(prog);
  indexedCache.set(prog, (out = found));
  return out;
}

export interface LogEntry {
  i: number;
  time: number;
  level: "info" | "warning" | "error";
  msg: string;
}

export class Interp {
  i = 0;
  n: number;
  ops = 0;
  scopes: Map<string, Box>[] = [new Map()];
  /** User functions by (library-qualified) name; several entries are overloads. */
  fns = new Map<string, FnDef[]>();
  /** User methods by method name. */
  methods = new Map<string, FnDef[]>();
  types = new Map<string, TypeDef>();
  enums = new Map<string, EnumDef>();
  /** Alias of the library whose code is running (for its internal name lookups). */
  lib: string | undefined;
  state = new Map<string, { bar: number; s: unknown; before: unknown }>();
  path: number[] = [];
  meta = { title: "Script", shortTitle: "", overlay: false, seen: false, kind: "indicator" as "indicator" | "strategy" | "library", format: "inherit", precision: NaN };
  inputs: ScriptInputDef[] = [];
  inputKeys = new Map<number, string>();
  plots = new Map<string, PlotOut>();
  hlines = new Map<string, ScriptResult["hlines"][number]>();
  fills = new Map<string, ScriptResult["fills"][number]>();
  shapes: ScriptResult["shapes"] = [];
  candles = new Map<string, CandleOut>();
  bg: (string | null)[] | null = null;
  barColors: (string | null)[] | null = null;
  lines: PLine[] = [];
  labels: PLabel[] = [];
  boxes: PBox[] = [];
  linefills: PFill[] = [];
  tables: PTable[] = [];
  polylines: PPoly[] = [];
  limits = { lines: 50, labels: 50, boxes: 50, polylines: 50 };
  warnings = new Set<string>();
  logs: LogEntry[] = [];
  alerts: { i: number; msg: string; freq: string }[] = [];
  alertConds = new Map<string, { title: string; message: string; last: boolean; closed: boolean }>();
  /** Other symbols/timeframes the script asked for that the runner must fetch: "symbol|tf|mod". */
  needs = new Set<string>();
  /** request.security values recorded by a secondary run, per call site, per bar of that run. */
  secRecords: Map<string, Val[]> | null = null;
  secCache = new Map<string, { sub: Interp; times: ArrayLike<number>; tfSec: number }>();
  strategy: StrategyEngine | null = null;
  private indexed = new Set<string>();

  constructor(
    public req: RunRequest,
    public bars: BarsIn,
    public depth = 0,
  ) {
    this.n = bars.close.length;
  }

  // ---------- helpers ----------

  get globals() {
    return this.scopes[0];
  }

  key(node: { id: number }, suffix = "") {
    return `${this.path.join("/")}:${node.id}${suffix}`;
  }

  /**
   * Per-call-site state that advances once per bar. If the same call runs
   * twice on one bar (e.g. inside a loop), it recomputes from the state as
   * it was before this bar instead of advancing twice.
   */
  step<S, R>(key: string, init: () => S, fn: (s: S) => R): R {
    let e = this.state.get(key);
    if (!e) this.state.set(key, (e = { bar: -1, s: init(), before: null }));
    if (e.bar === this.i) e.s = fastClone(e.before);
    else {
      e.before = fastClone(e.s);
      e.bar = this.i;
    }
    return fn(e.s as S);
  }

  series(name: string, i: number): number {
    if (i < 0 || i >= this.n) return NaN;
    const b = this.bars;
    switch (name) {
      case "open": return b.open[i];
      case "high": return b.high[i];
      case "low": return b.low[i];
      case "close": return b.close[i];
      case "volume": return b.volume[i];
      case "time": return b.time[i] * 1000;
      case "hl2": return (b.high[i] + b.low[i]) / 2;
      case "hlc3": return (b.high[i] + b.low[i] + b.close[i]) / 3;
      case "ohlc4": return (b.open[i] + b.high[i] + b.low[i] + b.close[i]) / 4;
      case "hlcc4": return (b.high[i] + b.low[i] + 2 * b.close[i]) / 4;
      case "bar_index": return i;
    }
    return NaN;
  }

  lookup(name: string): Box | undefined {
    for (let s = this.scopes.length - 1; s >= 0; s--) {
      const b = this.scopes[s].get(name);
      if (b) return b;
    }
    return undefined;
  }

  warn(msg: string) {
    this.warnings.add(msg);
  }

  /** A built-in constant or variable by name (e.g. "syminfo.mintick"). */
  constant(name: string): Val {
    const c = CONSTANTS[name];
    if (c !== undefined) return typeof c === "function" ? c(this) : c;
    const v = VARIABLES[name];
    return v ? v(this, { k: "id", name, line: 0, id: -1 }) : NaN;
  }

  /** History array that survives across bars for a local variable at one call site. */
  private localHist(key: string): Val[] {
    let r = this.state.get(key);
    if (!r) this.state.set(key, (r = { bar: -1, s: [] as Val[], before: null }));
    return r.s as Val[];
  }

  private qualify(name: string, lib = this.lib) {
    return lib ? `${lib}.${name}` : name;
  }

  findFns(name: string): FnDef[] | undefined {
    return (this.lib && this.fns.get(`${this.lib}.${name}`)) || this.fns.get(name);
  }

  resolveType(name: string, lib = this.lib): TypeDef | undefined {
    return (lib && this.types.get(`${lib}.${name}`)) || this.types.get(name);
  }

  resolveEnum(name: string, lib = this.lib): EnumDef | undefined {
    return (lib && this.enums.get(`${lib}.${name}`)) || this.enums.get(name);
  }

  // ---------- declarations ----------

  /** Registers functions, methods, types, enums and imported libraries before the first bar. */
  private declare(prog: Stmt[], lib: string | undefined, depth = 0) {
    for (const n of indexedNames(prog)) this.indexed.add(n);
    for (const s of prog) {
      switch (s.k) {
        case "fn": {
          const def: FnDef = { ...s, lib };
          const q = this.qualify(s.name, lib);
          this.fns.set(q, [...(this.fns.get(q) ?? []), def]);
          if (s.method) this.methods.set(s.name, [...(this.methods.get(s.name) ?? []), def]);
          break;
        }
        case "type":
          this.types.set(this.qualify(s.name, lib), { name: s.name, fields: s.fields, lib });
          break;
        case "enum": {
          const def: EnumDef = { name: s.name, members: new Map(), order: [] };
          for (const m of s.members) {
            const v = new PEnum(def, m.name, m.title ?? m.name);
            def.members.set(m.name, v);
            def.order.push(v);
          }
          this.enums.set(this.qualify(s.name, lib), def);
          break;
        }
        case "import": {
          if (depth > 4) throw new PineError("Libraries import each other too deeply", s.line);
          const src = this.req.libs?.[s.path];
          if (src === undefined)
            throw new PineError(`Library '${s.path}' wasn't found. Save it as a script that starts with library("${s.path.split("/")[1] ?? ""}"), then import it by that name.`, s.line);
          let libProg: Stmt[];
          try {
            libProg = parseCached(src);
          } catch (e) {
            throw new PineError(`In library '${s.path}': ${(e as Error).message}`, s.line);
          }
          this.declare(libProg, this.qualify(s.alias, lib), depth + 1);
          break;
        }
      }
    }
  }

  // ---------- execution ----------

  run(): ScriptResult {
    const prog = parseCached(this.req.source);
    this.declare(prog, undefined);
    for (this.i = 0; this.i < this.n; this.i++) {
      this.strategy?.beforeBar(this.i);
      this.execBlock(prog, false);
      for (const box of this.globals.values()) if (box.hist) box.hist[this.i] = box.v;
      this.strategy?.afterBar(this.i);
    }
    this.strategy?.finish();
    return {
      title: this.meta.title,
      shortTitle: this.meta.shortTitle || this.meta.title,
      overlay: this.meta.overlay,
      kind: this.meta.kind,
      inputs: this.inputs,
      plots: [...this.plots.values()],
      hlines: [...this.hlines.values()],
      fills: [...this.fills.values()],
      shapes: this.shapes,
      candles: [...this.candles.values()],
      bg: this.bg,
      barColors: this.barColors,
      objects: this.serializeObjects(),
      warnings: [...this.warnings],
      logs: this.logs.slice(-2000),
      needs: [...this.needs],
      strategy: this.strategy?.report() ?? null,
      alerts: this.alerts,
      alertConds: [...this.alertConds.values()],
    };
  }

  serializeObjects(): ScriptObjects {
    const line = (l: PLine) => ({ x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2, xloc: l.xloc, extend: l.extend, color: l.color, style: l.style, width: l.width });
    return {
      lines: this.lines.filter((l) => !l.deleted).map(line),
      labels: this.labels
        .filter((l) => !l.deleted)
        .map((l) => ({ x: l.x, y: l.y, text: l.text, xloc: l.xloc, yloc: l.yloc, color: l.color, style: l.style, textcolor: l.textcolor, size: l.size, align: l.align, tooltip: l.tooltip })),
      boxes: this.boxes
        .filter((b) => !b.deleted)
        .map((b) => ({
          left: b.left, top: b.top, right: b.right, bottom: b.bottom, xloc: b.xloc, extend: b.extend, borderColor: b.borderColor, borderWidth: b.borderWidth,
          borderStyle: b.borderStyle, bgcolor: b.bgcolor, text: b.text, textColor: b.textColor, textSize: b.textSize, halign: b.halign, valign: b.valign,
        })),
      linefills: this.linefills.filter((f) => !f.deleted && !f.l1.deleted && !f.l2.deleted).map((f) => ({ a: line(f.l1), b: line(f.l2), color: f.color })),
      tables: this.tables
        .filter((t) => !t.deleted)
        .map((t) => ({
          position: t.position, cols: t.cols, rows: t.rows, bgcolor: t.bgcolor, frameColor: t.frameColor, frameWidth: t.frameWidth, borderColor: t.borderColor, borderWidth: t.borderWidth,
          cells: [...t.cells.entries()].map(([k, c]) => {
            const [col, row] = k.split(",").map(Number);
            return { col, row, ...c };
          }),
          merges: (t as PTable & { merges?: number[][] }).merges,
        })),
      polylines: this.polylines
        .filter((p) => !p.deleted)
        .map((p) => ({
          points: p.points.map((pt) => ({ x: p.xloc === "bar_time" ? pt.time : pt.index, y: pt.price })),
          xloc: p.xloc, curved: p.curved, closed: p.closed, lineColor: p.lineColor, fillColor: p.fillColor, style: p.lineStyle, width: p.lineWidth,
        })),
    };
  }

  execBlock(stmts: Stmt[], scoped: boolean): Val {
    if (scoped) this.scopes.push(new Map());
    let last: Val = NaN;
    try {
      for (const s of stmts) last = this.exec(s);
    } finally {
      if (scoped) this.scopes.pop();
    }
    return last;
  }

  private isGlobalScope() {
    return this.scopes.length === 1 && this.path.length === 0;
  }

  /** Declares a variable in the innermost scope, with history so `x[1]` works everywhere. */
  private declareBox(name: string, line: number): Box {
    const scope = this.scopes[this.scopes.length - 1];
    let box = scope.get(name);
    if (!box) {
      box = new Box();
      box.hist = this.isGlobalScope() ? [] : this.indexed.has(name) ? this.localHist(`h:${this.path.join("/")}|${line}|${name}|${this.scopes.length}`) : null;
      scope.set(name, box);
    }
    return box;
  }

  private setBox(box: Box, v: Val) {
    box.v = v;
    if (box.hist) box.hist[this.i] = v;
  }

  exec(s: Stmt): Val {
    if (++this.ops > MAX_OPS) throw new PineError("Script is doing too much work (operation limit reached)", s.line);
    switch (s.k) {
      case "fn":
      case "type":
      case "enum":
      case "import":
        return NaN;
      case "expr":
        return this.eval(s.e);
      case "decl": {
        const scope = this.scopes[this.scopes.length - 1];
        if (s.isVar) {
          // `var` keeps its value across bars, per call site inside functions.
          const isGlobal = this.isGlobalScope();
          const k = `${this.path.join("/")}|${s.line}|${s.name}|${this.scopes.length}`;
          let box = isGlobal ? scope.get(s.name) : (this.state.get("var:" + k)?.s as Box | undefined);
          if (!box) {
            box = new Box();
            box.hist = [];
            if (!isGlobal) this.state.set("var:" + k, { bar: -1, s: box, before: null });
          }
          if (!box.inited) {
            box.v = this.coerce(this.eval(s.e), s.type);
            box.inited = true;
          }
          box.hist![this.i] = box.v;
          scope.set(s.name, box);
          return box.v;
        }
        const box = this.declareBox(s.name, s.line);
        this.setBox(box, this.coerce(this.eval(s.e), s.type));
        return box.v;
      }
      case "tdecl": {
        const v = this.eval(s.e);
        if (!Array.isArray(v)) throw new PineError("Right side doesn't return a tuple", s.line);
        s.names.forEach((name, i) => {
          if (name === "_") return;
          this.setBox(this.declareBox(name, s.line), v[i] ?? NaN);
        });
        return NaN;
      }
      case "assign": {
        const box = this.lookup(s.name);
        if (!box) throw new PineError(`Undeclared identifier '${s.name}' (declare it with = first)`, s.line);
        const v = this.eval(s.e);
        this.setBox(box, s.op === ":=" ? v : this.arith(s.op[0], box.v, v, s.line));
        return box.v;
      }
      case "fassign": {
        const obj = this.eval(s.obj);
        const v = this.eval(s.e);
        const next = s.op === ":=" ? v : this.arith(s.op[0], this.getField(obj, s.field, s.line), v, s.line);
        this.setField(obj, s.field, next, s.line);
        return next;
      }
      case "if":
        return truthy(this.eval(s.cond)) ? this.execBlock(s.then, true) : s.else ? this.execBlock(s.else, true) : NaN;
      case "for": {
        const from = num(this.eval(s.from));
        if (Number.isNaN(from)) return NaN;
        let last: Val = NaN;
        let count = 0;
        this.scopes.push(new Map());
        try {
          // The end bound is re-evaluated each iteration, as in Pine v6.
          for (let x = from; ; ) {
            const to = num(this.eval(s.to));
            if (Number.isNaN(to)) break;
            let by = s.by ? Math.abs(num(this.eval(s.by))) : 1;
            if (!by || Number.isNaN(by)) by = 1;
            const up = from <= to;
            if (up ? x > to : x < to) break;
            if (++count > MAX_LOOP) throw new PineError("Loop ran too many times", s.line);
            const box = new Box();
            box.v = x;
            this.scopes[this.scopes.length - 1].set(s.v, box);
            try {
              last = this.execBlock(s.body, true);
            } catch (e) {
              if (e instanceof BreakSignal) break;
              if (!(e instanceof ContinueSignal)) throw e;
            }
            x += up ? by : -by;
          }
        } finally {
          this.scopes.pop();
        }
        return last;
      }
      case "forin": {
        const src = this.eval(s.arr);
        let items: [Val, Val][];
        if (src instanceof PArr) items = src.a.map((v, i) => [i, v]);
        else if (src instanceof PMap) items = [...src.m.entries()].map(([k, v]) => [src.keyOf(k), v]);
        else if (src instanceof PMatrix) items = Array.from({ length: src.rows }, (_, r) => [r, new PArr(src.row(r))]);
        else if (isNa(src)) return NaN;
        else throw new PineError("for…in needs an array, map or matrix", s.line);
        let last: Val = NaN;
        this.scopes.push(new Map());
        try {
          for (let i = 0; i < items.length; i++) {
            if (i > MAX_LOOP) throw new PineError("Loop ran too many times", s.line);
            const scope = this.scopes[this.scopes.length - 1];
            const vb = new Box();
            vb.v = items[i][1];
            scope.set(s.v, vb);
            if (s.index) {
              const ib = new Box();
              ib.v = items[i][0];
              scope.set(s.index, ib);
            }
            try {
              last = this.execBlock(s.body, true);
            } catch (e) {
              if (e instanceof BreakSignal) break;
              if (!(e instanceof ContinueSignal)) throw e;
            }
          }
        } finally {
          this.scopes.pop();
        }
        return last;
      }
      case "while": {
        let last: Val = NaN;
        let count = 0;
        while (truthy(this.eval(s.cond))) {
          if (++count > MAX_LOOP) throw new PineError("Loop ran too many times", s.line);
          try {
            last = this.execBlock(s.body, true);
          } catch (e) {
            if (e instanceof BreakSignal) break;
            if (!(e instanceof ContinueSignal)) throw e;
          }
        }
        return last;
      }
      case "once": {
        const k = `once:${this.path.join("/")}|${s.line}`;
        const st = this.state.get(k);
        if (st?.s) return NaN;
        if (s.cond && !truthy(this.eval(s.cond))) return NaN;
        const v = this.execBlock(s.body, true);
        // On the forming (last) bar it stays armed, like Pine's rollback on realtime ticks.
        if (this.i < this.n - 1) this.state.set(k, { bar: this.i, s: true, before: null });
        return v;
      }
      case "break":
        throw new BreakSignal();
      case "continue":
        throw new ContinueSignal();
    }
  }

  /** Declared types adjust values: `int x = 5.7` truncates, `bool b = na` is false. */
  private coerce(v: Val, type?: string): Val {
    if (!type) return v;
    if (type === "int" && typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
    if (type === "bool" && isNa(v)) return false;
    return v;
  }

  arith(op: string, a: Val, b: Val, line: number): Val {
    if (op === "+" && (typeof a === "string" || typeof b === "string")) {
      if (isNa(a) || isNa(b)) return NaN;
      const out = `${a}${b}`;
      if (out.length > 1_000_000) throw new PineError("Strings are limited to 1,000,000 characters", line);
      return out;
    }
    const x = num(a);
    const y = num(b);
    switch (op) {
      case "+": return x + y;
      case "-": return x - y;
      case "*": return x * y;
      case "/": return y === 0 ? NaN : x / y;
      case "%": return y === 0 ? NaN : x % y;
    }
    throw new PineError(`Unknown operator ${op}`, line);
  }

  eval(e: Expr): Val {
    if (++this.ops > MAX_OPS) throw new PineError("Script is doing too much work (operation limit reached)", e.line);
    switch (e.k) {
      case "num": return e.v;
      case "str": return e.v;
      case "bool": return e.v;
      case "na": return NaN;
      case "color": return e.v;
      case "tuple": return e.items.map((x) => this.eval(x));
      case "ifx": return this.exec(e.node);
      case "switch": {
        const subject = e.subject ? this.eval(e.subject) : undefined;
        for (const c of e.cases) {
          if (c.match) {
            const m = this.eval(c.match);
            const hit = e.subject ? !isNa(subject) && !isNa(m) && (m === subject || (typeof m === "number" && num(m) === num(subject))) : truthy(m);
            if (!hit) continue;
          }
          return this.execBlock(c.body, true);
        }
        return NaN;
      }
      case "id": return this.ident(e);
      case "index": return this.index(e);
      case "call": return this.call(e);
      case "field": return this.getField(this.eval(e.obj), e.name, e.line);
      case "mcall": {
        const v = this.eval(e.obj);
        const pos = e.args.map((x) => this.eval(x));
        const named: Record<string, Val> = {};
        for (const [k, x] of Object.entries(e.named)) named[k] = this.eval(x);
        return this.callMethod(v, e.name, pos, named, { k: "call", callee: e.name, args: e.args, named: e.named, line: e.line, id: e.id });
      }
      case "unary": {
        const v = this.eval(e.e);
        if (e.op === "not") return !truthy(v);
        return e.op === "-" ? -num(v) : num(v);
      }
      case "ternary":
        return truthy(this.eval(e.c)) ? this.eval(e.a) : this.eval(e.b);
      case "binary": {
        if (e.op === "and") return truthy(this.eval(e.l)) && truthy(this.eval(e.r));
        if (e.op === "or") return truthy(this.eval(e.l)) || truthy(this.eval(e.r));
        const a = this.eval(e.l);
        const b = this.eval(e.r);
        switch (e.op) {
          case "==": return eq(a, b);
          case "!=": return isNa(a) || isNa(b) ? false : !eq(a, b);
          case "<": return num(a) < num(b);
          case ">": return num(a) > num(b);
          case "<=": return num(a) <= num(b);
          case ">=": return num(a) >= num(b);
        }
        return this.arith(e.op, a, b, e.line);
      }
    }
  }

  // ---------- objects ----------

  getField(obj: Val, field: string, line: number): Val {
    if (obj instanceof PUdt) {
      if (!(field in obj.f)) throw new PineError(`Type '${obj.t.name}' has no field '${field}'`, line);
      return obj.f[field];
    }
    if (obj instanceof PPoint) {
      if (field === "index") return obj.index;
      if (field === "time") return obj.time;
      if (field === "price") return obj.price;
      throw new PineError(`chart.point has no field '${field}' (use index, time or price)`, line);
    }
    if (isNa(obj)) throw new PineError(`Cannot access field '${field}' of an na object`, line);
    throw new PineError(`'${field}' isn't a field of this value`, line);
  }

  setField(obj: Val, field: string, v: Val, line: number) {
    if (obj instanceof PUdt) {
      if (!(field in obj.f)) throw new PineError(`Type '${obj.t.name}' has no field '${field}'`, line);
      const ft = obj.t.fields.find((f) => f.name === field)?.type;
      obj.f[field] = this.coerce(v, ft);
      return;
    }
    if (obj instanceof PPoint && (field === "index" || field === "time" || field === "price")) {
      obj[field] = num(v);
      return;
    }
    if (isNa(obj)) throw new PineError(`Cannot set field '${field}' of an na object`, line);
    throw new PineError(`'${field}' isn't a field of this value`, line);
  }

  /** Builds a UDT object: positional/named arguments fill fields, the rest take their defaults. */
  newObject(t: TypeDef, pos: Val[], named: Record<string, Val>, line: number): PUdt {
    const f: Record<string, Val> = {};
    const savedLib = this.lib;
    this.lib = t.lib;
    try {
      t.fields.forEach((fd, i) => {
        let v: Val;
        if (fd.name in named) v = named[fd.name];
        else if (i < pos.length) v = pos[i];
        else if (fd.def) v = this.eval(fd.def);
        else v = fd.type === "bool" ? false : NaN;
        f[fd.name] = this.coerce(v, fd.type);
      });
    } finally {
      this.lib = savedLib;
    }
    for (const k of Object.keys(named)) if (!t.fields.some((fd) => fd.name === k)) throw new PineError(`Type '${t.name}' has no field '${k}'`, line);
    if (pos.length > t.fields.length) throw new PineError(`Too many arguments for ${t.name}.new()`, line);
    return new PUdt(t, f);
  }

  /** Resolves `a.b.c` where `a` is a variable: walks object fields. */
  private resolveChain(name: string, line: number): { ok: true; v: Val } | { ok: false } {
    const parts = name.split(".");
    const box = this.lookup(parts[0]);
    if (!box) return { ok: false };
    let v = box.v;
    for (let i = 1; i < parts.length; i++) v = this.getField(v, parts[i], line);
    return { ok: true, v };
  }

  ident(e: Extract<Expr, { k: "id" }>): Val {
    const name = e.name;
    const box = this.lookup(name);
    if (box) return box.v;
    if (SERIES.has(name)) return this.series(name, this.i);
    const c = CONSTANTS[name];
    if (c !== undefined) return typeof c === "function" ? c(this) : c;
    const v = VARIABLES[name];
    if (v) return v(this, e);
    const dot = name.lastIndexOf(".");
    if (dot > 0) {
      // Enum member: Signal.buy, lib.Signal.buy
      const en = this.resolveEnum(name.slice(0, dot));
      if (en) {
        const m = en.members.get(name.slice(dot + 1));
        if (!m) throw new PineError(`Enum '${en.name}' has no field '${name.slice(dot + 1)}'`, e.line);
        return m;
      }
      // Object fields: obj.price, obj.inner.value
      const r = this.resolveChain(name, e.line);
      if (r.ok) return r.v;
    }
    if (this.findFns(name) || BUILTINS[name]) throw new PineError(`'${name}' is a function; call it with ()`, e.line);
    throw new PineError(`Undeclared identifier '${name}'`, e.line);
  }

  index(e: Extract<Expr, { k: "index" }>): Val {
    const off = Math.floor(num(this.eval(e.offset)));
    if (Number.isNaN(off) || off < 0) throw new PineError("History offset must be a non-negative number", e.line);
    if (e.obj.k === "id") {
      const box = this.lookup(e.obj.name);
      if (box?.hist) return off === 0 ? box.v : (box.hist[this.i - off] ?? NaN);
      if (!box && SERIES.has(e.obj.name)) return this.series(e.obj.name, this.i - off);
    }
    // Anything else: remember this expression's value on every bar.
    const k = this.key(e, "#");
    let rec = this.state.get(k);
    if (!rec) this.state.set(k, (rec = { bar: -1, s: [] as Val[], before: null }));
    const buf = rec.s as Val[];
    buf[this.i] = this.eval(e.obj);
    return buf[this.i - off] ?? NaN;
  }

  private evalArgs(e: Extract<Expr, { k: "call" }>): Args {
    const pos = new Array<Val>(e.args.length);
    for (let i = 0; i < e.args.length; i++) pos[i] = this.eval(e.args[i]);
    const named: Record<string, Val> = {};
    for (const k in e.named) named[k] = this.eval(e.named[k]);
    return { pos, named, node: e };
  }

  call(e: Extract<Expr, { k: "call" }>): Val {
    const callee = e.callee;

    // User functions (and library functions via their alias).
    const user = this.findFns(callee);
    if (user) {
      const { pos, named } = this.evalArgs(e);
      return this.callUser(user.length === 1 ? user[0] : this.pickOverload(user, pos, named, e.line, callee), pos, named, e);
    }

    const b = BUILTINS[callee];
    if (b) {
      const a = this.evalArgs(e);
      try {
        return b(this, a);
      } catch (err) {
        if (err instanceof PineError || err instanceof BreakSignal || err instanceof ContinueSignal) throw err;
        throw new PineError(`${callee}: ${(err as Error).message}`, e.line);
      }
    }

    const dot = callee.lastIndexOf(".");
    if (dot > 0) {
      const head = callee.slice(0, dot);
      const tail = callee.slice(dot + 1);
      // Type constructors and copies: Point.new(…), Point.copy(p), lib.Point.new(…)
      const t = (tail === "new" || tail === "copy") && this.resolveType(head);
      if (t) {
        const { pos, named } = this.evalArgs(e);
        if (tail === "new") return this.newObject(t, pos, named, e.line);
        const src = pos[0] ?? named.id;
        return src instanceof PUdt ? src.copy() : NaN;
      }
    }

    // Generic constructors for user types: array.new<Point>(), array.new_Point()
    if (/^array\.new_\w+$/.test(callee) || (callee === "array.new" && e.typeArgs)) return BUILTINS["array.new_float"](this, this.evalArgs(e));

    // Method syntax on a variable or its fields: arr.push(x), obj.items.push(x), obj.myMethod(),
    // or on a built-in value: line.all.size(), Mode.fast.method()
    if (dot > 0) {
      const head = callee.slice(0, dot);
      const name = callee.slice(dot + 1);
      let r = this.resolveChain(head, e.line);
      if (!r.ok && (CONSTANTS[head] !== undefined || VARIABLES[head] || this.resolveEnum(head.slice(0, head.lastIndexOf("."))))) r = { ok: true, v: this.ident({ k: "id", name: head, line: e.line, id: e.id }) };
      if (r.ok) {
        const { pos, named } = this.evalArgs(e);
        if (isNa(r.v) && !this.methods.has(name)) throw new PineError(`'${head}' is na, so .${name}() can't be called on it`, e.line);
        return this.callMethod(r.v, name, pos, named, e);
      }
    }
    throw new PineError(`Unknown function '${callee}'`, e.line);
  }

  /** obj.name(args): a user method that fits the object, else the built-in method of its type. */
  callMethod(obj: Val, name: string, pos: Val[], named: Record<string, Val>, node: Extract<Expr, { k: "call" }>): Val {
    const ms = this.methods.get(name);
    if (ms) {
      const fits = ms.filter((m) => this.typeScore(m.params[0]?.type, obj, m.lib) > 0);
      if (fits.length) return this.callUser(this.pickOverload(fits, [obj, ...pos], named, node.line, name), [obj, ...pos], named, node);
    }
    if (obj instanceof PUdt) {
      if (name === "copy") return obj.copy();
      throw new PineError(`Type '${obj.t.name}' has no method '${name}'`, node.line);
    }
    const ns = nsOf(obj);
    if (!ns) throw new PineError(isNa(obj) ? `Can't call .${name}() on na` : `.${name}() isn't a method of this value`, node.line);
    const b = BUILTINS[`${ns}.${name}`];
    if (!b) throw new PineError(`${ns} has no method '${name}'`, node.line);
    try {
      return b(this, { pos: [obj, ...pos], named, node: { ...node, callee: `${ns}.${name}` } });
    } catch (err) {
      if (err instanceof PineError || err instanceof BreakSignal || err instanceof ContinueSignal) throw err;
      throw new PineError(`${ns}.${name}: ${(err as Error).message}`, node.line);
    }
  }

  /** How well a value fits a declared parameter type: 2 exact, 1 compatible/unknown, 0 not at all. */
  typeScore(type: string | undefined, v: Val, lib: string | undefined): number {
    if (!type) return 1;
    const base = baseType(type);
    if (isNa(v)) return 1;
    switch (base) {
      case "int": return typeof v === "number" ? (Number.isInteger(v) ? 2 : 0) : 0;
      case "float": return typeof v === "number" ? (Number.isInteger(v) ? 1 : 2) : 0;
      case "bool": return typeof v === "boolean" ? 2 : 0;
      case "string": return typeof v === "string" && !isColor(v) ? 2 : typeof v === "string" ? 1 : 0;
      case "color": return isColor(v) ? 2 : 0;
      case "array": return v instanceof PArr ? 2 : 0;
      case "map": return v instanceof PMap ? 2 : 0;
      case "matrix": return v instanceof PMatrix ? 2 : 0;
      case "line": return v instanceof PLine ? 2 : 0;
      case "label": return v instanceof PLabel ? 2 : 0;
      case "box": return v instanceof PBox ? 2 : 0;
      case "table": return v instanceof PTable ? 2 : 0;
      case "linefill": return v instanceof PFill ? 2 : 0;
      case "polyline": return v instanceof PPoly ? 2 : 0;
      case "chart.point": return v instanceof PPoint ? 2 : 0;
    }
    const t = this.resolveType(base, lib);
    if (t) return v instanceof PUdt && v.t === t ? 2 : 0;
    const en = this.resolveEnum(base, lib);
    if (en) return v instanceof PEnum && v.e === en ? 2 : 0;
    return 1;
  }

  /** Chooses among overloads by argument count, then by how well argument types fit. */
  pickOverload(cands: FnDef[], pos: Val[], named: Record<string, Val>, line: number, name: string): FnDef {
    if (cands.length === 1) return cands[0];
    let best: FnDef | null = null;
    let bestScore = -1;
    for (const f of cands) {
      if (pos.length > f.params.length) continue;
      let ok = true;
      let score = 0;
      f.params.forEach((p, i) => {
        const v = i < pos.length ? pos[i] : p.name in named ? named[p.name] : undefined;
        if (v === undefined) {
          if (!p.def) ok = false;
          return;
        }
        const s = this.typeScore(p.type, v, f.lib);
        if (!s) ok = false;
        score += s;
      });
      if (ok && score > bestScore) {
        best = f;
        bestScore = score;
      }
    }
    if (!best) throw new PineError(`No version of ${name}() takes these arguments`, line);
    return best;
  }

  callUser(fn: FnDef, pos: Val[], named: Record<string, Val>, e: { id: number; line: number }): Val {
    if (this.path.length > 60) throw new PineError("Functions are nested too deeply", e.line);
    const local = new Map<string, Box>();
    this.path.push(e.id);
    const savedLib = this.lib;
    const saved = this.scopes;
    try {
      this.lib = fn.lib;
      fn.params.forEach((p, i) => {
        const box = new Box();
        let v: Val;
        if (i < pos.length) v = pos[i];
        else if (p.name in named) v = named[p.name];
        else if (p.def) {
          this.scopes = [this.globals];
          v = this.eval(p.def);
        } else throw new PineError(`Missing argument '${p.name}' for ${fn.name}()`, e.line);
        box.v = this.coerce(v, p.type);
        // Parameters are series too: `src[1]` inside a function works.
        if (this.indexed.has(p.name)) {
          box.hist = this.localHist(`h:${this.path.join("/")}|param|${p.name}`);
          box.hist[this.i] = box.v;
        }
        local.set(p.name, box);
      });
      for (const k of Object.keys(named)) if (!fn.params.some((p) => p.name === k)) throw new PineError(`${fn.name}() has no parameter '${k}'`, e.line);
      // Functions see globals plus their own locals, never the caller's locals.
      this.scopes = [this.globals, local];
      return this.execBlock(fn.body, false);
    } finally {
      this.path.pop();
      this.scopes = saved;
      this.lib = savedLib;
    }
  }
}

/** Copies per-call-site state. Flat records and number arrays (the common case) skip structuredClone. */
function fastClone<T>(v: T): T {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) {
    for (const x of v) if (x !== null && typeof x === "object") return structuredClone(v);
    return v.slice() as T;
  }
  const out: Record<string, unknown> = {};
  for (const k in v) {
    const x = (v as Record<string, unknown>)[k];
    if (x !== null && typeof x === "object") {
      if (!Array.isArray(x) || x.some((y) => y !== null && typeof y === "object")) return structuredClone(v);
      out[k] = x.slice();
    } else out[k] = x;
  }
  return out as T;
}

/** Pine equality: values by value, objects by identity, na never equal. */
function eq(a: Val, b: Val): boolean {
  if (isNa(a) || isNa(b)) return false;
  if (a === b) return true;
  return typeof a === "number" && typeof b === "number" ? a === b : typeof a === "boolean" || typeof b === "boolean" ? num(a) === num(b) : false;
}

export function nsOf(v: unknown) {
  return v instanceof PArr ? "array"
    : v instanceof PLine ? "line"
    : v instanceof PLabel ? "label"
    : v instanceof PBox ? "box"
    : v instanceof PTable ? "table"
    : v instanceof PFill ? "linefill"
    : v instanceof PPoint ? "chart.point"
    : v instanceof PMap ? "map"
    : v instanceof PMatrix ? "matrix"
    : v instanceof PPoly ? "polyline"
    : typeof v === "string" ? (isColor(v) ? "color" : "str")
    : typeof v === "number" ? "math"
    : null;
}

const NOOP_NAMESPACES = new Set(["polyline", "log"]);

// ---------------- argument helpers ----------------

/** Named argument, else positional `i` (pass -1 for named-only), else default. */
export function arg(a: Args, i: number, name: string, def?: Val): Val {
  if (name in a.named) return a.named[name];
  if (i >= 0 && i < a.pos.length) return a.pos[i];
  return def === undefined ? NaN : def;
}
export const nArg = (a: Args, i: number, name: string, def = NaN) => num(arg(a, i, name, def));
export const lenArg = (a: Args, i: number, name = "length") => {
  const v = Math.round(nArg(a, i, name));
  if (!(v >= 1)) throw new Error(`length must be at least 1 (got ${v})`);
  if (v > 5000) throw new Error("length is over 5000");
  return v;
};

// ---------------- stateful building blocks ----------------

interface Smooth {
  prev: number | null;
  sum: number;
  n: number;
}
export const newSmooth = (): Smooth => ({ prev: null, sum: 0, n: 0 });
/** EMA/RMA seeded with the SMA of the first `len` values. */
export function smooth(s: Smooth, x: number, len: number, alpha: number) {
  if (Number.isNaN(x)) return s.prev ?? NaN;
  if (s.prev === null) {
    s.sum += x;
    s.n++;
    if (s.n >= len) s.prev = s.sum / s.n;
    return s.prev ?? NaN;
  }
  s.prev = alpha * x + (1 - alpha) * s.prev;
  return s.prev;
}

export function push(buf: number[], x: number, max: number) {
  buf.push(x);
  if (buf.length > max) buf.splice(0, buf.length - max);
}

export const lastN = (buf: number[], len: number) => (buf.length < len ? null : buf.slice(buf.length - len));
export const anyNa = (xs: number[]) => xs.some((v) => Number.isNaN(v));
export const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;

function wmaOf(xs: number[]) {
  let s = 0;
  let w = 0;
  xs.forEach((v, i) => {
    s += v * (i + 1);
    w += i + 1;
  });
  return s / w;
}

export const trAt = (it: Interp, i: number) => {
  const h = it.series("high", i);
  const l = it.series("low", i);
  const pc = it.series("close", i - 1);
  return Number.isNaN(pc) ? h - l : Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
};

/**
 * Rolling window of the last `len` values for a call site. A repeat call on
 * the same bar replaces that bar's value instead of adding another.
 */
export function windowOf(it: Interp, key: string, x: number, len: number): number[] | null {
  let r = it.state.get(key);
  if (!r) it.state.set(key, (r = { bar: -1, s: [] as number[], before: null }));
  const buf = r.s as number[];
  if (r.bar === it.i) buf[buf.length - 1] = x;
  else {
    r.bar = it.i;
    buf.push(x);
    if (buf.length > len) buf.splice(0, buf.length - len);
  }
  return lastN(buf, len);
}

export const sma = (it: Interp, key: string, x: number, len: number) => {
  const w = windowOf(it, key, x, len);
  return !w || anyNa(w) ? NaN : mean(w);
};
export const ema = (it: Interp, key: string, x: number, len: number) => it.step(key, newSmooth, (s) => smooth(s, x, len, 2 / (len + 1)));
export const rma = (it: Interp, key: string, x: number, len: number) => it.step(key, newSmooth, (s) => smooth(s, x, len, 1 / len));

export function stdevOf(w: number[] | null, biased = true) {
  if (!w || anyNa(w)) return NaN;
  const m = mean(w);
  return Math.sqrt(w.reduce((s, v) => s + (v - m) ** 2, 0) / (biased ? w.length : Math.max(1, w.length - 1)));
}

// ---------------- builtins ----------------

export const K = (it: Interp, a: Args, suffix = "") => it.key(a.node, suffix);

export const BUILTINS: Record<string, Builtin> = {
  // declarations
  indicator: (it, a) => {
    if (!it.meta.seen) {
      it.meta.seen = true;
      it.meta.title = String(arg(a, 0, "title", "Script"));
      it.meta.shortTitle = String(arg(a, 1, "shorttitle", ""));
      it.meta.overlay = truthy(arg(a, 2, "overlay", false));
      const lim = (k: string) => Math.max(1, Math.min(500, nArg(a, -1, k, 50) || 50));
      it.limits = { lines: lim("max_lines_count"), labels: lim("max_labels_count"), boxes: lim("max_boxes_count"), polylines: 50 };
    }
    return NaN;
  },
  strategy: () => {
    throw new Error("Strategies aren't supported yet. Use indicator()");
  },

  // ---- inputs ----
  input: (it, a) => {
    const d = a.node.args[0] ?? a.node.named.defval;
    if (d?.k === "id" && SERIES.has(d.name) && d.name !== "bar_index" && d.name !== "time") return input(it, a, "source");
    const v = arg(a, 0, "defval");
    return input(it, a, typeof v === "boolean" ? "bool" : typeof v === "string" ? (isColor(v) ? "color" : "string") : "float");
  },
  "input.int": (it, a) => input(it, a, "int"),
  "input.float": (it, a) => input(it, a, "float"),
  "input.bool": (it, a) => input(it, a, "bool"),
  "input.string": (it, a) => input(it, a, "string"),
  "input.color": (it, a) => input(it, a, "color"),
  "input.source": (it, a) => input(it, a, "source"),
  "input.timeframe": (it, a) => input(it, a, "string"),
  "input.symbol": (it, a) => input(it, a, "string"),
  "input.session": (it, a) => input(it, a, "string"),
  "input.price": (it, a) => input(it, a, "float"),

  // ---- outputs ----
  plot: (it, a) => {
    const key = `p${a.node.id}`;
    let p = it.plots.get(key);
    const color = arg(a, 2, "color", null);
    if (!p) {
      const style = String(arg(a, 4, "style", "line"));
      p = {
        key,
        title: String(arg(a, 1, "title", `Plot ${it.plots.size + 1}`)),
        style: (["line", "step", "histogram", "columns", "circles", "area"].includes(style) ? style : "line") as PlotStyle,
        linewidth: Math.max(1, Math.min(4, Math.round(nArg(a, 3, "linewidth", 1)) || 1)),
        color: isColor(color) ? color : "#3b82f6",
        values: new Float64Array(it.n).fill(NaN),
        colors: null,
        offset: Math.round(nArg(a, -1, "offset", 0)) || 0,
        hidden: arg(a, -1, "display", "all") === "none",
      };
      it.plots.set(key, p);
    }
    p.values[it.i] = num(arg(a, 0, "series"));
    const c = isColor(color) ? color : null;
    if (c !== p.color || p.colors) {
      p.colors ??= new Array(it.n).fill(p.color);
      p.colors[it.i] = c;
    }
    return { plot: key };
  },
  hline: (it, a) => {
    const key = `h${a.node.id}`;
    if (!it.hlines.has(key)) {
      const color = arg(a, 2, "color", "#8a8f9c");
      const style = String(arg(a, 3, "linestyle", "dashed"));
      it.hlines.set(key, {
        key,
        price: nArg(a, 0, "price"),
        title: String(arg(a, 1, "title", "")),
        color: isColor(color) ? color : "#8a8f9c",
        style: style === "solid" || style === "dotted" ? style : "dashed",
        width: Math.max(1, Math.min(4, nArg(a, 4, "linewidth", 1) || 1)),
      });
    }
    return { hline: key };
  },
  fill: (it, a) => {
    const h1 = arg(a, 0, "hline1") as { plot?: string; hline?: string };
    const h2 = arg(a, 1, "hline2") as { plot?: string; hline?: string };
    const ka = h1 && typeof h1 === "object" ? (h1.plot ?? h1.hline) : undefined;
    const kb = h2 && typeof h2 === "object" ? (h2.plot ?? h2.hline) : undefined;
    if (!ka || !kb) throw new Error("fill() needs two plot() or hline() results");
    const key = `f${a.node.id}`;
    const color = arg(a, 2, "color", "#3b82f633");
    let f = it.fills.get(key);
    if (!f) it.fills.set(key, (f = { a: ka, b: kb, colors: new Array(it.n).fill(null), color: isColor(color) ? color : "#3b82f633" }));
    f.colors[it.i] = isColor(color) ? color : null;
    return NaN;
  },
  plotshape: (it, a) => {
    const v = arg(a, 0, "series");
    if (truthy(v)) {
      const color = arg(a, 4, "color", "#3b82f6");
      it.shapes.push({
        i: it.i,
        shape: String(arg(a, 2, "style", "xcross")),
        location: String(arg(a, 3, "location", "abovebar")),
        color: isColor(color) ? color : "#3b82f6",
        text: String(arg(a, 6, "text", "") ?? ""),
      });
    }
    return NaN;
  },
  plotchar: (it, a) => {
    const v = arg(a, 0, "series");
    if (truthy(v)) {
      const color = arg(a, 4, "color", "#3b82f6");
      it.shapes.push({ i: it.i, shape: "char", location: String(arg(a, 3, "location", "abovebar")), color: isColor(color) ? color : "#3b82f6", text: String(arg(a, 2, "char", "★")) });
    }
    return NaN;
  },
  bgcolor: (it, a) => {
    const c = arg(a, 0, "color", null);
    it.bg ??= new Array(it.n).fill(null);
    it.bg[it.i] = isColor(c) ? c : null;
    return NaN;
  },
  barcolor: (it) => (it.warn("barcolor() isn't supported yet and was skipped"), NaN),
  plotarrow: (it) => (it.warn("plotarrow() isn't supported yet and was skipped"), NaN),
  plotcandle: (it) => (it.warn("plotcandle() isn't supported yet and was skipped"), NaN),
  plotbar: (it) => (it.warn("plotbar() isn't supported yet and was skipped"), NaN),
  alertcondition: (it, a) => {
    if (it.i < it.n - 2) return NaN;
    const title = str(arg(a, 1, "title", "")) || `Condition ${it.alertConds.size + 1}`;
    const key = `ac${a.node.id}`;
    const c = it.alertConds.get(key) ?? { title, message: str(arg(a, 2, "message", "")), last: false, closed: false };
    const on = truthy(arg(a, 0, "condition"));
    if (it.i === it.n - 1) c.last = on;
    else c.closed = on;
    it.alertConds.set(key, c);
    return NaN;
  },
  alert: () => NaN,
  "runtime.error": (_it, a) => {
    throw new Error(String(arg(a, 0, "message", "runtime error")));
  },
  "request.security": (it, a) => {
    it.warn("request.security() isn't supported yet; it uses this chart's symbol and timeframe");
    return arg(a, 2, "expression");
  },

  // ---- na handling ----
  na: (_it, a) => isNa(arg(a, 0, "x")),
  nz: (_it, a) => {
    const x = arg(a, 0, "source");
    return isNa(x) ? arg(a, 1, "replacement", 0) : x;
  },
  fixnan: (it, a) => it.step(K(it, a), () => ({ last: NaN as Val }), (s) => {
    const x = arg(a, 0, "source");
    if (!isNa(x)) s.last = x;
    return s.last;
  }),

  // ---- math ----
  "math.abs": (_it, a) => Math.abs(nArg(a, 0, "number")),
  "math.max": (_it, a) => Math.max(...a.pos.map(num)),
  "math.min": (_it, a) => Math.min(...a.pos.map(num)),
  "math.avg": (_it, a) => a.pos.reduce<number>((s, v) => s + num(v), 0) / a.pos.length,
  "math.sqrt": (_it, a) => Math.sqrt(nArg(a, 0, "number")),
  "math.pow": (_it, a) => Math.pow(nArg(a, 0, "base"), nArg(a, 1, "exponent")),
  "math.log": (_it, a) => Math.log(nArg(a, 0, "number")),
  "math.log10": (_it, a) => Math.log10(nArg(a, 0, "number")),
  "math.exp": (_it, a) => Math.exp(nArg(a, 0, "number")),
  "math.floor": (_it, a) => Math.floor(nArg(a, 0, "number")),
  "math.ceil": (_it, a) => Math.ceil(nArg(a, 0, "number")),
  "math.sign": (_it, a) => Math.sign(nArg(a, 0, "number")),
  "math.round": (_it, a) => {
    const x = nArg(a, 0, "number");
    const p = nArg(a, 1, "precision", 0);
    const f = 10 ** (Number.isNaN(p) ? 0 : p);
    return Math.round(x * f) / f;
  },
  "math.sum": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    return !w || anyNa(w) ? NaN : w.reduce((s, v) => s + v, 0);
  },
  "math.round_to_mintick": (_it, a) => nArg(a, 0, "number"),
  "math.todegrees": (_it, a) => (nArg(a, 0, "radians") * 180) / Math.PI,
  "math.toradians": (_it, a) => (nArg(a, 0, "degrees") * Math.PI) / 180,
  "math.sin": (_it, a) => Math.sin(nArg(a, 0, "angle")),
  "math.cos": (_it, a) => Math.cos(nArg(a, 0, "angle")),
  "math.tan": (_it, a) => Math.tan(nArg(a, 0, "angle")),
  "math.atan": (_it, a) => Math.atan(nArg(a, 0, "angle")),

  // ---- strings ----
  "str.tostring": (_it, a) => {
    const v = arg(a, 0, "value");
    if (typeof v === "number") {
      const fmt = arg(a, 1, "format", "");
      if (typeof fmt === "string" && /^#*\.?(#+|0+)$/.test(fmt)) return v.toFixed((fmt.split(".")[1] ?? "").length);
      return Number.isNaN(v) ? "NaN" : String(+v.toFixed(8));
    }
    return String(v);
  },
  "str.length": (_it, a) => String(arg(a, 0, "string")).length,
  "str.upper": (_it, a) => String(arg(a, 0, "source")).toUpperCase(),
  "str.lower": (_it, a) => String(arg(a, 0, "source")).toLowerCase(),
  "str.contains": (_it, a) => String(arg(a, 0, "source")).includes(String(arg(a, 1, "str"))),

  // ---- colours ----
  "color.new": (_it, a) => {
    const c = arg(a, 0, "color");
    if (!isColor(c)) return null;
    const t = nArg(a, 1, "transp", 0);
    const [r, g, b] = rgba(c);
    return toHex(r, g, b, (100 - Math.max(0, Math.min(100, t))) / 100);
  },
  "color.rgb": (_it, a) => toHex(nArg(a, 0, "red"), nArg(a, 1, "green"), nArg(a, 2, "blue"), (100 - Math.max(0, Math.min(100, nArg(a, 3, "transp", 0) || 0))) / 100),
  "color.from_gradient": (_it, a) => {
    const v = nArg(a, 0, "value");
    const lo = nArg(a, 1, "bottom_value");
    const hi = nArg(a, 2, "top_value");
    const c1 = arg(a, 3, "bottom_color");
    const c2 = arg(a, 4, "top_color");
    if (!isColor(c1) || !isColor(c2) || Number.isNaN(v)) return null;
    const t = hi === lo ? 0 : Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
    const x = rgba(c1);
    const y = rgba(c2);
    return toHex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t, x[3] + (y[3] - x[3]) * t);
  },
  "color.r": (_it, a) => rgba(String(arg(a, 0, "color")))[0],
  "color.g": (_it, a) => rgba(String(arg(a, 0, "color")))[1],
  "color.b": (_it, a) => rgba(String(arg(a, 0, "color")))[2],
  "color.t": (_it, a) => Math.round((1 - rgba(String(arg(a, 0, "color")))[3]) * 100),

  // ---- technical analysis ----
  "ta.sma": (it, a) => sma(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1)),
  "ta.ema": (it, a) => ema(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1)),
  "ta.rma": (it, a) => rma(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1)),
  "ta.wma": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    return !w || anyNa(w) ? NaN : wmaOf(w);
  },
  "ta.hma": (it, a) => {
    const len = lenArg(a, 1);
    const x = nArg(a, 0, "source");
    const k = K(it, a);
    const w1 = windowOf(it, k + "a", x, Math.max(1, Math.round(len / 2)));
    const w2 = windowOf(it, k + "b", x, len);
    const d = !w1 || !w2 || anyNa(w1) || anyNa(w2) ? NaN : 2 * wmaOf(w1) - wmaOf(w2);
    const w3 = windowOf(it, k + "c", d, Math.max(1, Math.round(Math.sqrt(len))));
    return !w3 || anyNa(w3) ? NaN : wmaOf(w3);
  },
  "ta.vwma": (it, a) => {
    const len = lenArg(a, 1);
    const x = nArg(a, 0, "source");
    const v = it.series("volume", it.i);
    const k = K(it, a);
    const pv = windowOf(it, k + "pv", x * v, len);
    const vv = windowOf(it, k + "v", v, len);
    if (!pv || !vv || anyNa(pv)) return NaN;
    const sv = vv.reduce((s, y) => s + y, 0);
    return sv ? pv.reduce((s, y) => s + y, 0) / sv : NaN;
  },
  "ta.stdev": (it, a) => stdevOf(windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1)), arg(a, 2, "biased", true) !== false),
  "ta.variance": (it, a) => stdevOf(windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1)), arg(a, 2, "biased", true) !== false) ** 2,
  "ta.highest": (it, a) => {
    const one = a.pos.length === 1 && !("length" in a.named) && !("source" in a.named);
    const src = one ? it.series("high", it.i) : nArg(a, 0, "source");
    const w = windowOf(it, K(it, a), src, one ? lenArg(a, 0) : lenArg(a, 1));
    return !w ? NaN : Math.max(...w);
  },
  "ta.lowest": (it, a) => {
    const one = a.pos.length === 1 && !("length" in a.named) && !("source" in a.named);
    const src = one ? it.series("low", it.i) : nArg(a, 0, "source");
    const w = windowOf(it, K(it, a), src, one ? lenArg(a, 0) : lenArg(a, 1));
    return !w ? NaN : Math.min(...w);
  },
  "ta.highestbars": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    if (!w) return NaN;
    return w.lastIndexOf(Math.max(...w)) - (w.length - 1);
  },
  "ta.lowestbars": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    if (!w) return NaN;
    return w.lastIndexOf(Math.min(...w)) - (w.length - 1);
  },
  "ta.change": (it, a) => {
    const len = a.pos.length > 1 || "length" in a.named ? lenArg(a, 1) : 1;
    const x = arg(a, 0, "source");
    const w = windowOf(it, K(it, a), num(x), len + 1);
    if (typeof x === "boolean") return w ? w[0] !== w[len] : false;
    return w ? w[len] - w[0] : NaN;
  },
  "ta.mom": (it, a) => {
    const len = lenArg(a, 1);
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), len + 1);
    return w ? w[len] - w[0] : NaN;
  },
  "ta.roc": (it, a) => {
    const len = lenArg(a, 1);
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), len + 1);
    return w && w[0] ? (100 * (w[len] - w[0])) / w[0] : NaN;
  },
  "ta.rsi": (it, a) => {
    const len = lenArg(a, 1);
    const x = nArg(a, 0, "source");
    const k = K(it, a);
    const prev = it.step(k + "p", () => ({ last: NaN, cur: NaN }), (s) => {
      s.last = s.cur;
      s.cur = x;
      return s.last;
    });
    const d = x - prev;
    const g = rma(it, k + "g", Number.isNaN(d) ? NaN : Math.max(d, 0), len);
    const l = rma(it, k + "l", Number.isNaN(d) ? NaN : Math.max(-d, 0), len);
    return Number.isNaN(g) || Number.isNaN(l) ? NaN : l === 0 ? 100 : g === 0 ? 0 : 100 - 100 / (1 + g / l);
  },
  "ta.tr": (it) => trAt(it, it.i),
  "ta.atr": (it, a) => rma(it, K(it, a), trAt(it, it.i), lenArg(a, 0)),
  "ta.crossover": (it, a) => cross(it, a, "over"),
  "ta.crossunder": (it, a) => cross(it, a, "under"),
  "ta.cross": (it, a) => cross(it, a, "any"),
  "ta.macd": (it, a) => {
    const x = nArg(a, 0, "source");
    const k = K(it, a);
    const m = ema(it, k + "f", x, lenArg(a, 1, "fastlen")) - ema(it, k + "s", x, lenArg(a, 2, "slowlen"));
    const sig = ema(it, k + "g", m, lenArg(a, 3, "siglen"));
    return [m, sig, m - sig];
  },
  "ta.bb": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "series"), lenArg(a, 1));
    if (!w || anyNa(w)) return [NaN, NaN, NaN];
    const basis = mean(w);
    const dev = nArg(a, 2, "mult") * stdevOf(w);
    return [basis, basis + dev, basis - dev];
  },
  "ta.bbw": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "series"), lenArg(a, 1));
    if (!w || anyNa(w)) return NaN;
    const basis = mean(w);
    return ((2 * nArg(a, 2, "mult") * stdevOf(w)) / basis) * 100;
  },
  "ta.kc": (it, a) => {
    const len = lenArg(a, 1);
    const k = K(it, a);
    const basis = ema(it, k + "b", nArg(a, 0, "series"), len);
    const useTr = arg(a, 3, "useTrueRange", true) !== false;
    const range = ema(it, k + "r", useTr ? trAt(it, it.i) : it.series("high", it.i) - it.series("low", it.i), len);
    const m = nArg(a, 2, "mult");
    return [basis, basis + m * range, basis - m * range];
  },
  "ta.stoch": (it, a) => {
    const len = lenArg(a, 3);
    const k = K(it, a);
    const hh = windowOf(it, k + "h", nArg(a, 1, "high"), len);
    const ll = windowOf(it, k + "l", nArg(a, 2, "low"), len);
    if (!hh || !ll) return NaN;
    const hi = Math.max(...hh);
    const lo = Math.min(...ll);
    return hi === lo ? NaN : (100 * (nArg(a, 0, "source") - lo)) / (hi - lo);
  },
  "ta.cci": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    if (!w || anyNa(w)) return NaN;
    const m = mean(w);
    const dev = w.reduce((s, v) => s + Math.abs(v - m), 0) / w.length;
    return dev === 0 ? 0 : (w[w.length - 1] - m) / (0.015 * dev);
  },
  "ta.cum": (it, a) => it.step(K(it, a), () => ({ sum: 0 }), (s) => {
    const x = nArg(a, 0, "source");
    if (!Number.isNaN(x)) s.sum += x;
    return s.sum;
  }),
  "ta.barssince": (it, a) => it.step(K(it, a), () => ({ n: NaN }), (s) => {
    if (truthy(arg(a, 0, "condition"))) s.n = 0;
    else if (!Number.isNaN(s.n)) s.n++;
    return s.n;
  }),
  "ta.valuewhen": (it, a) => it.step(K(it, a), () => ({ vals: [] as number[] }), (s) => {
    if (truthy(arg(a, 0, "condition"))) push(s.vals, nArg(a, 1, "source"), 100);
    const occ = Math.max(0, Math.round(nArg(a, 2, "occurrence", 0)));
    return s.vals[s.vals.length - 1 - occ] ?? NaN;
  }),
  "ta.pivothigh": (it, a) => pivot(it, a, "high"),
  "ta.pivotlow": (it, a) => pivot(it, a, "low"),
  "ta.rising": (it, a) => {
    const len = lenArg(a, 1);
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), len + 1);
    return !!w && w.slice(0, -1).every((v) => w[len] > v);
  },
  "ta.falling": (it, a) => {
    const len = lenArg(a, 1);
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), len + 1);
    return !!w && w.slice(0, -1).every((v) => w[len] < v);
  },
  "ta.linreg": (it, a) => {
    const len = lenArg(a, 1);
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), len);
    if (!w || anyNa(w)) return NaN;
    const off = nArg(a, 2, "offset", 0) || 0;
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    w.forEach((y, x) => {
      sx += x;
      sy += y;
      sxy += x * y;
      sxx += x * x;
    });
    const slope = (len * sxy - sx * sy) / (len * sxx - sx * sx || 1);
    const icpt = (sy - slope * sx) / len;
    return icpt + slope * (len - 1 - off);
  },
  "ta.median": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    if (!w || anyNa(w)) return NaN;
    const s = [...w].sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  },
  "ta.vwap": (it, a) => vwap(it, K(it, a), nArg(a, 0, "source")),
  "ta.supertrend": (it, a) => {
    const factor = nArg(a, 0, "factor");
    const len = lenArg(a, 1, "atrPeriod");
    const k = K(it, a);
    const atrV = rma(it, k + "a", trAt(it, it.i), len);
    return it.step(k, () => ({ upper: NaN, lower: NaN, dir: 1, st: NaN }), (s) => {
      if (Number.isNaN(atrV)) return [NaN, NaN];
      const mid = (it.series("high", it.i) + it.series("low", it.i)) / 2;
      const pc = it.series("close", it.i - 1);
      const bu = mid + factor * atrV;
      const bl = mid - factor * atrV;
      const upper = Number.isNaN(s.upper) || bu < s.upper || pc > s.upper ? bu : s.upper;
      const lower = Number.isNaN(s.lower) || bl > s.lower || pc < s.lower ? bl : s.lower;
      const c = it.series("close", it.i);
      let dir = s.dir;
      if (Number.isNaN(s.st)) dir = 1;
      else if (s.st === s.upper) dir = c > upper ? -1 : 1;
      else dir = c < lower ? 1 : -1;
      s.upper = upper;
      s.lower = lower;
      s.dir = dir;
      s.st = dir === -1 ? lower : upper;
      return [s.st, dir];
    });
  },
  "ta.dmi": (it, a) => {
    const diLen = lenArg(a, 0, "diLength");
    const adxLen = lenArg(a, 1, "adxSmoothing");
    const k = K(it, a);
    const up = it.series("high", it.i) - it.series("high", it.i - 1);
    const down = it.series("low", it.i - 1) - it.series("low", it.i);
    const plusDM = Number.isNaN(up) ? NaN : up > down && up > 0 ? up : 0;
    const minusDM = Number.isNaN(down) ? NaN : down > up && down > 0 ? down : 0;
    const tr = rma(it, k + "t", it.i === 0 ? NaN : trAt(it, it.i), diLen);
    const plus = (100 * rma(it, k + "p", plusDM, diLen)) / tr;
    const minus = (100 * rma(it, k + "m", minusDM, diLen)) / tr;
    const sum = plus + minus;
    const adx = rma(it, k + "x", Number.isNaN(sum) ? NaN : sum === 0 ? 0 : (100 * Math.abs(plus - minus)) / sum, adxLen);
    return [plus, minus, adx];
  },
};

export function cross(it: Interp, a: Args, kind: "over" | "under" | "any") {
  const x = nArg(a, 0, "source1");
  const y = nArg(a, 1, "source2");
  return it.step(K(it, a), () => ({ px: NaN, py: NaN }), (s) => {
    const over = x > y && s.px <= s.py;
    const under = x < y && s.px >= s.py;
    s.px = x;
    s.py = y;
    return kind === "over" ? over : kind === "under" ? under : over || under;
  });
}

export function pivot(it: Interp, a: Args, which: "high" | "low") {
  const three = a.pos.length >= 3 || "source" in a.named;
  const src = three ? nArg(a, 0, "source") : it.series(which, it.i);
  const left = Math.max(1, Math.round(three ? nArg(a, 1, "leftbars") : nArg(a, 0, "leftbars")));
  const right = Math.max(1, Math.round(three ? nArg(a, 2, "rightbars") : nArg(a, 1, "rightbars")));
  const w = windowOf(it, K(it, a), src, left + right + 1);
  if (!w || anyNa(w)) return NaN;
  const c = w[left];
  for (let j = 0; j < w.length; j++) {
    if (j === left) continue;
    if (which === "high" ? (j < left ? w[j] >= c : w[j] > c) : j < left ? w[j] <= c : w[j] < c) return NaN;
  }
  return c;
}

export function vwap(it: Interp, key: string, x: number) {
  return it.step(key, () => ({ day: -1, pv: 0, v: 0 }), (s) => {
    const day = Math.floor(it.series("time", it.i) / 86_400_000);
    if (day !== s.day) {
      s.day = day;
      s.pv = 0;
      s.v = 0;
    }
    const vol = it.series("volume", it.i);
    s.pv += x * vol;
    s.v += vol;
    return s.v ? s.pv / s.v : NaN;
  });
}

export function input(it: Interp, a: Args, type: ScriptInputDef["type"]): Val {
  let key = it.inputKeys.get(a.node.id);
  const sourceNames = ["open", "high", "low", "close", "hl2", "hlc3", "ohlc4", "hlcc4", "volume"];
  if (!key) {
    key = `in${it.inputs.length}`;
    it.inputKeys.set(a.node.id, key);
    let def: InputVal;
    if (type === "source") {
      const d = a.node.args[0] ?? a.node.named.defval;
      def = d && d.k === "id" && sourceNames.includes(d.name) ? d.name : "close";
    } else {
      const v = arg(a, 0, "defval");
      def = type === "bool" ? truthy(v) : type === "string" || type === "color" || type === "text_area" ? String(v ?? "") : num(v);
    }
    const opts = arg(a, -1, "options", null);
    it.inputs.push({
      key,
      title: String(arg(a, 1, "title", key)),
      type,
      def,
      min: type === "int" || type === "float" ? num(arg(a, 2, "minval", NaN)) || undefined : undefined,
      max: type === "int" || type === "float" ? num(arg(a, 3, "maxval", NaN)) || undefined : undefined,
      step: type === "int" || type === "float" ? num(arg(a, 4, "step", NaN)) || undefined : undefined,
      options: Array.isArray(opts) ? opts.map(String) : undefined,
    });
  }
  const d = it.inputs.find((x) => x.key === key)!;
  const o = it.req.inputs[key];
  let v: InputVal = d.def;
  if (o !== undefined) {
    if ((d.type === "int" || d.type === "float") && typeof o === "number" && Number.isFinite(o)) v = d.type === "int" ? Math.round(o) : o;
    else if (d.type === "bool" && typeof o === "boolean") v = o;
    else if ((d.type === "string" || d.type === "color" || d.type === "source" || d.type === "text_area") && typeof o === "string") v = o;
  }
  if (typeof v === "number") {
    if (d.min !== undefined) v = Math.max(d.min, v);
    if (d.max !== undefined) v = Math.min(d.max, v);
  }
  if (d.type === "source") return it.series(sourceNames.includes(v as string) ? (v as string) : "close", it.i);
  if (d.type === "color") return isColor(v) ? v : null;
  return v;
}

// ---------------- constants & builtin variables ----------------

export const CONSTANTS: Record<string, Val | ((it: Interp) => Val)> = {
  "math.pi": Math.PI,
  "math.e": Math.E,
  "math.phi": 1.618033988749895,
  "plot.style_line": "line",
  "plot.style_linebr": "line",
  "plot.style_stepline": "step",
  "plot.style_stepline_diamond": "step",
  "plot.style_histogram": "histogram",
  "plot.style_columns": "columns",
  "plot.style_circles": "circles",
  "plot.style_cross": "circles",
  "plot.style_area": "area",
  "plot.style_areabr": "area",
  "hline.style_solid": "solid",
  "hline.style_dashed": "dashed",
  "hline.style_dotted": "dotted",
  "line.style_solid": "solid",
  "line.style_dashed": "dashed",
  "line.style_dotted": "dotted",
  "location.abovebar": "abovebar",
  "location.belowbar": "belowbar",
  "location.top": "top",
  "location.bottom": "bottom",
  "location.absolute": "absolute",
  "size.auto": "auto",
  "size.tiny": "tiny",
  "size.small": "small",
  "size.normal": "normal",
  "size.large": "large",
  "size.huge": "huge",
  "display.all": "all",
  "display.none": "none",
  "display.pane": "pane",
  "display.data_window": "data_window",
  "display.status_line": "status_line",
  "display.price_scale": "price_scale",
  "format.price": "price",
  "format.mintick": "mintick",
  "format.volume": "volume",
  "format.percent": "percent",
  "format.inherit": "inherit",
  "scale.right": "right",
  "scale.left": "left",
  "scale.none": "none",
  "barmerge.gaps_off": "gaps_off",
  "barmerge.gaps_on": "gaps_on",
  "barmerge.lookahead_off": "lookahead_off",
  "barmerge.lookahead_on": "lookahead_on",
  "barstate.isfirst": (it) => it.i === 0,
  "barstate.islast": (it) => it.i === it.n - 1,
  "barstate.isrealtime": (it) => it.i === it.n - 1,
  "barstate.ishistory": (it) => it.i < it.n - 1,
  "barstate.isconfirmed": (it) => it.i < it.n - 1,
  "barstate.isnew": () => true,
  "barstate.islastconfirmedhistory": (it) => it.i === it.n - 2,
  last_bar_index: (it) => it.n - 1,
  "syminfo.ticker": (it) => symInfo(it.req.symbol).ticker,
  "syminfo.tickerid": (it) => `${symInfo(it.req.symbol).prefix}:${symInfo(it.req.symbol).ticker}`,
  "syminfo.prefix": (it) => symInfo(it.req.symbol).prefix,
  "syminfo.mintick": (it) => symInfo(it.req.symbol).mintick,
  "syminfo.pointvalue": 1,
  "syminfo.currency": (it) => symInfo(it.req.symbol).currency,
  "syminfo.type": (it) => symInfo(it.req.symbol).type,
  "syminfo.timezone": "UTC",
  "timeframe.period": (it) => it.req.tf,
  "timeframe.isintraday": (it) => /[mh]$/.test(it.req.tf),
  "timeframe.isdaily": (it) => it.req.tf === "1d",
  "timeframe.isweekly": (it) => it.req.tf === "1w",
  "timeframe.ismonthly": (it) => it.req.tf === "1M",
  "timeframe.multiplier": (it) => parseInt(it.req.tf) || 1,
  year: (it) => new Date(it.series("time", it.i)).getUTCFullYear(),
  month: (it) => new Date(it.series("time", it.i)).getUTCMonth() + 1,
  dayofmonth: (it) => new Date(it.series("time", it.i)).getUTCDate(),
  dayofweek: (it) => new Date(it.series("time", it.i)).getUTCDay() + 1,
  hour: (it) => new Date(it.series("time", it.i)).getUTCHours(),
  minute: (it) => new Date(it.series("time", it.i)).getUTCMinutes(),
  time_close: (it) => it.series("time", it.i + 1),
  "dayofweek.sunday": 1,
  "dayofweek.monday": 2,
  "dayofweek.tuesday": 3,
  "dayofweek.wednesday": 4,
  "dayofweek.thursday": 5,
  "dayofweek.friday": 6,
  "dayofweek.saturday": 7,
};
for (const [k, v] of Object.entries(NAMED)) CONSTANTS[`color.${k}`] = v;
for (const s of ["triangleup", "triangledown", "arrowup", "arrowdown", "circle", "square", "diamond", "cross", "xcross", "flag", "labelup", "labeldown"]) CONSTANTS[`shape.${s}`] = s;

/** Builtin series that need state (written as variables, e.g. `ta.tr`, `ta.vwap`). */
export const VARIABLES: Record<string, (it: Interp, e: Extract<Expr, { k: "id" }>) => Val> = {
  "ta.tr": (it) => trAt(it, it.i),
  "ta.vwap": (it, e) => vwap(it, it.key(e), it.series("hlc3", it.i)),
  "ta.accdist": (it, e) =>
    it.step(it.key(e), () => ({ sum: 0 }), (s) => {
      const h = it.series("high", it.i), l = it.series("low", it.i), c = it.series("close", it.i);
      if (h !== l) s.sum += ((2 * c - l - h) / (h - l)) * it.series("volume", it.i);
      return s.sum;
    }),
  "ta.pvt": (it, e) =>
    it.step(it.key(e), () => ({ sum: 0 }), (s) => {
      const c = it.series("close", it.i), p = it.series("close", it.i - 1);
      if (!Number.isNaN(p) && p) s.sum += ((c - p) / p) * it.series("volume", it.i);
      return s.sum;
    }),
  "ta.obv": (it, e) =>
    it.step(it.key(e), () => ({ sum: 0 }), (s) => {
      const c = it.series("close", it.i);
      const p = it.series("close", it.i - 1);
      if (!Number.isNaN(p)) s.sum += c > p ? it.series("volume", it.i) : c < p ? -it.series("volume", it.i) : 0;
      return s.sum;
    }),
};

/** Lists the names the interpreter understands (for the editor's reference + autocomplete). */
export const SUPPORTED = {
  get functions() {
    return Object.keys(BUILTINS).sort();
  },
  get constants() {
    return Object.keys(CONSTANTS).sort();
  },
  get variables() {
    return [...SERIES, ...Object.keys(VARIABLES)].sort();
  },
};


// =====================================================================
// Reference types: arrays, chart points and drawing objects
// =====================================================================

let objSeq = 0;

export class PArr {
  constructor(public a: Val[]) {}
}
export class PPoint {
  constructor(public index: number, public time: number, public price: number) {}
}
export class PLine {
  id = ++objSeq;
  deleted = false;
  constructor(
    public x1: number, public y1: number, public x2: number, public y2: number,
    public xloc: string, public extend: string, public color: string | null, public style: string, public width: number,
  ) {}
}
export class PLabel {
  id = ++objSeq;
  deleted = false;
  constructor(
    public x: number, public y: number, public text: string, public xloc: string, public yloc: string,
    public color: string | null, public style: string, public textcolor: string | null, public size: string, public align: string,
  ) {}
  tooltip = "";
}
export class PBox {
  id = ++objSeq;
  deleted = false;
  constructor(
    public left: number, public top: number, public right: number, public bottom: number,
    public borderColor: string | null, public borderWidth: number, public borderStyle: string, public extend: string, public xloc: string,
    public bgcolor: string | null, public text: string, public textSize: string, public textColor: string | null, public halign: string, public valign: string,
  ) {}
}
export class PFill {
  id = ++objSeq;
  deleted = false;
  constructor(public l1: PLine, public l2: PLine, public color: string | null) {}
}
export class PTable {
  id = ++objSeq;
  deleted = false;
  cells = new Map<string, { text: string; bg: string | null; color: string | null; size: string; halign: string }>();
  constructor(
    public position: string, public cols: number, public rows: number, public bgcolor: string | null,
    public frameColor: string | null, public frameWidth: number, public borderColor: string | null, public borderWidth: number,
  ) {}
}
/** An object of a user-defined type (`type Point`). */
export class PUdt {
  constructor(public t: TypeDef, public f: Record<string, Val>) {}
  copy() {
    return new PUdt(this.t, { ...this.f });
  }
}
/** A field of a user-defined enum. Compared by identity. */
export class PEnum {
  constructor(public e: EnumDef, public key: string, public title: string) {}
}
/** map<K, V>: insertion-ordered, like Pine's. */
export class PMap {
  m = new Map<unknown, Val>();
  keyOf(k: unknown) {
    return k as Val;
  }
}
/** matrix<T>, stored row-major. */
export class PMatrix {
  constructor(public rows: number, public cols: number, public d: Val[]) {}
  get(r: number, c: number) {
    return this.d[r * this.cols + c];
  }
  set(r: number, c: number, v: Val) {
    this.d[r * this.cols + c] = v;
  }
  row(r: number) {
    return this.d.slice(r * this.cols, (r + 1) * this.cols);
  }
  col(c: number) {
    return Array.from({ length: this.rows }, (_, r) => this.d[r * this.cols + c]);
  }
}
export class PPoly {
  id = ++objSeq;
  deleted = false;
  constructor(
    public points: PPoint[], public curved: boolean, public closed: boolean, public xloc: string,
    public lineColor: string | null, public fillColor: string | null, public lineStyle: string, public lineWidth: number,
  ) {}
}

type PObj = PArr | PPoint | PLine | PLabel | PBox | PFill | PTable | PUdt | PEnum | PMap | PMatrix | PPoly;

const isObj = (v: unknown): v is PObj =>
  v instanceof PArr || v instanceof PPoint || v instanceof PLine || v instanceof PLabel || v instanceof PBox || v instanceof PFill || v instanceof PTable ||
  v instanceof PUdt || v instanceof PEnum || v instanceof PMap || v instanceof PMatrix || v instanceof PPoly;
export const colorOrNull = (v: unknown) => (isColor(v) ? v : null);
export const str = (v: unknown, def = "") => (isNa(v) ? def : String(v));

export function need<T>(v: unknown, cls: new (...a: never[]) => T, what: string): T | null {
  if (isNa(v)) return null;
  if (!(v instanceof cls)) throw new Error(`expected a ${what}`);
  return v;
}

/** Keeps at most `max` live objects, deleting the oldest like Pine does. */
export function prune<T extends { deleted: boolean }>(list: T[], max: number) {
  let alive = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].deleted) continue;
    if (++alive > max) list[i].deleted = true;
  }
  if (list.length > max * 4) {
    const keep = list.filter((x) => !x.deleted);
    list.length = 0;
    list.push(...keep);
  }
}

// =====================================================================
// Time & sessions
// =====================================================================

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const tzFormatters = new Map<string, Intl.DateTimeFormat>();
const offsetCache = new Map<string, number>();

interface Wall {
  y: number; mo: number; d: number; h: number; mi: number; s: number;
  /** 1 = Sunday … 7 = Saturday, as in Pine */
  dow: number;
  /** wall-clock time minus UTC, in ms */
  offset: number;
}

function fixedOffset(tz: string): number | null {
  const m = /^(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i.exec(tz.trim());
  if (!m) return /^(UTC|GMT|Etc\/UTC|Z)$/i.test(tz.trim()) ? 0 : null;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) * 60_000;
}

export function wall(ms: number, tz: string): Wall {
  const fixed = fixedOffset(tz);
  if (fixed !== null) {
    const d = new Date(ms + fixed);
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), dow: d.getUTCDay() + 1, offset: fixed };
  }
  const bucket = `${tz}|${Math.floor(ms / 3_600_000)}`;
  const cached = offsetCache.get(bucket);
  if (cached !== undefined) {
    const d = new Date(ms + cached);
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), dow: d.getUTCDay() + 1, offset: cached };
  }
  let f = tzFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", weekday: "short" });
    tzFormatters.set(tz, f);
  }
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(ms)) o[p.type] = p.value;
  const w = { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second, dow: DOW.indexOf(o.weekday) + 1, offset: 0 };
  w.offset = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000;
  if (offsetCache.size > 50_000) offsetCache.clear();
  // Zone offsets only change on whole hours (DST), so one lookup per hour is exact.
  offsetCache.set(bucket, w.offset);
  return w;
}

const validZones = new Set<string>();
export function tzOf(it: Interp, v: unknown): string {
  const tz = isNa(v) || v === "" ? "UTC" : String(v);
  if (validZones.has(tz) || fixedOffset(tz) !== null) return tz;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    validZones.add(tz);
    return tz;
  } catch {
    it.warn(`Unknown time zone "${tz}", using UTC`);
    return "UTC";
  }
}

/** Parses Pine timeframe strings ("15", "60", "D", "4H", "W", "3M") into a unit and count. */
export function parseTf(tf: string, chartTf: string): { unit: "s" | "m" | "D" | "W" | "M"; n: number } {
  let s = (tf || "").trim();
  if (!s) s = chartTf;
  const binance = /^(\d+)([mhdwM])$/.exec(s); // chart tf like 15m, 4h, 1d, 1w, 1M
  if (binance) {
    const n = +binance[1];
    return binance[2] === "m" ? { unit: "m", n } : binance[2] === "h" ? { unit: "m", n: n * 60 } : binance[2] === "d" ? { unit: "D", n } : binance[2] === "w" ? { unit: "W", n } : { unit: "M", n };
  }
  const m = /^(\d*)([SDWMH]?)$/i.exec(s);
  if (!m) return { unit: "D", n: 1 };
  const n = m[1] ? +m[1] : 1;
  switch (m[2].toUpperCase()) {
    case "S": return { unit: "s", n };
    case "H": return { unit: "m", n: n * 60 };
    case "D": return { unit: "D", n };
    case "W": return { unit: "W", n };
    case "M": return { unit: "M", n };
    default: return { unit: "m", n };
  }
}

/** Start (and next start) of the higher-timeframe period containing `ms`. */
export function period(ms: number, tf: { unit: string; n: number }, tz: string): [number, number] {
  const w = wall(ms, tz);
  const wallMs = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  let start: number;
  let next: number;
  switch (tf.unit) {
    case "s": {
      const len = tf.n * 1000;
      start = Math.floor(wallMs / len) * len;
      next = start + len;
      break;
    }
    case "m": {
      const len = tf.n * 60_000;
      const day = Date.UTC(w.y, w.mo - 1, w.d);
      start = day + Math.floor((wallMs - day) / len) * len;
      next = Math.min(start + len, day + 86_400_000);
      break;
    }
    case "D": {
      const days = Math.floor(Date.UTC(w.y, w.mo - 1, w.d) / 86_400_000);
      start = Math.floor(days / tf.n) * tf.n * 86_400_000;
      next = start + tf.n * 86_400_000;
      break;
    }
    case "W": {
      const monday = Date.UTC(w.y, w.mo - 1, w.d) - ((w.dow + 5) % 7) * 86_400_000;
      start = monday;
      next = monday + 7 * tf.n * 86_400_000;
      break;
    }
    default: {
      const idx = Math.floor((w.y * 12 + w.mo - 1) / tf.n) * tf.n;
      start = Date.UTC(Math.floor(idx / 12), idx % 12, 1);
      const nidx = idx + tf.n;
      next = Date.UTC(Math.floor(nidx / 12), nidx % 12, 1);
    }
  }
  return [start - w.offset, next - w.offset];
}

/** "0930-1600", "2200-0600:23456", "0000-0000" / "24x7" → is `ms` inside? */
export function inSession(ms: number, session: string, tz: string): boolean {
  const s = session.trim();
  if (!s || /^24x7$/i.test(s)) return true;
  const w = wall(ms, tz);
  const mins = w.h * 60 + w.mi;
  for (const part of s.split(",")) {
    const m = /^(\d{2})(\d{2})-(\d{2})(\d{2})(?::(\d+))?$/.exec(part.trim());
    if (!m) continue;
    const a = +m[1] * 60 + +m[2];
    const b = +m[3] * 60 + +m[4];
    const days = m[5] ?? "1234567";
    const overnight = b <= a;
    const inside = a === b ? true : overnight ? mins >= a || mins < b : mins >= a && mins < b;
    if (!inside) continue;
    // For overnight sessions the "day" is the one the session started on.
    const dow = overnight && mins < b ? ((w.dow + 5) % 7) + 1 : w.dow;
    if (days.includes(String(dow))) return true;
  }
  return false;
}

export const chartTfSeconds = (tf: string) => {
  const p = parseTf(tf, tf);
  return p.unit === "s" ? p.n : p.unit === "m" ? p.n * 60 : p.unit === "D" ? p.n * 86400 : p.unit === "W" ? p.n * 604800 : p.n * 2592000;
};

export function timeFn(it: Interp, a: Args, close: boolean): Val {
  const t = it.series("time", it.i);
  if (Number.isNaN(t)) return NaN;
  const tfArg = arg(a, 0, "timeframe", "");
  const session = arg(a, 1, "session", "");
  const tz = tzOf(it, arg(a, 2, "timezone", "UTC"));
  if (!isNa(session) && session !== "" && !inSession(t, String(session), tz)) return NaN;
  const tf = str(tfArg);
  const sameAsChart = !tf || tf === it.req.tf;
  if (sameAsChart) return close ? t + chartTfSeconds(it.req.tf) * 1000 : t;
  const [start, next] = period(t, parseTf(tf, it.req.tf), tz);
  return close ? next : start;
}

function wallPart(it: Interp, a: Args, pick: (w: Wall) => number): Val {
  const t = nArg(a, 0, "time", it.series("time", it.i));
  if (Number.isNaN(t)) return NaN;
  return pick(wall(t, tzOf(it, arg(a, 1, "timezone", "UTC"))));
}

// =====================================================================
// Strings
// =====================================================================

export function numFmt(v: number, fmt: string): string {
  if (Number.isNaN(v)) return "NaN";
  if (fmt === "percent") return `${(v * 100).toFixed(2)}%`;
  if (fmt === "mintick" || fmt === "price") return v.toFixed(Math.abs(v) >= 1 ? 2 : 6).replace(/\.?0+$/, (m) => (m.startsWith(".") ? "" : m));
  if (fmt === "volume") {
    const x = Math.abs(v);
    return x >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : x >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : x >= 1e3 ? `${(v / 1e3).toFixed(2)}K` : v.toFixed(2);
  }
  const m = /^[#,]*0*(?:\.([#0]+))?%?$/.exec(fmt);
  if (m) {
    const dec = m[1] ?? "";
    const min = (dec.match(/0/g) ?? []).length;
    let out = v.toFixed(dec.length);
    if (dec.length > min) out = out.replace(new RegExp(`\\.?0{0,${dec.length - min}}$`), "");
    return fmt.endsWith("%") ? out + "%" : out;
  }
  return String(+v.toFixed(8));
}

export function toStr(v: Val, fmt = ""): string {
  if (typeof v === "number") return fmt ? numFmt(v, fmt) : Number.isNaN(v) ? "NaN" : String(+v.toFixed(8));
  if (v instanceof PArr) return `[${v.a.map((x) => toStr(x)).join(", ")}]`;
  if (isObj(v)) return `<${v.constructor.name.slice(1).toLowerCase()}>`;
  return String(v);
}

export function strFormat(fmt: string, args: Val[]): string {
  return fmt.replace(/\{(\d+)(?:,\s*(number|date|time)(?:,\s*([^}]*))?)?\}/g, (_m, idx: string, type?: string, style?: string) => {
    const v = args[+idx];
    if (v === undefined) return "";
    if (type === "number") return toStr(num(v), (style ?? "#.########").trim() === "integer" ? "#" : (style ?? "#.########").trim());
    if (type === "date" || type === "time") return new Date(num(v)).toISOString().replace("T", " ").slice(0, type === "date" ? 10 : 19);
    return toStr(v);
  });
}

// =====================================================================
// Arrays
// =====================================================================

export const arrOf = (a: Args) => {
  const v = arg(a, 0, "id");
  if (!(v instanceof PArr)) throw new Error(isNa(v) ? "array is na (not created yet)" : "expected an array");
  return v;
};
export const idxOf = (arr: PArr, i: number) => {
  const k = Math.trunc(i) < 0 ? arr.a.length + Math.trunc(i) : Math.trunc(i);
  if (!(k >= 0 && k < arr.a.length)) throw new Error(`index ${i} is out of bounds (size ${arr.a.length})`);
  return k;
};
export const nums = (arr: PArr) => arr.a.map(num).filter((x) => !Number.isNaN(x));
export const newArray = (a: Args) => {
  const size = Math.max(0, Math.trunc(nArg(a, 0, "size", 0)) || 0);
  if (size > 100_000) throw new Error("arrays are limited to 100,000 elements");
  return new PArr(new Array(size).fill(arg(a, 1, "initial_value", NaN)));
};

export const ARRAY_FNS: Record<string, Builtin> = {
  "array.from": (_it, a) => new PArr([...a.pos]),
  "array.size": (_it, a) => arrOf(a).a.length,
  "array.get": (_it, a) => {
    const arr = arrOf(a);
    return arr.a[idxOf(arr, nArg(a, 1, "index"))];
  },
  "array.set": (_it, a) => {
    const arr = arrOf(a);
    arr.a[idxOf(arr, nArg(a, 1, "index"))] = arg(a, 2, "value");
    return NaN;
  },
  "array.push": (_it, a) => {
    const arr = arrOf(a);
    if (arr.a.length >= 100_000) throw new Error("arrays are limited to 100,000 elements");
    arr.a.push(arg(a, 1, "value"));
    return NaN;
  },
  "array.unshift": (_it, a) => (arrOf(a).a.unshift(arg(a, 1, "value")), NaN),
  "array.pop": (_it, a) => {
    const arr = arrOf(a);
    if (!arr.a.length) throw new Error("can't pop from an empty array");
    return arr.a.pop()!;
  },
  "array.shift": (_it, a) => {
    const arr = arrOf(a);
    if (!arr.a.length) throw new Error("can't shift an empty array");
    return arr.a.shift()!;
  },
  "array.insert": (_it, a) => {
    const arr = arrOf(a);
    arr.a.splice(Math.trunc(nArg(a, 1, "index")), 0, arg(a, 2, "value"));
    return NaN;
  },
  "array.remove": (_it, a) => {
    const arr = arrOf(a);
    return arr.a.splice(idxOf(arr, nArg(a, 1, "index")), 1)[0];
  },
  "array.clear": (_it, a) => ((arrOf(a).a.length = 0), NaN),
  "array.includes": (_it, a) => arrOf(a).a.some((x) => x === arg(a, 1, "value") || num(x) === num(arg(a, 1, "value"))),
  "array.indexof": (_it, a) => arrOf(a).a.findIndex((x) => x === arg(a, 1, "value") || num(x) === num(arg(a, 1, "value"))),
  "array.lastindexof": (_it, a) => {
    const arr = arrOf(a).a;
    for (let i = arr.length - 1; i >= 0; i--) if (arr[i] === arg(a, 1, "value") || num(arr[i]) === num(arg(a, 1, "value"))) return i;
    return -1;
  },
  "array.first": (_it, a) => {
    const arr = arrOf(a);
    return arr.a[idxOf(arr, 0)];
  },
  "array.last": (_it, a) => {
    const arr = arrOf(a);
    return arr.a[idxOf(arr, -1)];
  },
  "array.sum": (_it, a) => nums(arrOf(a)).reduce((s, x) => s + x, 0),
  "array.avg": (_it, a) => {
    const x = nums(arrOf(a));
    return x.length ? x.reduce((s, v) => s + v, 0) / x.length : NaN;
  },
  "array.min": (_it, a) => {
    const x = nums(arrOf(a)).sort((p, q) => p - q);
    return x[Math.trunc(nArg(a, 1, "nth", 0)) || 0] ?? NaN;
  },
  "array.max": (_it, a) => {
    const x = nums(arrOf(a)).sort((p, q) => q - p);
    return x[Math.trunc(nArg(a, 1, "nth", 0)) || 0] ?? NaN;
  },
  "array.median": (_it, a) => {
    const x = nums(arrOf(a)).sort((p, q) => p - q);
    if (!x.length) return NaN;
    const m = x.length >> 1;
    return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2;
  },
  "array.stdev": (_it, a) => {
    const x = nums(arrOf(a));
    return x.length ? stdevOf(x, arg(a, 1, "biased", true) !== false) : NaN;
  },
  "array.variance": (_it, a) => {
    const x = nums(arrOf(a));
    return x.length ? stdevOf(x, arg(a, 1, "biased", true) !== false) ** 2 : NaN;
  },
  "array.range": (_it, a) => {
    const x = nums(arrOf(a));
    return x.length ? Math.max(...x) - Math.min(...x) : NaN;
  },
  "array.sort": (_it, a) => {
    const arr = arrOf(a);
    const desc = arg(a, 1, "order", "ascending") === "descending";
    arr.a.sort((p, q) => {
      const r = typeof p === "string" && typeof q === "string" ? p.localeCompare(q) : num(p) - num(q);
      return desc ? -r : r;
    });
    return NaN;
  },
  "array.sort_indices": (_it, a) => {
    const arr = arrOf(a);
    const desc = arg(a, 1, "order", "ascending") === "descending";
    const idx = arr.a.map((_, i) => i).sort((p, q) => (desc ? -1 : 1) * (num(arr.a[p]) - num(arr.a[q])));
    return new PArr(idx);
  },
  "array.reverse": (_it, a) => (arrOf(a).a.reverse(), NaN),
  "array.slice": (_it, a) => {
    const arr = arrOf(a);
    return new PArr(arr.a.slice(Math.trunc(nArg(a, 1, "index_from")), Math.trunc(nArg(a, 2, "index_to"))));
  },
  "array.copy": (_it, a) => new PArr([...arrOf(a).a]),
  "array.concat": (_it, a) => {
    const x = arrOf(a);
    const y = arg(a, 1, "id2");
    if (y instanceof PArr) x.a.push(...y.a);
    return x;
  },
  "array.fill": (_it, a) => {
    const arr = arrOf(a);
    const from = Math.trunc(nArg(a, 2, "index_from", 0)) || 0;
    const to = Number.isNaN(nArg(a, 3, "index_to")) ? arr.a.length : Math.trunc(nArg(a, 3, "index_to"));
    arr.a.fill(arg(a, 1, "value"), from, to);
    return NaN;
  },
  "array.join": (_it, a) => arrOf(a).a.map((x) => toStr(x)).join(str(arg(a, 1, "separator", ""))),
  "array.abs": (_it, a) => new PArr(arrOf(a).a.map((x) => Math.abs(num(x)))),
  "array.every": (_it, a) => arrOf(a).a.every(truthy),
  "array.some": (_it, a) => arrOf(a).a.some(truthy),
  "array.percentrank": (_it, a) => {
    const arr = arrOf(a);
    const v = num(arr.a[idxOf(arr, nArg(a, 1, "index"))]);
    const x = nums(arr);
    return x.length > 1 ? (100 * x.filter((y) => y <= v).length - 100) / (x.length - 1) : NaN;
  },
};
for (const t of ["float", "int", "bool", "string", "color", "line", "label", "box", "table", "linefill"]) ARRAY_FNS[`array.new_${t}`] = (_it, a) => newArray(a);
ARRAY_FNS["array.new"] = (_it, a) => newArray(a);

// =====================================================================
// Drawing objects
// =====================================================================

export const xOf = (v: Val, xloc: string) => (v instanceof PPoint ? (xloc === "bar_time" ? v.time : v.index) : num(v));

export const DRAW_FNS: Record<string, Builtin> = {
  "chart.point.new": (_it, a) => new PPoint(nArg(a, 1, "index"), nArg(a, 0, "time"), nArg(a, 2, "price")),
  "chart.point.from_index": (it, a) => new PPoint(nArg(a, 0, "index"), it.series("time", nArg(a, 0, "index")), nArg(a, 1, "price")),
  "chart.point.from_time": (_it, a) => new PPoint(NaN, nArg(a, 0, "time"), nArg(a, 1, "price")),
  "chart.point.now": (it, a) => new PPoint(it.i, it.series("time", it.i), nArg(a, 0, "price", it.series("close", it.i))),
  "chart.point.copy": (_it, a) => {
    const p = need(arg(a, 0, "id"), PPoint, "chart.point");
    return p ? new PPoint(p.index, p.time, p.price) : NaN;
  },

  // ---- line ----
  "line.new": (it, a) => {
    const viaPoints = arg(a, 0, "first_point") instanceof PPoint;
    const off = viaPoints ? -2 : 0;
    const xloc = str(arg(a, 4 + off, "xloc", "bar_index"));
    const p1 = arg(a, 0, viaPoints ? "first_point" : "x1");
    const p2 = arg(a, viaPoints ? 1 : 2, viaPoints ? "second_point" : "x2");
    const l = new PLine(
      xOf(p1, xloc),
      viaPoints ? (p1 as PPoint).price : nArg(a, 1, "y1"),
      xOf(p2, xloc),
      viaPoints ? (p2 as PPoint).price : nArg(a, 3, "y2"),
      xloc,
      str(arg(a, 5 + off, "extend", "none")),
      colorOrNull(arg(a, 6 + off, "color", "#3b82f6")),
      str(arg(a, 7 + off, "style", "solid")),
      Math.max(1, nArg(a, 8 + off, "width", 1) || 1),
    );
    it.lines.push(l);
    prune(it.lines, it.limits.lines);
    return l;
  },
  "line.delete": (_it, a) => {
    const l = need(arg(a, 0, "id"), PLine, "line");
    if (l) l.deleted = true;
    return NaN;
  },
  "line.copy": (it, a) => {
    const l = need(arg(a, 0, "id"), PLine, "line");
    if (!l) return NaN;
    const c = new PLine(l.x1, l.y1, l.x2, l.y2, l.xloc, l.extend, l.color, l.style, l.width);
    it.lines.push(c);
    prune(it.lines, it.limits.lines);
    return c;
  },
  "line.get_x1": (_it, a) => need(arg(a, 0, "id"), PLine, "line")?.x1 ?? NaN,
  "line.get_x2": (_it, a) => need(arg(a, 0, "id"), PLine, "line")?.x2 ?? NaN,
  "line.get_y1": (_it, a) => need(arg(a, 0, "id"), PLine, "line")?.y1 ?? NaN,
  "line.get_y2": (_it, a) => need(arg(a, 0, "id"), PLine, "line")?.y2 ?? NaN,
  "line.get_price": (_it, a) => {
    const l = need(arg(a, 0, "id"), PLine, "line");
    if (!l) return NaN;
    const x = nArg(a, 1, "x");
    return l.x2 === l.x1 ? l.y1 : l.y1 + ((l.y2 - l.y1) * (x - l.x1)) / (l.x2 - l.x1);
  },
  "linefill.new": (it, a) => {
    const l1 = need(arg(a, 0, "line1"), PLine, "line");
    const l2 = need(arg(a, 1, "line2"), PLine, "line");
    if (!l1 || !l2) return NaN;
    const f = new PFill(l1, l2, colorOrNull(arg(a, 2, "color", "#3b82f633")));
    it.linefills.push(f);
    prune(it.linefills, it.limits.lines);
    return f;
  },
  "linefill.set_color": (_it, a) => {
    const f = need(arg(a, 0, "id"), PFill, "linefill");
    if (f) f.color = colorOrNull(arg(a, 1, "color"));
    return NaN;
  },
  "linefill.delete": (_it, a) => {
    const f = need(arg(a, 0, "id"), PFill, "linefill");
    if (f) f.deleted = true;
    return NaN;
  },

  // ---- label ----
  "label.new": (it, a) => {
    const viaPoint = arg(a, 0, "point") instanceof PPoint;
    const o = viaPoint ? -1 : 0;
    const xloc = str(arg(a, 3 + o, "xloc", "bar_index"));
    const p = arg(a, 0, viaPoint ? "point" : "x");
    const l = new PLabel(
      xOf(p, xloc),
      viaPoint ? (p as PPoint).price : nArg(a, 1, "y"),
      str(arg(a, 2 + o, "text", "")),
      xloc,
      str(arg(a, 4 + o, "yloc", "price")),
      colorOrNull(arg(a, 5 + o, "color", "#3b82f6")),
      str(arg(a, 6 + o, "style", "label_down")),
      colorOrNull(arg(a, 7 + o, "textcolor", "#000000")),
      str(arg(a, 8 + o, "size", "normal")),
      str(arg(a, 9 + o, "textalign", "center")),
    );
    it.labels.push(l);
    prune(it.labels, it.limits.labels);
    return l;
  },
  "label.delete": (_it, a) => {
    const l = need(arg(a, 0, "id"), PLabel, "label");
    if (l) l.deleted = true;
    return NaN;
  },
  "label.copy": (it, a) => {
    const l = need(arg(a, 0, "id"), PLabel, "label");
    if (!l) return NaN;
    const c = new PLabel(l.x, l.y, l.text, l.xloc, l.yloc, l.color, l.style, l.textcolor, l.size, l.align);
    it.labels.push(c);
    prune(it.labels, it.limits.labels);
    return c;
  },
  "label.get_x": (_it, a) => need(arg(a, 0, "id"), PLabel, "label")?.x ?? NaN,
  "label.get_y": (_it, a) => need(arg(a, 0, "id"), PLabel, "label")?.y ?? NaN,
  "label.get_text": (_it, a) => need(arg(a, 0, "id"), PLabel, "label")?.text ?? "",

  // ---- box ----
  "box.new": (it, a) => {
    const viaPoints = arg(a, 0, "top_left") instanceof PPoint;
    const o = viaPoints ? -2 : 0;
    const xloc = str(arg(a, 8 + o, "xloc", "bar_index"));
    const tl = arg(a, 0, viaPoints ? "top_left" : "left");
    const br = arg(a, viaPoints ? 1 : 2, viaPoints ? "bottom_right" : "right");
    const b = new PBox(
      xOf(tl, xloc),
      viaPoints ? (tl as PPoint).price : nArg(a, 1, "top"),
      xOf(br, xloc),
      viaPoints ? (br as PPoint).price : nArg(a, 3, "bottom"),
      colorOrNull(arg(a, 4 + o, "border_color", "#3b82f6")),
      Math.max(0, nArg(a, 5 + o, "border_width", 1) || 0),
      str(arg(a, 6 + o, "border_style", "solid")),
      str(arg(a, 7 + o, "extend", "none")),
      xloc,
      colorOrNull(arg(a, 9 + o, "bgcolor", "#3b82f633")),
      str(arg(a, 10 + o, "text", "")),
      str(arg(a, 11 + o, "text_size", "auto")),
      colorOrNull(arg(a, 12 + o, "text_color", "#000000")),
      str(arg(a, 13 + o, "text_halign", "center")),
      str(arg(a, 14 + o, "text_valign", "center")),
    );
    it.boxes.push(b);
    prune(it.boxes, it.limits.boxes);
    return b;
  },
  "box.delete": (_it, a) => {
    const b = need(arg(a, 0, "id"), PBox, "box");
    if (b) b.deleted = true;
    return NaN;
  },
  "box.copy": (it, a) => {
    const b = need(arg(a, 0, "id"), PBox, "box");
    if (!b) return NaN;
    const c = Object.assign(Object.create(PBox.prototype), b, { id: ++objSeq }) as PBox;
    it.boxes.push(c);
    prune(it.boxes, it.limits.boxes);
    return c;
  },
  "box.get_left": (_it, a) => need(arg(a, 0, "id"), PBox, "box")?.left ?? NaN,
  "box.get_right": (_it, a) => need(arg(a, 0, "id"), PBox, "box")?.right ?? NaN,
  "box.get_top": (_it, a) => need(arg(a, 0, "id"), PBox, "box")?.top ?? NaN,
  "box.get_bottom": (_it, a) => need(arg(a, 0, "id"), PBox, "box")?.bottom ?? NaN,

  // ---- table ----
  "table.new": (it, a) => {
    const t = new PTable(
      str(arg(a, 0, "position", "top_right")),
      Math.max(1, Math.min(100, Math.trunc(nArg(a, 1, "columns", 1)))),
      Math.max(1, Math.min(100, Math.trunc(nArg(a, 2, "rows", 1)))),
      colorOrNull(arg(a, 3, "bgcolor", null)),
      colorOrNull(arg(a, 4, "frame_color", null)),
      nArg(a, 5, "frame_width", 0) || 0,
      colorOrNull(arg(a, 6, "border_color", null)),
      nArg(a, 7, "border_width", 0) || 0,
    );
    it.tables.push(t);
    return t;
  },
  "table.cell": (_it, a) => {
    const t = need(arg(a, 0, "table_id"), PTable, "table");
    if (!t) return NaN;
    const c = Math.trunc(nArg(a, 1, "column"));
    const r = Math.trunc(nArg(a, 2, "row"));
    if (!(c >= 0 && c < t.cols && r >= 0 && r < t.rows)) throw new Error(`cell (${c}, ${r}) is outside the ${t.cols}×${t.rows} table`);
    t.cells.set(`${c},${r}`, {
      text: str(arg(a, 3, "text", "")),
      color: colorOrNull(arg(a, 6, "text_color", "#000000")),
      halign: str(arg(a, 7, "text_halign", "center")),
      size: str(arg(a, 9, "text_size", "normal")),
      bg: colorOrNull(arg(a, 10, "bgcolor", null)),
    });
    return NaN;
  },
  "table.clear": (_it, a) => {
    const t = need(arg(a, 0, "table_id"), PTable, "table");
    t?.cells.clear();
    return NaN;
  },
  "table.delete": (_it, a) => {
    const t = need(arg(a, 0, "table_id"), PTable, "table");
    if (t) t.deleted = true;
    return NaN;
  },
  "table.merge_cells": () => NaN,
  "table.set_position": (_it, a) => {
    const t = need(arg(a, 0, "table_id"), PTable, "table");
    if (t) t.position = str(arg(a, 1, "position"));
    return NaN;
  },
  "table.set_bgcolor": (_it, a) => {
    const t = need(arg(a, 0, "table_id"), PTable, "table");
    if (t) t.bgcolor = colorOrNull(arg(a, 1, "bgcolor"));
    return NaN;
  },
  "table.set_border_color": (_it, a) => {
    const t = need(arg(a, 0, "table_id"), PTable, "table");
    if (t) t.borderColor = colorOrNull(arg(a, 1, "border_color"));
    return NaN;
  },
  "table.set_frame_color": (_it, a) => {
    const t = need(arg(a, 0, "table_id"), PTable, "table");
    if (t) t.frameColor = colorOrNull(arg(a, 1, "frame_color"));
    return NaN;
  },
};

// Generated setters: line.set_x1(id, v), label.set_text(id, v), box.set_bgcolor(id, v)…
const SETTERS: [string, new (...a: never[]) => object, string, string, (v: Val) => unknown][] = [
  ["line", PLine, "x1", "x", num], ["line", PLine, "x2", "x", num], ["line", PLine, "y1", "y", num], ["line", PLine, "y2", "y", num],
  ["line", PLine, "color", "color", colorOrNull], ["line", PLine, "width", "width", num], ["line", PLine, "style", "style", (v) => str(v)],
  ["line", PLine, "extend", "extend", (v) => str(v)], ["line", PLine, "xloc", "xloc", (v) => str(v)],
  ["label", PLabel, "x", "x", num], ["label", PLabel, "y", "y", num], ["label", PLabel, "text", "text", (v) => str(v)],
  ["label", PLabel, "color", "color", colorOrNull], ["label", PLabel, "textcolor", "textcolor", colorOrNull], ["label", PLabel, "style", "style", (v) => str(v)],
  ["label", PLabel, "size", "size", (v) => str(v)], ["label", PLabel, "yloc", "yloc", (v) => str(v)], ["label", PLabel, "textalign", "align", (v) => str(v)],
  ["label", PLabel, "xloc", "xloc", (v) => str(v)], ["label", PLabel, "tooltip", "", () => 0],
  ["box", PBox, "left", "left", num], ["box", PBox, "right", "right", num], ["box", PBox, "top", "top", num], ["box", PBox, "bottom", "bottom", num],
  ["box", PBox, "bgcolor", "bgcolor", colorOrNull], ["box", PBox, "border_color", "borderColor", colorOrNull], ["box", PBox, "border_width", "borderWidth", num],
  ["box", PBox, "border_style", "borderStyle", (v) => str(v)], ["box", PBox, "extend", "extend", (v) => str(v)], ["box", PBox, "text", "text", (v) => str(v)],
  ["box", PBox, "text_color", "textColor", colorOrNull], ["box", PBox, "text_size", "textSize", (v) => str(v)],
  ["box", PBox, "text_halign", "halign", (v) => str(v)], ["box", PBox, "text_valign", "valign", (v) => str(v)],
];
for (const [ns, cls, name, field, conv] of SETTERS) {
  DRAW_FNS[`${ns}.set_${name}`] = (_it, a) => {
    const o = need(arg(a, 0, "id"), cls, ns) as Record<string, unknown> | null;
    if (o && field) o[field] = conv(a.pos[1] ?? Object.values(a.named)[0] ?? NaN);
    return NaN;
  };
}
DRAW_FNS["line.set_xy1"] = (_it, a) => {
  const l = need(arg(a, 0, "id"), PLine, "line");
  if (l) [l.x1, l.y1] = [nArg(a, 1, "x"), nArg(a, 2, "y")];
  return NaN;
};
DRAW_FNS["line.set_xy2"] = (_it, a) => {
  const l = need(arg(a, 0, "id"), PLine, "line");
  if (l) [l.x2, l.y2] = [nArg(a, 1, "x"), nArg(a, 2, "y")];
  return NaN;
};
DRAW_FNS["line.set_first_point"] = (_it, a) => {
  const l = need(arg(a, 0, "id"), PLine, "line");
  const p = arg(a, 1, "point");
  if (l && p instanceof PPoint) [l.x1, l.y1] = [xOf(p, l.xloc), p.price];
  return NaN;
};
DRAW_FNS["line.set_second_point"] = (_it, a) => {
  const l = need(arg(a, 0, "id"), PLine, "line");
  const p = arg(a, 1, "point");
  if (l && p instanceof PPoint) [l.x2, l.y2] = [xOf(p, l.xloc), p.price];
  return NaN;
};
DRAW_FNS["label.set_xy"] = (_it, a) => {
  const l = need(arg(a, 0, "id"), PLabel, "label");
  if (l) [l.x, l.y] = [nArg(a, 1, "x"), nArg(a, 2, "y")];
  return NaN;
};
DRAW_FNS["label.set_point"] = (_it, a) => {
  const l = need(arg(a, 0, "id"), PLabel, "label");
  const p = arg(a, 1, "point");
  if (l && p instanceof PPoint) [l.x, l.y] = [xOf(p, l.xloc), p.price];
  return NaN;
};
DRAW_FNS["box.set_lefttop"] = (_it, a) => {
  const b = need(arg(a, 0, "id"), PBox, "box");
  if (b) [b.left, b.top] = [nArg(a, 1, "left"), nArg(a, 2, "top")];
  return NaN;
};
DRAW_FNS["box.set_rightbottom"] = (_it, a) => {
  const b = need(arg(a, 0, "id"), PBox, "box");
  if (b) [b.right, b.bottom] = [nArg(a, 1, "right"), nArg(a, 2, "bottom")];
  return NaN;
};
for (const [cell, field, conv] of [["text", "text", (v: Val) => str(v)], ["bgcolor", "bg", colorOrNull], ["text_color", "color", colorOrNull], ["text_size", "size", (v: Val) => str(v)], ["text_halign", "halign", (v: Val) => str(v)]] as const) {
  DRAW_FNS[`table.cell_set_${cell}`] = (_it, a) => {
    const t = need(arg(a, 0, "table_id"), PTable, "table");
    if (!t) return NaN;
    const key = `${Math.trunc(nArg(a, 1, "column"))},${Math.trunc(nArg(a, 2, "row"))}`;
    const c = t.cells.get(key) ?? { text: "", bg: null, color: "#000000", size: "normal", halign: "center" };
    (c as Record<string, unknown>)[field] = conv(arg(a, 3, cell));
    t.cells.set(key, c);
    return NaN;
  };
}

// =====================================================================
// Time, strings, casts, extra TA
// =====================================================================

export const MORE_FNS: Record<string, Builtin> = {
  time: (it, a) => timeFn(it, a, false),
  time_close: (it, a) => timeFn(it, a, true),
  time_tradingday: (it) => period(it.series("time", it.i), { unit: "D", n: 1 }, "UTC")[0],
  timestamp: (it, a) => {
    const p = a.pos;
    if (p.length === 1 && typeof p[0] === "string") {
      const t = Date.parse(p[0]);
      return Number.isNaN(t) ? NaN : t;
    }
    const hasTz = typeof p[0] === "string";
    const tz = tzOf(it, hasTz ? p[0] : "UTC");
    const n = (i: number, def = 0) => (p[i + (hasTz ? 1 : 0)] === undefined ? def : num(p[i + (hasTz ? 1 : 0)]));
    const asUtc = Date.UTC(n(0), n(1, 1) - 1, n(2, 1), n(3), n(4), n(5));
    return asUtc - wall(asUtc, tz).offset;
  },
  year: (it, a) => wallPart(it, a, (w) => w.y),
  month: (it, a) => wallPart(it, a, (w) => w.mo),
  dayofmonth: (it, a) => wallPart(it, a, (w) => w.d),
  dayofweek: (it, a) => wallPart(it, a, (w) => w.dow),
  hour: (it, a) => wallPart(it, a, (w) => w.h),
  minute: (it, a) => wallPart(it, a, (w) => w.mi),
  second: (it, a) => wallPart(it, a, (w) => w.s),
  weekofyear: (it, a) =>
    wallPart(it, a, (w) => {
      const d = new Date(Date.UTC(w.y, w.mo - 1, w.d));
      d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
      return Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
    }),
  "timeframe.change": (it, a) => {
    const tf = parseTf(str(arg(a, 0, "timeframe", "")), it.req.tf);
    const t = it.series("time", it.i);
    const p = it.series("time", it.i - 1);
    return Number.isNaN(p) ? true : period(t, tf, "UTC")[0] !== period(p, tf, "UTC")[0];
  },
  "timeframe.in_seconds": (it, a) => chartTfSeconds(str(arg(a, 0, "timeframe", it.req.tf)) || it.req.tf),
  "timeframe.from_seconds": (_it, a) => {
    const s = nArg(a, 0, "seconds");
    return s % 86400 === 0 ? `${s / 86400}D` : s % 60 === 0 ? String(s / 60) : `${s}S`;
  },
  "input.time": (it, a) => num(BUILTINS.input(it, a)),
  max_bars_back: () => NaN,

  // casts
  int: (_it, a) => {
    const v = num(arg(a, 0, "x"));
    return Number.isNaN(v) ? NaN : Math.trunc(v);
  },
  float: (_it, a) => num(arg(a, 0, "x")),
  bool: (_it, a) => truthy(arg(a, 0, "x")),
  color: (_it, a) => colorOrNull(arg(a, 0, "x")),
  string: (_it, a) => toStr(arg(a, 0, "x")),
  line: (_it, a) => arg(a, 0, "x"),
  label: (_it, a) => arg(a, 0, "x"),
  box: (_it, a) => arg(a, 0, "x"),
  table: (_it, a) => arg(a, 0, "x"),

  // strings
  "str.tostring": (_it, a) => toStr(arg(a, 0, "value"), str(arg(a, 1, "format", ""))),
  "str.format": (_it, a) => strFormat(str(arg(a, 0, "formatString")), a.pos.slice(1)),
  "str.format_time": (it, a) => {
    const w = wall(nArg(a, 0, "time"), tzOf(it, arg(a, 2, "timezone", "UTC")));
    const pad = (n: number) => String(n).padStart(2, "0");
    return str(arg(a, 1, "format", "yyyy-MM-dd HH:mm"))
      .replace("yyyy", String(w.y)).replace("MM", pad(w.mo)).replace("dd", pad(w.d)).replace("HH", pad(w.h)).replace("mm", pad(w.mi)).replace("ss", pad(w.s));
  },
  "str.substring": (_it, a) => str(arg(a, 0, "source")).substring(nArg(a, 1, "begin_pos"), Number.isNaN(nArg(a, 2, "end_pos")) ? undefined : nArg(a, 2, "end_pos")),
  "str.replace": (_it, a) => {
    const s = str(arg(a, 0, "source"));
    const target = str(arg(a, 1, "target"));
    const occ = nArg(a, 3, "occurrence", 0) || 0;
    let idx = -1;
    for (let k = 0; k <= occ; k++) {
      idx = s.indexOf(target, idx + 1);
      if (idx < 0) return s;
    }
    return s.slice(0, idx) + str(arg(a, 2, "replacement")) + s.slice(idx + target.length);
  },
  "str.replace_all": (_it, a) => str(arg(a, 0, "source")).split(str(arg(a, 1, "target"))).join(str(arg(a, 2, "replacement"))),
  "str.split": (_it, a) => new PArr(str(arg(a, 0, "string")).split(str(arg(a, 1, "separator")))),
  "str.pos": (_it, a) => {
    const i = str(arg(a, 0, "source")).indexOf(str(arg(a, 1, "str")));
    return i < 0 ? NaN : i;
  },
  "str.startswith": (_it, a) => str(arg(a, 0, "source")).startsWith(str(arg(a, 1, "str"))),
  "str.endswith": (_it, a) => str(arg(a, 0, "source")).endsWith(str(arg(a, 1, "str"))),
  "str.tonumber": (_it, a) => {
    const v = parseFloat(str(arg(a, 0, "string")));
    return Number.isFinite(v) ? v : NaN;
  },
  "str.trim": (_it, a) => str(arg(a, 0, "source")).trim(),
  "str.repeat": (_it, a) => str(arg(a, 0, "source")).repeat(Math.max(0, Math.min(1000, nArg(a, 1, "repeat", 1)))),
  "str.match": (_it, a) => {
    try {
      return new RegExp(str(arg(a, 1, "regex"))).exec(str(arg(a, 0, "source")))?.[0] ?? "";
    } catch {
      return "";
    }
  },

  // misc
  "math.random": (it, a) =>
    it.step(K(it, a), () => ({ seed: (nArg(a, 2, "seed", 42) || 42) >>> 0 }), (s) => {
      s.seed = (s.seed * 1664525 + 1013904223) >>> 0;
      const lo = nArg(a, 0, "min", 0) || 0;
      const hi = Number.isNaN(nArg(a, 1, "max")) ? 1 : nArg(a, 1, "max");
      return lo + (s.seed / 4294967296) * (hi - lo);
    }),
  barcolor: (it, a) => {
    it.barColors ??= new Array(it.n).fill(null);
    it.barColors[it.i] = colorOrNull(arg(a, 0, "color", null));
    return NaN;
  },

  // extra TA
  "ta.swma": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), 4);
    return !w || anyNa(w) ? NaN : (w[0] + 2 * w[1] + 2 * w[2] + w[3]) / 6;
  },
  "ta.alma": (it, a) => {
    const len = lenArg(a, 1);
    const w = windowOf(it, K(it, a), nArg(a, 0, "series"), len);
    if (!w || anyNa(w)) return NaN;
    const offset = nArg(a, 2, "offset", 0.85);
    const sigma = nArg(a, 3, "sigma", 6);
    const m = offset * (len - 1);
    const s = len / sigma;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < len; i++) {
      const wt = Math.exp(-((i - m) ** 2) / (2 * s * s));
      sum += w[i] * wt;
      norm += wt;
    }
    return sum / norm;
  },
  "ta.dev": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    if (!w || anyNa(w)) return NaN;
    const m = mean(w);
    return w.reduce((s, v) => s + Math.abs(v - m), 0) / w.length;
  },
  "ta.range": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    return !w || anyNa(w) ? NaN : Math.max(...w) - Math.min(...w);
  },
  "ta.percentrank": (it, a) => {
    const len = lenArg(a, 1);
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), len + 1);
    if (!w || anyNa(w)) return NaN;
    const cur = w[len];
    return (100 * w.slice(0, len).filter((v) => v <= cur).length) / len;
  },
  "ta.percentile_nearest_rank": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    if (!w || anyNa(w)) return NaN;
    const s = [...w].sort((x, y) => x - y);
    const p = nArg(a, 2, "percentage");
    return s[Math.max(0, Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1))];
  },
  "ta.percentile_linear_interpolation": (it, a) => {
    const w = windowOf(it, K(it, a), nArg(a, 0, "source"), lenArg(a, 1));
    if (!w || anyNa(w)) return NaN;
    const s = [...w].sort((x, y) => x - y);
    const pos = (nArg(a, 2, "percentage") / 100) * (s.length - 1);
    const lo = Math.floor(pos);
    return s[lo] + (s[Math.min(s.length - 1, lo + 1)] - s[lo]) * (pos - lo);
  },
  "ta.correlation": (it, a) => {
    const len = lenArg(a, 2);
    const k = K(it, a);
    const x = windowOf(it, k + "x", nArg(a, 0, "source1"), len);
    const y = windowOf(it, k + "y", nArg(a, 1, "source2"), len);
    if (!x || !y || anyNa(x) || anyNa(y)) return NaN;
    const mx = mean(x);
    const my = mean(y);
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < len; i++) {
      sxy += (x[i] - mx) * (y[i] - my);
      sxx += (x[i] - mx) ** 2;
      syy += (y[i] - my) ** 2;
    }
    return sxy / Math.sqrt(sxx * syy);
  },
  "ta.cmo": (it, a) => {
    const len = lenArg(a, 1);
    const w = windowOf(it, K(it, a), nArg(a, 0, "series"), len + 1);
    if (!w || anyNa(w)) return NaN;
    let up = 0, down = 0;
    for (let i = 1; i < w.length; i++) {
      const d = w[i] - w[i - 1];
      if (d > 0) up += d;
      else down -= d;
    }
    return up + down === 0 ? 0 : (100 * (up - down)) / (up + down);
  },
  "ta.mfi": (it, a) => {
    const len = lenArg(a, 1);
    const k = K(it, a);
    const src = nArg(a, 0, "series");
    const prev = it.step(k + "p", () => ({ last: NaN, cur: NaN }), (s) => {
      s.last = s.cur;
      s.cur = src;
      return s.last;
    });
    const flow = src * it.series("volume", it.i);
    const pos = windowOf(it, k + "u", Number.isNaN(prev) ? NaN : src > prev ? flow : 0, len);
    const neg = windowOf(it, k + "d", Number.isNaN(prev) ? NaN : src < prev ? flow : 0, len);
    if (!pos || !neg || anyNa(pos) || anyNa(neg)) return NaN;
    const up = pos.reduce((s, v) => s + v, 0);
    const dn = neg.reduce((s, v) => s + v, 0);
    return dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
  },
  "ta.wpr": (it, a) => {
    const len = lenArg(a, 0);
    const k = K(it, a);
    const hh = windowOf(it, k + "h", it.series("high", it.i), len);
    const ll = windowOf(it, k + "l", it.series("low", it.i), len);
    if (!hh || !ll) return NaN;
    const hi = Math.max(...hh);
    const lo = Math.min(...ll);
    return hi === lo ? NaN : (100 * (it.series("close", it.i) - hi)) / (hi - lo);
  },
  "ta.tsi": (it, a) => {
    const k = K(it, a);
    const src = nArg(a, 0, "source");
    const prev = it.step(k + "p", () => ({ last: NaN, cur: NaN }), (s) => {
      s.last = s.cur;
      s.cur = src;
      return s.last;
    });
    const m = src - prev;
    const sl = lenArg(a, 1, "short_length");
    const ll = lenArg(a, 2, "long_length");
    const num1 = ema(it, k + "a", ema(it, k + "b", m, ll), sl);
    const den = ema(it, k + "c", ema(it, k + "d", Math.abs(m), ll), sl);
    return den === 0 ? NaN : num1 / den;
  },
  "ta.sar": (it, a) => {
    const start = nArg(a, 0, "start");
    const inc = nArg(a, 1, "inc");
    const max = nArg(a, 2, "max");
    return it.step(K(it, a), () => ({ sar: NaN, ep: NaN, af: 0, up: true, ready: false }), (s) => {
      const h = it.series("high", it.i);
      const l = it.series("low", it.i);
      if (!s.ready) {
        if (it.i < 1) return NaN;
        s.up = it.series("close", it.i) >= it.series("close", it.i - 1);
        s.sar = s.up ? it.series("low", it.i - 1) : it.series("high", it.i - 1);
        s.ep = s.up ? h : l;
        s.af = start;
        s.ready = true;
        return s.sar;
      }
      let sar = s.sar + s.af * (s.ep - s.sar);
      if (s.up) {
        sar = Math.min(sar, it.series("low", it.i - 1), it.series("low", it.i - 2) || Infinity);
        if (l < sar) {
          s.up = false;
          sar = s.ep;
          s.ep = l;
          s.af = start;
        } else if (h > s.ep) {
          s.ep = h;
          s.af = Math.min(max, s.af + inc);
        }
      } else {
        sar = Math.max(sar, it.series("high", it.i - 1), it.series("high", it.i - 2) || -Infinity);
        if (h > sar) {
          s.up = true;
          sar = s.ep;
          s.ep = h;
          s.af = start;
        } else if (l < s.ep) {
          s.ep = l;
          s.af = Math.min(max, s.af + inc);
        }
      }
      s.sar = sar;
      return sar;
    });
  },
  "ta.max": (it, a) => it.step(K(it, a), () => ({ m: -Infinity }), (s) => ((s.m = Math.max(s.m, nArg(a, 0, "source"))), s.m)),
  "ta.min": (it, a) => it.step(K(it, a), () => ({ m: Infinity }), (s) => ((s.m = Math.min(s.m, nArg(a, 0, "source"))), s.m)),
};

Object.assign(BUILTINS, ARRAY_FNS, DRAW_FNS, MORE_FNS);
installExtras();

Object.assign(CONSTANTS, {
  "xloc.bar_index": "bar_index",
  "xloc.bar_time": "bar_time",
  "yloc.price": "price",
  "yloc.abovebar": "abovebar",
  "yloc.belowbar": "belowbar",
  "extend.none": "none",
  "extend.left": "left",
  "extend.right": "right",
  "extend.both": "both",
  "line.style_arrow_left": "solid",
  "line.style_arrow_right": "solid",
  "line.style_arrow_both": "solid",
  "text.align_left": "left",
  "text.align_center": "center",
  "text.align_right": "right",
  "text.align_top": "top",
  "text.align_bottom": "bottom",
  "text.wrap_auto": "auto",
  "text.wrap_none": "none",
  "font.family_default": "default",
  "font.family_monospace": "monospace",
  "order.ascending": "ascending",
  "order.descending": "descending",
  "position.top_left": "top_left",
  "position.top_center": "top_center",
  "position.top_right": "top_right",
  "position.middle_left": "middle_left",
  "position.middle_center": "middle_center",
  "position.middle_right": "middle_right",
  "position.bottom_left": "bottom_left",
  "position.bottom_center": "bottom_center",
  "position.bottom_right": "bottom_right",
  "session.regular": "regular",
  "session.extended": "extended",
  "session.ismarket": true,
  "session.ispremarket": false,
  "session.ispostmarket": false,
  "adjustment.none": "none",
  "adjustment.splits": "splits",
  "adjustment.dividends": "dividends",
  "currency.USD": "USD",
  "currency.USDT": "USDT",
  "syminfo.timezone": "Etc/UTC",
  "syminfo.session": "24x7",
  "syminfo.description": (it: Interp) => it.req.symbol,
  "syminfo.basecurrency": (it: Interp) => symInfo(it.req.symbol).base,
  "syminfo.volumetype": "base",
  "timeframe.main_period": (it: Interp) => it.req.tf,
  "chart.bg_color": "#0d0b1f",
  "chart.fg_color": "#eceaff",
  "chart.is_standard": true,
  "chart.is_heikinashi": false,
  "chart.left_visible_bar_time": (it: Interp) => it.series("time", 0),
  "chart.right_visible_bar_time": (it: Interp) => it.series("time", it.n - 1),
});
for (const s of ["none", "xcross", "cross", "triangleup", "triangledown", "flag", "circle", "arrowup", "arrowdown", "label_up", "label_down", "label_left", "label_right", "label_lower_left", "label_lower_right", "label_upper_left", "label_upper_right", "label_center", "square", "diamond", "text_outline"]) CONSTANTS[`label.style_${s}`] = s;

export function runScript(req: RunRequest): ScriptResult {
  const it = new Interp(req, req.bars);
  return it.run();
}
