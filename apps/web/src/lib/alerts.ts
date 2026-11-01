import { create } from "zustand";
import { useStore, type Alert, type AlertCondition } from "../state/store";
import { fmtPrice } from "./binance";
import { market } from "./markets";

export const CONDITION_LABEL: Record<AlertCondition, string> = {
  crossUp: "Crosses above",
  crossDown: "Crosses below",
  cross: "Crosses",
  above: "Is above",
  below: "Is below",
};

export interface Toast {
  id: string;
  title: string;
  body: string;
  tone: "alert" | "info" | "error";
}

export const useToasts = create<{ list: Toast[]; push(t: Omit<Toast, "id">): void; dismiss(id: string): void }>((set, get) => ({
  list: [],
  push: (t) => {
    const id = Math.random().toString(36).slice(2, 9);
    set({ list: [...get().list.slice(-4), { ...t, id }] });
    setTimeout(() => get().dismiss(id), t.tone === "alert" ? 12000 : 5000);
  },
  dismiss: (id) => set({ list: get().list.filter((x) => x.id !== id) }),
}));

export const toast = (t: Omit<Toast, "id">) => useToasts.getState().push(t);

/** Two-tone chime, synthesised so no audio file is needed. */
function chime() {
  try {
    const ctx = new AudioContext();
    const now = ctx.currentTime;
    [880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + i * 0.16);
      g.gain.exponentialRampToValueAtTime(0.25, now + i * 0.16 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.16 + 0.5);
      o.connect(g).connect(ctx.destination);
      o.start(now + i * 0.16);
      o.stop(now + i * 0.16 + 0.55);
    });
    setTimeout(() => ctx.close(), 1200);
  } catch {
    /* audio blocked until the user interacts; the toast still shows */
  }
}

/** Toast + chime + desktop notification, as one alert. */
export function notifyAlert(title: string, body: string, tag: string, sound = true) {
  toast({ title, body, tone: "alert" });
  if (sound) chime();
  if ("Notification" in window && Notification.permission === "granted") {
    try {
      new Notification(title, { body, tag });
    } catch {
      /* some platforms need a service worker for notifications */
    }
  }
}

export async function askNotificationPermission() {
  if (!("Notification" in window) || Notification.permission !== "default") return;
  try {
    await Notification.requestPermission();
  } catch {
    /* ignored */
  }
}

function hit(cond: AlertCondition, level: number, prev: number | undefined, cur: number) {
  switch (cond) {
    case "above":
      return cur > level;
    case "below":
      return cur < level;
    case "crossUp":
      return prev !== undefined && prev < level && cur >= level;
    case "crossDown":
      return prev !== undefined && prev > level && cur <= level;
    case "cross":
      return prev !== undefined && ((prev < level && cur >= level) || (prev > level && cur <= level));
  }
}

const REPEAT_COOLDOWN_MS = 60_000;

/** Watches live prices for every active alert. Call once at startup. */
export function startAlertEngine() {
  const last = new Map<string, number>();
  let unsub: (() => void) | null = null;
  let symbols = "";

  const evaluate = (symbol: string, price: number) => {
    const prev = last.get(symbol);
    last.set(symbol, price);
    const now = Date.now();
    const due = (a: Alert) =>
      a.active && a.symbol === symbol && !(a.repeat && a.triggeredAt && now - a.triggeredAt < REPEAT_COOLDOWN_MS) && hit(a.condition, a.price, prev, price);
    const fired = useStore.getState().alerts.filter(due);
    if (!fired.length) return;
    const ids = new Set(fired.map((a) => a.id));
    useStore.getState().setAlerts((list) => list.map((a) => (ids.has(a.id) ? { ...a, triggeredAt: now, active: a.repeat } : a)));
    for (const a of fired) {
      const title = `${a.symbol} ${CONDITION_LABEL[a.condition].toLowerCase()} ${fmtPrice(a.price)}`;
      const body = a.message || `Price now ${fmtPrice(price)}`;
      toast({ title, body, tone: "alert" });
      if (a.sound) chime();
      if ("Notification" in window && Notification.permission === "granted") {
        try {
          new Notification(title, { body, tag: a.id });
        } catch {
          /* some platforms need a service worker for notifications */
        }
      }
    }
  };

  const resubscribe = () => {
    const wanted = [...new Set(useStore.getState().alerts.filter((a) => a.active).map((a) => a.symbol))].sort().join(",");
    if (wanted === symbols) return;
    symbols = wanted;
    unsub?.();
    unsub = wanted ? market.subscribeTickers(wanted.split(","), (t) => evaluate(t.symbol, t.last)) : null;
  };

  resubscribe();
  useStore.subscribe((s, p) => s.alerts !== p.alerts && resubscribe());
}
