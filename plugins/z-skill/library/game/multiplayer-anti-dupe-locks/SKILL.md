---
id: multiplayer-anti-dupe-locks
name: Multiplayer Economy & Anti-Dupe Concurrency
description: Prevent item/currency duplication, split-actor races, and concurrent stash/market exploits in server-authoritative games.
domain: game
facet: concern
scope: universal
roles: [backend, review, bugfix, security]
extensions: [.cs, .sql, .rs, .go]
keywords: [dupe, anti-dupe, stash, market, trade, payout, inventory, multiplayer, atomic, semaphore, audit ledger]
composes_with: [game-60hz-deterministic-tick, mssql-locking-transactions, adversarial-edge-fuzzing]
overlaps_with: []
conflicts_with: []
priority: 86
card: |
  - MUST: Guard economy/item mutations with per-resource locks + single DB transaction + conditional atomic update/delete + audit ledger row.
  - MUST: Serialize login/save per player with single-flight locks so split-actor sessions cannot overwrite inventory.
  - DO NOT: Trust client-supplied prices, quantities, item IDs, or perform check-then-update outside a locked transaction.
  - VERIFY: Add a parallel race test firing simultaneous withdraw/buy/payout requests and assert exactly one succeeds.
---

# Multiplayer Economy & Anti-Dupe Concurrency

## Checklist
- Verify conservation of currency/items via a save-invariant test harness after mutations.
- Reject non-positive quantities, integer overflows, and stale revision tokens.
- Keep audit ledger entries append-only with delta, reason, actor, and counterparty IDs.

## When NOT to Use
- Offline single-player prototypes without server-authoritative state.
