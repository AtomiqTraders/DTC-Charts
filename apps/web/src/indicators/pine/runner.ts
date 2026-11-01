import type { Bar } from "../../lib/binance";
import type { BarsIn, InputVal, ScriptResult } from "./interp";
import { hasImports, loadExtra, loadLibs } from "./resolve";

export interface ScriptError {
  message: string;
  line: number;
  col: number;
}

export type RunOutcome = { ok: true; result: ScriptResult } | { ok: false; error: ScriptError };

const TIMEOUT_MS = 10_000;

/** Owns one script worker; restarts it if a job runs too long. */
class Runner {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve(o: RunOutcome): void; timer: number }>();

  private ensure() {
    if (this.worker) return this.worker;
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<{ id: number } & RunOutcome>) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(e.data.id);
      p.resolve(e.data.ok ? { ok: true, result: e.data.result } : { ok: false, error: e.data.error });
    };
    w.onerror = (e) => this.reset({ message: `Script worker crashed: ${e.message}`, line: 0, col: 0 });
    this.worker = w;
    return w;
  }

  private reset(error: ScriptError) {
    this.worker?.terminate();
    this.worker = null;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error });
    }
    this.pending.clear();
  }

  /**
   * Runs a script with everything it needs: imported libraries first, then a
   * second pass with other symbols'/timeframes' bars if request.*() asked for them.
   */
  async runFull(source: string, bars: Bar[], inputs: Record<string, InputVal>, symbol: string, tf: string): Promise<RunOutcome> {
    const libs = hasImports(source) ? await loadLibs(source) : undefined;
    let out = await this.run(source, bars, inputs, symbol, tf, { libs });
    for (let pass = 0; pass < 2 && out.ok && out.result.needs.length; pass++) {
      const extra = await loadExtra(out.result.needs);
      if (!Object.keys(extra).length) {
        out.result.warnings.push(`Couldn't load data for ${out.result.needs.map((n) => n.split("|").slice(0, 2).join(" @ ")).join(", ")}`);
        break;
      }
      out = await this.run(source, bars, inputs, symbol, tf, { libs, extra });
    }
    return out;
  }

  run(source: string, bars: Bar[], inputs: Record<string, InputVal>, symbol: string, tf: string, opts: { libs?: Record<string, string>; extra?: Record<string, BarsIn> } = {}): Promise<RunOutcome> {
    const id = ++this.seq;
    const cols = {
      time: new Float64Array(bars.length),
      open: new Float64Array(bars.length),
      high: new Float64Array(bars.length),
      low: new Float64Array(bars.length),
      close: new Float64Array(bars.length),
      volume: new Float64Array(bars.length),
    };
    bars.forEach((b, i) => {
      cols.time[i] = b.time;
      cols.open[i] = b.open;
      cols.high[i] = b.high;
      cols.low[i] = b.low;
      cols.close[i] = b.close;
      cols.volume[i] = b.volume;
    });
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => this.reset({ message: `Script took longer than ${TIMEOUT_MS / 1000}s and was stopped`, line: 0, col: 0 }), TIMEOUT_MS);
      this.pending.set(id, { resolve, timer });
      this.ensure().postMessage(
        { id, req: { source, bars: cols, inputs, symbol, tf, libs: opts.libs, extra: opts.extra, now: Date.now() } },
        Object.values(cols).map((c) => c.buffer),
      );
    });
  }
}

export const scriptRunner = new Runner();

/** Cheap static read of `indicator(..., overlay=true)` so panes can be laid out before the first run. */
export function staticOverlay(source: string) {
  const m = /\b(?:indicator|study|strategy|library)\s*\(([\s\S]*?)\)\s*(?:\n|$)/.exec(source);
  return !!m && /\boverlay\s*=\s*true\b/.test(m[1]);
}
