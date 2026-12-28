---
id: tdd-repro-first
name: TDD Failing-Repro-First Workflow
description: Write a deterministic failing reproduction test before fixing any bug, then apply the minimal fix and verify green.
domain: testing
facet: workflow
scope: universal
composes_with: [root-cause-4phase-diagnosis, adversarial-edge-fuzzing]
overlaps_with: []
roles: [bugfix, test, backend, frontend]
extensions: [.mjs, .js, .ts, .tsx, .cs, .rs, .py]
keywords: [tdd, test, repro, reproduction, regression, failing test, assert, unit test, sửa lỗi, kiểm thử]
conflicts_with: []
priority: 80
card: |
  - MUST: Reproduce bugs with a minimal deterministic failing test BEFORE writing production fix code.
  - MUST: Preserve 100% of existing test contracts; assert concrete values/errors instead of weak truthy checks.
  - DO NOT: Delete/skip existing failing tests, weaken assertions, or mock out the unit under test.
  - VERIFY: Capture failing run first, apply minimal fix, then prove exit code `0` on the targeted + regression suites.
---

# TDD Failing-Repro-First Workflow

## Loop
1. Write the smallest isolated test demonstrating the defect.
2. Run it and confirm it fails for the exact expected reason.
3. Implement the smallest fix addressing root cause.
4. Re-run the new test plus adjacent suite; confirm zero regressions.
