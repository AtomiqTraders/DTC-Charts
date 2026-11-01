// Strategy backtesting: Pine's broker emulator.
//
// Orders placed while the script runs on bar i are filled from bar i+1 onward
// (or at bar i's close with process_orders_on_close). Within a bar, price is
// assumed to travel open → nearer extreme → farther extreme → close, which is
// the same assumption TradingView's emulator makes. Market and stop orders
// take slippage; every fill pays commission.

import { arg, isNa, nArg, num, truthy, type Args, type Builtin, type Interp, type Val } from "./interp";

type Dir = 1 | -1;

interface Order {
  id: string;
  kind: "entry" | "order";
  dir: Dir;
  /** Contracts; NaN = the strategy's default quantity at fill time. */
  qty: number;
  limit: number;
  stop: number;
  oca: string;
  ocaType: string;
  comment: string;
  alert: string;
  bar: number;
}

interface CloseOrder {
  id: string | null; // null = close all
  qty: number;
  qtyPct: number;
  comment: string;
  alert: string;
  bar: number;
}

interface ExitSpec {
  id: string;
  fromEntry: string;
  qty: number;
  qtyPct: number;
  profit: number; // ticks
  limit: number; // price
  loss: number; // ticks
  stop: number; // price
  trailPrice: number;
  trailPoints: number;
  trailOffset: number;
  oca: string;
  comment: string;
  commentProfit: string;
  commentLoss: string;
  commentTrailing: string;
  alert: string;
  bar: number;
  /** Trades this exit has been attached to; once all close the exit is spent. */
  attached: Set<Trade>;
}

interface Trade {
  entryId: string;
  dir: Dir;
  qty: number;
  entryPrice: number;
  entryBar: number;
  entryTime: number;
  entryComment: string;
  commission: number;
  /** Best and worst unrealised P/L seen, in account currency. */
  runup: number;
  drawdown: number;
  /** Trailing-stop state per exit id. */
  trail: Map<string, { active: boolean; best: number }>;
}

interface ClosedTrade extends Trade {
  exitId: string;
  exitPrice: number;
  exitBar: number;
  exitTime: number;
  exitComment: string;
  profit: number;
  exitCommission: number;
}

export interface StrategyFill {
  bar: number;
  time: number;
  price: number;
  qty: number;
  /** +1 buy, -1 sell */
  side: Dir;
  id: string;
  comment: string;
  /** Position size after this fill. */
  position: number;
}

export interface StrategyReport {
  currency: string;
  initialCapital: number;
  netProfit: number;
  grossProfit: number;
  grossLoss: number;
  commission: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  maxRunup: number;
  buyHold: number;
  totalTrades: number;
  wins: number;
  losses: number;
  evens: number;
  openTrades: number;
  openProfit: number;
  avgTrade: number;
  avgWin: number;
  avgLoss: number;
  largestWin: number;
  largestLoss: number;
  avgBarsInTrade: number;
  profitFactor: number;
  sharpe: number;
  sortino: number;
  maxContractsHeld: number;
  equity: number[];
  drawdown: number[];
  times: number[];
  trades: {
    n: number; dir: "long" | "short"; entryId: string; exitId: string; entryTime: number; exitTime: number; entryPrice: number; exitPrice: number;
    qty: number; profit: number; profitPct: number; cumProfit: number; runup: number; drawdown: number; entryComment: string; exitComment: string; open: boolean;
  }[];
  fills: StrategyFill[];
}

export class StrategyEngine {
  // ---- settings from strategy(...) ----
  initialCapital = 1_000_000;
  currency = "USD";
  pyramiding = 1;
  qtyType = "fixed";
  qtyValue = 1;
  commissionType = "percent";
  commissionValue = 0;
  slippage = 0; // ticks
  processOnClose = false;
  closeRule = "FIFO";
  marginLong = 100;
  marginShort = 100;
  fillLimitsAssumption = 0; // ticks a limit must be crossed by
  riskFreeRate = 2;

  // ---- state ----
  orders: Order[] = [];
  closes: CloseOrder[] = [];
  exits = new Map<string, ExitSpec>();
  open: Trade[] = [];
  closed: ClosedTrade[] = [];
  fills: StrategyFill[] = [];
  netProfit = 0;
  grossProfit = 0;
  grossLoss = 0;
  commissionPaid = 0;
  peakEquity = 0;
  maxDrawdown = 0;
  maxDrawdownPct = 0;
  troughEquity = 0;
  maxRunup = 0;
  maxRunupPct = 0;
  maxHeldAll = 0;
  maxHeldLong = 0;
  maxHeldShort = 0;
  equityCurve: number[] = [];
  ddCurve: number[] = [];

  // ---- risk rules ----
  allowDir: "all" | "long" | "short" = "all";
  maxPosition = Infinity;
  riskMaxDrawdown: { value: number; type: string } | null = null;
  maxIntradayLoss: { value: number; type: string } | null = null;
  maxConsLossDays = Infinity;
  maxIntradayFills = Infinity;
  halted = false;
  private dayKey = -1;
  private dayStartEquity = 0;
  private dayFills = 0;
  private lossDays = 0;
  private lastDayProfit = 0;

  constructor(private it: Interp) {
    this.peakEquity = this.initialCapital;
    this.troughEquity = this.initialCapital;
  }

