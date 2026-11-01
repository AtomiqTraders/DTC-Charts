import { motion, useScroll, useTransform } from "motion/react";
import { useEffect, useMemo } from "react";
import { resolveTheme, useStore } from "../../state/store";
import { applyThemeVars } from "../../state/themes";
import { startLiquidGlass } from "../glass/liquidGlass";
import { Wallpaper } from "../wallpaper/Wallpaper";

export interface Me {
  mode: "local" | "discord";
  user: { id: string; name: string; avatar: string | null } | null;
}

const EASE = [0.22, 1, 0.36, 1] as const;
const rise = (d = 0) => ({ initial: { opacity: 0, y: 24 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: "-60px" }, transition: { duration: 0.7, ease: EASE, delay: d } });

const V1 = [
  { t: "Live charts, every market", d: "Real-time crypto from Binance plus forex, indices, metals, energy, agriculture, stocks and ETFs. Candles, Heikin Ashi, bars, line and area, up to four charts side by side." },
  { t: "30+ drawing tools", d: "Trend lines, fibs, Gann box, long/short positions with trade paths, paths, circles, highlighter and more. Per-tool settings and as many saved templates as you want, one click away." },
  { t: "Pine Script v6, built in", d: "Paste your TradingView indicators and strategies and they run. Types, methods, maps, matrices, request.security, libraries. Keep scripts private or publish them to the community library." },
  { t: "Strategy Tester", d: "Backtest strategies with commission, slippage, pyramiding, trailing stops and risk rules. Equity curve, performance summary and every trade, right under the chart." },
  { t: "Alerts that fire", d: "Price alerts from the chart in one click, plus alert() and alertcondition() from your scripts, with sound and desktop notifications." },
  { t: "Yours to shape", d: "Themes, custom and live wallpapers, liquid glass, layouts, bar replay, favourites bar and a watchlist with sections. No feature is behind a paywall." },
];

const NEXT = [
  { t: "Trading journal", d: "Log trades straight from the chart with screenshots, tags, R-multiples and stats that show what's actually working." },
  { t: "Position size calculator", d: "Risk-based sizing for forex, crypto, indices and metals, wired into the long/short tool." },
  { t: "Forex Factory news", d: "The economic calendar on your chart: high-impact events, forecasts and actuals, with alerts before the release." },
  { t: "MT5 inside DTC Charts", d: "Connect your MetaTrader 5 account: see positions on the chart, and place and manage trades without switching apps." },
  { t: "And whatever helps your analysis", d: "Session tools, market profile, more data and whatever the community asks for next. This is v1." },
];

/** Little animated candle run for the hero card. */
function HeroChart() {
  const candles = useMemo(() => {
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let p = 62;
    return Array.from({ length: 34 }, (_, i) => {
      const o = p;
      p = Math.max(18, Math.min(92, p + (rnd() - 0.4) * 9));
      return { i, o, c: p, h: Math.max(o, p) + rnd() * 5, l: Math.min(o, p) - rnd() * 5 };
    });
  }, []);
  const W = 340;
  const H = 150;
  const x = (i: number) => 10 + i * ((W - 20) / candles.length);
  const y = (v: number) => H - (v / 100) * H;
  const line = candles.map((k, i) => `${i ? "L" : "M"}${x(k.i) + 3},${y((k.o + k.c) / 2)}`).join(" ");
  return (
    <svg className="hero__chart" viewBox={`0 0 ${W} ${H}`} aria-hidden>
      <motion.path d={line} className="hero__ma" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 2.2, ease: EASE, delay: 0.6 }} />
      {candles.map((k) => {
        const up = k.c >= k.o;
        return (
          <motion.g key={k.i} initial={{ opacity: 0, scaleY: 0 }} animate={{ opacity: 1, scaleY: 1 }} transition={{ delay: 0.3 + k.i * 0.035, duration: 0.5, ease: EASE }} style={{ transformOrigin: `${x(k.i)}px ${y((k.o + k.c) / 2)}px` }}>
            <line x1={x(k.i) + 3} x2={x(k.i) + 3} y1={y(k.h)} y2={y(k.l)} className={up ? "hc-up" : "hc-dn"} />
            <rect x={x(k.i)} width={6} y={y(Math.max(k.o, k.c))} height={Math.max(1.5, Math.abs(y(k.o) - y(k.c)))} rx={1.2} className={up ? "hc-up" : "hc-dn"} />
          </motion.g>
        );
      })}
    </svg>
  );
}

