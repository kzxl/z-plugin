---
id: mongodb-aggregation-guardrails
name: MongoDB Aggregation & Indexing Guardrails
description: Design bounded, indexed MongoDB queries and aggregation pipelines avoiding full collection scans, large $skip, and $lookup fan-out.
domain: database
facet: stack
scope: universal
roles: [backend, refactor, review]
extensions: [.js, .mjs, .ts, .py, .cs, .go]
keywords: [mongodb, mongo, aggregation, pipeline, match, lookup, unwind, index, explain, allowdiskuse, skip, nosql, bson]
composes_with: [observability-structured-logging, adversarial-edge-fuzzing]
overlaps_with: []
conflicts_with: []
priority: 77
card: |
  - MUST: Place selective `$match` and indexed `$sort` stages FIRST in aggregation pipelines so MongoDB uses index scans and avoids in-memory sorts.
  - MUST: Project only required fields (`$project`), cap result sizes (`$limit`), and use range cursors (`_id > lastId`) instead of large `$skip`.
  - DO NOT: Run unbounded `$lookup` + `$unwind` fan-out joins on large collections or pass untrusted raw query objects (NoSQL operator injection like `$ne`/`$where`).
  - VERIFY: Inspect `explain("executionStats")` confirming `IXSCAN` and low `totalDocsExamined / nReturned` ratio.
---

# MongoDB Aggregation & Indexing Guardrails

## Patterns
- Follow the ESR index rule: Equality fields first, Sort fields second, Range fields last.
- Sanitize user filter keys to strip `$`-prefixed Mongo operators and disallow `$where` JavaScript execution.
- Prefer atomic conditional updates (`findOneAndUpdate` with precondition in filter) for counter/balance changes.

## When NOT to Use
- Relational SQL engines using joins and ACID schemas.
