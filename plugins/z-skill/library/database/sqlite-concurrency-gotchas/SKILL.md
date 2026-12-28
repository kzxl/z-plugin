---
id: sqlite-concurrency-gotchas
name: SQLite WAL, Locking & EF Core Gotchas
description: Handle SQLite busy_timeout, readOnly sidecars, WAL checkpoints, and DateTimeOffset sorting quirks cleanly.
domain: database
facet: stack
scope: universal
composes_with: [sql-query-plan-indexing, mobile-offline-sync-storage]
overlaps_with: []
roles: [backend, bugfix, review]
extensions: [.sql, .cs, .mjs, .rs]
keywords: [sqlite, wal, busy, locked, readonly, datetimeoffset, ef core, pragma, node:sqlite, fts5]
conflicts_with: [mssql-locking-transactions, postgres-mvcc-indexing-locks]
priority: 83
card: |
  - MUST: Open sidecar readers with `{ readOnly: true }`, set `PRAGMA busy_timeout = 5000;` on writers, and serialize multi-statement writes inside one transaction.
  - MUST: Sort `DateTimeOffset` columns in-memory when using EF Core SQLite (SQLite throws `NotSupportedException` on `ORDER BY DateTimeOffset`).
  - DO NOT: Keep read/write transactions open across network/LLM calls or leave unclosed `DatabaseSync` handles.
  - VERIFY: Test concurrent readers/writers and verify zero `SQLITE_BUSY` or unclosed handle leaks.
---

# SQLite WAL, Locking & EF Core Gotchas

## Gotchas
- Use FTS5 BM25 plus parameterized queries; sanitize raw user input before passing to `MATCH`.
- Check table existence via `sqlite_master` gracefully when inspecting evolving external databases.
- On Windows, close SQLite handles inside `finally` blocks so temp files and test directories delete cleanly.
