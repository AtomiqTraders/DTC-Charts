import { motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStore } from "../state/store";
import type { PanelId } from "./TopBar";
import { spring } from "./motion/presets";

export interface TourStep {
  /** CSS selector of the element to spotlight; none = centred card. */
  target?: string;
  title: string;
  body: React.ReactNode;
  /** Runs when the step opens (e.g. open a panel so its target exists). */
  prepare?(ctx: TourCtx): void;
  /** Hands-on step: the tour waits for this, then moves on by itself. */
  waitFor?(): boolean;
  /** What to tell the user to do on a hands-on step. */
  task?: string;
  /** Let clicks through to the spotlighted element. */
  interactive?: boolean;
  pad?: number;
}

export interface TourCtx {
  openPanel(p: PanelId): void;
}

const has = (sel: string) => !!document.querySelector(sel);

export const TOUR: TourStep[] = [
  {
    title: "Welcome to DTC Charts 👋",
    body: (
      <>
        A two-minute walkthrough of the app, using the real thing. Some steps ask you to try something; the tour moves on once you do.
        <br />
        <br />
        Use <kbd>→</kbd> / <kbd>←</kbd> to move, <kbd>Esc</kbd> to leave. Restart it any time from <b>How to use?</b>
      </>
    ),
  },
  {
    target: ".symbol-btn",
    title: "Pick a market",
    body: (
      <>
        Click here, or <b>just start typing</b> anywhere on the chart (try <kbd>E</kbd><kbd>T</kbd><kbd>H</kbd>) to search every Binance market. Prices are live.
      </>
    ),
  },
  {
    target: ".topbar .pills",
    title: "Timeframes",
    body: (
      <>
        Switch between 1 minute and 1 week here; <b>⋯</b> has the rest (3m, 2h, 12h, 3D, 1M).
      </>
    ),
  },
  {
    target: '.topbar [title="Chart type"]',
    title: "Chart type",
    body: "Candles, hollow candles, Heikin Ashi, bars, line or area.",
  },
  {
    target: ".grid",
    title: "Your chart",
    body: (
      <>
        Drag to scroll, wheel to zoom; older history loads as you go back. <kbd>Alt</kbd>+<kbd>R</kbd> snaps back to now.
      </>
    ),
    task: "Right-click anywhere on the chart to see what you can do there.",
    interactive: true,
    pad: 0,
    waitFor: () => has(".ctx"),
  },
  {
    target: ".rail",
    title: "Drawing tools",
    body: (
      <>
        Lines, channels, Fib & Gann, shapes, positions, text and more. Buttons with a small triangle hold extra tools: hover to see them, click ☆ to add one to your <b>favourites bar</b>.
      </>
    ),
    task: "Pick the trend line: click the line icon, or press Alt+T.",
    interactive: true,
    waitFor: () => useStore.getState().activeTool === "trend",
  },
  {
    target: ".grid",
    title: "Draw a trend line",
    body: (
      <>
        Click two points, or press, drag and release. Hold <kbd>Shift</kbd> for a perfectly straight line.
      </>
    ),
    task: "Draw a trend line on the chart now.",
    interactive: true,
    pad: 0,
    waitFor: () => has(".stylebar"),
  },
  {
    target: ".stylebar",
    title: "Style it",
    body: (
      <>
        Change colour, width and style, lock it or delete it. <b>Double-click</b> a drawing (or ⚙) for every option: extend, price labels, stats, text, exact coordinates and which timeframes it shows on.
        <br />
        <br />
        <kbd>Ctrl</kbd>+click or <kbd>Ctrl</kbd>+drag selects several drawings at once.
      </>
    ),
  },
  {
    target: '.topbar [title="Indicators (/)"]',
    title: "Indicators",
    body: (
      <>
        15 built-in indicators (RSI, MACD, Bollinger, VWAP…). Press <kbd>/</kbd> anywhere to open the list.
      </>
    ),
  },
  {
    target: '.topbar [title="Pine Script editor"]',
    title: "Pine editor",
    body: "Write your own indicators, or paste ones you use elsewhere. It checks your script as you type, and you can keep it private or publish it to the community library.",
  },
  {
    target: '.topbar [title="Alerts"]',
    title: "Alerts",
    body: (
      <>
        Your alerts live here. The quickest way to make one: hover the chart and click the <b>🔔+</b> that follows your cursor by the price scale, or press <kbd>Alt</kbd>+<kbd>A</kbd>.
      </>
    ),
  },
  {
    target: ".side",
    title: "Watchlist",
    body: (
      <>
        Live prices for your markets; click one to load it. Use <b>+</b> to add symbols or <b>sections</b>, and drag rows to reorder.
      </>
    ),
    prepare: (ctx) => ctx.openPanel("watchlist"),
  },
  {
    target: '.topbar [title="Bar replay"]',
    title: "Bar replay",
    body: (
      <>
        Practise on history: press Replay, click a bar, then <kbd>Space</kbd> to play and <kbd>→</kbd> to step.
      </>
    ),
  },
  {
    target: '.topbar [title="Layout"]',
    title: "Multiple charts",
    body: "Show 1, 2, 3 or 4 charts side by side. The crosshair moves on all of them together.",
  },
  {
    target: '.topbar [title="Settings"]',
    title: "Make it yours",
    body: "Themes and your own colours, candle styles, grid, time zone, liquid glass, live wallpapers, toolbar side and more.",
  },
  {
    title: "You're all set ✨",
    body: (
      <>
        Press <kbd>?</kbd> any time for the full list of keyboard shortcuts, and <b>How to use?</b> to run this tour again.
      </>
    ),
  },
];

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const CARD_W = 340;

