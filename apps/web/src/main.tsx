import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { setStorageScope } from "./lib/persist";
import { setSession } from "./lib/session";
import { Home, type Me } from "./ui/home/Home";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
const render = (node: ReactNode) => root.render(<StrictMode>{node}</StrictMode>);

async function whoAmI(): Promise<Me> {
  try {
    const r = await fetch("/api/me", { credentials: "same-origin" });
    if (r.ok) return (await r.json()) as Me;
  } catch {
    /* offline or server down */
  }
  return { mode: "discord", user: null };
}

async function boot() {
  const me = await whoAmI();
  const path = location.pathname;
  if (path === "/app" || path.startsWith("/app/")) {
    if (!me.user) {
      // Not signed in (or no longer a member): back to the home page to sign in.
      location.replace("/?auth=required");
      return;
    }
    setStorageScope(me.user.id);
    setSession(me);
    const [{ App }, { initSettingsSync }] = await Promise.all([import("./App"), import("./state/store")]);
    initSettingsSync();
    render(<App />);
    if (me.mode === "discord") {
      // Leaving the Discord server (or signing out elsewhere) ends access here too.
      setInterval(async () => {
        const now = await fetch("/api/me").then((r) => (r.ok ? (r.json() as Promise<Me>) : null)).catch(() => null);
        if (now && !now.user) location.replace("/?auth=required");
      }, 10 * 60_000);
    }
    return;
  }
  render(<Home me={me} />);
}

boot();
