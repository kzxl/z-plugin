---
id: deep-module-seam-design
name: Deep Module & Seam Architecture Design
description: Design small, clean interfaces hiding deep cohesive logic, avoiding shallow pass-through wrappers and tight coupling.
domain: architecture
facet: concern
scope: universal
composes_with: [nev-zero-regression-refactor, tdd-repro-first]
overlaps_with: []
roles: [architecture, refactor, review]
extensions: [.cs, .ts, .mjs, .rs, .go]
keywords: [architecture, module, interface, seam, contract, god class, coupling, plugin, boundary, kiến trúc, thiết kế]
conflicts_with: []
priority: 79
card: |
  - MUST: Reuse existing helpers (`Helpers/`, `Utils/`, `Extensions/`) and pipeline middleware before creating new abstractions.
  - MUST: Prefer narrow, stable public contracts hiding deep cohesive logic; keep nesting depth `<= 3`.
  - DO NOT: Introduce single-implementation `IFoo` wrappers, pass-through layers, or speculative abstraction flags.
  - VERIFY: Check call-graph fan-in/fan-out and ensure zero circular dependencies across modules.
---

# Deep Module & Seam Architecture Design

## Heuristics
- A good module eliminates more complexity for callers than its interface adds.
- Isolate side effects (FS, DB, HTTP, clock) at edges so core logic stays pure and unit-testable.
- Record non-obvious trade-offs concisely in ADRs or module doc headers.
