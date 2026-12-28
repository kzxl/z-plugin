---
id: sql-query-plan-indexing
name: SQL Query Plan & Indexing Optimization
description: Eliminate table scans, SELECT *, leading-wildcard LIKE, and N+1 queries using parameterized indexed SQL.
domain: database
facet: concern
scope: universal
roles: [backend, refactor, review]
extensions: [.sql, .cs, .rs, .go, .py]
keywords: [sql, index, query plan, execution plan, slow, scan, seek, like, n+1, select star, optimize, cham]
composes_with: [mssql-locking-transactions, postgres-mvcc-indexing-locks, dotnet-efcore-query-hygiene]
overlaps_with: []
conflicts_with: []
priority: 82
card: |
  - MUST: Specify explicit column lists (never `SELECT *` in production queries), parameterize all values, and bound row counts (`TOP`/`LIMIT`/`FETCH`).
  - MUST: Align `WHERE` / `JOIN` / `ORDER BY` predicates with composite covering indexes; avoid leading-wildcard `LIKE '%term'`.
  - DO NOT: Execute queries inside per-row loops (N+1) or wrap indexed columns in functions inside `WHERE`.
  - VERIFY: Inspect `EXPLAIN ANALYZE` / Showplan to confirm index seeks replace full table scans.
---

# SQL Query Plan & Indexing Optimization

## Gotchas
- Run a static SQL linter against production queries to catch `SELECT *`, `LIKE '%`, `NOLOCK`, and unbounded selects automatically.
- Prefer keyset pagination (`WHERE id > @lastId ORDER BY id LIMIT @n`) over large `OFFSET` scans.
- On large bulk reads, project only columns needed by the caller.

## When NOT to Use
- Document databases like MongoDB (use `mongodb-aggregation-guardrails`).
