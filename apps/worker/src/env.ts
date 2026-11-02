/// <reference types="@cloudflare/workers-types" />

/** Bindings and settings. On Cloudflare these come from the dashboard (Settings → Variables and Secrets). */
export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  /** Public address, e.g. https://charts.example.com. Optional: defaults to the address the request came in on. */
  PUBLIC_URL?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  /** Comma-separated Discord server ids whose members may sign in. Default: Da Traders' Convex. */
  DISCORD_GUILD_IDS?: string;
  /** Your Discord user id: you keep data made before login existed. */
  OWNER_DISCORD_ID?: string;
  /** 32+ random characters for signing the sign-in state cookie. */
  SESSION_SECRET?: string;
  /** London Strategic Edge market data key (optional). */
  LSE_KEY?: string;
  /** OANDA v20 API token (real-time forex, metals, index CFDs, energy). */
  OANDA_TOKEN?: string;
  /** "practice" (default, demo account) or "live". */
  OANDA_ENV?: string;
  /** Optional OANDA account id; the token's first account is used otherwise. */
  OANDA_ACCOUNT?: string;
  /** "local" when running on your computer (no login). */
  MODE?: string;
}

export const DTC_GUILD = "1446055718372249673";

export function settings(env: Env, reqUrl: string) {
  const authEnabled = !!(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET);
  const publicUrl = (env.PUBLIC_URL?.trim() || new URL(reqUrl).origin).replace(/\/+$/, "");
  const guildIds = (env.DISCORD_GUILD_IDS?.trim() || DTC_GUILD)
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d{5,25}$/.test(s));
  return {
    local: env.MODE === "local",
    authEnabled,
    publicUrl,
    secure: publicUrl.startsWith("https://"),
    guildIds,
    clientId: env.DISCORD_CLIENT_ID ?? "",
    clientSecret: env.DISCORD_CLIENT_SECRET ?? "",
    ownerDiscordId: env.OWNER_DISCORD_ID?.trim() ?? "",
    sessionSecret: env.SESSION_SECRET && env.SESSION_SECRET.length >= 32 ? env.SESSION_SECRET : `${env.DISCORD_CLIENT_SECRET ?? "local"}:dtc-state`,
  };
}
