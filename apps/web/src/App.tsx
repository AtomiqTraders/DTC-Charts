import { AnimatePresence, LayoutGroup, motion, MotionConfig } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChartPane } from "./chart/ChartPane";
import type { ChartController } from "./chart/controller";
import type { ToolId } from "./drawings/types";
import { startAlertEngine } from "./lib/alerts";
import { resolveTheme, useStore } from "./state/store";
import { applyThemeVars } from "./state/themes";
import { startLiquidGlass } from "./ui/glass/liquidGlass";
import { AlertDialog, AlertsPanel, Toasts, type AlertDraft } from "./ui/Alerts";
import { FavoritesBar } from "./ui/FavoritesBar";
import { Intro } from "./ui/Intro";
import { Shortcuts } from "./ui/Shortcuts";
import { ScriptDock } from "./ui/ScriptDock";
import { Tour } from "./ui/Tour";
import { DrawingToolbar } from "./ui/DrawingToolbar";
import { ScriptEditor } from "./ui/editor/ScriptEditor";
import { IndicatorPicker } from "./ui/IndicatorPicker";
import { IndicatorSettings } from "./ui/IndicatorSettings";
import { spring } from "./ui/motion/presets";
import { SettingsPanel } from "./ui/SettingsPanel";
import { SymbolSearch } from "./ui/SymbolSearch";
import { TopBar, type PanelId } from "./ui/TopBar";
import { Wallpaper } from "./ui/wallpaper/Wallpaper";
import { Watchlist } from "./ui/Watchlist";

const ALT_TOOLS: Record<string, ToolId> = {
  t: "trend", h: "hline", v: "vline", g: "rect", f: "fib", l: "long", s: "short", x: "text", b: "brush", m: "measure",
  i: "highlighter", p: "path", c: "circle", n: "gann",
};
const FONTS = { Inter: `"Inter", system-ui, sans-serif`, System: `system-ui, -apple-system, "Segoe UI", sans-serif`, Mono: `"JetBrains Mono", ui-monospace, monospace` };

let alertsStarted = false;
let liquid: ReturnType<typeof startLiquidGlass> | null = null;

