---
id: node-esm-zero-dep-server
name: Node ESM Zero-Dependency HTTP/SSE Server
description: Build secure, testable Node 22+ ESM HTTP/SSE servers with zero npm dependencies, path traversal guards, and clean shutdown.
domain: web
facet: stack
scope: universal
composes_with: [security-owasp-injection-guard, web-api-contract-validation, realtime-sse-signalr-resilience]
overlaps_with: []
roles: [backend, bugfix, refactor]
extensions: [.mjs, .js]
keywords: [node, esm, http, server, sse, api, proxy, static, traversal, timeout, zero-dep, test]
conflicts_with: []
priority: 79
card: |
  - MUST: Export `createAppServer(options)` without auto-listening on import; guard `.listen()` behind entrypoint check for clean `node:test` testing.
  - MUST: Guard static file serving with `path.resolve` prefix check (`target.startsWith(root + path.sep)`), bound JSON body sizes, and use `AbortSignal.timeout`.
  - DO NOT: Concatenate shell strings (`exec`); use `execFileSync` with argument arrays and clean up SSE timers/upstreams on `req.on('close')`.
  - VERIFY: Run `node --test` covering 400 validation, traversal safety, and graceful upstream failure.
---

# Node ESM Zero-Dependency HTTP/SSE Server

## Patterns
- Use built-in `node:http`, `node:sqlite` (`{ readOnly: true }` for sidecars), `node:test`, and `node:assert/strict`.
- Allow dependency injection (e.g. `crewBase`, `distDir`) in `createAppServer` so tests run against ephemeral mock upstreams on port `0`.
- Bound in-memory caches with explicit max size and TTL.
