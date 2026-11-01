import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { TOOL_INFO, type DrawingTemplate, type DrawingType } from "../drawings/types";
import { toast } from "../lib/alerts";
import { useStore } from "../state/store";
import { Icon } from "./icons";
import { spring } from "./motion/presets";

const MAX_PER_TOOL = 30;
// Stable empty list: a fresh [] from a store selector would re-render forever.
const NONE: { name: string; tpl: DrawingTemplate }[] = [];

/**
 * Named style templates for one drawing tool: apply in one click, save the
 * current style under a name, make one the default, rename by re-saving, delete.
 */
export function TemplateMenu({
  type,
  current,
  onApply,
  onResetFactory,
  up = false,
  compact = false,
}: {
  type: DrawingType;
  /** The style to save when the user creates a template. */
  current: () => DrawingTemplate;
  onApply(tpl: DrawingTemplate): void;
  onResetFactory?(): void;
  /** Open upwards (dialogs) instead of downwards (style bar). */
  up?: boolean;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);
  const templates = useStore((s) => s.drawTemplates[type] ?? NONE);
  const def = useStore((s) => s.drawDefaults[type]);
  const set = useStore((s) => s.set);
  const ref = useRef<HTMLDivElement>(null);
  const toolName = TOOL_INFO[type as keyof typeof TOOL_INFO]?.name ?? "drawing";

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && (setOpen(false), setNaming(null));
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const write = (list: { name: string; tpl: DrawingTemplate }[]) => set({ drawTemplates: { ...useStore.getState().drawTemplates, [type]: list } });

  const save = () => {
    const name = (naming ?? "").trim().slice(0, 40);
    if (!name) return;
    const tpl = structuredClone(current());
    const others = templates.filter((t) => t.name !== name);
    if (others.length >= MAX_PER_TOOL) return toast({ title: "Template limit", body: `Up to ${MAX_PER_TOOL} templates per tool.`, tone: "info" });
    write([...others, { name, tpl }]);
    setNaming(null);
    toast({ title: "Template saved", body: `"${name}" for ${toolName.toLowerCase()}s`, tone: "info" });
  };

  const isDefault = (tpl: DrawingTemplate) => !!def && JSON.stringify(def) === JSON.stringify(tpl);

  return (
    <div className="dropdown tpl" ref={ref}>
      <button className={compact ? "icon-btn" : "text-btn"} onClick={() => setOpen((v) => !v)} title="Templates" aria-expanded={open}>
        {compact ? <Icon.star /> : <>Template <i className="chev" /></>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            className={`menu menu--list tpl__menu glass-strong ${up ? "menu--up" : ""}`}
            initial={{ opacity: 0, y: up ? 6 : -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: up ? 6 : -6 }}
            transition={spring.snappy}
          >
            {templates.length > 0 && <small className="tpl__head">{toolName} templates</small>}
            {templates.map((t) => (
              <div key={t.name} className="tpl__row">
                <button
                  className="tpl__apply"
                  onClick={() => {
                    onApply(structuredClone(t.tpl));
                    setOpen(false);
                  }}
                  title="Apply"
                >
                  <i className="tpl__sw" style={{ background: t.tpl.style.color }} />
                  {t.name}
                </button>
                <button
                  className={`icon-btn tpl__star ${isDefault(t.tpl) ? "on" : ""}`}
                  title={isDefault(t.tpl) ? "Default for new drawings" : "Use for new drawings"}
                  onClick={() => set({ drawDefaults: { ...useStore.getState().drawDefaults, [type]: structuredClone(t.tpl) } })}
                >
                  <Icon.star />
                </button>
                <button className="icon-btn icon-btn--danger" title="Delete template" onClick={() => write(templates.filter((x) => x !== t))}>
                  <Icon.x />
                </button>
              </div>
            ))}
            {templates.length > 0 && <hr />}
            {naming === null ? (
              <button onClick={() => setNaming("")}>
                <Icon.plus /> Save current as template…
              </button>
            ) : (
              <form
                className="tpl__new"
                onSubmit={(e) => {
                  e.preventDefault();
                  save();
                }}
              >
                <input autoFocus value={naming} maxLength={40} placeholder="Template name" onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => (e.stopPropagation(), e.key === "Escape" && setNaming(null))} />
                <button className="primary-btn" type="submit" disabled={!naming.trim()}>
                  Save
                </button>
              </form>
            )}
            <button
              onClick={() => {
                set({ drawDefaults: { ...useStore.getState().drawDefaults, [type]: structuredClone(current()) } });
                setOpen(false);
                toast({ title: "Saved as default", body: `New ${toolName.toLowerCase()}s will use this style.`, tone: "info" });
              }}
            >
              Save as default
            </button>
            {onResetFactory && (
              <button
                onClick={() => {
                  onResetFactory();
                  setOpen(false);
                }}
              >
                Reset to factory default
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
