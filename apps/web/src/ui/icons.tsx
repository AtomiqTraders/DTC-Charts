import type { SVGProps } from "react";

const base = (d: React.ReactNode) => (p: SVGProps<SVGSVGElement>) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...p}>
    {d}
  </svg>
);

export const Icon = {
  search: base(<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>),
  candles: base(<><path d="M7 3v4M7 17v4M17 3v6M17 15v6" /><rect x="4.5" y="7" width="5" height="10" rx="1" fill="currentColor" /><rect x="14.5" y="9" width="5" height="6" rx="1" /></>),
  hollow: base(<><path d="M7 3v4M7 17v4M17 3v6M17 15v6" /><rect x="4.5" y="7" width="5" height="10" rx="1" /><rect x="14.5" y="9" width="5" height="6" rx="1" /></>),
  bars: base(<><path d="M7 4v16M4 8h3M7 16h3M17 4v16M14 12h3M17 7h3" /></>),
  heikin: base(<><path d="M6 4v16M12 6v12M18 3v18" /><rect x="4" y="8" width="4" height="8" rx="1" fill="currentColor" /><rect x="10" y="9" width="4" height="6" rx="1" fill="currentColor" /><rect x="16" y="6" width="4" height="10" rx="1" /></>),
  line: base(<path d="m3 17 5-6 4 3 8-9" />),
  area: base(<><path d="m3 17 5-6 4 3 8-9v16H3z" fill="currentColor" fillOpacity=".25" /><path d="m3 17 5-6 4 3 8-9" /></>),
  layout1: base(<rect x="3" y="4" width="18" height="16" rx="2" />),
  layout2: base(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></>),
  layout3: base(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M13 4v16M13 12h8" /></>),
  layout4: base(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16M3 12h18" /></>),
  replay: base(<><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /><path d="m10 9 5 3-5 3z" fill="currentColor" /></>),
  settings: base(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>),
  list: base(<><path d="M8 6h13M8 12h13M8 18h13" /><circle cx="3.5" cy="6" r="1" fill="currentColor" /><circle cx="3.5" cy="12" r="1" fill="currentColor" /><circle cx="3.5" cy="18" r="1" fill="currentColor" /></>),
  bolt: base(<path d="M13 2 4 14h7l-1 8 9-12h-7z" />),
  star: base(<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z" />),
  x: base(<path d="M18 6 6 18M6 6l12 12" />),
  plus: base(<path d="M12 5v14M5 12h14" />),
  code: base(<><path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" /></>),
  bell: base(<><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>),
  fx: base(<><path d="M9 4c-2 0-3 1-3 3v13M3 10h6" /><path d="m13 10 7 9M20 10l-7 9" /></>),
  upload: base(<><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></>),
};
