import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { spring } from "./motion/presets";

export type MenuItem =
  | { label: string; hint?: string; icon?: React.ReactNode; checked?: boolean; danger?: boolean; disabled?: boolean; onSelect(): void }
  | { header: string }
  | "sep";

interface Props {
  x: number;
  y: number;
  items: MenuItem[];
  onClose(): void;
}

const isAction = (i: MenuItem): i is Extract<MenuItem, { label: string }> => typeof i === "object" && "label" in i;

/** Right-click menu: positioned at the pointer, kept on screen, keyboard navigable. */
export function ContextMenu({ x, y, items, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const actions = items.map((it, i) => (isAction(it) && !it.disabled ? i : -1)).filter((i) => i >= 0);
  const [focus, setFocus] = useState(-1);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = 8;
    setPos({
      left: Math.max(pad, Math.min(x, innerWidth - r.width - pad)),
      top: y + r.height + pad > innerHeight ? Math.max(pad, y - r.height) : y,
    });
  }, [x, y]);

  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof MouseEvent && ref.current?.contains(e.target as Node)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") return onClose();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const at = actions.indexOf(focus);
        const next = e.key === "ArrowDown" ? actions[(at + 1) % actions.length] : actions[(at - 1 + actions.length) % actions.length];
        setFocus(next ?? -1);
      }
      if (e.key === "Enter" && focus >= 0) {
        e.preventDefault();
        const it = items[focus];
        if (isAction(it)) {
          onClose();
          it.onSelect();
        }
      }
    };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("wheel", close, { capture: true, passive: true });
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("wheel", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", key, true);
    };
  });

  return createPortal(
    <motion.div
      ref={ref}
      role="menu"
      className="ctx glass-strong"
      style={pos}
      initial={{ opacity: 0, scale: 0.96, y: -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={spring.snappy}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((it, i) => {
        if (it === "sep") return <div key={i} className="ctx__sep" role="separator" />;
        if ("header" in it)
          return (
            <div key={i} className="ctx__header">
              {it.header}
            </div>
          );
        return (
          <button
            key={i}
            role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"}
            aria-checked={it.checked}
            disabled={it.disabled}
            className={`ctx__item ${it.danger ? "is-danger" : ""} ${focus === i ? "is-focus" : ""}`}
            onMouseEnter={() => setFocus(i)}
            onClick={() => {
              onClose();
              it.onSelect();
            }}
          >
            <span className="ctx__icon">{it.checked !== undefined ? (it.checked ? "✓" : "") : it.icon}</span>
            <span className="ctx__label">{it.label}</span>
            {it.hint && <kbd>{it.hint}</kbd>}
          </button>
        );
      })}
    </motion.div>,
    document.body,
  );
}
