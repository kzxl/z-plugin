---
name: z-probe
description: Adversarial risk exploration and falsification-first test matrix workflow (`zprobe_*` MCP tools). Use before writing tests or finalizing non-trivial logic, concurrency, database, financial, or architectural changes to surface non-obvious failure modes and coverage gaps.
---

# Z-Probe — Adversarial Risk Exploration & Test Matrix

Use `zprobe_*` MCP tools to convert code or unified diffs into a structured, grounded risk graph and falsification-first test specifications instead of generating generic happy-path tests.

## Quick Mode vs 5-Step Workflow

- **Quick check (routine diffs)**: Call `zprobe_surface` with `quick: true` to receive up to 5 ranked risks with `failure_trigger`, `expected_red_signal`, and verification routing (`unit-test` vs `desktop-ui`) in a single call with zero SQLite session files created. Escalate to the 5-step loop below if a catastrophic pattern is flagged or the change touches concurrency, DB transactions, security, or financials.

## 5-Step Workflow

1. **Extract Grounded Failure Surface (`zprobe_surface`)**:
   - Pass `files`, `diff`, or `use_git_diff: true` (add `deep: true` on complex/risky changes to also ingest Roslyn/SARIF, `tsc`, `ruff`, `go vet`, or native Python/TS AST findings; add `perspectives: true` on high-stakes multi-module changes to generate role-based exploration briefs for `ATTACKER`, `CHAOS_CONCURRENCY`, and `DOMAIN_AUDITOR` plus the `SKEPTIC` protocol).
   - Combines 3 layers: (1) 7-axis risk-vs-context heuristics (ranking actual risk forms ahead of safe context anchors, including WinForms cross-thread/GDI checks), Allman/K&R empty-catch & `LOG_ONLY_CATCH` detectors, and cross-file `z-token` call-graph taint (`TAINT_DATAFLOW_SINK`), caller-guard suppression, and disambiguated `graph_context` (`resolution: "unique-name" | "name-only"`, `impacted_modules`), (2) real LCOV/Cobertura/Istanbul coverage reports + git bugfix churn, and (3) opt-in compiler/AST diagnostics.
   - Inspect returned `FACT` anchors, `structural_findings`, `graph_context`, `coverage_gaps`, `hotspots`, co-located/`call-path:` `compound_pairs`, `verification` (routes WinForms/WPF forms to `z-vision` / `render-winform.ps1`), `framework`, and optional `z-brain` historical gotchas.
2. **Branch & Deduplicate Risks (`zprobe_branch`)**:
   - Propose concrete risk branches across uncovered axes, assumption inversions, and 2-factor compound failures (`parent_ids` with >= 2 parents create `CONJUNCTION_OF` edges).
   - Tag hypotheses with `perspective` (`ATTACKER`, `CHAOS_CONCURRENCY`, `DOMAIN_AUDITOR`) and attach a 3-link causal `failure_chain` (`t0_trigger` -> `t1_fault_state` -> `t2_cascading_impact`). Catastrophic (`severity >= 0.75`) or compound risks without a complete `failure_chain` emit `MISSING_FAILURE_CHAIN_T0_T1_T2`.
   - When multiple distinct perspectives converge on the same canonical risk via trigram/structural dedup, `priority_score` receives a `+0.15` cross-lens convergence boost.
   - Never mint `FACT` from speculation; LLM inputs attempting `epistemic_class: "FACT"` are downgraded to `HYPOTHESIS`. Provided `source_ref` locations are verified against workspace files.
   - Catastrophic risks (`severity >= 0.75`: data loss, financial corruption, deadlock, auth bypass) receive a priority floor and are protected from pruning until falsified.
3. **Blind Adversarial Challenge (`zprobe_challenge`)**:
   - Call `action: "prepare"` to obtain stripped blind envelopes (hiding producer identity, perspective label, and priority scores while keeping `failure_chain` and `code_excerpt`) plus a ready-to-dispatch `skeptic_dispatch_prompt`.
   - Delegate `skeptic_dispatch_prompt` to an isolated `SKEPTIC` subagent (`reviewer`, `investigator`, or `research`) rather than self-grading inside the proposer context.
   - Surface the strongest hidden assumption, `broken_link` (`t0_trigger` | `t1_fault_state` | `t2_cascading_impact` | `unstated_assumption`), a concrete counterexample (with `evidence_ref`), or a contradiction (`contradicts_node_id`), then commit `action: "verdict"` (`SUPPORTED`, `CONTESTED`, or `FALSIFIED`).
4. **Compile Falsification-First Test Plan (`zprobe_testplan`)**:
   - Compiles non-falsified, non-duplicate surviving risks into prioritized, signature-anchored test specs (`xunit`, `nunit`, `mstest`, `dotnet-custom`, `vitest`, `jest`, `node-test`, `mocha`, `playwright`, `pytest`, `unittest`, `go-test`, `cargo-test`, `junit`, `node-assert`, or `z-vision` UI assertion batches for WinForms/WPF files, including `render-winform.ps1` alternative).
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

## Advisory & Design DNA Mode (Opt-In)

Use `mode: "advisor"` when the user wants proactive UX/UI or feature-ergonomics proposals tailored to their personal design taste across apps, keeping `mode: "risk"` isolated for defect discovery.

1. **Surface (`zprobe_surface`)**: Pass `mode: "advisor"`, `files`, optional `prompt`, `context` (`{ platform, audience, risk_profile }`), and optional `ui_snapshot` (runtime UI observation). Inspect `ui_signals`, optional `craft_lint`, `detected_archetypes`, `design_dna_priors` (`prefer`, `avoid`, `known_pattern_keys`), and the 5 persona briefs (`OPERATOR_EFFICIENCY`, `FIRST_TIME_USER`, `RECOVERY_SAFETY`, `UI_VISUAL_CRAFT`, `ALT_PERSPECTIVE`).
2. **Branch (`zprobe_branch`)**: Anchor each proposal to a real `source_ref` (or `epistemic_class: "UNKNOWN"` with a clarification question). Reuse canonical `pattern_key` values from `known_pattern_keys` when matching learned atoms; include `archetype`, `trade_off`, and optional `is_wildcard: true`.
3. **Anti-Bloat Challenge (`zprobe_challenge`)**: Run blind `prepare` and verify proposals against existing code, YAGNI bloat, analogous context fit, and learned `AVOID` anti-preferences before recording `verdict`.
4. **Compile Proposal Matrix (`zprobe_testplan`)**: Emits at most `max_proposals` (default `5`, max `1` `[Alt Perspective]` slot) for user selection instead of test stubs.
5. **Learn Passively (`zprobe_record`)**: Translate natural user chat responses into `ACCEPTED`, `ACCEPTED_MODIFIED` (pass `user_delta` and `modified_pattern_key`), `DEFERRED` (zero penalty), `REJECTED_CONTEXT` (narrows scope without global penalty), or `REJECTED_BLOAT` (adds `AVOID` anti-preference). Manage global atoms via `cli.mjs dna [stats|list|add|forget]`.
6. **Make accepted proposals deliverable**: when the user accepts, pass `verify` to `zprobe_record` with a command that proves the change (a test, or `node bench/advisor-demo.mjs <dir> --expect-absent <SIGNAL_ID>`). The response carries `harness.registered`; the harness Stop gate then holds the chat that edits the anchor file until `verify` passes. Backend files return `backend_signals` (idempotency, pagination, error leaks, job retry/cancel, migration rollback) next to `ui_signals`; `signalsToHypotheses()` can seed `zprobe_branch` from them.
