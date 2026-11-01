// Everything loaded from storage or the server is untrusted: it may be from an
// older version, hand-edited, or corrupted. These helpers coerce it into a
// known-good shape so bad data can't crash the app or reach URLs/CSS raw.

/** Binance pairs ("BTCUSDT") and market symbols ("FX:EURUSD", "INDEX:SPX", "STOCK:BRK-B", "INDEX:^GDAXI"). */
export const isSymbol = (s: unknown): s is string =>
  typeof s === "string" && (/^[A-Z0-9]{2,20}$/.test(s) || /^(FX|INDEX|STOCK|ETF|FUT|COMEX|NYMEX|CBOT|CME|ICE):[A-Z0-9.^=_-]{1,20}$/.test(s));
export const isHex = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(s);

export const num = (v: unknown, min: number, max: number, def: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def);
export const bool = (v: unknown, def: boolean) => (typeof v === "boolean" ? v : def);
export const oneOf = <T extends string | number>(v: unknown, options: readonly T[], def: T): T => (options.includes(v as T) ? (v as T) : def);
export const hexOr = (v: unknown, def: string) => (isHex(v) ? v : def);
/** "" means "use the theme colour". */
export const optHex = (v: unknown) => (isHex(v) ? v : "");
export const str = (v: unknown, max: number, def = "") => (typeof v === "string" ? v.slice(0, max) : def);
export const arr = <T>(v: unknown, max: number, item: (x: unknown) => T | null): T[] =>
  Array.isArray(v) ? v.slice(0, max).map(item).filter((x): x is T => x !== null) : [];
export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
