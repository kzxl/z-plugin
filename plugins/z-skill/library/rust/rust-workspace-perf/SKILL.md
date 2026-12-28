---
id: rust-workspace-perf
name: Rust Workspace Performance & Compile Hygiene
description: Reduce cloning, allocations, and incremental build times across multi-crate Rust workspaces.
domain: rust
facet: workflow
scope: universal
composes_with: [rust-zero-panic-clippy, ci-build-release-hygiene]
overlaps_with: []
roles: [refactor, backend, architecture]
extensions: [.rs, .toml]
keywords: [rust, clone, allocation, bufwriter, zerocopy, cargo, workspace, benchmark, columnar, zstd]
conflicts_with: []
priority: 65
card: |
  - MUST: Borrow (`&str`, `&[T]`) or use `Cow<'_, str>` on hot paths instead of cloning strings/vectors unnecessarily.
  - MUST: Pre-allocate `Vec::with_capacity` / `String::with_capacity` and buffer file I/O with `BufReader`/`BufWriter`.
  - DO NOT: Enable heavy crate features workspace-wide when only one binary needs them.
  - VERIFY: Run `cargo test -p <crate>` and measure release timing on representative inputs.
---

# Rust Workspace Performance & Compile Hygiene

## Tactics
- Keep core crates dependency-light to speed up clean builds and clippy passes.
- Use bit-packed null bitmaps or dictionary encoding for columnar/bulk result sets.
- Avoid `format!` allocations when writing directly into an existing buffer via `std::fmt::Write`.
