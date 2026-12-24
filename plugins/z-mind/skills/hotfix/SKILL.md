---
name: hotfix
description: Minimal-risk production hotfix workflow with pre-fetch, blast-radius impact check, deterministic reproduction test, and rollback plan. Use when the user reports an urgent production bug or requests a hotfix.
---

# Production Hotfix Workflow

**Goal:** Resolve urgent production defects with the smallest safe patch — zero speculative refactoring and zero unrelated feature work.

## 1. Pre-Fetch & Impact Analysis
1. **Pre-fetch:** Call `zbrain_fetch(query: "<symptom or module>")` for prior gotchas.
2. **Root cause:** Trace the failure from logs/stack trace along the call path (`outline`, `read_symbol`, `trace_path`).
3. **Blast radius:** Call `blast_radius` on the symbol(s) to change and list callers/side effects.

## 2. Minimal Patch & TDD Verification
1. **Reproduce first (`R_TDD`):** Write a failing reproduction test demonstrating the defect before modifying production code.
2. **Patch minimally:** Apply the smallest defensive fix (null/boundary/validation guard); **forbid** refactoring, renames, or scope creep.
3. **Verify (`R_PROOF`):** Run affected + regression tests (exit code `0`) and run `zgate_review` on the staged diff.

## 3. Rollback Readiness & Harvest
- State explicit **deployment** and **rollback** steps (revert commit or feature flag) if the defect impacts live services.
- Commit only the hotfix files using targeted `git add <files>`.
- When `origin` is GitHub, link the hotfix Issue, update `CHANGELOG.md`, merge via PR (`Closes #<id>`), and follow `z-gate/references/github-workflow.md` for patch release tagging (`R_VER`).
- Call `zbrain_harvest(lesson: "<symptom> | <root cause> | <minimal fix>", tags: ["hotfix", "<tech>"], trust_level: "verified_fact")`.
