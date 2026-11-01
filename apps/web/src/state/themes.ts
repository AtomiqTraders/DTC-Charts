export interface Theme {
  name: string;
  up: string;
  down: string;
  accent: string;
  accent2: string;
  ink: string;
  dim: string;
  /** Glass panel tint, before alpha. */
  glass: string;
  line: string;
  bg: string;
  dark: boolean;
}

export const THEMES: Theme[] = [
  { name: "Nebula", up: "#2ee6a6", down: "#ff4d7d", accent: "#8b7bff", accent2: "#3ad7ff", ink: "#eceaff", dim: "#8f8cb0", glass: "#0d0b1f", line: "#ffffff12", bg: "#05040d", dark: true },
  { name: "Ember", up: "#ffd166", down: "#ff4f5e", accent: "#ff7a3d", accent2: "#ff3d81", ink: "#fff1e8", dim: "#b39484", glass: "#1a0d0a", line: "#ffb08a1a", bg: "#0c0504", dark: true },
  { name: "Glacier", up: "#5ef2d6", down: "#ff6b8b", accent: "#7cc4ff", accent2: "#c9e7ff", ink: "#eaf6ff", dim: "#86a3bb", glass: "#0a1622", line: "#bfe3ff1a", bg: "#040a12", dark: true },
  { name: "Verdant", up: "#7dff9b", down: "#ff6a5c", accent: "#3ee08f", accent2: "#d4ff5a", ink: "#ecfff2", dim: "#88a894", glass: "#07160e", line: "#9effc41a", bg: "#030b06", dark: true },
  { name: "Graphite", up: "#e8e8ea", down: "#7d7d86", accent: "#f2f2f4", accent2: "#9a9aa6", ink: "#f4f4f6", dim: "#8d8d97", glass: "#121216", line: "#ffffff14", bg: "#070709", dark: true },
  { name: "Paper", up: "#0f9d74", down: "#e5394f", accent: "#5b4bff", accent2: "#00a3ff", ink: "#16141f", dim: "#5e5b70", glass: "#ffffff", line: "#1a183014", bg: "#eceaf4", dark: false },
];

export const themeByName = (n: string) => THEMES.find((t) => t.name === n) ?? THEMES[0];

export function applyThemeVars(t: Theme, glassOpacity: number, blur: number) {
  const s = document.documentElement.style;
  s.setProperty("--up", t.up);
  s.setProperty("--down", t.down);
  s.setProperty("--accent", t.accent);
  s.setProperty("--accent2", t.accent2);
  s.setProperty("--ink", t.ink);
  s.setProperty("--dim", t.dim);
  s.setProperty("--line", t.line);
  s.setProperty("--bg", t.bg);
  s.setProperty("--glass", hexA(t.glass, glassOpacity));
  s.setProperty("--glass-strong", hexA(t.glass, Math.min(1, glassOpacity + 0.25)));
  s.setProperty("--blur", `${blur}px`);
  // Chart panes cover most of the screen, so they stay clearer than menus
  // to let the wallpaper show through behind the candles.
  s.setProperty("--pane-glass", hexA(t.glass, glassOpacity * 0.45));
  s.setProperty("--pane-blur", `${Math.round(blur * 0.35)}px`);
  document.documentElement.dataset.theme = t.dark ? "dark" : "light";
}

/** "#rrggbb" + alpha 0..1 → "#rrggbbaa" */
export function hexA(hex: string, a: number) {
  const n = Math.round(Math.max(0, Math.min(1, a)) * 255);
  return hex.slice(0, 7) + n.toString(16).padStart(2, "0");
}