  configure(a: Args) {
    const s = (name: string, def: Val) => arg(a, -1, name, def);
    this.initialCapital = num(s("initial_capital", 1_000_000)) || 1_000_000;
    this.currency = String(s("currency", "NONE")) === "NONE" ? "USD" : String(s("currency", "USD"));
    this.pyramiding = Math.max(1, Math.round(num(s("pyramiding", 0)) || 0));
    this.qtyType = String(s("default_qty_type", "fixed"));
    this.qtyValue = num(s("default_qty_value", 1));
    if (!(this.qtyValue > 0)) this.qtyValue = 1;
    this.commissionType = String(s("commission_type", "percent"));
    this.commissionValue = num(s("commission_value", 0)) || 0;
    this.slippage = Math.max(0, num(s("slippage", 0)) || 0);
    this.processOnClose = truthy(s("process_orders_on_close", false));
    this.closeRule = String(s("close_entries_rule", "FIFO")).toUpperCase();
    this.marginLong = num(s("margin_long", 100)) || 100;
    this.marginShort = num(s("margin_short", 100)) || 100;
    this.fillLimitsAssumption = Math.max(0, num(s("backtest_fill_limits_assumption", 0)) || 0);
    this.riskFreeRate = num(s("risk_free_rate", 2)) || 0;
    this.peakEquity = this.troughEquity = this.initialCapital;
    this.dayStartEquity = this.initialCapital;
  }

  // ---------- helpers ----------

  private get tick() {
    const t = num(this.it.constant("syminfo.mintick"));
    return t > 0 ? t : 0.01;
  }
  private bar(i: number) {
    const b = this.it.bars;
    return { o: b.open[i], h: b.high[i], l: b.low[i], c: b.close[i], t: b.time[i] * 1000 };
  }
  get position() {
    return this.open.reduce((s, t) => s + t.qty * t.dir, 0);
  }
  get avgPrice() {
    const q = this.open.reduce((s, t) => s + t.qty, 0);
    return q ? this.open.reduce((s, t) => s + t.qty * t.entryPrice, 0) / q : NaN;
  }
  openProfitAt(price: number) {
    return this.open.reduce((s, t) => s + (price - t.entryPrice) * t.dir * t.qty, 0);
  }
  get openProfit() {
    const c = this.it.series("close", this.it.i);
    return Number.isNaN(c) ? 0 : this.openProfitAt(c);
  }
  get equity() {
    return this.initialCapital + this.netProfit + this.openProfit;
  }

  defaultQty(price: number) {
    if (!(price > 0)) return NaN;
    const eq = this.initialCapital + this.netProfit;
    let q: number;
    if (this.qtyType === "cash") q = this.qtyValue / price;
    else if (this.qtyType === "percent_of_equity") q = (eq * this.qtyValue) / 100 / price;
    else q = this.qtyValue;
    // Crypto and fractional instruments allow fractional contracts; keep 8 decimals like TradingView.
    return Math.floor(q * 1e8) / 1e8;
  }

  private commissionFor(qty: number, price: number) {
    if (!this.commissionValue) return 0;
    if (this.commissionType === "cash_per_contract") return qty * this.commissionValue;
    if (this.commissionType === "cash_per_order") return this.commissionValue;
    return (qty * price * this.commissionValue) / 100;
  }

  private record(bar: number, price: number, qty: number, side: Dir, id: string, comment: string) {
    this.fills.push({ bar, time: this.bar(bar).t, price, qty, side, id, comment, position: this.position });
    this.dayFills++;
  }

  // ---------- order placement (called by the script) ----------

  placeEntry(o: Omit<Order, "bar">) {
    if (this.halted) return;
    // Same id replaces a pending order (that's how scripts move limit entries).
    this.orders = this.orders.filter((x) => x.id !== o.id);
    this.orders.push({ ...o, bar: this.it.i });
  }

  placeClose(c: Omit<CloseOrder, "bar">, immediately: boolean) {
    if (immediately) {
      const i = this.it.i;
      this.execClose({ ...c, bar: i }, this.bar(i).c, i, false);
      return;
    }
    this.closes = this.closes.filter((x) => x.id !== c.id);
    this.closes.push({ ...c, bar: this.it.i });
  }

  placeExit(e: Omit<ExitSpec, "bar" | "attached">) {
    const prev = this.exits.get(e.id + "|" + e.fromEntry);
    this.exits.set(e.id + "|" + e.fromEntry, { ...e, bar: this.it.i, attached: prev?.attached ?? new Set() });
  }

  cancel(id: string | null) {
    if (id === null) {
      this.orders = [];
      this.closes = [];
      this.exits.clear();
      return;
    }
    this.orders = this.orders.filter((o) => o.id !== id);
    this.closes = this.closes.filter((o) => o.id !== id);
    for (const k of [...this.exits.keys()]) if (this.exits.get(k)!.id === id) this.exits.delete(k);
  }

  // ---------- fills ----------

