import { create } from "zustand";
import type { LogEntry, ScriptInputDef } from "./interp";
import type { StrategyReport } from "./strategy";
import type { ScriptError } from "./runner";

export interface ScriptMeta {
  title: string;
  inputs: ScriptInputDef[];
  error: ScriptError | null;
  warnings: string[];
  plots: { key: string; title: string; color: string }[];
  logs: LogEntry[];
  strategy: StrategyReport | null;
  kind: "indicator" | "strategy" | "library";
  alertConds: { title: string; message: string }[];
  usesAlert: boolean;
}

/** Live info about script instances on charts (not persisted). */
export const useScriptMeta = create<{ byUid: Record<string, ScriptMeta>; put(uid: string, m: ScriptMeta): void; drop(uid: string): void }>((set, get) => ({
  byUid: {},
  put: (uid, m) => set({ byUid: { ...get().byUid, [uid]: m } }),
  drop: (uid) => {
    const { [uid]: _, ...rest } = get().byUid;
    set({ byUid: rest });
  },
}));
