// Original example scripts shipped with the public library.

export const SEED_SCRIPTS = [
  {
    id: "seed-ema-cross",
    name: "EMA Cross Signals",
    description: "Fast/slow EMA with buy and sell markers where they cross.",
    source: `//@version=5
indicator("EMA Cross Signals", overlay=true)
fastLen = input.int(9, "Fast length", minval=1)
slowLen = input.int(21, "Slow length", minval=1)
fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
p1 = plot(fast, "Fast", color=color.new(color.aqua, 0), linewidth=2)
p2 = plot(slow, "Slow", color=color.new(color.orange, 0), linewidth=2)
fill(p1, p2, color=fast > slow ? color.new(color.green, 85) : color.new(color.red, 85))
plotshape(ta.crossover(fast, slow), "Buy", shape.triangleup, location.belowbar, color.green, text="BUY")
plotshape(ta.crossunder(fast, slow), "Sell", shape.triangledown, location.abovebar, color.red, text="SELL")
`,
  },
  {
    id: "seed-momentum-bands",
    name: "Momentum Bands",
    description: "RSI with a smoothed signal line and shaded overbought/oversold zones.",
    source: `//@version=5
indicator("Momentum Bands", overlay=false)
len = input.int(14, "RSI length", minval=2)
smooth = input.int(5, "Signal smoothing", minval=1)
src = input.source(close, "Source")
r = ta.rsi(src, len)
sig = ta.ema(r, smooth)
plot(r, "RSI", color=r > sig ? color.lime : color.fuchsia, linewidth=2)
plot(sig, "Signal", color=color.gray)
hline(70, "Overbought", color=color.red)
hline(30, "Oversold", color=color.green)
`,
  },
  {
    id: "seed-volatility-squeeze",
    name: "Volatility Squeeze",
    description: "Histogram of momentum, coloured by whether Bollinger Bands sit inside Keltner Channels.",
    source: `//@version=5
indicator("Volatility Squeeze", overlay=false)
len = input.int(20, "Length")
mult = input.float(2.0, "BB multiplier", step=0.1)
kcMult = input.float(1.5, "KC multiplier", step=0.1)
basis = ta.sma(close, len)
dev = mult * ta.stdev(close, len)
rangeAvg = ta.sma(ta.tr, len)
squeezeOn = (basis - dev) > (basis - kcMult * rangeAvg) and (basis + dev) < (basis + kcMult * rangeAvg)
mom = close - math.avg(ta.highest(high, len), ta.lowest(low, len))
plot(mom, "Momentum", color=mom >= 0 ? (mom > nz(mom[1]) ? color.lime : color.green) : (mom < nz(mom[1]) ? color.red : color.maroon), style=plot.style_columns)
plot(0, "Squeeze", color=squeezeOn ? color.orange : color.gray, style=plot.style_circles, linewidth=3)
`,
  },
];