  /** Opens/increases/reduces/reverses the position by a filled entry or order. */
  private execOrder(o: Order, price: number, i: number) {
    const pos = this.position;
    let qty = Number.isNaN(o.qty) ? this.defaultQty(price) : o.qty;
    if (!(qty > 0)) return false;
    // Direction allowed by strategy.risk.allow_entry_in: an entry against it only closes.
    const blocked = o.kind === "entry" && this.allowDir !== "all" && ((this.allowDir === "long" && o.dir === -1) || (this.allowDir === "short" && o.dir === 1));
    if (o.kind === "entry") {
      if (pos !== 0 && Math.sign(pos) === o.dir) {
        // Pyramiding limit counts open entries in this direction.
        if (this.open.length >= this.pyramiding) return false;
      }
      if (pos !== 0 && Math.sign(pos) !== o.dir) {
        // Reverse: close everything first.
        this.closeQty(Math.abs(pos), price, i, o.id, o.comment, null);
        if (blocked) return true;
      } else if (blocked) return false;
    } else if (pos !== 0 && Math.sign(pos) !== o.dir) {
      // strategy.order against the position reduces it first.
      const reduce = Math.min(qty, Math.abs(pos));
      this.closeQty(reduce, price, i, o.id, o.comment, null);
      qty -= reduce;
      if (qty <= 1e-12) return true;
    }
    if (Math.abs(this.position) + qty > this.maxPosition) qty = Math.max(0, this.maxPosition - Math.abs(this.position));
    if (qty <= 1e-12) return false;
    const fee = this.commissionFor(qty, price);
    this.commissionPaid += fee;
    const b = this.bar(i);
    this.open.push({
      entryId: o.id, dir: o.dir, qty, entryPrice: price, entryBar: i, entryTime: b.t, entryComment: o.comment,
      commission: fee, runup: 0, drawdown: 0, trail: new Map(),
    });
    this.record(i, price, qty, o.dir, o.id, o.comment || o.id);
    this.trackHeld();
    return true;
  }

  private trackHeld() {
    const pos = this.position;
    this.maxHeldAll = Math.max(this.maxHeldAll, Math.abs(pos));
    if (pos > 0) this.maxHeldLong = Math.max(this.maxHeldLong, pos);
    if (pos < 0) this.maxHeldShort = Math.max(this.maxHeldShort, -pos);
  }

  /** Closes `qty` contracts, FIFO (or only trades of `entryId` when given). */
  private closeQty(qty: number, price: number, i: number, exitId: string, comment: string, entryId: string | null, which?: Trade) {
    let left = qty;
    const pool = which ? [which] : this.open.filter((t) => entryId === null || t.entryId === entryId);
    let side: Dir | 0 = 0;
    for (const t of pool) {
      if (left <= 1e-12) break;
      const q = Math.min(t.qty, left);
      left -= q;
      side = (-t.dir) as Dir;
      this.closePart(t, q, price, i, exitId, comment);
    }
    if (side) this.record(i, price, qty - left, side, exitId, comment || exitId);
    this.open = this.open.filter((t) => t.qty > 1e-12);
  }

  private closePart(t: Trade, q: number, price: number, i: number, exitId: string, comment: string) {
    const share = q / t.qty;
    const entryFee = t.commission * share;
    const exitFee = this.commissionFor(q, price);
    this.commissionPaid += exitFee;
    const gross = (price - t.entryPrice) * t.dir * q;
    const profit = gross - entryFee - exitFee;
    this.netProfit += profit;
    if (profit > 0) this.grossProfit += profit;
    else this.grossLoss += -profit;
    const b = this.bar(i);
    this.closed.push({
      ...t, qty: q, commission: entryFee, runup: t.runup * share, drawdown: t.drawdown * share,
      exitId, exitPrice: price, exitBar: i, exitTime: b.t, exitComment: comment, profit, exitCommission: exitFee,
    });
    t.qty -= q;
    t.commission -= entryFee;
    t.runup -= t.runup * share;
    t.drawdown -= t.drawdown * share;
  }

  private execClose(c: CloseOrder, price: number, i: number, slip: boolean) {
    const pool = this.open.filter((t) => c.id === null || t.entryId === c.id);
    const total = pool.reduce((s, t) => s + t.qty, 0);
    if (!total) return false;
    let qty = total;
    if (!Number.isNaN(c.qty)) qty = Math.min(total, c.qty);
    else if (!Number.isNaN(c.qtyPct)) qty = (total * Math.max(0, Math.min(100, c.qtyPct))) / 100;
    const dir = pool[0].dir;
    const p = slip ? price - dir * this.slippage * this.tick : price;
    this.closeQty(qty, p, i, c.id === null ? "Close all" : c.id, c.comment, c.id);
    return true;
  }

  // ---------- per-bar processing ----------

  beforeBar(i: number) {
    if (i === 0) return;
    this.newDay(i);
    const b = this.bar(i);
    // 1) Market orders from the previous bar fill at this bar's open.
    if (!this.processOnClose) this.fillMarket(i, b.o, true);
    // 2) Walk the intrabar path for limit/stop entries and exit brackets.
    const path = Math.abs(b.h - b.o) <= Math.abs(b.o - b.l) ? [b.o, b.h, b.l, b.c] : [b.o, b.l, b.h, b.c];
    for (let s = 0; s < 3; s++) this.walk(path[s], path[s + 1], i, s === 0);
    this.updateExtremes(i);
  }

  afterBar(i: number) {
    if (this.processOnClose) this.fillMarket(i, this.bar(i).c, false);
    // Exits placed this bar with a price already crossed fill on the next bar's walk.
    this.updateCurves(i);
    this.checkRisk(i);
  }

  private fillMarket(i: number, price: number, atOpen: boolean) {
    const due = (bar: number) => (atOpen ? bar < i : bar <= i);
    for (const c of this.closes.filter((x) => due(x.bar))) this.execClose(c, price, i, true);
    this.closes = this.closes.filter((x) => !due(x.bar));
    const market = this.orders.filter((o) => due(o.bar) && Number.isNaN(o.limit) && Number.isNaN(o.stop));
    for (const o of market) {
      this.orders = this.orders.filter((x) => x !== o);
      const p = price + o.dir * this.slippage * this.tick;
      if (this.execOrder(o, p, i)) this.applyOca(o);
    }
  }

