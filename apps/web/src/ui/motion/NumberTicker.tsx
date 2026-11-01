import { animate } from "motion/react";
import { useEffect, useRef } from "react";
import { useStore } from "../../state/store";

interface Props {
  value: number;
  format: (n: number) => string;
  className?: string;
}

/** Rolls smoothly between values and flashes green/red on each change. */
export function NumberTicker({ value, format, className }: Props) {
  const el = useRef<HTMLSpanElement>(null);
  const prev = useRef(value);
  const perf = useStore((s) => s.performanceMode);

  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const from = prev.current;
    prev.current = value;
    if (from === value) {
      node.textContent = format(value);
      return;
    }
    node.classList.remove("tick-up", "tick-down");
    void node.offsetWidth; // restart the flash animation
    node.classList.add(value > from ? "tick-up" : "tick-down");
    if (perf) {
      node.textContent = format(value);
      return;
    }
    const a = animate(from, value, {
      duration: 0.45,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => (node.textContent = format(v)),
    });
    return () => a.stop();
  }, [value, format, perf]);

  return (
    <span ref={el} className={`ticker ${className ?? ""}`}>
      {format(value)}
    </span>
  );
}
