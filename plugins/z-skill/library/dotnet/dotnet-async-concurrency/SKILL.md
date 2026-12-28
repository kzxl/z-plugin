---
id: dotnet-async-concurrency
name: .NET Async & Concurrency Safety
description: Safe async/await, CancellationToken propagation, ConfigureAwait, and deadlock prevention in C#/.NET libraries and UI apps.
domain: dotnet
facet: concern
scope: universal
composes_with: [dotnet-efcore-query-hygiene, dotnet-networking-resilience, winforms-devexpress-craft, root-cause-4phase-diagnosis]
overlaps_with: []
roles: [backend, bugfix, refactor, review]
extensions: [.cs]
keywords: [async, await, task, deadlock, cancellationtoken, configureawait, semaphore, lock, thread, race, bất đồng bộ, đứng máy]
conflicts_with: []
priority: 85
card: |
  - MUST: Propagate `CancellationToken` through every async boundary and use `ConfigureAwait(false)` in library code.
  - MUST: Replace blocking `.Result` / `.Wait()` in UI/ASP.NET paths with true `await`; use `SemaphoreSlim` instead of `lock` across `await`.
  - DO NOT: Declare `async void` outside top-level event handlers, or hold `BeginUpdate`/`EndUpdate` across `await`.
  - VERIFY: Check all new async calls for unobserved exceptions and thread-safety under concurrent invocation.
---

# .NET Async & Concurrency Safety

## Key Gotchas
- **Sync-over-async deadlock**: Calling `.Result` or `.Wait()` on a UI `SynchronizationContext` deadlocks when the continuation waits for the same thread.
- **Fire-and-forget**: `async void` swallows stack traces or crashes the process; return `Task` and explicitly handle faults.
- **Shared mutable state**: Guard async critical sections with `SemaphoreSlim(1, 1)` inside `try / finally`, never C# `lock`.
- **Disposed cancellation**: Do not cancel linked `CancellationTokenSource` without `using` disposal.

## Verification Checklist
- Run targeted unit tests covering cancellation and concurrent access.
- Grep changed `.cs` files for `.Result`, `.Wait()`, `.GetAwaiter().GetResult()`, and `async void`.
