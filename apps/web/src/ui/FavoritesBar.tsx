import { motion, useDragControls } from "motion/react";
import { useEffect, useRef } from "react";
import { TOOL_ICONS } from "../drawings/toolIcons";
import { TOOL_INFO } from "../drawings/types";
import { useStore } from "../state/store";
import { Icon } from "./icons";
import { spring } from "./motion/presets";

/** Floating, draggable bar of starred drawing tools (like the big charting apps). */
export function FavoritesBar() {
  const fav = useStore((s) => s.favTools);
  const bar = useStore((s) => s.favBar);
  const tool = useStore((s) => s.activeTool);
  const set = useStore((s) => s.set);
  const drag = useDragControls();
  const ref = useRef<HTMLDivElement>(null);

  // Keep it on screen if the window shrinks.
  useEffect(() => {
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      // Clamp first, then compare, so a too-narrow window can't cause an update loop.
      const x = Math.round(Math.max(8, Math.min(bar.x, innerWidth - r.width - 8)));
      const y = Math.round(Math.max(8, Math.min(bar.y, innerHeight - r.height - 8)));
      if (x !== bar.x || y !== bar.y) set({ favBar: { ...bar, x, y } });
    };
    fit();
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, [bar, set]);

  if (!bar.visible || !fav.length) return null;
  return (
    <motion.div
      ref={ref}
      className="favbar glass"
      style={{ left: bar.x, top: bar.y }}
      drag
      dragListener={false}
      dragControls={drag}
      dragMomentum={false}
      dragConstraints={{ left: -bar.x + 8, top: -bar.y + 8, right: innerWidth - bar.x - 120, bottom: innerHeight - bar.y - 60 }}
      onDragEnd={() => {
        const r = ref.current!.getBoundingClientRect();
        // Persist the new spot and reset the drag offset.
        set({ favBar: { ...bar, x: Math.round(r.left), y: Math.round(r.top) } });
        ref.current!.style.transform = "none";
      }}
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={spring.snappy}
      role="toolbar"
      aria-label="Favourite drawing tools"
    >
      <span className="favbar__grip" onPointerDown={(e) => drag.start(e)} title="Drag to move" aria-hidden>
        ⋮⋮
      </span>
      {fav.map((t) => (
        <button key={t} className={`favbar__btn ${tool === t ? "on" : ""}`} title={`${TOOL_INFO[t].name}${TOOL_INFO[t].key ? ` (${TOOL_INFO[t].key})` : ""}`} onClick={() => set({ activeTool: tool === t ? "cursor" : t })}>
          {TOOL_ICONS[t]}
        </button>
      ))}
      <button className="favbar__btn favbar__close" title="Hide favourites bar (star button on the toolbar brings it back)" onClick={() => set({ favBar: { ...bar, visible: false } })}>
        <Icon.x />
      </button>
    </motion.div>
  );
}
