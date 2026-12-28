---
id: sql-migration-zero-downtime
name: Zero-Downtime SQL Schema Migrations
description: Safe expand-contract database migrations preserving backward compatibility, rollback paths, and existing data.
domain: database
facet: workflow
scope: universal
composes_with: [postgres-mvcc-indexing-locks, mssql-locking-transactions]
overlaps_with: []
roles: [backend, architecture, review]
extensions: [.sql, .cs, .rs]
keywords: [migration, schema, alter table, drop column, index, backfill, rollback, expand, contract, database]
conflicts_with: []
priority: 80
card: |
  - MUST: Use expand-contract steps (add nullable column -> backfill -> deploy code -> enforce constraint/drop old column later).
  - MUST: Make migrations idempotent where supported and pair destructive changes with explicit backup/rollback plans.
  - DO NOT: Run `DROP TABLE`, `TRUNCATE`, or unguarded `UPDATE`/`DELETE` without `WHERE` against staging/production.
  - VERIFY: Test migration forward on a populated fixture snapshot and verify application queries pass.
---

# Zero-Downtime SQL Schema Migrations

## Checklist
- Add indexes carefully on large tables to avoid long blocking schema locks.
- Check both legacy and new code paths when deploying rolling updates against one shared DB.
- Verify default values and nullability match ORM/DTO contracts.
