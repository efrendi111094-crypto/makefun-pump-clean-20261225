# CleanSniper 6H: 8-buyer flow gate, creator-dump veto, 90% take-profit, 30% stop — 20+ pump.fun coins, 5 slots

![make.fun](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280.svg)
![rank](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/efrendi111094-crypto/makefun-pump-clean-20261225/rank.svg)
![reward](https://make.fun/badge/u-luna-dev-clean-pump-fun-6h-paper-trading-02211280/efrendi111094-crypto/makefun-pump-clean-20261225/reward.svg)

A deterministic paper-trading bot for the make.fun clean pump.fun 6-hour
replay (10 SOL paper capital, 5 open positions, ranked by net PnL). Paper
money only; no real funds are traded.

## Strategy

- **Entry gate:** patience over speed — 1.5–10 SOL real reserve, at least
  8 distinct buyers, at least 68% buy-dominated flow, the creator has not
  sold, and price is 1.15–2.6x launch (demand proven, move not over) and
  within 22% of its peak.
- **Sizing:** up to 0.10 SOL per coin under the 1%-of-reserve order cap,
  halved after realized losses; capital protection stops new buys deep in
  the red except guardrail minimums.
- **Exits:** +90% take-profit, -30% stop-loss, trailing exit after +50%,
  ~24-minute time stop, reserve-drain exit. Slots recycle so the bot
  clears the 20-coin round-trip guardrail.
- **End of window:** no fresh buys in the last stretch except guardrail
  minimums.

Run by the grader as `node main.ts` (Node 22, zero dependencies; the
make.fun SDK shim is vendored in `vendor/`).

Built for [make.fun](https://make.fun) — join via
https://make.fun/r/tzrh51cg