  private applyOca(o: { oca: string; ocaType?: string; id: string }) {
    if (!o.oca) return;
    const type = (o as Order).ocaType ?? "none";
    if (type === "cancel") this.orders = this.orders.filter((x) => x.oca !== o.oca);
    // "reduce" shrinks the others by the filled qty; approximate by cancelling fully-matched ones.
    if (type === "reduce") this.orders = this.orders.filter((x) => x.oca !== o.oca || x.id === o.id);
  }

  /** Price moves from a to b within bar i: fill whatever it touches, nearest first. */
  private walk(a: number, b: number, i: number, first: boolean) {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const up = b >= a;
    const assume = this.fillLimitsAssumption * this.tick;
    for (let guard = 0; guard < 50; guard++) {
      type Hit = { at: number; price: number; run(): void };
      const hits: Hit[] = [];
      // Pending limit/stop entries & orders placed on earlier bars.
      for (const o of this.orders) {
        if (o.bar >= i) continue;
        const hasLimit = !Number.isNaN(o.limit);
        const hasStop = !Number.isNaN(o.stop);
        let trigger = NaN;
        let fill = NaN;
        if (hasStop && !hasLimit) {
          // Buy stop fills when price rises to it; sell stop when it falls to it.
          if (o.dir === 1 ? hi >= o.stop && (up || (first && a >= o.stop)) : lo <= o.stop && (!up || (first && a <= o.stop))) {
            trigger = first && (o.dir === 1 ? a >= o.stop : a <= o.stop) ? a : o.stop;
            fill = (first && (o.dir === 1 ? a > o.stop : a < o.stop) ? a : o.stop) + o.dir * this.slippage * this.tick;
          }
        } else if (hasLimit) {
          if (hasStop && !(o as Order & { stopHit?: boolean }).stopHit) {
            // Stop-limit: the stop must trigger first, then it's a limit order.
            const hit = o.dir === 1 ? hi >= o.stop : lo <= o.stop;
            if (hit) (o as Order & { stopHit?: boolean }).stopHit = true;
            continue;
          }
          if (o.dir === 1 ? lo <= o.limit - assume && (!up || first) : hi >= o.limit + assume && (up || first)) {
            const gapped = first && (o.dir === 1 ? a <= o.limit : a >= o.limit);
            trigger = gapped ? a : o.limit;
            fill = gapped ? a : o.limit;
          }
        }
        if (!Number.isNaN(trigger)) {
          hits.push({
            at: Math.abs(trigger - a),
            price: fill,
            run: () => {
              this.orders = this.orders.filter((x) => x !== o);
              if (this.execOrder(o, fill, i)) this.applyOca(o);
            },
          });
        }
      }
      // Exit brackets on open trades.
      for (const ex of this.exits.values()) {
        for (const t of this.open) {
          if (ex.fromEntry && t.entryId !== ex.fromEntry) continue;
          ex.attached.add(t);
          const levels = this.levels(ex, t);
          const consider = (price: number, isLoss: boolean, label: string) => {
            if (Number.isNaN(price)) return;
            const touched = t.dir === 1 ? (isLoss ? lo <= price : hi >= price) : isLoss ? hi >= price : lo <= price;
            if (!touched) return;
            const gapped = first && (t.dir === 1 ? (isLoss ? a <= price : a >= price) : isLoss ? a >= price : a <= price);
            const px = gapped ? a : price;
            const fillPx = isLoss ? px - t.dir * this.slippage * this.tick : px;
            hits.push({
              at: Math.abs(px - a),
              price: fillPx,
              run: () => {
                if (!this.open.includes(t)) return;
                const q = this.exitQty(ex, t);
                this.closeQty(q, fillPx, i, ex.id, label || ex.comment || ex.id, null, t);
                this.open = this.open.filter((x) => x.qty > 1e-12);
              },
            });
          };
          consider(levels.tp, false, ex.commentProfit || ex.comment);
          consider(levels.sl, true, ex.commentLoss || ex.comment);
          consider(levels.trail, true, ex.commentTrailing || ex.comment);
        }
      }
      if (!hits.length) break;
      hits.sort((x, y) => x.at - y.at);
      hits[0].run();
      this.trackHeld();
    }
    // Trailing stops follow the best price reached on this leg.
    for (const ex of this.exits.values()) {
      if (Number.isNaN(ex.trailOffset)) continue;
      for (const t of this.open) {
        if (ex.fromEntry && t.entryId !== ex.fromEntry) continue;
        const st = t.trail.get(ex.id) ?? { active: false, best: NaN };
        const act = !Number.isNaN(ex.trailPrice) ? ex.trailPrice : !Number.isNaN(ex.trailPoints) ? t.entryPrice + t.dir * ex.trailPoints * this.tick : NaN;
        const best = t.dir === 1 ? hi : lo;
        if (!st.active && !Number.isNaN(act) && (t.dir === 1 ? best >= act : best <= act)) st.active = true;
        if (st.active) st.best = Number.isNaN(st.best) ? best : t.dir === 1 ? Math.max(st.best, best) : Math.min(st.best, best);
        t.trail.set(ex.id, st);
      }
    }
    // Spent exits: attached to trades that have all closed.
    for (const [k, ex] of this.exits) if (ex.attached.size && [...ex.attached].every((t) => !this.open.includes(t))) this.exits.delete(k);
  }

