// Cloudflare Worker entry: /api/* and /auth/* go to the API; everything else is
// the built web app (static assets, with index.html for client-side routes).
import { app } from "./app";
import type { Env } from "./env";

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const path = new URL(req.url).pathname;
    if (path.startsWith("/api/") || path.startsWith("/auth/") || !env.ASSETS) return app.fetch(req, env, ctx);
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
