import { motion } from "motion/react";
import { useRef, useState } from "react";
import { deleteBlob, putBlob } from "../lib/blobStore";
import { toast } from "../lib/alerts";
import { DEFAULT_CHART, DEFAULT_UI, resolveTheme, TIMEZONES, useStore, type ChartPrefs, type WallpaperKind } from "../state/store";
import { THEMES, type Theme } from "../state/themes";
import { liquidSupported } from "./glass/liquidGlass";
import { Icon } from "./icons";
import { panelVariants, spring } from "./motion/presets";

const MAX_WALLPAPER_BYTES = 300 * 1024 * 1024;

const LIVE: { kind: WallpaperKind; label: string }[] = [
  { kind: "aurora", label: "Aurora" },
  { kind: "particles", label: "Particles" },
  { kind: "waves", label: "Waves" },
  { kind: "none", label: "None" },
];

function Slider({ label, value, min, max, step, onChange, fmt }: { label: string; value: number; min: number; max: number; step: number; onChange(v: number): void; fmt(v: number): string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} style={{ "--p": `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} />
      <output>{fmt(value)}</output>
    </label>
  );
}

function Toggle({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange(v: boolean): void }) {
  return (
    <button className="toggle" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <span className={`switch ${on ? "is-on" : ""}`}>
        <motion.i layout transition={spring.snappy} />
      </span>
    </button>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { v: T; l: string }[]; onChange(v: T): void }) {
  return (
    <div className="field field--choice">
      <span>{label}</span>
      <div className="seg">
        {options.map((o) => (
          <button key={o.v} className={o.v === value ? "on" : ""} onClick={() => onChange(o.v)}>
            {o.l}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Colour picker where "" means "follow the theme". */
function ColorField({ label, value, fallback, onChange }: { label: string; value: string; fallback: string; onChange(v: string): void }) {
  return (
    <div className="field field--color">
      <span>{label}</span>
      <span className="color">
        <input type="color" value={(value || fallback).slice(0, 7)} onChange={(e) => onChange(e.target.value)} />
        <i style={{ background: value || fallback }} />
      </span>
      {value ? (
        <button className="text-btn text-btn--tiny" onClick={() => onChange("")} title="Back to theme colour">
          Reset
        </button>
      ) : (
        <small>Theme</small>
      )}
    </div>
  );
}

type Tab = "theme" | "chart" | "layout" | "wallpaper";

export function SettingsPanel() {
  const [tab, setTab] = useState<Tab>("theme");
  return (
    <motion.aside className="side side--settings glass" {...panelVariants("right")} transition={spring.panel}>
      <header className="side__head">
        <span>Settings</span>
      </header>
      <div className="tabs">
        {(["theme", "chart", "layout", "wallpaper"] as Tab[]).map((t) => (
          <button key={t} className={t === tab ? "on" : ""} onClick={() => setTab(t)}>
            {t === tab && <motion.span layoutId="settings-tab" className="pills__bg" transition={spring.snappy} />}
            <span className="pills__label">{t[0].toUpperCase() + t.slice(1)}</span>
          </button>
        ))}
      </div>
      <div className="settings">
        {tab === "theme" && <ThemeTab />}
        {tab === "chart" && <ChartTab />}
        {tab === "layout" && <LayoutTab />}
        {tab === "wallpaper" && <WallpaperTab />}
      </div>
    </motion.aside>
  );
}

function ThemeTab() {
  const s = useStore();
  const theme = resolveTheme(s);
  const custom = s.theme === "Custom";
  const editCustom = (patch: Partial<Theme>) => s.set({ theme: "Custom", customTheme: { ...(custom ? s.customTheme : { ...theme, name: "Custom" }), ...patch } });
  const keys: [keyof Theme, string][] = [
    ["accent", "Accent"],
    ["accent2", "Accent 2"],
    ["up", "Up / buy"],
    ["down", "Down / sell"],
    ["ink", "Text"],
    ["dim", "Muted text"],
    ["bg", "Background"],
    ["glass", "Glass tint"],
    ["line", "Lines / grid"],
  ];
  return (
    <>
      <section>
        <h4>Presets</h4>
        <div className="themes">
          {[...THEMES, ...(custom || s.customTheme ? [s.customTheme] : [])].map((t) => (
            <button key={t.name} className={`theme ${s.theme === t.name ? "is-on" : ""}`} onClick={() => s.set({ theme: t.name })} title={t.name}>
              <span className="theme__swatch" style={{ background: `linear-gradient(135deg, ${t.accent}, ${t.accent2})`, boxShadow: `inset 0 0 0 2px ${t.bg}` }}>
                <i style={{ background: t.up }} />
                <i style={{ background: t.down }} />
              </span>
              <span>{t.name}</span>
            </button>
          ))}
        </div>
      </section>
      <section>
        <h4>Customise {custom ? "" : <small>(editing creates your Custom theme)</small>}</h4>
        <div className="color-grid">
          {keys.map(([k, label]) => (
            <label key={k} className="swatch-field">
              <span className="color">
                <input type="color" value={String(theme[k]).slice(0, 7)} onChange={(e) => editCustom({ [k]: k === "line" ? e.target.value + "1f" : e.target.value })} />
                <i style={{ background: String(theme[k]) }} />
              </span>
              <span>{label}</span>
            </label>
          ))}
        </div>
        <Toggle label="Light interface" hint="Dark text on light glass" on={!theme.dark} onChange={(v) => editCustom({ dark: !v })} />
      </section>
    </>
  );
}

function ChartTab() {
  const c = useStore((s) => s.chart);
  const theme = useStore((s) => resolveTheme(s));
  const setChart = useStore((s) => s.setChart);
  const sync = useStore((s) => s.syncCrosshair);
  const set = useStore((s) => s.set);
  const p = (patch: Partial<ChartPrefs>) => setChart(patch);
  return (
    <>
      <section>
        <h4>Candles</h4>
        <ColorField label="Up body" value={c.upColor} fallback={theme.up} onChange={(v) => p({ upColor: v })} />
        <ColorField label="Down body" value={c.downColor} fallback={theme.down} onChange={(v) => p({ downColor: v })} />
        <ColorField label="Up wick" value={c.wickUp} fallback={c.upColor || theme.up} onChange={(v) => p({ wickUp: v })} />
        <ColorField label="Down wick" value={c.wickDown} fallback={c.downColor || theme.down} onChange={(v) => p({ wickDown: v })} />
        <ColorField label="Up border" value={c.borderUp} fallback={c.upColor || theme.up} onChange={(v) => p({ borderUp: v })} />
        <ColorField label="Down border" value={c.borderDown} fallback={c.downColor || theme.down} onChange={(v) => p({ borderDown: v })} />
        <Slider label="Volume opacity" value={c.volumeOpacity} min={0.05} max={1} step={0.05} onChange={(v) => p({ volumeOpacity: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
      </section>
      <section>
        <h4>Grid & crosshair</h4>
        <Choice label="Grid" value={c.grid} options={[{ v: "both", l: "Both" }, { v: "horz", l: "Horiz" }, { v: "vert", l: "Vert" }, { v: "none", l: "Off" }]} onChange={(v) => p({ grid: v })} />
        <Choice label="Grid style" value={c.gridStyle} options={[{ v: "solid", l: "Solid" }, { v: "dashed", l: "Dashed" }, { v: "dotted", l: "Dotted" }]} onChange={(v) => p({ gridStyle: v })} />
        <ColorField label="Grid colour" value={c.gridColor} fallback={theme.line.slice(0, 7)} onChange={(v) => p({ gridColor: v ? v + "26" : "" })} />
        <Choice label="Crosshair" value={c.crosshair} options={[{ v: "normal", l: "Free" }, { v: "magnet", l: "Magnet" }, { v: "hidden", l: "Hidden" }]} onChange={(v) => p({ crosshair: v })} />
        <ColorField label="Crosshair colour" value={c.crosshairColor} fallback={theme.accent} onChange={(v) => p({ crosshairColor: v })} />
        <Toggle label="Sync crosshair" hint="Across all charts in the layout" on={sync} onChange={(v) => set({ syncCrosshair: v })} />
      </section>
      <section>
        <h4>Scales & text</h4>
        <Choice label="Price scale" value={c.priceScale} options={[{ v: "right", l: "Right" }, { v: "left", l: "Left" }]} onChange={(v) => p({ priceScale: v })} />
        <Slider label="Chart text" value={c.fontSize} min={9} max={16} step={1} onChange={(v) => p({ fontSize: v })} fmt={(v) => `${v}px`} />
        <Slider label="Bar spacing" value={c.barSpacing} min={2} max={40} step={1} onChange={(v) => p({ barSpacing: v })} fmt={(v) => `${v}px`} />
        <Slider label="Right margin" value={c.rightOffset} min={0} max={60} step={1} onChange={(v) => p({ rightOffset: v })} fmt={(v) => `${v} bars`} />
        <label className="field">
          <span>Time zone</span>
          <select className="num num--wide field__select" value={c.timezone} onChange={(e) => p({ timezone: e.target.value })}>
            {TIMEZONES.map((z) => (
              <option key={z} value={z}>
                {z === "local" ? `Local (${Intl.DateTimeFormat().resolvedOptions().timeZone})` : z}
              </option>
            ))}
          </select>
        </label>
        <Toggle label="OHLC in legend" on={c.showOHLC} onChange={(v) => p({ showOHLC: v })} />
        <Toggle label="Last price line" on={c.lastPriceLine} onChange={(v) => p({ lastPriceLine: v })} />
        <Toggle label="Symbol watermark" on={c.watermark} onChange={(v) => p({ watermark: v })} />
      </section>
      <button className="text-btn reset-btn" onClick={() => setChart(DEFAULT_CHART)}>
        Reset chart settings
      </button>
    </>
  );
}

function LayoutTab() {
  const s = useStore();
  const u = s.ui;
  return (
    <>
      <section>
        <h4>Interface</h4>
        <Choice label="Drawing tools" value={u.toolbarSide} options={[{ v: "left", l: "Left" }, { v: "right", l: "Right" }]} onChange={(v) => s.setUi({ toolbarSide: v })} />
        <Slider label="UI size" value={u.scale} min={0.8} max={1.3} step={0.05} onChange={(v) => s.setUi({ scale: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
        <Slider label="Roundness" value={u.radius} min={0} max={28} step={1} onChange={(v) => s.setUi({ radius: v })} fmt={(v) => `${v}px`} />
        <Slider label="Spacing" value={u.gap} min={0} max={24} step={1} onChange={(v) => s.setUi({ gap: v })} fmt={(v) => `${v}px`} />
        <Choice label="Font" value={u.font} options={[{ v: "Inter", l: "Inter" }, { v: "System", l: "System" }, { v: "Mono", l: "Mono" }]} onChange={(v) => s.setUi({ font: v })} />
        <Toggle label="Intro animation" hint="Logo motion graphic when the app opens" on={u.intro} onChange={(v) => s.setUi({ intro: v })} />
      </section>
      <section>
        <h4>Glass</h4>
        <Choice label="Liquid glass" value={u.liquid} options={[{ v: "off", l: "Off" }, { v: "panels", l: "Panels" }, { v: "everywhere", l: "Everywhere" }]} onChange={(v) => s.setUi({ liquid: v })} />
        {u.liquid !== "off" && <Slider label="Refraction" value={u.refraction} min={0} max={100} step={1} onChange={(v) => s.setUi({ refraction: v })} fmt={(v) => `${Math.round(v)}`} />}
        {u.liquid !== "off" && !liquidSupported() && <p className="hint">Refraction needs a Chromium browser (Chrome, Brave, Edge). Others show frosted glass.</p>}
        <Slider label="Opacity" value={s.glassOpacity} min={0.05} max={1} step={0.01} onChange={(v) => s.set({ glassOpacity: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
        <Slider label="Frost" value={s.glassBlur} min={0} max={40} step={1} onChange={(v) => s.set({ glassBlur: v })} fmt={(v) => `${v}px`} />
        <Toggle label="Performance mode" hint="Freezes wallpaper, less blur, fewer animations" on={s.performanceMode} onChange={(v) => s.set({ performanceMode: v })} />
      </section>
      <button className="text-btn reset-btn" onClick={() => s.setUi(DEFAULT_UI)}>
        Reset interface
      </button>
    </>
  );
}

function WallpaperTab() {
  const s = useStore();
  const file = useRef<HTMLInputElement>(null);
  const wp = s.wallpaper;

  const upload = async (f: File) => {
    // Only real images/videos, and nothing huge enough to exhaust storage.
    if (!/^(image\/(png|jpe?g|webp|gif|avif)|video\/(mp4|webm))$/.test(f.type)) return toast({ title: "Unsupported file", body: "Use PNG, JPG, WebP, GIF, AVIF, MP4 or WebM.", tone: "error" });
    if (f.size > MAX_WALLPAPER_BYTES) return toast({ title: "File too large", body: "Wallpapers can be up to 300 MB.", tone: "error" });
    const kind: WallpaperKind = f.type.startsWith("video/") ? "video" : "image";
    const id = `wall-${Date.now()}`;
    try {
      await putBlob(id, f);
    } catch {
      return toast({ title: "Couldn't store wallpaper", body: "Your browser storage may be full or blocked.", tone: "error" });
    }
    if (wp.blobId) deleteBlob(wp.blobId).catch(() => {});
    s.setWallpaper({ kind, blobId: id });
  };

  return (
    <section>
      <div className="walls">
        {LIVE.map((w) => (
          <button key={w.kind} className={`wall wall--${w.kind} ${wp.kind === w.kind ? "is-on" : ""}`} onClick={() => s.setWallpaper({ kind: w.kind })}>
            <span>{w.label}</span>
          </button>
        ))}
        <button className={`wall wall--upload ${wp.kind === "image" || wp.kind === "video" ? "is-on" : ""}`} onClick={() => file.current?.click()}>
          <Icon.upload />
          <span>{wp.kind === "video" ? "Your video" : wp.kind === "image" ? "Your image" : "Upload"}</span>
        </button>
      </div>
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif,video/mp4,video/webm"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) upload(f);
          e.target.value = "";
        }}
      />
      <p className="hint">Images or MP4/WebM videos (live wallpaper), up to 300 MB. Saved in this browser.</p>
      <Slider label="Dim" value={wp.dim} min={0} max={0.9} step={0.01} onChange={(v) => s.setWallpaper({ dim: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
      <Slider label="Blur" value={wp.blur} min={0} max={30} step={1} onChange={(v) => s.setWallpaper({ blur: v })} fmt={(v) => `${v}px`} />
      <Toggle label="Parallax" hint="Wallpaper follows your mouse" on={wp.parallax} onChange={(v) => s.setWallpaper({ parallax: v })} />
    </section>
  );
}