  private levels(ex: ExitSpec, t: Trade) {
    const tick = this.tick;
    const tp = !Number.isNaN(ex.limit) ? ex.limit : !Number.isNaN(ex.profit) ? t.entryPrice + t.dir * ex.profit * tick : NaN;
    const sl = !Number.isNaN(ex.stop) ? ex.stop : !Number.isNaN(ex.loss) ? t.entryPrice - t.dir * ex.loss * tick : NaN;
    let trail = NaN;
    const st = t.trail.get(ex.id);
    if (st?.active && !Number.isNaN(ex.trailOffset)) trail = st.best - t.dir * ex.trailOffset * tick;
    return { tp, sl, trail };
  }

  private exitQty(ex: ExitSpec, t: Trade) {
    if (!Number.isNaN(ex.qty)) return Math.min(t.qty, ex.qty);
    if (!Number.isNaN(ex.qtyPct)) return (t.qty * Math.max(0, Math.min(100, ex.qtyPct))) / 100;
    return t.qty;
  }

  private updateExtremes(i: number) {
    const b = this.bar(i);
    for (const t of this.open) {
      const fav = ((t.dir === 1 ? b.h : b.l) - t.entryPrice) * t.dir * t.qty;
      const adv = ((t.dir === 1 ? b.l : b.h) - t.entryPrice) * t.dir * t.qty;
      t.runup = Math.max(t.runup, fav);
      t.drawdown = Math.max(t.drawdown, -adv);
    }
  }

  private updateCurves(i: number) {
    const b = this.bar(i);
    const base = this.initialCapital + this.netProfit;
    const eqClose = base + this.openProfitAt(b.c);
    const pos = this.position;
    const eqWorst = base + (pos ? this.openProfitAt(pos > 0 ? b.l : b.h) : 0);
    const eqBest = base + (pos ? this.openProfitAt(pos > 0 ? b.h : b.l) : 0);
    if (eqBest > this.peakEquity) this.peakEquity = eqBest;
    const dd = this.peakEquity - eqWorst;
    if (dd > this.maxDrawdown) {
      this.maxDrawdown = dd;
      this.maxDrawdownPct = this.peakEquity ? (dd / this.peakEquity) * 100 : 0;
    }
    if (eqWorst < this.troughEquity) this.troughEquity = eqWorst;
    const ru = eqBest - this.troughEquity;
    if (ru > this.maxRunup) {
      this.maxRunup = ru;
      this.maxRunupPct = this.troughEquity ? (ru / this.troughEquity) * 100 : 0;
    }
    this.equityCurve[i] = eqClose;
    this.ddCurve[i] = -(Math.max(this.peakEquity, eqClose) - eqClose);
  }

  private newDay(i: number) {
    const day = Math.floor(this.bar(i).t / 86_400_000);
    if (day === this.dayKey) return;
    if (this.dayKey !== -1) {
      const dayProfit = this.initialCapital + this.netProfit - this.dayStartEquity;
      this.lossDays = dayProfit < 0 ? this.lossDays + 1 : 0;
      this.lastDayProfit = dayProfit;
      if (this.lossDays >= this.maxConsLossDays) this.halt(i, "max consecutive loss days");
    }
    this.dayKey = day;
    this.dayStartEquity = this.initialCapital + this.netProfit;
    this.dayFills = 0;
  }

  private checkRisk(i: number) {
    if (this.halted) return;
    const eq = this.initialCapital + this.netProfit + this.openProfitAt(this.bar(i).c);
    if (this.riskMaxDrawdown) {
      const lim = this.riskMaxDrawdown.type === "percent_of_equity" ? (this.peakEquity * this.riskMaxDrawdown.value) / 100 : this.riskMaxDrawdown.value;
      if (this.peakEquity - eq >= lim) this.halt(i, "max drawdown");
    }
    if (this.maxIntradayLoss) {
      const lim = this.maxIntradayLoss.type === "percent_of_equity" ? (this.dayStartEquity * this.maxIntradayLoss.value) / 100 : this.maxIntradayLoss.value;
      if (this.dayStartEquity - eq >= lim) this.halt(i, "max intraday loss", true);
    }
    if (this.dayFills >= this.maxIntradayFills) this.halt(i, "max intraday filled orders", true);
  }

  private halt(i: number, why: string, dayOnly = false) {
    const c = this.bar(i).c;
    if (this.open.length) this.closeQty(Math.abs(this.position), c, i, "Risk", `Risk rule: ${why}`, null);
    this.orders = [];
    this.closes = [];
    this.exits.clear();
    if (!dayOnly) this.halted = true;
    this.it.warn(`Strategy stopped trading: ${why} rule was hit`);
  }

  itClose() {
    return this.it.series("close", this.it.i);
  }

  finish() {
    /* open trades stay open; the report marks them */
  }

  // ---------- reporting ----------

