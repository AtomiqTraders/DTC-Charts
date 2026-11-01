// Liquid glass: real refraction for glass surfaces.
//
// Each glass element gets an SVG filter applied through `backdrop-filter`.
// The filter uses a displacement map shaped like a lens for that element's
// exact size and corner radius:
//   • centre: samples slightly toward the middle → the backdrop is magnified
//   • bezel:  samples strongly inward near the rim → the backdrop bends at the edges
// Red/green/blue are displaced by slightly different amounts for a faint
// chromatic fringe, like real glass. The rim highlight and moving glint are
// CSS (see styles.css, .glass::before / ::after).
//
// Backdrop SVG filters only render in Chromium; other browsers keep the blur.

const NS = "http://www.w3.org/2000/svg";

export interface LiquidOptions {
  enabled: boolean;
  /** Include the big chart panes, not just panels and menus. */
  panes: boolean;
  /** Edge bend in px at full size. */
  strength: number;
  /** Background blur in px (frost). */
  frost: number;
}

const SELECTOR = ".topbar, .rail, .side, .modal, .search, .menu, .ctx, .favbar, .stylebar, .replay, .toast, .flyout, .pane__hint, .suggest, .quick-alert, .hglass";

export const liquidSupported = () =>
  typeof navigator !== "undefined" && /Chrome\/|Chromium\//.test(navigator.userAgent) && !/Firefox\//.test(navigator.userAgent) && CSS.supports("backdrop-filter", "blur(1px)");

let defs: SVGDefsElement | null = null;
const filters = new Map<string, string>();
let seq = 0;

function ensureDefs() {
  if (defs) return defs;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("aria-hidden", "true");
  svg.style.position = "absolute";
  svg.style.pointerEvents = "none";
  defs = document.createElementNS(NS, "defs");
  svg.appendChild(defs);
  document.body.appendChild(svg);
  return defs;
}

/** Signed distance from a point to a rounded rectangle's edge (positive inside). */
function insideDistance(x: number, y: number, w: number, h: number, r: number) {
  const qx = Math.abs(x - w / 2) - (w / 2 - r);
  const qy = Math.abs(y - h / 2) - (h / 2 - r);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  return -outside;
}

