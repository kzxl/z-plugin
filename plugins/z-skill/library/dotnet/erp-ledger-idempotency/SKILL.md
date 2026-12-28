---
id: erp-ledger-idempotency
name: ERP Ledger, Inventory & Idempotency
description: Enforce immutable stock/accounting ledgers, atomic transactions, idempotency keys, and permission guards in ERP modules.
domain: dotnet
facet: concern
scope: universal
composes_with: [mssql-locking-transactions, dotnet-efcore-query-hygiene, adversarial-edge-fuzzing]
overlaps_with: []
roles: [backend, architecture, review, bugfix]
extensions: [.cs, .sql]
keywords: [erp, wms, mes, crm, qc, inventory, stock, ledger, invoice, voucher, idempotency, permission, tồn kho, kế toán, phiếu]
conflicts_with: []
priority: 84
card: |
  - MUST: Keep ledger and stock journal rows immutable (use reversal/adjustment entries or `Deactivate`, never hard `DELETE`).
  - MUST: Wrap multi-table stock/voucher mutations in a single DB transaction with idempotency key and row-level concurrency checks.
  - DO NOT: Allow negative balance bypasses, magic status strings, or skipping `IPermissionService` checks on mutations.
  - VERIFY: Test double-submit replay, insufficient-stock rollback, and concurrent mutation races.
---

# ERP Ledger, Inventory & Idempotency

## Checklist
- Store feature status literals and colors in dedicated `*Constants` classes.
- Validate state transitions explicitly (`Draft -> Approved -> Posted -> Reversed`).
- Audit every balance-changing operation with actor ID, timestamp, reference doc, and delta.
