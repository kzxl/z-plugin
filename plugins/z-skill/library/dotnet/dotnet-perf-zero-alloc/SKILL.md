---
id: dotnet-perf-zero-alloc
name: .NET Hot-Path Zero-Allocation Performance
description: Eliminate hot-path GC pressure using Span<T>, ReadOnlySpan<T>, ArrayPool<T>, ValueTask, and pre-sized collections in C#/.NET.
domain: dotnet
facet: concern
scope: universal
composes_with: [dotnet-async-concurrency, dotnet-aot-trim-safety]
overlaps_with: []
roles: [backend, refactor, architecture]
extensions: [.cs]
keywords: [perf, performance, allocation, gc, span, memory, arraypool, valuetask, stringbuilder, benchmark, tối ưu, chậm]
conflicts_with: []
priority: 72
card: |
  - MUST: Use `ReadOnlySpan<char>` / `Span<T>` for parsing/slicing and `ArrayPool<T>.Shared` (returned in `finally`) for transient buffers.
  - MUST: Pre-size `List<T>` / `Dictionary<K,V>` capacities when counts are known; avoid LINQ allocations inside tight loops.
  - DO NOT: Box value types via `object` formatting or allocate temporary strings/closures inside 60Hz ticks or parsers.
  - VERIFY: Back performance claims with BenchmarkDotNet deltas or allocation-count measurements.
---

# .NET Hot-Path Zero-Allocation Performance

## Tactics
- Prefer `CollectionsMarshal.AsSpan(list)` when scanning large lists without mutation.
- Use `SearchValues<char>` / `IndexOfAny` instead of regex on simple tokenizers.
- Return `ValueTask<T>` only on genuinely hot synchronously-completing paths; never await it twice.
- Reuse `StringBuilder` with bounded `Clear()` instead of repeated concatenation.

## Verification
- Run `dotnet test` + benchmark comparing `Mean` and `Allocated` before and after.
