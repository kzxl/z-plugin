---
id: observability-structured-logging
name: Structured Logging, Tracing & Secret Redaction
description: Emit queryable structured logs with correlation IDs, bounded metric cardinality, and strict PII/secret redaction.
domain: devops
facet: concern
scope: universal
roles: [backend, review, devops, security]
extensions: [.cs, .rs, .go, .ts, .mjs, .py]
keywords: [logging, structured log, serilog, opentelemetry, trace id, correlation id, metrics, cardinality, pii, redact, observability]
composes_with: [root-cause-4phase-diagnosis, secret-hygiene-credentials, dotnet-networking-resilience, go-http-proxy-resilience]
overlaps_with: []
conflicts_with: []
priority: 77
card: |
  - MUST: Emit structured key-value/JSON logs (never string-interpolated templates in hot paths), attach request/correlation `traceId`, and include error class + operation name.
  - MUST: Redact passwords, API keys, bearer tokens, cookies, and raw PII before writing logs or telemetry spans.
  - DO NOT: Put unbounded high-cardinality values (`userId`, raw URLs with IDs, timestamps) into metric labels/tags, or spam `INFO` logs inside tight loops.
  - VERIFY: Inspect emitted log output on failure paths confirming correlation ID presence and zero secret leakage.
---

# Structured Logging, Tracing & Secret Redaction

## Patterns
- Separate log levels cleanly: `ERROR` (actionable defect/failure), `WARN` (degraded fallback), `INFO` (lifecycle milestone), `DEBUG` (diagnostics).
- Prefer static message templates with typed properties so log aggregators index fields cleanly without GC churn.
- Propagate W3C `traceparent` headers across HTTP/queue boundaries for end-to-end tracing.

## When NOT to Use
- Trivial single-shot CLI formatters printing plain stdout results.