/** Live, in-app walkthrough: spotlights real UI and waits for real actions. */
export function Tour({ open, onClose, ctx, onShortcuts }: { open: boolean; onClose(): void; ctx: TourCtx; onShortcuts(): void }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [done, setDone] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardH, setCardH] = useState(200);
  const step = TOUR[i];
  const last = i === TOUR.length - 1;

  const go = useCallback(
    (n: number) => {
      if (n >= TOUR.length) return onClose();
      setDone(false);
      setI(Math.max(0, n));
    },
    [onClose],
  );

  useEffect(() => {
    if (open) setI(0);
  }, [open]);

  // Prepare the step and keep the spotlight glued to its target.
  useEffect(() => {
    if (!open) return;
    step.prepare?.(ctx);
    let raf = 0;
    let lastKey = "";
    const track = () => {
      const el = step.target ? document.querySelector(step.target) : null;
      const r = el?.getBoundingClientRect();
      const next = r && r.width > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
      const key = next ? `${Math.round(next.x)},${Math.round(next.y)},${Math.round(next.w)},${Math.round(next.h)}` : "none";
      if (key !== lastKey) {
        lastKey = key;
        setRect(next);
      }
    };
    track();
    const id = window.setInterval(track, 120);
    raf = requestAnimationFrame(track);
    return () => {
      clearInterval(id);
      cancelAnimationFrame(raf);
    };
  }, [open, i]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hands-on steps: watch for the action, celebrate briefly, then advance.
  useEffect(() => {
    if (!open || !step.waitFor) return;
    let advanced = false;
    const id = window.setInterval(() => {
      if (advanced || !step.waitFor!()) return;
      advanced = true;
      setDone(true);
      window.setTimeout(() => {
        // Close any menu the user opened (menus close on an outside press).
        document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        go(i + 1);
      }, 900);
    }, 150);
    return () => clearInterval(id);
  }, [open, i, step, go]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      } else if (e.key === "ArrowRight" && !step.waitFor) {
        e.stopPropagation();
        go(i + 1);
      } else if (e.key === "ArrowLeft") {
        e.stopPropagation();
        go(i - 1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, i, step, go, onClose]);

  useLayoutEffect(() => {
    if (cardRef.current) setCardH(cardRef.current.offsetHeight);
  });

  if (!open) return null;

  const pad = step.pad ?? 8;
  const hole = rect ? { x: rect.x - pad, y: rect.y - pad, w: rect.w + pad * 2, h: rect.h + pad * 2 } : null;
  const vw = innerWidth;
  const vh = innerHeight;

  // Card placement: beside the spotlight where there's room, else centred.
  let card: { left: number; top: number };
  if (!hole) card = { left: (vw - CARD_W) / 2, top: (vh - cardH) / 2 };
  else if (hole.y + hole.h + cardH + 16 < vh && hole.h < vh * 0.5) card = { left: hole.x, top: hole.y + hole.h + 14 };
  else if (hole.y - cardH - 16 > 0 && hole.h < vh * 0.5) card = { left: hole.x, top: hole.y - cardH - 14 };
  else if (hole.x + hole.w + CARD_W + 16 < vw) card = { left: hole.x + hole.w + 14, top: hole.y + 12 };
  else if (hole.x - CARD_W - 16 > 0) card = { left: hole.x - CARD_W - 14, top: hole.y + 12 };
  else card = { left: hole.x + hole.w - CARD_W - 16, top: hole.y + 16 };
  card.left = Math.max(12, Math.min(vw - CARD_W - 12, card.left));
  card.top = Math.max(12, Math.min(vh - cardH - 12, card.top));

  const shade = "rgb(3 3 8 / .62)";
  const blocks = hole
    ? [
        { left: 0, top: 0, width: vw, height: Math.max(0, hole.y) },
        { left: 0, top: hole.y + hole.h, width: vw, height: Math.max(0, vh - hole.y - hole.h) },
        { left: 0, top: hole.y, width: Math.max(0, hole.x), height: hole.h },
        { left: hole.x + hole.w, top: hole.y, width: Math.max(0, vw - hole.x - hole.w), height: hole.h },
      ]
    : [{ left: 0, top: 0, width: vw, height: vh }];

  return createPortal(
    <div className="tour" role="dialog" aria-modal="true" aria-label={`Tour step ${i + 1} of ${TOUR.length}: ${step.title}`}>
      {/* Visual dim with a rounded spotlight hole. */}
      <svg className="tour__shade" width={vw} height={vh} aria-hidden>
        <defs>
          <mask id="tour-hole">
            <rect width={vw} height={vh} fill="white" />
            {hole && <motion.rect animate={{ x: hole.x, y: hole.y, width: hole.w, height: hole.h }} transition={spring.panel} rx={14} fill="black" />}
          </mask>
        </defs>
        <rect width={vw} height={vh} fill={shade} mask="url(#tour-hole)" />
      </svg>
      {/* Click blockers around the hole; the hole itself lets clicks through on hands-on steps. */}
      {blocks.map((b, k) => (
        <div key={k} className="tour__block" style={b} onPointerDown={(e) => e.preventDefault()} />
      ))}
      {hole && !step.interactive && <div className="tour__block" style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }} />}
      {hole && (
        <motion.div className={`tour__ring ${done ? "is-done" : ""}`} animate={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }} transition={spring.panel} aria-hidden />
      )}

      {/* Remount per step with an enter animation only: advancing never waits on an exit animation
          (those stall when the tab is in the background). */}
        <motion.div
          key={i}
          ref={cardRef}
          className="tour__card glass-strong"
          style={{ left: card.left, top: card.top, width: CARD_W }}
          initial={{ opacity: 0, y: 10, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={spring.snappy}
        >
          <div className="tour__top">
            <span className="tour__count">
              {i + 1} / {TOUR.length}
            </span>
            <button className="tour__skip" onClick={onClose}>
              {last ? "Close" : "Skip tour"}
            </button>
          </div>
          <h3>{step.title}</h3>
          <div className="tour__body">{step.body}</div>
          {step.task && (
            <div className={`tour__task ${done ? "is-done" : ""}`}>
              <span className="tour__tick">{done ? "✓" : "→"}</span>
              <span>{done ? "Nice! Moving on…" : step.task}</span>
            </div>
          )}
          <div className="tour__dots" aria-hidden>
            {TOUR.map((_, k) => (
              <i key={k} className={k === i ? "on" : k < i ? "past" : ""} />
            ))}
          </div>
          <div className="tour__nav">
            {i > 0 && (
              <button className="text-btn" onClick={() => go(i - 1)}>
                Back
              </button>
            )}
            <span className="ide__spacer" />
            {last && (
              <button className="text-btn" onClick={onShortcuts}>
                Shortcuts
              </button>
            )}
            {step.waitFor && !done && (
              <button className="text-btn" onClick={() => go(i + 1)}>
                Skip step
              </button>
            )}
            {!step.waitFor && (
              <button className="primary-btn" onClick={() => go(i + 1)}>
                {i === 0 ? "Start" : last ? "Finish" : "Next"}
              </button>
            )}
          </div>
        </motion.div>
    </div>,
    document.body,
  );
}
