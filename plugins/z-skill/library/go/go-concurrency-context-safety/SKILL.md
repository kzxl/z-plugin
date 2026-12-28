---
id: go-concurrency-context-safety
name: Go Concurrency & Context Cancellation Safety
description: Prevent goroutine leaks, data races, and uncancelled blocking calls using context.Context, errgroup, and structured shutdown.
domain: go
facet: stack
scope: universal
roles: [backend, bugfix, review]
extensions: [.go]
keywords: [go, golang, goroutine, channel, context, errgroup, sync, mutex, waitgroup, race, deadlock]
composes_with: [go-http-proxy-resilience, root-cause-4phase-diagnosis, observability-structured-logging]
overlaps_with: []
conflicts_with: []
priority: 85
card: |
  - MUST: Pass `context.Context` as the first parameter and select on `ctx.Done()` in every goroutine loop, channel send, and retry wait.
  - MUST: Bound concurrency with `errgroup.WithContext` or worker pools; ensure every spawned goroutine has a deterministic exit path.
  - DO NOT: Capture loop variables carelessly on older Go versions, ignore `cancel()` defers, or swallow errors from `g.Wait()`.
  - VERIFY: Run `go test -race ./...` and `go vet ./...` with exit code `0`.
---

# Go Concurrency & Context Cancellation Safety

## Patterns
- Always `defer cancel()` right after `context.WithTimeout` / `context.WithCancel`.
- Never hold a `sync.Mutex` across network I/O, channel sends, or callbacks.
- Prefer `close(ch)` by the single sender only; receivers check `v, ok := <-ch`.

## When NOT to Use
- Simple sequential CLI scripts with no concurrent goroutines.
