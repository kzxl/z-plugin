---
id: security-owasp-injection-guard
name: OWASP Injection, Traversal & Auth Guard
description: Prevent SQLi, command injection, path traversal, XSS, and missing authorization across API, CLI, and database boundaries.
domain: security
facet: concern
scope: universal
composes_with: [web-api-contract-validation, node-esm-zero-dep-server, adversarial-edge-fuzzing]
overlaps_with: []
roles: [security, review, backend]
extensions: [.cs, .ts, .tsx, .mjs, .js, .rs, .py, .sql]
keywords: [security, owasp, sqli, injection, xss, path traversal, auth, permission, csrf, bảo mật, lỗ hổng, thủng]
conflicts_with: []
priority: 90
card: |
  - MUST: Parameterize every SQL query, invoke subprocesses with `execFile`/`Command` arg arrays (no shell string concat), and verify resolved paths stay inside root.
  - MUST: Enforce authentication/permission checks server-side on every mutating endpoint; bound request body sizes and timeouts.
  - DO NOT: Interpolate untrusted input into SQL, HTML (`dangerouslySetInnerHTML`), shell commands, or regexes prone to ReDoS.
  - VERIFY: Add negative tests asserting traversal (`../../`), injection quotes, and unauthorized calls fail closed (400/403).
---

# OWASP Injection, Traversal & Auth Guard

## Checklist
- Static file servers: normalize and confirm `target.startsWith(root + path.sep)`.
- Dynamic JSON/YAML parsing: catch malformed payloads cleanly and return `400`, never crash.
- External HTTP fetches: use explicit timeouts (`AbortSignal.timeout`) and reject unexpected schemes.