/** Builds the lens displacement map. R/G = x/y sample offset, 128 = none. */
function displacementMap(w: number, h: number, r: number): string {
  const S = 2; // render at half resolution; the map is smooth
  const cw = Math.max(2, Math.ceil(w / S));
  const ch = Math.max(2, Math.ceil(h / S));
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(cw, ch);
  const bezel = Math.max(6, Math.min(34, Math.min(w, h) * 0.32));
  const halfW = w / 2;
  const halfH = h / 2;
  for (let j = 0; j < ch; j++) {
    for (let i = 0; i < cw; i++) {
      const x = (i + 0.5) * S;
      const y = (j + 0.5) * S;
      const d = insideDistance(x, y, w, h, r);
      // Gentle magnification everywhere: sample toward the centre.
      let vx = -((x - halfW) / halfW) * 0.12;
      let vy = -((y - halfH) / halfH) * 0.12;
      if (d < bezel && d > -1) {
        // Inward normal from the distance field's gradient.
        const e = 1;
        const gx = insideDistance(x + e, y, w, h, r) - insideDistance(x - e, y, w, h, r);
        const gy = insideDistance(x, y + e, w, h, r) - insideDistance(x, y - e, w, h, r);
        const len = Math.hypot(gx, gy) || 1;
        // Convex glass edge: bending grows quickly toward the rim.
        const t = 1 - Math.max(0, d) / bezel;
        const bend = t * t * (3 - 2 * t);
        vx += (gx / len) * bend * 0.9;
        vy += (gy / len) * bend * 0.9;
      }
      const k = (j * cw + i) * 4;
      img.data[k] = Math.round(128 + Math.max(-1, Math.min(1, vx)) * 127);
      img.data[k + 1] = Math.round(128 + Math.max(-1, Math.min(1, vy)) * 127);
      img.data[k + 2] = 128;
      img.data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function filterFor(w: number, h: number, r: number, scale: number, frost: number) {
  const key = `${w}x${h}r${r}s${scale}f${frost}`;
  const existing = filters.get(key);
  if (existing) return existing;
  const id = `liquid-${++seq}`;
  const f = el("filter", { id, x: 0, y: 0, width: w, height: h, filterUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" });
  f.appendChild(el("feGaussianBlur", { in: "SourceGraphic", stdDeviation: frost, result: "frost" }));
  f.appendChild(el("feImage", { href: displacementMap(w, h, r), x: 0, y: 0, width: w, height: h, preserveAspectRatio: "none", result: "map" }));
  // Slightly different bend per colour channel = chromatic fringe at the rim.
  const channels: [string, number, string][] = [
    ["r", scale, "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"],
    ["g", scale * 0.94, "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"],
    ["b", scale * 0.88, "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"],
  ];
  for (const [c, s, matrix] of channels) {
    f.appendChild(el("feDisplacementMap", { in: "frost", in2: "map", scale: s, xChannelSelector: "R", yChannelSelector: "G", result: `d${c}` }));
    f.appendChild(el("feColorMatrix", { in: `d${c}`, type: "matrix", values: matrix, result: `c${c}` }));
  }
  f.appendChild(el("feBlend", { in: "cr", in2: "cg", mode: "screen", result: "rg" }));
  f.appendChild(el("feBlend", { in: "rg", in2: "cb", mode: "screen", result: "rgb" }));
  f.appendChild(el("feColorMatrix", { in: "rgb", type: "saturate", values: 1.5 }));
  ensureDefs().appendChild(f);
  filters.set(key, id);
  if (filters.size > 120) {
    // Old sizes from resizing; drop the oldest filters.
    const [oldKey, oldId] = filters.entries().next().value!;
    filters.delete(oldKey);
    document.getElementById(oldId)?.remove();
  }
  return id;
}

/** Applies refraction to every glass surface and keeps it in sync as they appear and resize. */
export function startLiquidGlass(getOptions: () => LiquidOptions) {
  if (!liquidSupported()) return { refresh() {} };
  const tracked = new Set<HTMLElement>();
  const pending = new Set<HTMLElement>();
  let timer = 0;

  const apply = (node: HTMLElement) => {
    const o = getOptions();
    const isPane = node.classList.contains("pane");
    if (!o.enabled || (isPane && !o.panes) || !node.isConnected) {
      node.style.removeProperty("backdrop-filter");
      node.style.removeProperty("-webkit-backdrop-filter");
      node.removeAttribute("data-liquid");
      return;
    }
    // Bucket sizes so animating panels reuse filters instead of rebuilding every frame.
    const w = Math.max(8, Math.round(node.offsetWidth / 8) * 8);
    const h = Math.max(8, Math.round(node.offsetHeight / 8) * 8);
    const radius = Math.min(parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0, w / 2, h / 2);
    const scale = Math.round(Math.min(o.strength, Math.min(w, h) * 0.55));
    const frost = isPane ? Math.min(o.frost, 2) * 0.5 : Math.max(0.5, o.frost * 0.25);
    const id = filterFor(w, h, Math.round(radius), scale, +frost.toFixed(1));
    const value = `url(#${id})`;
    node.style.setProperty("backdrop-filter", value);
    node.style.setProperty("-webkit-backdrop-filter", value);
    node.setAttribute("data-liquid", "");
  };

  const flush = () => {
    timer = 0;
    for (const n of pending) apply(n);
    pending.clear();
  };
  const queue = (n: HTMLElement) => {
    pending.add(n);
    if (!timer) timer = window.setTimeout(flush, 90);
  };

  const ro = new ResizeObserver((entries) => entries.forEach((e) => queue(e.target as HTMLElement)));
  const scan = () => {
    const sel = getOptions().panes ? `${SELECTOR}, .pane` : SELECTOR;
    for (const n of document.querySelectorAll<HTMLElement>(sel)) {
      if (!tracked.has(n)) {
        tracked.add(n);
        ro.observe(n);
      }
      queue(n);
    }
    for (const n of tracked) if (!n.isConnected) (tracked.delete(n), ro.unobserve(n));
  };
  const mo = new MutationObserver(() => scan());
  mo.observe(document.body, { childList: true, subtree: true });
  scan();

  // A light source that follows the pointer drives the rim and the glint.
  let raf = 0;
  let mx = innerWidth / 2;
  let my = 0;
  window.addEventListener("pointermove", (e) => {
    mx = e.clientX;
    my = e.clientY;
    raf ||= requestAnimationFrame(() => {
      raf = 0;
      const root = document.documentElement.style;
      root.setProperty("--mx", `${mx}px`);
      root.setProperty("--my", `${my}px`);
      const angle = (Math.atan2(my - innerHeight / 2, mx - innerWidth / 2) * 180) / Math.PI + 90;
      root.setProperty("--light-angle", `${angle.toFixed(1)}deg`);
    });
  });

  return {
    /** Re-apply after settings change (strength, frost, on/off). */
    refresh() {
      for (const n of document.querySelectorAll<HTMLElement>(`${SELECTOR}, .pane`)) {
        if (!tracked.has(n)) {
          tracked.add(n);
          ro.observe(n);
        }
        queue(n);
      }
    },
  };
}