const AUTH_MSG: Record<string, string> = {
  not_member: "That Discord account isn't in Da Traders' Convex yet. Join the server, then sign in again.",
  cancelled: "Sign-in was cancelled.",
  expired: "Your sign-in link expired. Please try again.",
  failed: "Discord sign-in didn't work this time. Please try again.",
  required: "Sign in with Discord to open the charts.",
};

export function Home({ me }: { me: Me }) {
  const theme = useStore((s) => resolveTheme(s));
  const glassOpacity = useStore((s) => s.glassOpacity);
  const glassBlur = useStore((s) => s.glassBlur);
  const { scrollY } = useScroll();
  const heroY = useTransform(scrollY, [0, 600], [0, -60]);
  const authMsg = AUTH_MSG[new URLSearchParams(location.search).get("auth") ?? ""];
  const signedIn = !!me.user;
  const signIn = me.mode === "local" ? "/app" : "/auth/discord?next=/app";

  useEffect(() => {
    document.body.classList.add("is-home");
    return () => document.body.classList.remove("is-home");
  }, []);
  useEffect(() => {
    applyThemeVars(theme, glassOpacity, glassBlur);
    document.title = "DTC Charts: free charting for Da Traders' Convex";
  }, [theme, glassOpacity, glassBlur]);
  useEffect(() => {
    const g = startLiquidGlass(() => ({ enabled: true, panes: false, strength: 40, frost: glassBlur }));
    g.refresh();
  }, [glassBlur]);

  const logout = async () => {
    await fetch("/auth/logout", { method: "POST" }).catch(() => {});
    location.reload();
  };

  const cta = signedIn ? (
    <a className="home__cta" href="/app">
      Open the charts <span aria-hidden>→</span>
    </a>
  ) : (
    <a className="home__cta home__cta--discord" href={signIn}>
      <DiscordMark /> Sign in with Discord
    </a>
  );

  return (
    <div className="home">
      <Wallpaper />
      <header className="hnav glass hglass">
        <a className="hnav__brand" href="/">
          <img src="/dtc-logo-192.png" alt="" width={30} height={30} />
          <b>DTC Charts</b>
          <span className="hbadge">v1</span>
        </a>
        <nav className="hnav__links">
          <a href="#features">What's in v1</a>
          <a href="#about">About</a>
          <a href="#next">What's next</a>
        </nav>
        <div className="hnav__me">
          {signedIn && me.mode === "discord" && (
            <>
              {me.user!.avatar && <img className="hnav__avatar" src={me.user!.avatar} alt="" width={26} height={26} referrerPolicy="no-referrer" />}
              <span className="hnav__name">{me.user!.name}</span>
              <button className="hnav__out" onClick={logout}>
                Sign out
              </button>
            </>
          )}
          <a className="home__cta home__cta--small" href={signedIn ? "/app" : signIn}>
            {signedIn ? "Open charts" : "Sign in"}
          </a>
        </div>
      </header>

      {authMsg && (
        <motion.p className="home__notice glass hglass" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>
          {authMsg}
        </motion.p>
      )}

      <main>
        <section className="hero">
          <motion.div className="hero__text" style={{ y: heroY }} initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.9, ease: EASE }}>
            <span className="hbadge hbadge--big">v1 · early access for Da Traders' Convex</span>
            <h1>
              Charting without
              <br />
              the <em>paywall.</em>
            </h1>
            <p className="hero__sub">
              DTC Charts is a free charting platform built for the Da Traders' Convex community: TradingView-style tools, Pine Script, a strategy tester and alerts, with nothing locked behind a subscription.
            </p>
            <div className="hero__ctas">
              {cta}
              <a className="home__ghost" href="#about">
                Why I built it
              </a>
            </div>
            {!signedIn && me.mode === "discord" && <p className="hero__fine">Members of Da Traders' Convex only. You sign in with Discord; we only check which servers you're in.</p>}
          </motion.div>
          <motion.div className="hero__card glass hglass" initial={{ opacity: 0, y: 40, rotateX: 12 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={{ duration: 1.1, ease: EASE, delay: 0.15 }}>
            <div className="hero__cardhead">
              <span className="hero__sym">BTCUSDT</span>
              <span className="hero__tf">15m</span>
              <span className="hero__live">
                <i /> Live
              </span>
            </div>
            <HeroChart />
            <div className="hero__cardfoot">
              <span>EMA 21</span>
              <span>Strategy Tester</span>
              <span>Alerts</span>
            </div>
          </motion.div>
        </section>

        <section id="features" className="hsec">
          <motion.h2 {...rise()}>What's in v1</motion.h2>
          <motion.p className="hsec__lead" {...rise(0.05)}>
            Everything here is free for the community, today.
          </motion.p>
          <div className="hgrid">
            {V1.map((f, i) => (
              <motion.article key={f.t} className="hcard glass hglass" {...rise(0.04 * i)}>
                <h3>{f.t}</h3>
                <p>{f.d}</p>
              </motion.article>
            ))}
          </div>
        </section>

        <section id="about" className="hsec habout">
          <motion.div className="habout__card glass hglass" {...rise()}>
            <div className="habout__who">
              <img src="/dtc-logo-192.png" alt="" width={56} height={56} />
              <div>
                <small>Made by</small>
                <h2>Grimm</h2>
              </div>
            </div>
            <div className="habout__body">
              <p>Hey, I'm Grimm, a trader in Da Traders' Convex.</p>
              <p>
                Like most traders, I charted on TradingView, and I kept hitting the same wall: the tools I actually needed were locked behind a paywall. Indicator limits, alert
                limits, one chart per layout, deep backtesting. Paying more every month just to see your own analysis didn't sit right with me.
              </p>
              <p>
                So I built my own. DTC Charts has the tools I trade with, Pine Script so your existing indicators come with you, and a look that makes me want to open it every day.
                It's for the people I learn and trade with, and it's free for everyone in the community.
              </p>
              <p className="habout__sig">This is v1. It's only the start.</p>
            </div>
          </motion.div>
        </section>

        <section id="next" className="hsec">
          <motion.h2 {...rise()}>What's next</motion.h2>
          <motion.p className="hsec__lead" {...rise(0.05)}>
            v1 is the foundation. Here's what's being built on top of it.
          </motion.p>
          <ol className="hroad">
            {NEXT.map((f, i) => (
              <motion.li key={f.t} className="hroad__item glass hglass" {...rise(0.05 * i)}>
                <span className="hroad__n">{String(i + 1).padStart(2, "0")}</span>
                <div>
                  <h3>
                    {f.t} <span className="hsoon">coming</span>
                  </h3>
                  <p>{f.d}</p>
                </div>
              </motion.li>
            ))}
          </ol>
        </section>

        <section className="hsec hfinal">
          <motion.div className="hfinal__card glass hglass" {...rise()}>
            <h2>{signedIn ? "Your charts are ready." : "Ready when you are."}</h2>
            <p>{signedIn ? "Pick up where you left off." : "Sign in with the Discord account you use in Da Traders' Convex."}</p>
            {cta}
          </motion.div>
        </section>
      </main>

      <footer className="hfoot">
        <span>© {new Date().getFullYear()} DTC Charts · made by Grimm for Da Traders' Convex</span>
        <span>Not financial advice. Market data from Binance and Yahoo Finance; some markets are delayed.</span>
      </footer>
    </div>
  );
}

function DiscordMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden fill="currentColor">
      <path d="M20.3 4.4A19.6 19.6 0 0 0 15.4 3l-.6 1.3a18.2 18.2 0 0 0-5.6 0L8.6 3a19.5 19.5 0 0 0-4.9 1.5C.6 9.1-.3 13.6.1 18a19.8 19.8 0 0 0 6 3l1.3-2.1a12.8 12.8 0 0 1-2-1l.5-.4a14 14 0 0 0 12.2 0l.5.4a12.8 12.8 0 0 1-2 1l1.3 2.1a19.7 19.7 0 0 0 6-3c.5-5.1-.8-9.6-3.6-13.6ZM8.1 15.3c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Zm7.8 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Z" />
    </svg>
  );
}
