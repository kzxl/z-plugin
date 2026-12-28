---
id: dotnet-networking-resilience
name: .NET HttpClient & Network Resilience
description: Prevent socket exhaustion, DNS staleness, hanging calls, and unsafe retries in .NET HTTP clients and outbound integrations.
domain: dotnet
facet: stack
scope: universal
roles: [backend, bugfix, review, security]
extensions: [.cs]
keywords: [httpclient, ihttpclientfactory, socketshandler, socket exhaustion, polly, retry, backoff, jitter, timeout, cancellationtoken, csharp]
composes_with: [dotnet-di-lifetime-hygiene, dotnet-async-concurrency, observability-structured-logging]
overlaps_with: []
conflicts_with: []
priority: 80
card: |
  - MUST: Reuse `HttpClient` via `IHttpClientFactory` or a long-lived singleton backed by `SocketsHttpHandler` with `PooledConnectionLifetime` configured.
  - MUST: Enforce per-request timeouts via linked `CancellationTokenSource` and retry ONLY idempotent operations (`GET`/`HEAD`/`PUT` or idempotency-keyed `POST`) with exponential backoff + jitter.
  - DO NOT: Instantiate `new HttpClient()` per request inside `using` blocks (causes `TIME_WAIT` socket exhaustion) or retry `4xx` validation/auth errors.
  - VERIFY: Test timeout cancellation, transient `503`/`429` retry bounds, and non-retry on `400`/`401`/`403`.
---

# .NET HttpClient & Network Resilience

## Patterns
- Always read response streams with bounded size checks when calling untrusted upstream APIs.
- Validate target hosts/schemes against an allowlist to block SSRF when URLs originate from user input.
- Pass `HttpCompletionOption.ResponseHeadersRead` when streaming large downloads directly to disk/pipe.

## When NOT to Use
- Pure local desktop apps with zero outbound HTTP calls.
