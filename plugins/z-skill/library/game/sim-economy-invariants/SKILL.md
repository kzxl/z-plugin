---
id: sim-economy-invariants
name: Simulation Economy & Balance Invariants
description: Verify source/sink balance, non-negative treasuries, deterministic event rolls, and headless DLC validation in sim games.
domain: game
roles: [backend, test, architecture]
extensions: [.cs, .py, .json]
keywords: [economy, market, dlc, simt, balance, inflation, treasury, price, arbitrage, headless, invariant]
conflicts_with: []
priority: 72
card: |
  - MUST: Enforce conservation and floor invariants (no negative stock/treasury, bounded price curves, explicit source/sink accounting).
  - MUST: Keep simulation formulas deterministic via seeded PRNG keyed by day/tick index and actor ID.
  - DO NOT: Hardcode UI controls inside headless economy/DLC modules; communicate via typed contracts.
  - VERIFY: Run multi-day headless simulation tests checking no NaN, Infinity, or runaway exponential inflation.
---

# Simulation Economy & Balance Invariants

## Tactics
- Validate every DLC/scenario config pack with a headless 30-day smoke simulation before enabling it.
- Separate wholesale pricing, retail demand, and upkeep sinks so each feedback loop can be unit-tested independently.
