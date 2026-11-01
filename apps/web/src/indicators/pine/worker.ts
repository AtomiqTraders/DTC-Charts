/// <reference lib="webworker" />
// Runs Pine scripts off the main thread so a heavy or looping script can't
// freeze the chart; the runner kills this worker if a job overruns.

import { PineError } from "./parser";
import { runScript, type RunRequest } from "./interp";

// Scripts are interpreted, never executed as JS, but drop network APIs anyway
// as defence in depth.
for (const k of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches"]) {
  try {
    Object.defineProperty(self, k, { value: undefined, configurable: false, writable: false });
  } catch {
    /* some are non-configurable; fine */
  }
}

self.onmessage = (e: MessageEvent<{ id: number; req: RunRequest }>) => {
  const { id, req } = e.data;
  try {
    const result = runScript(req);
    const transfer = result.plots.map((p) => p.values.buffer as ArrayBuffer);
    (self as unknown as Worker).postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    const pe = err instanceof PineError ? err : null;
    (self as unknown as Worker).postMessage({ id, ok: false, error: { message: pe ? pe.message : String((err as Error)?.message ?? err), line: pe?.line ?? 0, col: pe?.col ?? 0 } });
  }
};
