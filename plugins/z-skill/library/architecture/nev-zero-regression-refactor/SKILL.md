---
id: nev-zero-regression-refactor
name: Net-Engineering-Value Zero-Regression Refactor
description: Split oversized files and clean tech debt with zero contract breaks, <=30% LOC bloat, and preserved tests.
domain: architecture
facet: concern
scope: universal
composes_with: [deep-module-seam-design, tdd-repro-first, adversarial-diff-review]
overlaps_with: []
roles: [refactor, architecture]
extensions: [.cs, .ts, .tsx, .mjs, .rs]
keywords: [refactor, split, extract, modularize, cleanup, tech debt, partial class, nev, tái cấu trúc, tách hàm, dọn dẹp]
conflicts_with: []
priority: 81
card: |
  - MUST: Preserve 100% of existing public API signatures and test contracts; verify baseline tests pass BEFORE editing.
  - MUST: Keep net LOC growth bounded (target negative or `<= +30%`) and remove dead code/orphaned symbols immediately.
  - DO NOT: Mix behavioral bugfixes or feature additions into structural refactors, or reformat unrelated files.
  - VERIFY: Re-run full affected test suite and `git diff --stat` confirming minimal, targeted changes.
---

# Net-Engineering-Value Zero-Regression Refactor

## Workflow
1. Confirm tests are green before touching code.
2. Partition large files deterministically by responsibility (e.g., partial classes or cohesive submodules).
3. Run tests after each clean extraction step.
4. Remove unused imports, shims, and single-caller wrappers.
