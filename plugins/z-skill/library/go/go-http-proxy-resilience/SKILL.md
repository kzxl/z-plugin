---
id: go-http-proxy-resilience
name: Go HTTP & Reverse Proxy Resilience
description: Harden Go HTTP servers, clients, and reverse proxies with explicit timeouts, body cleanup, streaming cancellation, and pool limits.
domain: go
facet: stack
scope: universal
roles: [backend, security, review]
extensions: [.go]
keywords: [go, golang, http, reverseproxy, transport, timeout, keepalive, sse, proxy, body close, tls]
composes_with: [go-concurrency-context-safety, security-owasp-injection-guard, observability-structured-logging]
overlaps_with: []
conflicts_with: []
priority: 82
card: |
  - MUST: Configure explicit `ReadHeaderTimeout`, `IdleTimeout`, and `http.Client` / `http.Transport` timeouts; never use default `http.Client{}` in production.
  - MUST: Always drain and `resp.Body.Close()` on non-nil responses (even on non-2xx status) so keep-alive connections return to the pool.
  - DO NOT: Buffer unbounded request/response bodies with `io.ReadAll` without `http.MaxBytesReader` or `io.LimitReader`.
  - VERIFY: Test upstream timeout cancellation, oversized body rejection, and clean `go test -race`.
---

# Go HTTP & Reverse Proxy Resilience

## Patterns
- Propagate request context to upstream requests via `http.NewRequestWithContext`.
- On reverse proxies, sanitize hop-by-hop headers and set `FlushInterval` appropriately for SSE/streaming.
- Verify SSRF defenses before dialing caller-supplied target URLs.

## When NOT to Use
- Offline batch jobs or pure in-memory libraries without HTTP traffic.
