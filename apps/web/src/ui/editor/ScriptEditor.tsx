import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SUPPORTED } from "../../indicators/pine/interp";
import { scriptRunner, type RunOutcome } from "../../indicators/pine/runner";
import type { Bar } from "../../lib/binance";
import { toast } from "../../lib/alerts";
import { NEW_SCRIPT, scriptsApi, type ScriptDoc } from "../../lib/scriptsApi";
import { useStore } from "../../state/store";
import { Icon } from "../icons";
import { spring } from "../motion/presets";
import { CodeEditor } from "./CodeEditor";

interface Props {
  onClose(): void;
  /** Bars of the active chart, used to check the script as you type. */
  getBars(): { bars: Bar[]; symbol: string; tf: string } | null;
}

interface Draft {
  id: string | null;
  name: string;
  description: string;
  source: string;
  visibility: "private" | "public";
  mine: boolean;
  author: string;
}

const blank = (): Draft => ({ id: null, name: "My indicator", description: "", source: NEW_SCRIPT, visibility: "private", mine: true, author: "You" });
const fromDoc = (d: ScriptDoc): Draft => ({ id: d.id, name: d.name, description: d.description, source: d.source, visibility: d.visibility, mine: d.mine, author: d.author });

export function ScriptEditor({ onClose, getBars }: Props) {
  const [tab, setTab] = useState<"mine" | "library">("mine");
  const [mine, setMine] = useState<ScriptDoc[]>([]);
  const [library, setLibrary] = useState<ScriptDoc[]>([]);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<Draft>(blank);
  const [saved, setSaved] = useState<string>(JSON.stringify(blank()));
  const [check, setCheck] = useState<RunOutcome | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [showRef, setShowRef] = useState(false);
  const setIndicators = useStore((s) => s.setIndicators);
  const updateAll = useStore((s) => s.updateAllIndicators);
  const onChart = useStore((s) => s.panes[s.activePane].indicators.some((i) => i.type === "script" && !!draft.id && i.script?.id === draft.id));

  const dirty = JSON.stringify(draft) !== saved;

  const refresh = useCallback(async () => {
    try {
      const [m, l] = await Promise.all([scriptsApi.mine(), scriptsApi.library(q)]);
      setMine(m);
      setLibrary(l);
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, [q]);

  useEffect(() => {
    const t = setTimeout(refresh, 200);
    return () => clearTimeout(t);
  }, [refresh]);

  // Check the script against the active chart shortly after typing stops.
  const checkSeq = useRef(0);
  useEffect(() => {
    const seq = ++checkSeq.current;
    const t = setTimeout(async () => {
      const ctx = getBars();
      if (!ctx?.bars.length) return;
      setChecking(true);
      const out = await scriptRunner.runFull(draft.source, ctx.bars, {}, ctx.symbol, ctx.tf);
      if (seq === checkSeq.current) {
        setCheck(out);
        setChecking(false);
      }
    }, 500);
    return () => clearTimeout(t);
  }, [draft.source, getBars]);

  const open = (d: Draft) => {
    if (dirty && !window.confirm("Discard unsaved changes to this script?")) return;
    setDraft(d);
    setSaved(JSON.stringify(d));
  };

  const save = async () => {
    if (!draft.mine) return toast({ title: "Read-only", body: "Fork this script to make your own copy.", tone: "info" });
    setBusy(true);
    try {
      const body = { name: draft.name.trim() || "Untitled", description: draft.description, source: draft.source, visibility: draft.visibility };
      const doc = draft.id ? await scriptsApi.update(draft.id, body) : await scriptsApi.create(body);
      const d = fromDoc(doc);
      setDraft(d);
      setSaved(JSON.stringify(d));
      // Charts using this script pick up the new version.
      updateAll((i) => (i.type === "script" && i.script?.id === doc.id ? { ...i, script: { id: doc.id, name: doc.name, source: doc.source } } : i));
      toast({ title: "Saved", body: `${doc.name} · ${doc.visibility === "public" ? "public in the library" : "private"}`, tone: "info" });
      refresh();
    } catch (e) {
      toast({ title: "Couldn't save", body: (e as Error).message, tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const addToChart = () => {
    if (check && !check.ok) return toast({ title: "Fix the error first", body: `Line ${check.error.line}: ${check.error.message}`, tone: "error" });
    const script = { id: draft.id ?? "", name: draft.name, source: draft.source };
    if (onChart) updateAll((i) => (i.type === "script" && i.script?.id === draft.id ? { ...i, script } : i));
    else setIndicators((l) => [...l, { uid: Math.random().toString(36).slice(2, 10), type: "script", inputs: {}, colors: {}, script }]);
    toast({ title: onChart ? "Chart updated" : "Added to chart", body: draft.name, tone: "info" });
  };

  const fork = async () => {
    if (!draft.id) return;
    setBusy(true);
    try {
      const doc = await scriptsApi.fork(draft.id);
      const d = fromDoc(doc);
      setDraft(d);
      setSaved(JSON.stringify(d));
      setTab("mine");
      refresh();
      toast({ title: "Forked", body: "Your private copy is ready to edit.", tone: "info" });
    } catch (e) {
      toast({ title: "Couldn't fork", body: (e as Error).message, tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!draft.id || !window.confirm(`Delete "${draft.name}"? This can't be undone.`)) return;
    try {
      await scriptsApi.remove(draft.id);
      const b = blank();
      setDraft(b);
      setSaved(JSON.stringify(b));
      refresh();
    } catch (e) {
      toast({ title: "Couldn't delete", body: (e as Error).message, tone: "error" });
    }
  };

  const list = tab === "mine" ? mine.filter((s) => s.name.toLowerCase().includes(q.toLowerCase())) : library;
  const error = check && !check.ok ? check.error : null;

  return (
    <motion.div className="overlay overlay--center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onPointerDown={() => !dirty && onClose()}>
      <motion.div
        className="ide glass-strong"
        initial={{ opacity: 0, y: 24, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 16, scale: 0.98 }}
        transition={spring.panel}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && !dirty && onClose()}
      >
        <aside className="ide__side">
          <div className="seg seg--wide">
            <button className={tab === "mine" ? "on" : ""} onClick={() => setTab("mine")}>
              My scripts
            </button>
            <button className={tab === "library" ? "on" : ""} onClick={() => setTab("library")}>
              Library
            </button>
          </div>
          <div className="ide__search">
            <Icon.search />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === "mine" ? "Filter" : "Search public scripts"} onKeyDown={(e) => e.stopPropagation()} />
          </div>
          {tab === "mine" && (
            <button className="ide__new" onClick={() => open(blank())}>
              <Icon.plus /> New script
            </button>
          )}
          <div className="ide__list">
            {offline && <p className="hint">Script server is offline. You can still write and add scripts to the chart; saving needs the server.</p>}
            {!offline && !list.length && <p className="hint">{tab === "mine" ? "No scripts yet. Write one and press Save." : "Nothing found."}</p>}
            {list.map((s) => (
              <button key={s.id} className={`ide__item ${draft.id === s.id ? "on" : ""}`} onClick={() => open(fromDoc(s))}>
                <b>{s.name}</b>
                <small>
                  {tab === "library" ? `by ${s.author}` : s.visibility === "public" ? "Public" : "Private"} · {new Date(s.updatedAt).toLocaleDateString()}
                </small>
                {s.description && <em>{s.description}</em>}
              </button>
            ))}
          </div>
        </aside>

        <section className="ide__main">
          <header className="ide__head">
            <input className="ide__name" value={draft.name} maxLength={60} readOnly={!draft.mine} onChange={(e) => setDraft({ ...draft, name: e.target.value })} onKeyDown={(e) => e.stopPropagation()} aria-label="Script name" />
            {dirty && <span className="dot-dirty" title="Unsaved changes" />}
            {draft.mine ? (
              <div className="seg">
                <button className={draft.visibility === "private" ? "on" : ""} onClick={() => setDraft({ ...draft, visibility: "private" })} title="Only you can see it">
                  Private
                </button>
                <button className={draft.visibility === "public" ? "on" : ""} onClick={() => setDraft({ ...draft, visibility: "public" })} title="Anyone can find, use and fork it">
                  Public
                </button>
              </div>
            ) : (
              <span className="chip">by {draft.author} · read-only</span>
            )}
            <span className="ide__spacer" />
            <button className={`text-btn ${showRef ? "on" : ""}`} onClick={() => setShowRef((v) => !v)}>
              Reference
            </button>
            {!draft.mine && (
              <button className="text-btn" onClick={fork} disabled={busy}>
                Fork to edit
              </button>
            )}
            {draft.mine && draft.id && (
              <button className="icon-btn icon-btn--danger" onClick={remove} title="Delete script">
                <Icon.x />
              </button>
            )}
            {draft.mine && (
              <button className="text-btn" onClick={save} disabled={busy || offline} title="Ctrl+S">
                {busy ? "Saving…" : "Save"}
              </button>
            )}
            <button className="primary-btn" onClick={addToChart} title="Ctrl+Enter">
              {onChart ? "Update chart" : "Add to chart"}
            </button>
            <button className="icon-btn" onClick={() => (!dirty || window.confirm("Close without saving?")) && onClose()} aria-label="Close editor">
              <Icon.x />
            </button>
          </header>
          <input
            className="ide__desc"
            value={draft.description}
            maxLength={280}
            readOnly={!draft.mine}
            placeholder="Short description (shown in the library)"
            onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <div className="ide__editor">
            <CodeEditor value={draft.source} readOnly={!draft.mine} error={error} onChange={(source) => setDraft((d) => ({ ...d, source }))} onSave={save} onRun={addToChart} />
            <AnimatePresence>{showRef && <Reference key="ref" />}</AnimatePresence>
          </div>
          <footer className={`ide__console ${error ? "is-err" : ""}`}>
            {checking && <span className="ide__spin" />}
            {!check && !checking && <span>Checking against the active chart…</span>}
            {check && !check.ok && (
              <span>
                <b>Line {check.error.line}:</b> {check.error.message}
              </span>
            )}
            {check?.ok && (
              <span>
                <b className="ok">✓ Runs</b> · {check.result.title} · {check.result.plots.length} plot{check.result.plots.length === 1 ? "" : "s"}
                {check.result.inputs.length ? ` · ${check.result.inputs.length} input${check.result.inputs.length === 1 ? "" : "s"}` : ""} · {check.result.overlay ? "on price chart" : "own pane"}
                {check.result.kind === "library" && " · library (import it from other scripts by its title)"}
                {check.result.strategy &&
                  ` · ${check.result.strategy.totalTrades} trade${check.result.strategy.totalTrades === 1 ? "" : "s"}, net ${check.result.strategy.netProfit >= 0 ? "+" : ""}${check.result.strategy.netProfit.toFixed(2)} ${check.result.strategy.currency}`}
                {check.result.logs.length > 0 && ` · ${check.result.logs.length} log message${check.result.logs.length === 1 ? "" : "s"} (see Pine Logs under the chart)`}
                {check.result.warnings.map((w) => (
                  <em key={w}> · ⚠ {w}</em>
                ))}
              </span>
            )}
            <span className="ide__keys">
              <kbd>Ctrl+S</kbd> save <kbd>Ctrl+Enter</kbd> add/update <kbd>Ctrl+/</kbd> comment
            </span>
          </footer>
        </section>
      </motion.div>
    </motion.div>
  );
}

function Reference() {
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    const all = [...SUPPORTED.functions.map((f) => `${f}()`), ...SUPPORTED.variables, ...SUPPORTED.constants];
    const filtered = all.filter((x) => x.toLowerCase().includes(q.toLowerCase()));
    const by = new Map<string, string[]>();
    for (const x of filtered) {
      const ns = x.includes(".") ? x.split(".")[0] : "core";
      by.set(ns, [...(by.get(ns) ?? []), x]);
    }
    return [...by.entries()].sort(([a], [b]) => (a === "core" ? -1 : b === "core" ? 1 : a.localeCompare(b)));
  }, [q]);
  return (
    <motion.aside className="ref" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }} transition={spring.soft}>
      <div className="ide__search">
        <Icon.search />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a function" onKeyDown={(e) => e.stopPropagation()} />
      </div>
      <p className="hint">
        Pine Script v6 (and v5): indicators, strategies with a Strategy Tester, libraries (<code>import user/Name/1 as x</code> finds your saved script with
        library("Name") or a public one), user-defined types, methods, enums, maps, matrices, request.security(), drawings and logs. Data without a feed here
        (financials, earnings, economic, footprint) returns na.
      </p>
      {groups.map(([ns, items]) => (
        <div key={ns} className="ref__group">
          <h5>{ns}</h5>
          {items.map((x) => (
            <code key={x}>{x}</code>
          ))}
        </div>
      ))}
    </motion.aside>
  );
}
