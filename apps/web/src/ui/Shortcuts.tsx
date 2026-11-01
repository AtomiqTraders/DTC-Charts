import { motion } from "motion/react";
import { Icon } from "./icons";
import { spring } from "./motion/presets";

const GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: "General",
    rows: [
      ["Type any letter", "Search markets"],
      ["/", "Indicators"],
      ["Alt + A", "Alert at the crosshair price"],
      ["Alt + R", "Reset chart view"],
      ["?", "This list"],
      ["Esc", "Cancel / clear selection / close"],
    ],
  },
  {
    title: "Drawing tools",
    rows: [
      ["Alt + T", "Trend line"],
      ["Alt + H / V", "Horizontal / vertical line"],
      ["Alt + G", "Rectangle"],
      ["Alt + C", "Circle"],
      ["Alt + P", "Path (Enter or double-click to finish)"],
      ["Alt + F", "Fib retracement"],
      ["Alt + N", "Gann box"],
      ["Alt + L / S", "Long / short position"],
      ["Alt + X", "Text"],
      ["Alt + B / I", "Brush / highlighter"],
      ["Alt + M", "Measure"],
    ],
  },
  {
    title: "Editing drawings",
    rows: [
      ["Shift while drawing", "Straight line (flat, vertical or 45°)"],
      ["Double-click", "Drawing settings"],
      ["Ctrl + click", "Add to / remove from selection"],
      ["Ctrl + drag", "Box-select drawings"],
      ["Ctrl + A", "Select all drawings"],
      ["Del", "Delete selected"],
      ["Ctrl + Z / Ctrl + Y", "Undo / redo"],
    ],
  },
  {
    title: "Replay & Pine editor",
    rows: [
      ["Space", "Replay: play / pause"],
      ["← / →", "Replay: step one bar"],
      ["Ctrl + S", "Pine: save"],
      ["Ctrl + Enter", "Pine: add / update on chart"],
      ["Ctrl + /", "Pine: comment lines"],
    ],
  },
];

const keys = (k: string) =>
  k.split(" ").map((part, i) => (part === "+" || part === "/" ? <span key={i}> {part} </span> : /^[a-z]/.test(part) && part.length > 3 ? <span key={i}> {part} </span> : <kbd key={i}>{part}</kbd>));

/** Keyboard shortcut reference (press ?). */
export function Shortcuts({ onClose, onTour }: { onClose(): void; onTour(): void }) {
  return (
    <motion.div className="overlay overlay--center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onPointerDown={onClose}>
      <motion.div
        className="modal modal--keys glass-strong"
        initial={{ opacity: 0, y: 16, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.98 }}
        transition={spring.panel}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <header className="modal__head">
          <div>
            <h3>Keyboard shortcuts</h3>
            <p>On a Mac, use ⌘ for Ctrl and ⌥ for Alt.</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close" autoFocus>
            <Icon.x />
          </button>
        </header>
        <div className="keys">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <h4>{g.title}</h4>
              {g.rows.map(([k, v]) => (
                <div key={k} className="keys__row">
                  <span className="keys__k">{keys(k)}</span>
                  <span>{v}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
        <footer className="modal__foot modal__foot--actions">
          <span>New here?</span>
          <button className="primary-btn" onClick={onTour}>
            Take the tour
          </button>
        </footer>
      </motion.div>
    </motion.div>
  );
}
