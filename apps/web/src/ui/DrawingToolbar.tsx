import { AnimatePresence, motion } from "motion/react";
import { useRef, useState } from "react";
import { TOOL_ICONS } from "../drawings/toolIcons";
import { TOOL_INFO, type ToolId } from "../drawings/types";
import { toast } from "../lib/alerts";
import { useStore } from "../state/store";
import { spring } from "./motion/presets";

const GROUPS: { id: string; tools: ToolId[] }[] = [
  { id: "cursor", tools: ["cursor"] },
  { id: "lines", tools: ["trend", "ray", "extended", "hline", "hray", "vline", "channel"] },
  { id: "fib", tools: ["fib", "gann"] },
  { id: "shapes", tools: ["rect", "circle", "path"] },
  { id: "draw", tools: ["brush", "highlighter"] },
  { id: "position", tools: ["long", "short"] },
  { id: "text", tools: ["text"] },
  { id: "measure", tools: ["measure"] },
];

interface Props {
  onUndo(): void;
  onRedo(): void;
  onClear(): void;
}

function Tip({ children }: { children: React.ReactNode }) {
  return <span className="rail__tip glass-strong">{children}</span>;
}

export function DrawingToolbar({ onUndo, onRedo, onClear }: Props) {
  const tool = useStore((s) => s.activeTool);
  const magnet = useStore((s) => s.magnet);
  const hidden = useStore((s) => s.drawingsHidden);
  const set = useStore((s) => s.set);
  // Remembers the last tool used in each group, shown as the group's icon.
  const [lastInGroup, setLastInGroup] = useState<Record<string, ToolId>>({});
  const [open, setOpen] = useState<string | null>(null);
  const hoverTimer = useRef(0);
  const favTools = useStore((s) => s.favTools);
  const favBar = useStore((s) => s.favBar);

  /** Star / unstar a tool for the favourites bar. */
  const toggleFav = (t: ToolId) => {
    if (t === "cursor") return;
    const on = favTools.includes(t);
    set({ favTools: on ? favTools.filter((x) => x !== t) : [...favTools, t], favBar: { ...favBar, visible: true } });
    toast({ title: on ? "Removed from favourites" : "Added to favourites", body: TOOL_INFO[t].name, tone: "info" });
  };

  const pick = (group: string, t: ToolId) => {
    setLastInGroup((m) => ({ ...m, [group]: t }));
    set({ activeTool: t === tool && t !== "cursor" ? "cursor" : t });
    setOpen(null);
  };

  return (
    <motion.nav className="rail glass" initial={{ x: -20, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={spring.panel} aria-label="Drawing tools">
      {GROUPS.map((g) => {
        const shown = lastInGroup[g.id] ?? g.tools[0];
        const active = g.tools.includes(tool);
        const current = active ? tool : shown;
        const multi = g.tools.length > 1;
        return (
          <div
            key={g.id}
            className="rail__group"
            onMouseEnter={() => {
              if (!multi) return;
              clearTimeout(hoverTimer.current);
              hoverTimer.current = window.setTimeout(() => setOpen(g.id), 350);
            }}
            onMouseLeave={() => {
              clearTimeout(hoverTimer.current);
              setOpen((o) => (o === g.id ? null : o));
            }}
          >
            <button
              className={`rail__btn ${active ? "on" : ""}`}
              onClick={() => pick(g.id, current)}
              onContextMenu={(e) => {
                e.preventDefault();
                toggleFav(current);
              }}
              aria-label={TOOL_INFO[current].name}
            >
              {active && <motion.span layoutId="rail-active" className="rail__glow" transition={spring.snappy} />}
              <span className="rail__icon">{TOOL_ICONS[current]}</span>
              {multi && <i className="rail__more" />}
              {open !== g.id && (
                <Tip>
                  {TOOL_INFO[current].name}
                  {TOOL_INFO[current].key && <kbd>{TOOL_INFO[current].key}</kbd>}
                  {current !== "cursor" && <small className="rail__tiphint">Right-click to {favTools.includes(current) ? "unstar" : "star"}</small>}
                </Tip>
              )}
            </button>
            <AnimatePresence>
              {open === g.id && (
                <motion.div className="flyout glass-strong" initial={{ opacity: 0, x: -8, scale: 0.97 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: -8, scale: 0.97 }} transition={spring.snappy}>
                  {g.tools.map((t) => (
                    <div key={t} className={`flyout__item ${t === tool ? "on" : ""}`}>
                      <button className="flyout__pick" onClick={() => pick(g.id, t)}>
                        {TOOL_ICONS[t]}
                        <span>{TOOL_INFO[t].name}</span>
                        {TOOL_INFO[t].key && <kbd>{TOOL_INFO[t].key}</kbd>}
                      </button>
                      <button
                        className={`flyout__star ${favTools.includes(t) ? "on" : ""}`}
                        title={favTools.includes(t) ? "Remove from favourites" : "Add to favourites"}
                        aria-pressed={favTools.includes(t)}
                        onClick={() => toggleFav(t)}
                      >
                        {TOOL_ICONS.star}
                      </button>
                    </div>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}

      <span className="rail__sep" />

      <button className={`rail__btn ${favBar.visible && favTools.length ? "on" : ""}`} onClick={() => set({ favBar: { ...favBar, visible: !favBar.visible } })} aria-label="Favourites bar">
        <span className="rail__icon">{TOOL_ICONS.star}</span>
        <Tip>{favBar.visible ? "Hide" : "Show"} favourites bar</Tip>
      </button>
      <button className={`rail__btn ${magnet ? "on" : ""}`} onClick={() => set({ magnet: !magnet })} aria-label="Magnet">
        <span className="rail__icon">{TOOL_ICONS.magnet}</span>
        <Tip>Magnet: snap to open/high/low/close</Tip>
      </button>
      <button className={`rail__btn ${hidden ? "on" : ""}`} onClick={() => set({ drawingsHidden: !hidden })} aria-label="Hide drawings">
        <span className="rail__icon">{hidden ? TOOL_ICONS.eyeOff : TOOL_ICONS.eye}</span>
        <Tip>{hidden ? "Show drawings" : "Hide drawings"}</Tip>
      </button>
      <button className="rail__btn" onClick={onUndo} aria-label="Undo">
        <span className="rail__icon">{TOOL_ICONS.undo}</span>
        <Tip>
          Undo <kbd>Ctrl+Z</kbd>
        </Tip>
      </button>
      <button className="rail__btn" onClick={onRedo} aria-label="Redo">
        <span className="rail__icon">{TOOL_ICONS.redo}</span>
        <Tip>
          Redo <kbd>Ctrl+Y</kbd>
        </Tip>
      </button>
      <button className="rail__btn rail__btn--danger" onClick={onClear} aria-label="Remove all drawings">
        <span className="rail__icon">{TOOL_ICONS.trash}</span>
        <Tip>Remove all drawings</Tip>
      </button>
    </motion.nav>
  );
}
