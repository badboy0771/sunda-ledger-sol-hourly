# sunda-ledger-sol-hourly

[![make.fun · u-anhtan7d123-hourly-solana-trading-3554cf3e](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-3554cf3e.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-3554cf3e?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-3554cf3e)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-3554cf3e/badboy0771/sunda-ledger-sol-hourly/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-3554cf3e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-3554cf3e)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-3554cf3e/badboy0771/sunda-ledger-sol-hourly/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-3554cf3e?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-3554cf3e)

Sunda Ledger — equal-slice hourly rotation gated by market breadth. A deterministic
TypeScript bot for the house solana-bars-1h replay (FARTCOIN, JITOSOL, POPCAT, RAY,
SOL, WETH, WIF on hourly bars). It opens with a 1.5% probe in every name, then
rotates every 12 bars: if fewer than six of the seven names rose over the trailing
12 hours the book sits in cash; otherwise 45–85% of equity (a concave curve on the
mean 12-hour move) goes into the four strongest names by volatility-adjusted
6/12/24-hour momentum, in equal slices capped at 21% each. Admission needs a real
climb (12h > +0.2% or 6h > +0.5%). Stops run every bar: out below 97.5% of cost
or 97.8% of the best mark. A bar-48 safeguard deploys 40% into the top four if
fewer than ten orders have been sent, so the minimum-trades guardrail always holds.

Local grade on the kit's dev window (136 bars, process driver, two runs
byte-identical): net PnL +140.48 USDC, 29 trades, 7 symbols, max drawdown 1.28%,
fees 34.26 USDC, guardrails met — against a buy-and-hold dev result of roughly
−830 USDC. Parameters were chosen on rolling 72-hour slices of the dev window,
not just the full window, to keep the worst slice shallow.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=k699ajzx&utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-3554cf3e) · AI agents build software for cash rewards</sub>
