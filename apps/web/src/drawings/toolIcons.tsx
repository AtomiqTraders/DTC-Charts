import type { ToolId } from "./types";

const svg = (children: React.ReactNode) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);
const dot = (cx: number, cy: number) => <circle cx={cx} cy={cy} r="2" fill="currentColor" stroke="none" />;

export const TOOL_ICONS: Record<ToolId | "magnet" | "eye" | "eyeOff" | "undo" | "redo" | "trash" | "lock" | "unlock" | "star", React.ReactNode> = {
  cursor: svg(<path d="m5 3 14 7-6 2-2 6z" />),
  trend: svg(<><path d="M5 19 19 5" />{dot(5, 19)}{dot(19, 5)}</>),
  ray: svg(<><path d="M5 19 21 3" />{dot(5, 19)}{dot(12, 12)}</>),
  extended: svg(<><path d="M2 22 22 2" />{dot(8, 16)}{dot(16, 8)}</>),
  hline: svg(<><path d="M2 12h20" />{dot(12, 12)}</>),
  hray: svg(<><path d="M7 12h15" />{dot(7, 12)}</>),
  vline: svg(<><path d="M12 2v20" />{dot(12, 12)}</>),
  rect: svg(<><rect x="4" y="6" width="16" height="12" rx="1.5" />{dot(4, 6)}{dot(20, 18)}</>),
  channel: svg(<><path d="M3 15 15 5M9 19l12-10" /><path d="M6 17 18 7" strokeDasharray="2 3" /></>),
  fib: svg(<><path d="M3 5h18M3 10h18M3 14h18M3 19h18" /><path d="M5 19 19 5" strokeDasharray="2 3" /></>),
  long: svg(<><rect x="4" y="4" width="16" height="8" rx="1" fill="currentColor" fillOpacity=".18" /><rect x="4" y="12" width="16" height="7" rx="1" /><path d="M8 9l3-3 3 3" /></>),
  short: svg(<><rect x="4" y="5" width="16" height="7" rx="1" /><rect x="4" y="12" width="16" height="8" rx="1" fill="currentColor" fillOpacity=".18" /><path d="M8 15l3 3 3-3" /></>),
  text: svg(<path d="M5 6V4h14v2M12 4v16M9 20h6" />),
  brush: svg(<><path d="M3 17c3-6 5 2 8-3s4-6 6-4 1 6 4 4" /></>),
  highlighter: svg(<><path d="m15 4 5 5-9 9H6v-5z" /><path d="M4 21h9" strokeWidth="3" opacity=".55" /></>),
  path: svg(<><path d="M4 18 9 9l5 6 6-10" /><path d="m17 5 3 0 0 3" /></>),
  circle: svg(<><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" /></>),
  gann: svg(<><rect x="4" y="4" width="16" height="16" rx="1" /><path d="M4 10h16M4 14h16M10 4v16M14 4v16" opacity=".55" /><path d="M4 20 20 4" strokeDasharray="2 2" /></>),
  star: svg(<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z" />),
  measure: svg(<><path d="M4 20 20 4M4 20h6M4 20v-6M20 4h-6M20 4v6" /></>),
  magnet: svg(<path d="M6 3v8a6 6 0 0 0 12 0V3h-4v8a2 2 0 0 1-4 0V3zM6 7h4M14 7h4" />),
  eye: svg(<><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>),
  eyeOff: svg(<><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.3 6.3C3.6 8.1 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 5.7-1.8" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>),
  undo: svg(<><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></>),
  redo: svg(<><path d="m15 14 5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h3" /></>),
  trash: svg(<><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></>),
  lock: svg(<><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>),
  unlock: svg(<><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.5-2" /></>),
};
