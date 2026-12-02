---
name: z-probe
description: Adversarial risk exploration and falsification-first test matrix workflow (`zprobe_*` MCP tools). Use before writing tests or finalizing non-trivial logic, concurrency, database, financial, or architectural changes to surface non-obvious failure modes and coverage gaps.
---

# Z-Probe — Adversarial Risk Exploration & Test Matrix

Use `zprobe_*` MCP tools to convert code or unified diffs into a structured, grounded risk graph and falsification-first test specifications instead of generating generic happy-path tests.

## 5-Step Workflow

1. **Extract Grounded Failure Surface (`zprobe_surface`)**:
   - Pass `files`, `diff`, or `use_git_diff: true`.
   - Inspect returned 7-axis Zwicky risk anchors (`file:line` `FACT`s), `coverage_gaps`, `compound_pairs` (`CONJUNCTION_OF` candidates), `framework`, and optional `z-brain` historical gotchas.
2. **Branch & Deduplicate Risks (`zprobe_branch`)**:
   - Propose concrete risk branches across uncovered axes, assumption inversions, and 2-factor compound failures (`parent_ids` with >= 2 parents create `CONJUNCTION_OF` edges).
   - Never mint `FACT` from speculation; LLM inputs attempting `epistemic_class: "FACT"` are downgraded to `HYPOTHESIS`.
   - Catastrophic risks (`severity >= 0.75`: data loss, financial corruption, deadlock, auth bypass) receive a priority floor and are protected from pruning until falsified.
3. **Blind Adversarial Challenge (`zprobe_challenge`)**:
   - Call `action: "prepare"` to obtain a stripped blind envelope (hiding producer identity and priority scores).
   - Act as Skeptic to surface the strongest hidden assumption, a concrete counterexample, or a contradiction (`contradicts_node_id`), then commit `action: "verdict"` (`SUPPORTED`, `CONTESTED`, or `FALSIFIED`).
4. **Compile Falsification-First Test Plan (`zprobe_testplan`)**:
   - Compiles non-falsified, non-duplicate surviving risks into framework-idiomatic test specs (`xunit`, `nunit`, `vitest`, `jest`, `pytest`, `node-assert`, or `z-vision` UI E2E assertion batches).
   - Every test spec pairs a `FailureTrigger` with an `ExpectedRedSignal` (`R_TDD`: prove the test fails before fixing or fails under fault injection).
5. **Calibrate Outcomes (`zprobe_record`)**:
   - After running tests, record `CAUGHT_BUG`, `PASSED`, or `FALSE_POSITIVE` to track per-axis bug yield over time in `.z-probe/probe.sqlite`.

## Epistemic Classes

- `FACT`: Verified static anchor or external tool output (never LLM-generated).
- `ASSUMPTION`: Explicit unverified premise required for a failure branch.
- `HYPOTHESIS`: Candidate failure mechanism under investigation.
- `INFERENCE`: Deduced consequence from parent claims.
- `SIMULATION`: Conditional trace from a test/fault-injection run.
- `UNKNOWN`: Missing telemetry or requirement needed to resolve a branch.
