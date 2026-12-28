---
id: rust-async-tokio-hygiene
name: Rust Async & Tokio Cancellation Hygiene
description: Safe Tokio async tasks, bounded channels, blocking offload, and lock-across-await prevention in Rust services.
domain: rust
facet: concern
scope: universal
composes_with: [rust-zero-panic-clippy, rust-gui-immediate-retained-perf]
overlaps_with: []
roles: [backend, bugfix, architecture]
extensions: [.rs]
keywords: [tokio, async, await, mutex, rwlock, mpsc, spawn_blocking, select, cancellation, deadlock]
conflicts_with: []
priority: 76
card: |
  - MUST: Offload CPU-heavy or synchronous filesystem/DB work to `tokio::task::spawn_blocking`.
  - MUST: Use bounded channels (`mpsc::channel(cap)`) for backpressure and drop `std::sync::MutexGuard` before any `.await`.
  - DO NOT: Detach untracked `tokio::spawn` tasks without shutdown/cancellation handling or panic recovery.
  - VERIFY: Test backpressure, shutdown drain, and concurrent task execution under `cargo test`.
---

# Rust Async & Tokio Cancellation Hygiene

## Gotchas
- Holding `std::sync::Mutex` across `.await` breaks `Send` or deadlocks worker threads.
- Check cancellation safety of every branch inside `tokio::select!`.
- Prefer message-passing actors over nested `Arc<RwLock<...>>` graphs.
