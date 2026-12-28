---
id: postgres-mvcc-indexing-locks
name: PostgreSQL MVCC, Indexing & Lock Safety
description: Run safe PostgreSQL schema changes, composite/GIN indexing, lock-timeout guards, and EXPLAIN (ANALYZE, BUFFERS) tuning.
domain: database
facet: stack
scope: universal
roles: [backend, bugfix, review, devops]
extensions: [.sql, .py, .go, .ts, .cs, .rs]
keywords: [postgres, postgresql, psql, mvcc, vacuum, jsonb, gin, btree, concurrently, lock_timeout, explain analyze, deadlock]
composes_with: [sql-query-plan-indexing, sql-migration-zero-downtime]
overlaps_with: [mssql-locking-transactions]
conflicts_with: [sqlite-concurrency-gotchas]
priority: 82
card: |
  - MUST: Create/drop indexes in production using `CONCURRENTLY` (outside transaction blocks) and set `SET lock_timeout = '3s'; SET statement_timeout = '30s';` on DDL migrations.
  - MUST: Choose `B-tree` for equality/range queries and `GIN` for `jsonb`/`tsvector`/array containment; inspect `EXPLAIN (ANALYZE, BUFFERS)` before shipping changes.
  - DO NOT: Run `ADD COLUMN ... NOT NULL` without a safe default/backfill plan on hot tables, or keep idle-in-transaction connections open (blocks `VACUUM`).
  - VERIFY: Test migration idempotency, rollback behavior, and query plans on realistic row counts.
---

# PostgreSQL MVCC, Indexing & Lock Safety

## Gotchas
- Watch for `pg_stat_activity` rows stuck in `idle in transaction` causing table bloat and lock pileups.
- Use `INSERT ... ON CONFLICT (...) DO UPDATE` for atomic idempotent upserts instead of check-then-insert races.
- Avoid `OFFSET` deep pagination; prefer keyset `(created_at, id)` cursors backed by matching composite indexes.

## When NOT to Use
- SQL Server (`mssql-locking-transactions`), SQLite (`sqlite-concurrency-gotchas`), or MongoDB.
