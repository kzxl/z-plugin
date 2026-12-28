---
id: web-api-contract-validation
name: Web API Contract & Runtime Schema Validation
description: Validate HTTP request/response boundaries at runtime with typed schemas, bounded pagination, consistent errors, and CORS/CSRF safety.
domain: web
facet: concern
scope: universal
roles: [backend, frontend, security, review]
extensions: [.ts, .tsx, .js, .mjs]
keywords: [zod, valibot, json schema, api contract, validation, pagination, cors, csrf, error envelope, rest, openapi]
composes_with: [ts-strict-type-safety, security-owasp-injection-guard, node-esm-zero-dep-server]
overlaps_with: []
conflicts_with: []
priority: 79
card: |
  - MUST: Validate every untrusted request body, query param, header, and external API response at runtime using a schema (Zod/Valibot/JSON Schema) — TypeScript types disappear at runtime.
  - MUST: Enforce max payload size, bounded pagination limits (`limit <= 100`), and consistent typed error envelopes without leaking stack traces.
  - DO NOT: Combine `Access-Control-Allow-Origin: *` with credentials, or return raw `SELECT` entity objects containing internal/sensitive fields.
  - VERIFY: Add negative tests for missing required fields, wrong types, oversized limits, and malformed JSON.
---

# Web API Contract & Runtime Schema Validation

## Patterns
- Map internal exceptions to stable error codes (`INVALID_INPUT`, `NOT_FOUND`, `CONFLICT`) + safe user messages + correlation ID.
- Use explicit DTO allowlists when updating records (prevent mass-assignment of `role`/`isAdmin`).
- Validate content-type headers before parsing JSON bodies.

## When NOT to Use
- Purely static frontend pages with zero API or form submissions.
