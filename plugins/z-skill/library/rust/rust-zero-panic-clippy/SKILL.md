---
id: rust-zero-panic-clippy
name: Rust Zero-Panic & Strict Clippy Hygiene
description: Write panic-free production Rust passing clippy::unwrap_used, expect_used, panic, todo, and unimplemented denies.
domain: rust
facet: stack
scope: universal
roles: [backend, bugfix, refactor, review]
extensions: [.rs, .toml]
keywords: [rust, cargo, clippy, unwrap, expect, panic, result, option, thiserror, anyhow]
composes_with: [rust-serde-schema-evolution, tdd-repro-first, adversarial-diff-review]
overlaps_with: []
conflicts_with: []
priority: 88
card: |
  - MUST: Return typed `Result<T, E>` using `?` or explicit `match` / `ok_or_else`; keep production code free of `.unwrap()`/`.expect()`/`panic!()`.
  - MUST: Preserve `#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::todo, clippy::unimplemented))]`.
  - DO NOT: Run repo-wide `cargo fmt` across untouched files, or add new Cargo crates without explicit need.
  - VERIFY: Run `cargo test -p <crate>` and `cargo clippy -p <crate> -- -D warnings` with exit code `0`.
---

# Rust Zero-Panic & Strict Clippy Hygiene

## Patterns
- Replace slice indexing `items[i]` with `items.get(i)` when index bounds come from input.
- Use checked arithmetic (`checked_add`, `saturating_sub`) on sizes, offsets, and financial integers.
- Never swallow errors silently with `let _ = ...` on I/O writes or transaction commits.
- Keep `#[cfg(test)]` tests self-contained with temp dirs cleaned up before returning.

## When NOT to Use
- Non-Rust services or throwaway playground snippets.
