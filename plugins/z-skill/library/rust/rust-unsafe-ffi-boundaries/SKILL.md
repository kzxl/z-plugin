---
id: rust-unsafe-ffi-boundaries
name: Rust Unsafe & FFI Boundary Safety
description: Minimize and encapsulate unsafe Rust blocks, validate raw pointers across C/C#/native FFI boundaries, and document invariants.
domain: rust
facet: concern
scope: universal
composes_with: [rust-zero-panic-clippy, adversarial-edge-fuzzing]
overlaps_with: []
roles: [backend, review, architecture]
extensions: [.rs, .h, .c]
keywords: [unsafe, ffi, extern, pointer, cstr, safety, abi, bindgen, memory, ub]
conflicts_with: []
priority: 78
card: |
  - MUST: Wrap every `unsafe` block in a minimal safe API with an explicit `// SAFETY:` comment proving all preconditions.
  - MUST: Null-check, length-bound, and align-check all foreign pointers before constructing slices or strings.
  - DO NOT: Unwind panics across `extern "C"` boundaries (`catch_unwind` or return error codes) or leak owned allocations without a matching free fn.
  - VERIFY: Review lifetime ownership symmetry and run tests covering null, empty, and malformed FFI inputs.
---

# Rust Unsafe & FFI Boundary Safety

## Checklist
- Validate UTF-8 explicitly (`CStr::to_str`) instead of assuming valid strings.
- Prefer `#[repr(C)]` with explicit fixed-width integers (`i32`, `u64`) for ABI structs.
- Document allocator ownership (who allocates and who frees every returned buffer).