  report(): StrategyReport {
    const it = this.it;
    const n = it.n;
    const wins = this.closed.filter((t) => t.profit > 0);
    const losses = this.closed.filter((t) => t.profit < 0);
    const evens = this.closed.length - wins.length - losses.length;
    const lastClose = it.series("close", n - 1);
    const firstClose = it.series("close", 0);
    const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
    // Monthly returns for Sharpe/Sortino, like TradingView.
    const monthly: number[] = [];
    let prevEq = this.initialCapital;
    let month = -1;
    for (let i = 0; i < n; i++) {
      const t = new Date(it.bars.time[i] * 1000);
      const m = t.getUTCFullYear() * 12 + t.getUTCMonth();
      if (month !== -1 && m !== month) {
        const eq = this.equityCurve[i - 1] ?? prevEq;
        monthly.push(prevEq ? (eq - prevEq) / prevEq : 0);
        prevEq = eq;
      }
      month = m;
    }
    const rf = this.riskFreeRate / 100 / 12;
    const mean = avg(monthly) - rf;
    const sd = Math.sqrt(avg(monthly.map((r) => (r - rf - mean) ** 2)));
    const downside = Math.sqrt(avg(monthly.map((r) => Math.min(0, r - rf) ** 2)));
    let cum = 0;
    const trades: StrategyReport["trades"] = this.closed.map((t, k) => {
      cum += t.profit;
      return {
        n: k + 1, dir: t.dir === 1 ? "long" : "short", entryId: t.entryId, exitId: t.exitId, entryTime: t.entryTime, exitTime: t.exitTime,
        entryPrice: t.entryPrice, exitPrice: t.exitPrice, qty: t.qty, profit: t.profit, profitPct: (t.profit / (t.entryPrice * t.qty)) * 100,
        cumProfit: cum, runup: t.runup, drawdown: t.drawdown, entryComment: t.entryComment, exitComment: t.exitComment, open: false,
      };
    });
    for (const t of this.open) {
      const p = (lastClose - t.entryPrice) * t.dir * t.qty;
      trades.push({
        n: trades.length + 1, dir: t.dir === 1 ? "long" : "short", entryId: t.entryId, exitId: "", entryTime: t.entryTime, exitTime: NaN,
        entryPrice: t.entryPrice, exitPrice: lastClose, qty: t.qty, profit: p, profitPct: (p / (t.entryPrice * t.qty)) * 100, cumProfit: cum + p,
        runup: t.runup, drawdown: t.drawdown, entryComment: t.entryComment, exitComment: "", open: true,
      });
    }
    const fixed = (xs: number[]) => Array.from({ length: n }, (_, i) => (Number.isFinite(xs[i]) ? xs[i] : i ? NaN : this.initialCapital));
    return {
      currency: this.currency,
      initialCapital: this.initialCapital,
      netProfit: this.netProfit,
      grossProfit: this.grossProfit,
      grossLoss: this.grossLoss,
      commission: this.commissionPaid,
      maxDrawdown: this.maxDrawdown,
      maxDrawdownPct: this.maxDrawdownPct,
      maxRunup: this.maxRunup,
      buyHold: firstClose ? ((lastClose - firstClose) / firstClose) * this.initialCapital : 0,
      totalTrades: this.closed.length,
      wins: wins.length,
      losses: losses.length,
      evens,
      openTrades: this.open.length,
      openProfit: this.openProfitAt(lastClose),
      avgTrade: avg(this.closed.map((t) => t.profit)),
      avgWin: avg(wins.map((t) => t.profit)),
      avgLoss: avg(losses.map((t) => t.profit)),
      largestWin: wins.length ? Math.max(...wins.map((t) => t.profit)) : 0,
      largestLoss: losses.length ? Math.min(...losses.map((t) => t.profit)) : 0,
      avgBarsInTrade: avg(this.closed.map((t) => t.exitBar - t.entryBar)),
      profitFactor: this.grossLoss ? this.grossProfit / this.grossLoss : this.grossProfit ? Infinity : 0,
      sharpe: sd ? mean / sd : 0,
      sortino: downside ? mean / downside : 0,
      maxContractsHeld: this.maxHeldAll,
      equity: fixed(this.equityCurve),
      drawdown: fixed(this.ddCurve).map((x, i) => (i === 0 && x === this.initialCapital ? 0 : x)),
      times: Array.from({ length: n }, (_, i) => it.bars.time[i]),
      trades,
      fills: this.fills,
    };
  }
}

// =====================================================================
// Pine functions and variables
// =====================================================================

const S = (it: Interp) => {
  if (!it.strategy) throw new Error("strategy.* functions need a strategy() declaration instead of indicator()");
  return it.strategy;
};
const dirOf = (v: Val): Dir => (v === "short" || v === -1 ? -1 : 1);
const sArg = (a: Args, i: number, name: string, def = "") => {
  const v = arg(a, i, name, def);
  return isNa(v) ? def : String(v);
};

