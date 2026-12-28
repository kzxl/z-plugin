---
id: mssql-locking-transactions
name: SQL Server Transactions & Locking Discipline
description: Safe T-SQL transactions, deadlock avoidance, lock ordering, and avoiding dirty reads from NOLOCK on ledgers.
domain: database
facet: stack
scope: universal
roles: [backend, bugfix, review]
extensions: [.sql, .cs]
keywords: [mssql, sql server, tsql, nolock, deadlock, transaction, isolation, updlock, rowlock, sp, stored procedure]
composes_with: [sql-query-plan-indexing, erp-ledger-idempotency, dotnet-efcore-query-hygiene]
overlaps_with: [postgres-mvcc-indexing-locks]
conflicts_with: [sqlite-concurrency-gotchas]
priority: 81
card: |
  - MUST: Access tables/rows in a deterministic order inside short transactions; use `UPDLOCK, ROWLOCK` when checking-then-updating balances/stock.
  - MUST: Parameterize all T-SQL commands (`SqlParameter`) and ensure `using` / `try-rollback` wraps every explicit transaction.
  - DO NOT: Use `WITH (NOLOCK)` or `READ UNCOMMITTED` on inventory, payment, or ledger queries (causes dirty/phantom reads).
  - VERIFY: Run static SQL lint checks, inspect deadlock XML graphs, and test rollback on exception.
---

# SQL Server Transactions & Locking Discipline

## Tactics
- Enable `SET XACT_ABORT ON;` in multi-statement stored procedures for reliable rollback on runtime errors.
- Avoid scalar UDFs in large `WHERE`/`SELECT` clauses; inline logic or use inline TVFs.
- Inspect `sys.dm_os_wait_stats` / deadlock XML graphs before adding ad-hoc lock hints.

## When NOT to Use
- SQLite embedded stores or PostgreSQL MVCC workloads (use their dialect-specific skills).
