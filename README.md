# DTC Charts

Your own charting platform: live crypto charts with a glass UI, live wallpapers and smooth motion.

## Run

Needs Node 22.5+ (Node 24 recommended).

```bash
npm install
npm run dev
```

Open http://localhost:5173 (home page) or http://localhost:5173/app (charts). The web app runs on 5173; the API runs on 8787 with a local SQLite file standing in for Cloudflare D1. To publish, see [DEPLOY.md](DEPLOY.md).

## What's in it

- Live Binance charts (no API key): candles, hollow, Heikin Ashi, bars, line, area; volume; log scale; 14 timeframes; older history loads as you scroll left
- 1/2/3/4-chart layouts with synced crosshair; watchlist; bar replay (Replay → click a bar → Space / ← → / Esc)
- 15 built-in indicators (`/` or **fx**) and 14 drawing tools (left rail, Alt+letter shortcuts, magnet, undo/redo, saved per symbol)
- **Pine editor** (`</>`): write or paste Pine Script v5/v6 indicators, live error checking against the chart, save private or publish public, browse and fork the community library
- **Alerts** (bell icon, or Alt+A at the crosshair, or 🔔 on a selected horizontal line): crosses / above / below, sound, desktop notification
- **Multi-select**: Ctrl/⌘+click, Ctrl+drag box selection, Ctrl+A; right-click menus everywhere; per-drawing settings (double-click)
- **How to use?** starts a live guided tour of the app (it also runs once on first visit); press `?` for every keyboard shortcut
- **Settings**: themes + custom theme editor, candle/wick/border colours, grid, crosshair, chart text size, price scale side, time zone, watermark, drawing toolbar side, UI size, roundness, spacing, font, glass, wallpapers (live shaders or your own image/video)

### Pine Script support

Indicators (`indicator()`), inputs, `plot` (line/step/histogram/columns/circles/area, per-bar colours, offset), `hline`, `fill`, `plotshape`/`plotchar`, `bgcolor`, user functions, `var`, `if`/`for`/`while`, history `x[n]`, tuples, and most of `ta.*`, `math.*`, `color.*`, `str.*`. Also `line.new`/`label.new`/`box.new`/`linefill`, tables, arrays, `switch`, sessions and time zones, method calls. Not yet: strategies, `request.security` (uses the chart's own symbol), maps/matrices, user types. Scripts run on the latest 5,000 bars. Scripts are interpreted (never run as JavaScript) in a Web Worker with an operation budget and a 6 s timeout.

### Security notes

- The API binds to 127.0.0.1, rejects foreign `Host` headers (DNS rebinding) and foreign `Origin`s on writes, and only accepts JSON bodies (blocks form CSRF).
- Size limits: 256 KB per request, 200 KB per stored value, 2000 keys and 500 scripts per user, 64 KB per script; basic rate limiting.
- Private scripts return the same 404 as missing ones; forks start private.
- Everything loaded from storage (settings, drawings, alerts) is validated before use.
- Locally there's no login (single local user). Published on Cloudflare, only members of the allowed Discord servers can sign in (see DEPLOY.md).

## Layout

```
apps/web      React + Vite + Lightweight Charts
  src/chart     chart controller, series, crosshair sync
  src/ui        top bar, panels, wallpaper engine, motion helpers
  src/state     settings store + themes
  src/lib       Binance datafeed, persistence, IndexedDB blobs
apps/worker   Hono API for Cloudflare Workers + D1 (Discord sign-in, settings, scripts, market data); runs on Node locally
```

Charts use TradingView's open-source Lightweight Charts library; its attribution logo stays on the chart as the license requires.
