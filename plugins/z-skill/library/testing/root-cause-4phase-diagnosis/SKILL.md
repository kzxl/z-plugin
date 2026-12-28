---
id: root-cause-4phase-diagnosis
name: 4-Phase Root-Cause Bug Diagnosis
description: Systematic evidence-based diagnosis for hard crashes, hangs, flaky tests, and concurrency regressions without shotgun edits.
domain: testing
facet: workflow
scope: universal
roles: [bugfix, investigate, backend]
extensions: [.cs, .rs, .ts, .mjs, .py, .go]
keywords: [crash, hang, freeze, flaky, deadlock, race, exception, stack trace, investigate, debug, loi, dung may, vang]
composes_with: [tdd-repro-first, observability-structured-logging, dotnet-async-concurrency, go-concurrency-context-safety]
overlaps_with: []
conflicts_with: []
priority: 82
card: |
  - MUST: Follow 4 phases: (1) Reproduce deterministically, (2) Isolate exact seam & call path, (3) Prove single root cause with evidence, (4) Minimal fix + regression test.
  - MUST: Check recent `git diff`, runtime logs, and historical incident notes / issue tracker before guessing causes.
  - DO NOT: Apply blind retry loops, shotgun edits across unrelated files, or silent `catch {}` blocks.
  - VERIFY: Confirm the failing scenario passes cleanly and explain cause -> fix -> proof concisely.
---

# 4-Phase Root-Cause Bug Diagnosis

## Discipline
- Never try a third workaround on the same hypothesis without gathering new runtime evidence.
- Binary-search config flags, inputs, or commits when root cause is unclear.
- Separate symptom location from defect origin (e.g., `null` surfaced in UI, emitted by parser).

## When NOT to Use
- Straightforward new feature scaffolding with no observed defect.