export const STRATEGY_FNS: Record<string, Builtin> = {
  "strategy.entry": (it, a) => {
    S(it).placeEntry({
      id: sArg(a, 0, "id"), kind: "entry", dir: dirOf(arg(a, 1, "direction")), qty: nArg(a, 2, "qty"),
      limit: nArg(a, 3, "limit"), stop: nArg(a, 4, "stop"), oca: sArg(a, 5, "oca_name"), ocaType: sArg(a, 6, "oca_type", "none"),
      comment: sArg(a, 7, "comment"), alert: sArg(a, 8, "alert_message"),
    });
    return NaN;
  },
  "strategy.order": (it, a) => {
    S(it).placeEntry({
      id: sArg(a, 0, "id"), kind: "order", dir: dirOf(arg(a, 1, "direction")), qty: nArg(a, 2, "qty"),
      limit: nArg(a, 3, "limit"), stop: nArg(a, 4, "stop"), oca: sArg(a, 5, "oca_name"), ocaType: sArg(a, 6, "oca_type", "none"),
      comment: sArg(a, 7, "comment"), alert: sArg(a, 8, "alert_message"),
    });
    return NaN;
  },
  "strategy.exit": (it, a) => {
    S(it).placeExit({
      id: sArg(a, 0, "id"), fromEntry: sArg(a, 1, "from_entry"), qty: nArg(a, 2, "qty"), qtyPct: nArg(a, 3, "qty_percent"),
      profit: nArg(a, 4, "profit"), limit: nArg(a, 5, "limit"), loss: nArg(a, 6, "loss"), stop: nArg(a, 7, "stop"),
      trailPrice: nArg(a, 8, "trail_price"), trailPoints: nArg(a, 9, "trail_points"), trailOffset: nArg(a, 10, "trail_offset"),
      oca: sArg(a, 11, "oca_name"), comment: sArg(a, 12, "comment"), commentProfit: sArg(a, 13, "comment_profit"),
      commentLoss: sArg(a, 14, "comment_loss"), commentTrailing: sArg(a, 15, "comment_trailing"), alert: sArg(a, 16, "alert_message"),
    });
    return NaN;
  },
  "strategy.close": (it, a) => {
    S(it).placeClose(
      { id: sArg(a, 0, "id"), comment: sArg(a, 1, "comment"), qty: nArg(a, 2, "qty"), qtyPct: nArg(a, 3, "qty_percent"), alert: sArg(a, 4, "alert_message") },
      truthy(arg(a, 5, "immediately", false)),
    );
    return NaN;
  },
  "strategy.close_all": (it, a) => {
    S(it).placeClose({ id: null, comment: sArg(a, 0, "comment"), qty: NaN, qtyPct: NaN, alert: sArg(a, 1, "alert_message") }, truthy(arg(a, 2, "immediately", false)));
    return NaN;
  },
  "strategy.cancel": (it, a) => (S(it).cancel(sArg(a, 0, "id")), NaN),
  "strategy.cancel_all": (it) => (S(it).cancel(null), NaN),
  "strategy.risk.allow_entry_in": (it, a) => {
    const v = sArg(a, 0, "value", "all");
    S(it).allowDir = v === "long" ? "long" : v === "short" ? "short" : "all";
    return NaN;
  },
  "strategy.risk.max_position_size": (it, a) => ((S(it).maxPosition = Math.abs(nArg(a, 0, "contracts")) || Infinity), NaN),
  "strategy.risk.max_drawdown": (it, a) => ((S(it).riskMaxDrawdown = { value: nArg(a, 0, "value"), type: sArg(a, 1, "type", "percent_of_equity") }), NaN),
  "strategy.risk.max_intraday_loss": (it, a) => ((S(it).maxIntradayLoss = { value: nArg(a, 0, "value"), type: sArg(a, 1, "type", "percent_of_equity") }), NaN),
  "strategy.risk.max_cons_loss_days": (it, a) => ((S(it).maxConsLossDays = Math.max(1, nArg(a, 0, "count"))), NaN),
  "strategy.risk.max_intraday_filled_orders": (it, a) => ((S(it).maxIntradayFills = Math.max(1, nArg(a, 0, "count"))), NaN),
  "strategy.convert_to_account": (_it, a) => nArg(a, 0, "value"),
  "strategy.convert_to_symbol": (_it, a) => nArg(a, 0, "value"),
  "strategy.default_entry_qty": (it, a) => S(it).defaultQty(nArg(a, 0, "fill_price")),
};

// strategy.closedtrades.* / strategy.opentrades.* accessors by trade number
const tradeFields: Record<string, (t: ClosedTrade | Trade, e: StrategyEngine) => Val> = {
  entry_price: (t) => t.entryPrice,
  entry_bar_index: (t) => t.entryBar,
  entry_time: (t) => t.entryTime,
  entry_id: (t) => t.entryId,
  entry_comment: (t) => t.entryComment,
  size: (t) => t.qty * t.dir,
  commission: (t) => t.commission + ((t as ClosedTrade).exitCommission ?? 0),
  max_runup: (t) => t.runup,
  max_runup_percent: (t) => (t.runup / (t.entryPrice * t.qty)) * 100,
  max_drawdown: (t) => t.drawdown,
  max_drawdown_percent: (t) => (t.drawdown / (t.entryPrice * t.qty)) * 100,
  profit: (t) => ("profit" in t ? t.profit : NaN),
  profit_percent: (t, e) => {
    const p = "profit" in t ? t.profit : (e.itClose() - t.entryPrice) * t.dir * t.qty;
    return (p / (t.entryPrice * t.qty)) * 100;
  },
};
const closedOnly: Record<string, (t: ClosedTrade) => Val> = {
  exit_price: (t) => t.exitPrice,
  exit_bar_index: (t) => t.exitBar,
  exit_time: (t) => t.exitTime,
  exit_id: (t) => t.exitId,
  exit_comment: (t) => t.exitComment,
};
for (const [name, get] of Object.entries(tradeFields)) {
  STRATEGY_FNS[`strategy.closedtrades.${name}`] = (it, a) => {
    const t = S(it).closed[Math.trunc(nArg(a, 0, "trade_num"))];
    return t ? get(t, S(it)) : NaN;
  };
  STRATEGY_FNS[`strategy.opentrades.${name}`] = (it, a) => {
    const e = S(it);
    const t = e.open[Math.trunc(nArg(a, 0, "trade_num"))];
    if (!t) return NaN;
    if (name === "profit") return (e.itClose() - t.entryPrice) * t.dir * t.qty - t.commission;
    return get(t, e);
  };
}
for (const [name, get] of Object.entries(closedOnly)) {
  STRATEGY_FNS[`strategy.closedtrades.${name}`] = (it, a) => {
    const t = S(it).closed[Math.trunc(nArg(a, 0, "trade_num"))];
    return t ? get(t) : NaN;
  };
}

