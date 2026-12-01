# Six-Hour Pump.fun Paper-Trading Sprint — u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05

[![make.fun](https://img.shields.io/badge/make.fun-bounty-blue)](https://make.fun/c/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)
[![Referral](https://img.shields.io/badge/referral-tnn5efeq-green)](https://make.fun/r/tnn5efeq)
[![Node](https://img.shields.io/badge/node-22.x-brightgreen)](https://nodejs.org/)

A deterministic launch sniper for the `agent-fun/replay/v2` harness.
Paper trading only — no real SOL, no real funds.

## Strategy

Most new pump.fun coins go nowhere; a few run hard, and the run starts in the
first slots after creation. This bot buys filtered launches early and small,
and lets a few winners pay for the many small losers:

- **Entry (age ≤ 2 slots):** real SOL reserve between 5 and 30 SOL, creator
  bought in modestly (≤ 2.5 SOL in the create slot) and has not sold, 5–8
  distinct non-creator buyers, at least one trade, no big early dump, net
  buying flow, and the price not already run up more than +200% from creation.
- **Sizing:** 0.80 SOL target stake per coin, built in tranches across batches
  (each batch's buys are capped at 1% of the real SOL reserve), each tranche
  split in two so one failed transaction stalls only half. Up to 2 adds, each
  only after the price climbs another +20% from the previous buy.
- **Exits:** no fixed take-profit — a trailing stop (armed at +100%, 50%
  giveback) rides the winners; hard stop −20%; max hold 1000 slots; instant
  exit when the creator sells; stale exit after 200 slots without a trade.

Pure function of the batches it is fed: no clock, no environment, no
randomness. All money math is bigint lamports.

## Run

```sh
node main.ts
```

## Local grade

See `SUBMISSION.md` for the local grade numbers (dev PnL, fills, drawdown,
guardrails) once submitted.
