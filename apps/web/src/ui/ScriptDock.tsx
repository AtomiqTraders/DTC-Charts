import { AnimatePresence, motion } from "motion/react";
import { useMemo, useRef, useState } from "react";
import type { LogEntry } from "../indicators/pine/interp";
import { useScriptMeta, type ScriptMeta } from "../indicators/pine/meta";
import type { StrategyReport } from "../indicators/pine/strategy";
import { useStore } from "../state/store";
import { Icon } from "./icons";
import { spring } from "./motion/presets";

const NO_INDICATORS: never[] = [];

type Tab = { kind: "strategy"; uid: string; title: string; report: StrategyReport } | { kind: "logs"; uid: string; title: string; logs: LogEntry[] };

const money = (v: number, cur = "USD") => {
  if (!Number.isFinite(v)) return "—";
  const s = Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : Math.abs(v).toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 });
  return `${v < 0 ? "−" : ""}${s} ${cur === "NONE" ? "" : cur}`.trim();
};
const pct = (v: number) => (Number.isFinite(v) ? `${v >= 0 ? "" : "−"}${Math.abs(v).toFixed(2)}%` : "—");
const when = (ms: number) =>
  Number.isFinite(ms) ? new Date(ms).toLocaleString(undefined, { year: "2-digit", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "Open";
const tone = (v: number) => (v > 0 ? "is-up" : v < 0 ? "is-down" : "");

/** Strategy Tester and Pine Logs for scripts on the active chart. */
export function ScriptDock() {
  const indicators = useStore((s) => s.panes[s.activePane]?.indicators ?? NO_INDICATORS);
  const byUid = useScriptMeta((s) => s.byUid);
  const [open, setOpen] = useState(true);
  const [height, setHeight] = useState(280);
  const [pick, setPick] = useState<string | null>(null);

  const tabs = useMemo(() => {
    const out: Tab[] = [];
    for (const inst of indicators) {
      if (inst.type !== "script" || inst.hidden) continue;
      const m: ScriptMeta | undefined = byUid[inst.uid];
      if (!m) continue;
      if (m.strategy) out.push({ kind: "strategy", uid: inst.uid, title: m.title, report: m.strategy });
      if (m.logs?.length) out.push({ kind: "logs", uid: inst.uid, title: m.title, logs: m.logs });
    }
    return out;
  }, [indicators, byUid]);

  const key = (t: Tab) => `${t.kind}:${t.uid}`;
  const active = tabs.find((t) => key(t) === pick) ?? tabs[0];
  const drag = useRef<{ y: number; h: number } | null>(null);

  if (!tabs.length) return null;
  return (
    <motion.section className="dock glass" layout transition={spring.panel} style={{ height: open ? height : 38 }}>
      {open && (
        <div
          className="dock__grip"
          onPointerDown={(e) => {
            drag.current = { y: e.clientY, h: height };
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => drag.current && setHeight(Math.max(160, Math.min(window.innerHeight * 0.7, drag.current.h - (e.clientY - drag.current.y))))}
          onPointerUp={() => (drag.current = null)}
        />
      )}
      <header className="dock__head">
        <div className="dock__tabs" role="tablist">
          {tabs.map((t) => (
            <button key={key(t)} role="tab" aria-selected={active === t} className={`dock__tab ${active === t ? "on" : ""}`} onClick={() => (setPick(key(t)), setOpen(true))}>
              {active === t && <motion.span layoutId="dock-tab" className="dock__tab-bg" transition={spring.snappy} />}
              <span>
                {t.kind === "strategy" ? "Strategy Tester" : "Pine Logs"} <em>{t.title}</em>
                {t.kind === "logs" && <b className="dock__count">{t.logs.length}</b>}
              </span>
            </button>
          ))}
        </div>
        <button className="icon-btn" onClick={() => setOpen((v) => !v)} aria-label={open ? "Collapse" : "Expand"} title={open ? "Collapse" : "Expand"}>
          <span className="chev" style={{ rotate: open ? "0deg" : "180deg" }} />
        </button>
      </header>
      <AnimatePresence mode="popLayout" initial={false}>
        {open && active && (
          <motion.div key={key(active)} className="dock__body" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring.soft}>
            {active.kind === "strategy" ? <StrategyTester r={active.report} /> : <Logs logs={active.logs} />}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}

// ---------------- Strategy Tester ----------------

function StrategyTester({ r }: { r: StrategyReport }) {
  const [view, setView] = useState<"overview" | "performance" | "trades">("overview");
  const winRate = r.totalTrades ? (r.wins / r.totalTrades) * 100 : 0;
  const cur = r.currency;
  return (
    <div className="st">
      <div className="seg st__views">
        {(["overview", "performance", "trades"] as const).map((v) => (
          <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)}>
            {v === "overview" ? "Overview" : v === "performance" ? "Performance" : `Trades (${r.trades.length})`}
          </button>
        ))}
      </div>
      {view === "overview" && (
        <>
          <div className="st__kpis">
            <Kpi label="Net profit" value={money(r.netProfit, cur)} sub={pct((r.netProfit / r.initialCapital) * 100)} cls={tone(r.netProfit)} />
            <Kpi label="Total closed trades" value={String(r.totalTrades)} sub={r.openTrades ? `${r.openTrades} open` : ""} />
            <Kpi label="Percent profitable" value={pct(winRate)} sub={`${r.wins} / ${r.totalTrades}`} />
            <Kpi label="Profit factor" value={Number.isFinite(r.profitFactor) ? r.profitFactor.toFixed(3) : "∞"} />
            <Kpi label="Max drawdown" value={money(r.maxDrawdown, cur)} sub={pct(r.maxDrawdownPct)} cls={r.maxDrawdown ? "is-down" : ""} />
            <Kpi label="Avg trade" value={money(r.avgTrade, cur)} cls={tone(r.avgTrade)} />
            <Kpi label="Avg bars in trade" value={r.avgBarsInTrade.toFixed(1)} />
          </div>
          <EquityChart r={r} />
        </>
      )}
      {view === "performance" && <Performance r={r} />}
      {view === "trades" && <Trades r={r} />}
    </div>
  );
}

function Kpi({ label, value, sub, cls = "" }: { label: string; value: string; sub?: string; cls?: string }) {
  return (
    <div className="st__kpi">
      <small>{label}</small>
      <b className={cls}>{value}</b>
      {sub && <em className={cls}>{sub}</em>}
    </div>
  );
}

function EquityChart({ r }: { r: StrategyReport }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 1000;
  const H = 160;
  const eq = r.equity.map((v, i) => (Number.isFinite(v) ? v : (r.equity[i - 1] ?? r.initialCapital)));
  const dd = r.drawdown.map((v) => (Number.isFinite(v) ? v : 0));
  const n = eq.length;
  if (n < 2) return <p className="hint">Not enough bars to draw the equity curve.</p>;
  const lo = Math.min(...eq, r.initialCapital);
  const hi = Math.max(...eq, r.initialCapital);
  const ddMin = Math.min(...dd, -1e-9);
  const x = (i: number) => (i / (n - 1)) * W;
  const y = (v: number) => H - 8 - ((v - lo) / (hi - lo || 1)) * (H - 16);
  const yd = (v: number) => H - (v / ddMin) * (H * 0.35);
  const step = Math.max(1, Math.floor(n / 800));
  const pts: string[] = [];
  const ddPts: string[] = [`0,${H}`];
  for (let i = 0; i < n; i += step) {
    pts.push(`${x(i).toFixed(1)},${y(eq[i]).toFixed(1)}`);
    ddPts.push(`${x(i).toFixed(1)},${yd(dd[i]).toFixed(1)}`);
  }
  ddPts.push(`${W},${H}`);
  const base = y(r.initialCapital);
  const h = hover !== null ? Math.min(n - 1, Math.max(0, hover)) : null;
  return (
    <div
      className="st__chart"
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        setHover(Math.round(((e.clientX - rect.left) / rect.width) * (n - 1)));
      }}
      onPointerLeave={() => setHover(null)}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id="st-eq" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity=".35" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon points={ddPts.join(" ")} className="st__dd" />
        <line x1="0" x2={W} y1={base} y2={base} className="st__base" />
        <polygon points={`0,${H} ${pts.join(" ")} ${W},${H}`} fill="url(#st-eq)" />
        <polyline points={pts.join(" ")} className="st__eq" />
        {h !== null && <line x1={x(h)} x2={x(h)} y1="0" y2={H} className="st__cross" />}
      </svg>
      {h !== null && (
        <div className="st__tip" style={{ left: `${(h / (n - 1)) * 100}%` }}>
          <b>{money(eq[h], r.currency)}</b>
          <small>{when(r.times[h] * 1000)}</small>
          {dd[h] < 0 && <em className="is-down">DD {money(dd[h], r.currency)}</em>}
        </div>
      )}
      <div className="st__legend">
        <span>
          <i className="st__sw st__sw--eq" /> Equity
        </span>
        <span>
          <i className="st__sw st__sw--dd" /> Drawdown
        </span>
        <span>Buy & hold {money(r.buyHold, r.currency)}</span>
      </div>
    </div>
  );
}

function Performance({ r }: { r: StrategyReport }) {
  const c = r.currency;
  const rows: [string, string, string?][] = [
    ["Net profit", money(r.netProfit, c), tone(r.netProfit)],
    ["Gross profit", money(r.grossProfit, c), "is-up"],
    ["Gross loss", money(-r.grossLoss, c), r.grossLoss ? "is-down" : ""],
    ["Commission paid", money(r.commission, c)],
    ["Buy & hold return", money(r.buyHold, c), tone(r.buyHold)],
    ["Max equity run-up", money(r.maxRunup, c)],
    ["Max equity drawdown", `${money(r.maxDrawdown, c)} (${pct(r.maxDrawdownPct)})`, r.maxDrawdown ? "is-down" : ""],
    ["Sharpe ratio", r.sharpe.toFixed(3)],
    ["Sortino ratio", r.sortino.toFixed(3)],
    ["Profit factor", Number.isFinite(r.profitFactor) ? r.profitFactor.toFixed(3) : "∞"],
    ["Open P&L", money(r.openProfit, c), tone(r.openProfit)],
    ["Total closed trades", String(r.totalTrades)],
    ["Winning / losing / even", `${r.wins} / ${r.losses} / ${r.evens}`],
    ["Percent profitable", pct(r.totalTrades ? (r.wins / r.totalTrades) * 100 : 0)],
    ["Avg trade", money(r.avgTrade, c), tone(r.avgTrade)],
    ["Avg winning trade", money(r.avgWin, c), "is-up"],
    ["Avg losing trade", money(r.avgLoss, c), r.avgLoss ? "is-down" : ""],
    ["Ratio avg win / avg loss", r.avgLoss ? (r.avgWin / Math.abs(r.avgLoss)).toFixed(3) : "—"],
    ["Largest winning trade", money(r.largestWin, c), "is-up"],
    ["Largest losing trade", money(r.largestLoss, c), r.largestLoss ? "is-down" : ""],
    ["Avg # bars in trades", r.avgBarsInTrade.toFixed(1)],
    ["Max contracts held", String(+r.maxContractsHeld.toFixed(6))],
    ["Initial capital", money(r.initialCapital, c)],
  ];
  return (
    <div className="st__perf">
      {rows.map(([k, v, cls]) => (
        <div key={k}>
          <span>{k}</span>
          <b className={cls}>{v}</b>
        </div>
      ))}
    </div>
  );
}

function Trades({ r }: { r: StrategyReport }) {
  const rows = r.trades.slice().reverse();
  if (!rows.length) return <p className="hint">No trades yet. The strategy hasn't filled any orders on the loaded bars.</p>;
  return (
    <div className="st__trades">
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Type</th>
            <th>Signal</th>
            <th>Date / time</th>
            <th>Price</th>
            <th>Qty</th>
            <th>Profit</th>
            <th>Cum. profit</th>
            <th>Run-up</th>
            <th>Drawdown</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.n} className={t.open ? "is-open" : ""}>
              <td>{t.n}</td>
              <td>
                <span className={`st__dir st__dir--${t.dir}`}>{t.dir === "long" ? "Long" : "Short"}</span>
                {t.open && <em className="st__badge">open</em>}
              </td>
              <td>
                <div>{t.entryComment || t.entryId}</div>
                <small>{t.open ? "—" : t.exitComment || t.exitId}</small>
              </td>
              <td>
                <div>{when(t.entryTime)}</div>
                <small>{when(t.exitTime)}</small>
              </td>
              <td>
                <div>{t.entryPrice.toPrecision(7)}</div>
                <small>{t.exitPrice.toPrecision(7)}</small>
              </td>
              <td>{+t.qty.toFixed(6)}</td>
              <td className={tone(t.profit)}>
                <div>{money(t.profit, r.currency)}</div>
                <small>{pct(t.profitPct)}</small>
              </td>
              <td className={tone(t.cumProfit)}>{money(t.cumProfit, r.currency)}</td>
              <td>{money(t.runup, r.currency)}</td>
              <td>{money(-t.drawdown, r.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------- Pine Logs ----------------

function Logs({ logs }: { logs: LogEntry[] }) {
  const [level, setLevel] = useState<"all" | LogEntry["level"]>("all");
  const [q, setQ] = useState("");
  const shown = logs.filter((l) => (level === "all" || l.level === level) && (!q || l.msg.toLowerCase().includes(q.toLowerCase()))).slice(-1000).reverse();
  return (
    <div className="logs">
      <div className="logs__bar">
        <div className="seg">
          {(["all", "info", "warning", "error"] as const).map((l) => (
            <button key={l} className={level === l ? "on" : ""} onClick={() => setLevel(l)}>
              {l === "all" ? "All" : l[0].toUpperCase() + l.slice(1)} {l !== "all" && <small>{logs.filter((x) => x.level === l).length}</small>}
            </button>
          ))}
        </div>
        <div className="ide__search logs__search">
          <Icon.search />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter messages" onKeyDown={(e) => e.stopPropagation()} />
        </div>
      </div>
      <div className="logs__list">
        {shown.map((l, k) => (
          <div key={k} className={`logs__row logs__row--${l.level}`}>
            <i />
            <time>{when(l.time)}</time>
            <code>{l.msg}</code>
          </div>
        ))}
        {!shown.length && <p className="hint">No messages match.</p>}
      </div>
    </div>
  );
}
