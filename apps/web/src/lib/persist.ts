// Settings are saved to the server (per user) with localStorage as an
// instant-load cache and offline fallback.

// Cache keys are per signed-in user so people sharing a browser never see each other's data.
let scope = "";
export function setStorageScope(uid: string | null) {
  scope = uid && uid !== "local" ? `${uid.replace(/[^\w:-]/g, "")}:` : "";
}
const lsKey = (k: string) => `aurora:${scope}${k}`;

export function loadLocal<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(lsKey(key));
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

export async function loadRemote<T>(key: string): Promise<T | undefined> {
  try {
    const r = await fetch(`/api/kv/${key}`);
    return r.ok ? ((await r.json()) as T) : undefined;
  } catch {
    return undefined;
  }
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

export function save(key: string, value: unknown, delay = 600) {
  try {
    localStorage.setItem(lsKey(key), JSON.stringify(value));
  } catch {
    /* storage full or blocked: server copy still works */
  }
  clearTimeout(timers.get(key));
  timers.set(
    key,
    setTimeout(() => {
      fetch(`/api/kv/${key}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(value),
      }).catch(() => {});
    }, delay),
  );
}
