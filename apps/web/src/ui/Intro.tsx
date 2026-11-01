import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo } from "react";

/** How long the intro plays before handing over to the app (ms). */
export const INTRO_MS = 2400;

const EASE = [0.22, 1, 0.36, 1] as const;

/** Deterministic little candlestick run for the backdrop motif. */
function useCandles() {
  return useMemo(() => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let price = 50;
    return Array.from({ length: 22 }, (_, i) => {
      const open = price;
      price = Math.max(14, Math.min(86, price + (rnd() - 0.42) * 14));
      const close = price;
      return { i, open, close, high: Math.max(open, close) + rnd() * 6, low: Math.min(open, close) - rnd() * 6 };
    });
  }, []);
}

/**
 * Opening motion graphic: the logo card drops in and settles, light rings
 * pulse, a glint sweeps the logo, the wordmark rises, candles grow in the
 * background, then the logo flies into the top bar (shared layout id).
 */
export function Intro({ done, onDone }: { done: boolean; onDone(): void }) {
  const candles = useCandles();

  useEffect(() => {
    if (done) return;
    const t = window.setTimeout(onDone, INTRO_MS);
    const skip = () => onDone();
    window.addEventListener("keydown", skip, { once: true });
    window.addEventListener("pointerdown", skip, { once: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", skip);
      window.removeEventListener("pointerdown", skip);
    };
  }, [done, onDone]);

  const W = 22 * 18;
  const line = candles.map((c, i) => `${i ? "L" : "M"}${i * 18 + 9},${100 - c.close}`).join(" ");

  return (
    <>
      <AnimatePresence>
        {!done && (
          <motion.div
            key="intro"
            className="intro"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.55, ease: EASE } }}
            aria-label="DTC Charts is loading"
            role="status"
          >
            <motion.div className="intro__glow" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 1.4, ease: EASE }} />

            <svg className="intro__candles" viewBox={`0 0 ${W} 100`} preserveAspectRatio="none" aria-hidden>
              {candles.map((c) => {
                const up = c.close >= c.open;
                const top = 100 - Math.max(c.open, c.close);
                const h = Math.max(1.2, Math.abs(c.close - c.open));
                return (
                  <motion.g
                    key={c.i}
                    initial={{ opacity: 0, scaleY: 0 }}
                    animate={{ opacity: 1, scaleY: 1 }}
                    transition={{ delay: 0.15 + c.i * 0.035, duration: 0.5, ease: EASE }}
                    style={{ transformOrigin: `${c.i * 18 + 9}px 100px` }}
                    className={up ? "is-up" : "is-down"}
                  >
                    <rect x={c.i * 18 + 8.4} y={100 - c.high} width={1.2} height={c.high - c.low} />
                    <rect x={c.i * 18 + 4} y={top} width={10} height={h} rx={1.5} />
                  </motion.g>
                );
              })}
              <motion.path d={line} className="intro__line" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.3, duration: 1.4, ease: "easeInOut" }} />
            </svg>

            {[0, 1].map((k) => (
              <motion.span
                key={k}
                className="intro__ring"
                initial={{ scale: 0.4, opacity: 0 }}
                animate={{ scale: [0.4, 2.2], opacity: [0, 0.55, 0] }}
                transition={{ delay: 0.35 + k * 0.32, duration: 1.5, ease: "easeOut" }}
              />
            ))}

            <div className="intro__words">
              <div className="intro__dtc" aria-hidden>
                {"DTC".split("").map((ch, i) => (
                  <motion.span key={i} initial={{ y: "110%", opacity: 0 }} animate={{ y: "0%", opacity: 1 }} transition={{ delay: 0.75 + i * 0.08, duration: 0.6, ease: EASE }}>
                    {ch}
                  </motion.span>
                ))}
              </div>
              <motion.div
                className="intro__charts"
                initial={{ opacity: 0, letterSpacing: "1.1em" }}
                animate={{ opacity: 1, letterSpacing: "0.55em" }}
                transition={{ delay: 1.05, duration: 0.9, ease: EASE }}
              >
                CHARTS
              </motion.div>
              <motion.div className="intro__bar" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.1 }}>
                <motion.i initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay: 1.1, duration: (INTRO_MS - 1300) / 1000, ease: "easeInOut" }} />
              </motion.div>
            </div>

            <motion.p className="intro__skip" initial={{ opacity: 0 }} animate={{ opacity: 0.6 }} transition={{ delay: 1.4 }}>
              Click or press any key to skip
            </motion.p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Not inside AnimatePresence: when it unmounts, the top-bar logo with the
          same layoutId takes over and animates from this exact spot. */}
      {!done && (
        <motion.div
          layoutId="dtc-logo"
          className="intro__logo"
          initial={{ opacity: 0, scale: 0.35, rotate: -28, y: 70, filter: "blur(12px)" }}
          animate={{ opacity: 1, scale: 1, rotate: 0, y: 0, filter: "blur(0px)" }}
          transition={{ type: "spring", stiffness: 170, damping: 14, mass: 0.9, delay: 0.1 }}
        >
          <img src="/dtc-logo.png" alt="DTC Charts" draggable={false} />
          {/* Glint, clipped to the logo's shape. */}
          <motion.span className="intro__glint" initial={{ x: "-120%" }} animate={{ x: "120%" }} transition={{ delay: 0.85, duration: 0.9, ease: "easeInOut" }} />
        </motion.div>
      )}
    </>
  );
}
