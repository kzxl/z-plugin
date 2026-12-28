---
id: sim-economy-invariants
name: Simulation Economy & Balance Invariants
description: Verify source/sink balance, non-negative treasuries, deterministic event rolls, and headless scenario validation in sim games.
domain: game
facet: concern
scope: universal
roles: [backend, test, architecture]
extensions: [.cs, .py, .json]
keywords: [economy, market, dlc, tycoon, city builder, strategy, balance, inflation, treasury, price, arbitrage, headless, invariant]
composes_with: [game-60hz-deterministic-tick, adversarial-edge-fuzzing]
overlaps_with: []
conflicts_with: []
priority: 72
card: |
  - MUST: Enforce conservation and floor invariants (no negative stock/treasury, bounded price curves, explicit source/sink accounting).
  - MUST: Keep simulation formulas deterministic via seeded PRNG keyed by day/tick index and actor ID.
  - DO NOT: Hardcode UI controls inside headless economy/scenario modules; communicate via typed contracts.
  - VERIFY: Run multi-day headless simulation tests checking no NaN, Infinity, or runaway exponential inflation.
---

# Simulation Economy & Balance Invariants

## Tactics
- Validate every scenario/content pack with a headless 30-day smoke simulation before enabling it.
- Separate wholesale pricing, retail demand, and upkeep sinks so each feedback loop can be unit-tested independently.

## When NOT to Use
- Simple static calculators or CRUD pricing tables without feedback loops.
