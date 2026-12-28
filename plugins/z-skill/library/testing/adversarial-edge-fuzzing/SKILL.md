---
id: adversarial-edge-fuzzing
name: Adversarial Edge-Case & Falsification Testing
description: Stress-test parsers, state machines, financial math, and APIs with boundary, malformed, unicode, and concurrency inputs.
domain: testing
facet: workflow
scope: universal
roles: [test, review, security]
extensions: [.mjs, .ts, .cs, .rs, .py, .go]
keywords: [edge case, fuzz, boundary, null, empty, overflow, unicode, malformed, falsification, stress]
composes_with: [security-owasp-injection-guard, tdd-repro-first, adversarial-diff-review]
overlaps_with: []
conflicts_with: []
priority: 74
card: |
  - MUST: Test empty/null, max/min integer bounds, duplicate keys, malformed JSON/UTF-8, Vietnamese diacritics, and concurrent double-submission.
  - MUST: Pair every high-severity risk (`>=0.75`) with an explicit failure trigger and expected red signal.
  - DO NOT: Only test the happy path when touching parsers, auth, money/stock, or persistence layers.
  - VERIFY: Confirm every boundary test passes deterministically with temp files cleaned up in `finally`.
---

# Adversarial Edge-Case & Falsification Testing

## Checklist
- Path inputs: `..` traversal, Windows backslashes, spaces, trailing separators, non-existent dirs.
- Numeric inputs: `0`, `-1`, `NaN`, `Infinity`, integer overflow boundaries.
- Strings: empty, whitespace-only, very long strings, quotes/SQL metacharacters, CJK/Vietnamese IME text.

## When NOT to Use
- Pure static styling changes with no input parsing or state logic.