export function App() {
  const themeObj = useStore((s) => resolveTheme(s));
  const glassOpacity = useStore((s) => s.glassOpacity);
  const glassBlur = useStore((s) => s.glassBlur);
  const perf = useStore((s) => s.performanceMode);
  const layout = useStore((s) => s.layout);
  const panes = useStore((s) => s.panes);
  const activePane = useStore((s) => s.activePane);
  const showWatchlist = useStore((s) => s.showWatchlist);
  const ui = useStore((s) => s.ui);
  const set = useStore((s) => s.set);

  const [panel, setPanelState] = useState<PanelId>(showWatchlist ? "watchlist" : null);
  // The intro plays once per page load unless turned off, in performance mode, or with reduced motion.
  const [introDone, setIntroDone] = useState(() => {
    const s = useStore.getState();
    return !s.ui.intro || s.performanceMode || matchMedia("(prefers-reduced-motion: reduce)").matches;
  });
  const finishIntro = useCallback(() => setIntroDone(true), []);
  const [tour, setTour] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const startTour = useCallback(() => {
    setShortcuts(false);
    setTour(true);
    useStore.getState().setUi({ tourSeen: true });
  }, []);
  // First visit: offer the live tour once the intro has finished.
  useEffect(() => {
    if (!introDone || useStore.getState().ui.tourSeen) return;
    const t = window.setTimeout(startTour, 700);
    return () => clearTimeout(t);
  }, [introDone, startTour]);
  const [search, setSearch] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [editor, setEditor] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [alertDraft, setAlertDraft] = useState<AlertDraft | null>(null);
  const controllers = useRef<(ChartController | null)[]>([]);

  const setPanel = (p: PanelId) => {
    setPanelState(p);
    set({ showWatchlist: p === "watchlist" });
  };

  useEffect(() => {
    if (alertsStarted) return;
    alertsStarted = true;
    startAlertEngine();
  }, []);

  useEffect(() => {
    applyThemeVars(themeObj, glassOpacity, perf ? Math.min(glassBlur, 6) : glassBlur);
  }, [themeObj, glassOpacity, glassBlur, perf]);

  useEffect(() => {
    const opts = () => {
      const s = useStore.getState();
      return { enabled: s.ui.liquid !== "off" && !s.performanceMode, panes: s.ui.liquid === "everywhere", strength: s.ui.refraction, frost: s.glassBlur };
    };
    liquid ??= startLiquidGlass(opts);
    liquid.refresh();
    document.documentElement.dataset.perf = perf ? "on" : "off";
  }, [ui.liquid, ui.refraction, glassBlur, perf]);

  useEffect(() => {
    const r = document.documentElement.style;
    r.setProperty("--radius", `${ui.radius}px`);
    r.setProperty("--gap", `${ui.gap}px`);
    r.setProperty("--font", FONTS[ui.font]);
    r.setProperty("--ui-scale", String(ui.scale));
  }, [ui]);

  const activeCtrl = () => controllers.current[activePane];

  const newAlert = (draft?: Partial<AlertDraft>) => {
    const c = activeCtrl();
    const symbol = draft?.symbol ?? c?.currentSymbol ?? panes[activePane].symbol;
    const price = draft?.price ?? c?.crosshairPrice ?? c?.lastPrice() ?? 0;
    setAlertDraft({ symbol, price, ...draft });
  };

  const modalOpen = search !== null || picker || editor || !!editing || !!alertDraft || shortcuts;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea,select,[contenteditable]")) return;
      if (modalOpen) return;
      // Alt+letter picks a drawing tool. e.code works even where Alt changes e.key (macOS).
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const letter = e.code.replace("Key", "").toLowerCase();
        if (letter === "a") {
          e.preventDefault();
          return newAlert();
        }
        if (letter === "r") {
          e.preventDefault();
          return activeCtrl()?.resetView();
        }
        const t = ALT_TOOLS[letter];
        if (t) {
          e.preventDefault();
          set({ activeTool: t });
        }
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        return setShortcuts(true);
      }
      if (e.key === "/") {
        e.preventDefault();
        return setPicker(true);
      }
      if (e.ctrlKey || e.metaKey) return;
      // Typing a letter anywhere opens symbol search pre-filled, like a terminal.
      if (/^[a-z0-9]$/i.test(e.key)) {
        e.preventDefault();
        setSearch(e.key);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onController = useCallback((i: number, c: ChartController | null) => {
    controllers.current[i] = c;
  }, []);

  const getBars = useCallback(() => {
    const c = controllers.current[useStore.getState().activePane];
    return c ? c.snapshot() : null;
  }, []);

  const rail = <DrawingToolbar key="rail" onUndo={() => activeCtrl()?.drawings.undo()} onRedo={() => activeCtrl()?.drawings.redo()} onClear={() => activeCtrl()?.drawings.clearAll()} />;

  return (
    <MotionConfig reducedMotion={perf ? "always" : "user"}>
      <Wallpaper />
      <div className={`app ${panel ? "has-side" : ""} rail-${ui.toolbarSide}`}>
        <TopBar brandReady={introDone} onHelp={startTour} panel={panel} onPanel={setPanel} onSearch={() => setSearch("")} onIndicators={() => setPicker(true)} onEditor={() => setEditor(true)} onReplay={() => activeCtrl()?.pickReplayStart()} />
        {rail}
        <div className="stage">
        <main className={`grid grid--${layout}`}>
          <LayoutGroup>
            {panes.slice(0, layout).map((p, i) => (
              <motion.div key={i} layout className="grid__cell" transition={spring.panel} initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }}>
                <ChartPane index={i} config={p} active={layout > 1 && i === activePane} onController={onController} onEditIndicator={setEditing} onCreateAlert={(d) => newAlert(d)}
                  onOpenPicker={() => setPicker(true)}
                  onOpenEditor={() => setEditor(true)}
                  onOpenSettings={() => setPanel("settings")}
                />
              </motion.div>
            ))}
          </LayoutGroup>
        </main>
        <ScriptDock />
        </div>
        <AnimatePresence>
          {panel === "watchlist" && <Watchlist key="w" onAdd={() => setSearch("")} />}
          {panel === "settings" && <SettingsPanel key="s" />}
          {panel === "alerts" && <AlertsPanel key="a" onNew={() => newAlert()} onEdit={(id) => setAlertDraft({ id, symbol: "", price: 0 })} />}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {search !== null && <SymbolSearch key="search" initial={search} onClose={() => setSearch(null)} />}
        {picker && <IndicatorPicker key="picker" onClose={() => setPicker(false)} onOpenEditor={() => (setPicker(false), setEditor(true))} />}
        {editor && <ScriptEditor key="editor" onClose={() => setEditor(false)} getBars={getBars} />}
        {editing && <IndicatorSettings key="edit" uid={editing} onClose={() => setEditing(null)} />}
        {alertDraft && <AlertDialog key="alert" draft={alertDraft} onClose={() => setAlertDraft(null)} />}
      </AnimatePresence>
      <FavoritesBar />
      <Tour open={tour} onClose={() => setTour(false)} ctx={{ openPanel: setPanel }} onShortcuts={() => (setTour(false), setShortcuts(true))} />
      <AnimatePresence>{shortcuts && <Shortcuts key="keys" onClose={() => setShortcuts(false)} onTour={startTour} />}</AnimatePresence>
      <Toasts />
      <Intro done={introDone} onDone={finishIntro} />
    </MotionConfig>
  );
}
