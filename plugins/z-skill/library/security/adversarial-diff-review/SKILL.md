---
id: adversarial-diff-review
name: Adversarial Diff & Regression Review
description: Strict read-only code review hunting real bugs, scope creep, wrapper bloat, silent fallbacks, and broken invariants.
domain: security
facet: workflow
scope: universal
composes_with: [security-owasp-injection-guard, adversarial-edge-fuzzing]
overlaps_with: []
roles: [review, audit]
extensions: [.cs, .ts, .tsx, .mjs, .rs, .py]
keywords: [review, audit, diff, pr, bug hunt, regression, god node, soát code, kiểm tra diff]
conflicts_with: []
priority: 88
card: |
  - MUST: Inspect every changed line against correctness, concurrency, security, error handling, and scope boundaries (zero out-of-scope edits).
  - MUST: Report concrete findings ordered by severity (`P0` crash/security/data loss -> `P2` edge case) with exact `file:line` and failure scenario.
  - DO NOT: Nitpick formatting, rubber-stamp untested claims, or edit files during read-only reviews.
  - VERIFY: Check whether tests actually cover the failure mode and call out any silent fallback or unverified claim.
---

# Adversarial Diff & Regression Review

## Focus Areas
- **Logic & State**: Off-by-one, stale closures, uninitialized fields, partial failure rollback.
- **Boundaries**: Null/empty/huge inputs, timeout cancellation, duplicate calls.
- **Architecture**: God-node blast radius, unnecessary single-implementation wrappers, leaked internal errors.