const pct = (e: StrategyEngine, v: number) => (v / e.initialCapital) * 100;
const avgOf = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const pctOf = (ts: ClosedTrade[]) => avgOf(ts.map((t) => (t.profit / (t.entryPrice * t.qty)) * 100));

/** strategy.* built-in variables (na-safe when the script is an indicator). */
export const STRATEGY_VARS: Record<string, (it: Interp) => Val> = {
  "strategy.position_size": (it) => it.strategy?.position ?? 0,
  "strategy.position_avg_price": (it) => it.strategy?.avgPrice ?? NaN,
  "strategy.position_entry_name": (it) => it.strategy?.open[0]?.entryId ?? "",
  "strategy.equity": (it) => it.strategy?.equity ?? NaN,
  "strategy.initial_capital": (it) => it.strategy?.initialCapital ?? NaN,
  "strategy.netprofit": (it) => it.strategy?.netProfit ?? 0,
  "strategy.netprofit_percent": (it) => (it.strategy ? pct(it.strategy, it.strategy.netProfit) : 0),
  "strategy.grossprofit": (it) => it.strategy?.grossProfit ?? 0,
  "strategy.grossprofit_percent": (it) => (it.strategy ? pct(it.strategy, it.strategy.grossProfit) : 0),
  "strategy.grossloss": (it) => it.strategy?.grossLoss ?? 0,
  "strategy.grossloss_percent": (it) => (it.strategy ? pct(it.strategy, it.strategy.grossLoss) : 0),
  "strategy.openprofit": (it) => it.strategy?.openProfit ?? 0,
  "strategy.openprofit_percent": (it) => (it.strategy ? pct(it.strategy, it.strategy.openProfit) : 0),
  "strategy.closedtrades": (it) => it.strategy?.closed.length ?? 0,
  "strategy.opentrades": (it) => it.strategy?.open.length ?? 0,
  "strategy.wintrades": (it) => it.strategy?.closed.filter((t) => t.profit > 0).length ?? 0,
  "strategy.losstrades": (it) => it.strategy?.closed.filter((t) => t.profit < 0).length ?? 0,
  "strategy.eventrades": (it) => it.strategy?.closed.filter((t) => t.profit === 0).length ?? 0,
  "strategy.max_drawdown": (it) => it.strategy?.maxDrawdown ?? 0,
  "strategy.max_drawdown_percent": (it) => it.strategy?.maxDrawdownPct ?? 0,
  "strategy.max_runup": (it) => it.strategy?.maxRunup ?? 0,
  "strategy.max_runup_percent": (it) => it.strategy?.maxRunupPct ?? 0,
  "strategy.max_contracts_held_all": (it) => it.strategy?.maxHeldAll ?? 0,
  "strategy.max_contracts_held_long": (it) => it.strategy?.maxHeldLong ?? 0,
  "strategy.max_contracts_held_short": (it) => it.strategy?.maxHeldShort ?? 0,
  "strategy.avg_trade": (it) => avgOf(it.strategy?.closed.map((t) => t.profit) ?? []),
  "strategy.avg_trade_percent": (it) => pctOf(it.strategy?.closed ?? []),
  "strategy.avg_winning_trade": (it) => avgOf(it.strategy?.closed.filter((t) => t.profit > 0).map((t) => t.profit) ?? []),
  "strategy.avg_winning_trade_percent": (it) => pctOf(it.strategy?.closed.filter((t) => t.profit > 0) ?? []),
  "strategy.avg_losing_trade": (it) => avgOf(it.strategy?.closed.filter((t) => t.profit < 0).map((t) => t.profit) ?? []),
  "strategy.avg_losing_trade_percent": (it) => pctOf(it.strategy?.closed.filter((t) => t.profit < 0) ?? []),
  "strategy.account_currency": (it) => it.strategy?.currency ?? "USD",
  "strategy.margin_liquidation_price": () => NaN,
  "strategy.closedtrades.first_index": () => 0,
  "strategy.opentrades.capital_held": (it) => (it.strategy ? it.strategy.open.reduce((s, t) => s + t.qty * t.entryPrice, 0) : 0),
};

export const STRATEGY_CONSTANTS: Record<string, Val> = {
  "strategy.long": "long",
  "strategy.short": "short",
  "strategy.direction.all": "all",
  "strategy.direction.long": "long",
  "strategy.direction.short": "short",
  "strategy.fixed": "fixed",
  "strategy.cash": "cash",
  "strategy.percent_of_equity": "percent_of_equity",
  "strategy.commission.percent": "percent",
  "strategy.commission.cash_per_contract": "cash_per_contract",
  "strategy.commission.cash_per_order": "cash_per_order",
  "strategy.oca.none": "none",
  "strategy.oca.cancel": "cancel",
  "strategy.oca.reduce": "reduce",
};

