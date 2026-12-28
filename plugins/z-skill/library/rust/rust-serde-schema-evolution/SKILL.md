---
id: rust-serde-schema-evolution
name: Rust Serde Schema Evolution & Compatibility
description: Design forward/backward-compatible JSON/TOML/binary schemas with Serde defaults, tagged enums, and safe deserialization tests.
domain: rust
facet: concern
scope: universal
roles: [backend, architecture, review]
extensions: [.rs, .json, .toml]
keywords: [rust, serde, deserialize, serialize, schema, backward compatibility, version, default, rename, tagged enum, json]
composes_with: [rust-zero-panic-clippy, adversarial-edge-fuzzing]
overlaps_with: []
conflicts_with: []
priority: 76
card: |
  - MUST: Annotate newly added optional fields with `#[serde(default)]` and keep old config/state fixtures deserializing cleanly across versions.
  - MUST: Use explicit `#[serde(tag = "type", rename_all = "snake_case")]` (or versioned wrapper structs) for persisted enums so wire names survive Rust renames.
  - DO NOT: Slap `#[serde(deny_unknown_fields)]` on extensible forward-compatible configs unless strict rejection is required by a security boundary.
  - VERIFY: Keep golden v1/v2 payload fixtures in unit tests asserting round-trip and legacy-read compatibility.
---

# Rust Serde Schema Evolution & Compatibility

## Patterns
- Provide an `#[serde(other)] Unknown` fallback variant on open enums received from newer producers.
- Validate numeric ranges and non-empty strings after deserializing (parse-don't-validate via `TryFrom`).
- Never use `#[serde(flatten)]` on hot paths without measuring overhead (buffers into intermediate map).

## When NOT to Use
- Pure internal Rust structs that never cross a serialization boundary.
