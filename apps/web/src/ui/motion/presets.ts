import type { Transition } from "motion/react";

export const spring = {
  snappy: { type: "spring", stiffness: 520, damping: 34, mass: 0.7 } satisfies Transition,
  soft: { type: "spring", stiffness: 240, damping: 30 } satisfies Transition,
  panel: { type: "spring", stiffness: 380, damping: 36, mass: 0.9 } satisfies Transition,
};

/** Slide-and-fade for side panels; `from` is the edge it enters from. */
export const panelVariants = (from: "left" | "right" | "top") => {
  const off = from === "left" ? { x: -24 } : from === "right" ? { x: 24 } : { y: -16 };
  return {
    initial: { opacity: 0, scale: 0.98, filter: "blur(6px)", ...off },
    animate: { opacity: 1, scale: 1, filter: "blur(0px)", x: 0, y: 0 },
    exit: { opacity: 0, scale: 0.98, filter: "blur(6px)", ...off },
  };
};
