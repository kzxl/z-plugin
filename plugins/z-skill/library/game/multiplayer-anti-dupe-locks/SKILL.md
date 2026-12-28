---
id: multiplayer-anti-dupe-locks
name: Multiplayer Economy & Anti-Dupe Concurrency
description: Prevent item/currency duplication, split-actor races, and concurrent stash/market exploits in server-authoritative games.
domain: game
roles: [backend, review, bugfix, security]
extensions: [.cs, .sql]
keywords: [dupe, anti-dupe, stash, market, trade, payout, inventory, multiplayer, atomic, semaphore, audit ledger, arpg]
conflicts_with: []
priority: 86
card: |
  - MUST: Guard economy/item mutations with per-resource `SemaphoreSlim` + single DB transaction + conditional `ExecuteUpdate`/`ExecuteDelete` + audit ledger row.
  - MUST: Serialize `EnterWorld` / `Save` per character with single-flight locks so split-actor sessions cannot overwrite inventory.
  - DO NOT: Trust client-supplied prices, quantities, item IDs, or perform check-then-update outside a locked transaction.
  - VERIFY: Add a parallel race test firing simultaneous withdraw/buy/payout requests and assert exactly one succeeds.
---

# Multiplayer Economy & Anti-Dupe Concurrency

## Checklist
- Verify conservation of currency/items via `SaveInvariantRunner` after mutations.
- Reject non-positive quantities, integer overflows, and stale revision tokens.
- Keep audit ledger entries append-only with delta, reason, actor, and counterparty IDs.
