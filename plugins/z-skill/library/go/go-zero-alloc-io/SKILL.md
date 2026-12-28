---
id: go-zero-alloc-io
name: Go Low-Allocation Streaming & I/O
description: Cut GC pressure and heap allocations in hot Go paths using bufio, sync.Pool, pre-sized slices, and benchmark escape analysis.
domain: go
facet: concern
scope: universal
roles: [backend, refactor, performance]
extensions: [.go]
keywords: [go, golang, alloc, allocation, bufio, sync.pool, benchmem, pprof, performance, streaming, gc, bytes.buffer]
composes_with: [go-concurrency-context-safety, go-cli-crossplatform-windows]
overlaps_with: []
conflicts_with: []
priority: 74
card: |
  - MUST: Measure allocations with `go test -bench=. -benchmem` before and after optimization; keep buffers bounded.
  - MUST: Use `bufio.Reader`/`bufio.Writer` (with `Flush()` check), pre-allocated slices (`make([]T, 0, n)`), and `strings.Builder` in hot loops.
  - DO NOT: Return references to pooled `sync.Pool` slices after `Put`, or drop error returns from `Flush()` / `Close()` on writers.
  - VERIFY: Compare `B/op` and `allocs/op` via `go test -benchmem` and confirm zero race warnings.
---

# Go Low-Allocation Streaming & I/O

## Patterns
- Stream large files/payloads via `io.CopyBuffer` with a reusable fixed buffer instead of `os.ReadFile`.
- Run `go build -gcflags="-m"` when diagnosing unexpected heap escapes.
- Reset pooled buffers (`buf.Reset()`) before returning to `sync.Pool`, and avoid pooling oversized spikes.

## When NOT to Use
- Cold initialization paths or low-traffic admin handlers where clarity beats micro-optimization.
