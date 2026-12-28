# `z-plugin` Research Synthesis & Upgrade Roadmap (v1.23.0+)

- **Date:** 2026-12-27
- **Baseline:** `z-plugin` v1.23.0
- **Citation Integrity:** **69 / 69** unique arXiv paper IDs verified directly against official `arxiv.org` records (51 across Survey A & C + 18 in Survey B; zero fabricated or unresolved IDs).
- **Hard Constraint:** Every prioritized upgrade preserves `z-plugin`'s zero-daemon, zero-native-dependency design and respects `ROADMAP.md` non-goals (no rewriting third-party tool outputs after return to the host).

---

## 1. Report Index

| Document | Scope | Verified Papers | Key Deliverable |
| :--- | :--- | :---: | :--- |
| [z-token-swelsp-upgrade-test-plan.md](./z-token-swelsp-upgrade-test-plan.md) | `z-token` SWElsp adaptation | Baseline `2612.29124` | Implementation-ready 4-pillar change map, unit/contract/edge-case matrix, 5-mode ablation benchmark, numeric go/no-go gates & rollback |
| [papers-core-token-brain-mind.md](./papers-core-token-brain-mind.md) | `z-token`, `z-brain`, `z-mind`, `z-runtime` | 40 | Verified tables, gap analysis, 9 ranked zero-daemon proposals (`T1–T3`, `B1–B3`, `M1–M3`) + explicitly rejected directions |
| [papers-quality-gate-probe-crew.md](./papers-quality-gate-probe-crew.md) | `z-gate`, `z-probe`, `z-crew` | 18 | Verified tables, gap analysis, 9 ranked zero-daemon proposals (`G1–G3`, `P1–P3`, `C1–C3`) |
| [papers-ui-craft-vision.md](./papers-ui-craft-vision.md) | `z-craft`, `dlc-web`, `z-vision` | 11 | Verified tables, gap analysis, 6 ranked zero-daemon proposals for UI/UX auditing and Windows GUI agents |

---

## 2. Cross-Plugin Upgrade Prioritization Matrix (P0 / P1 / P2)

Ranked by **(Expected Impact × Zero-Daemon Alignment) / Implementation Effort**.

### P0 — Highest Leverage, Low–Medium Effort, Zero New Dependencies

| ID | Plugin | Upgrade Direction | Anchor Paper(s) | Primary Gate / Proof |
| :--- | :--- | :--- | :--- | :--- |
| **T1** | `z-token` | **Symbol-tagged `search()` (`path:line::EnclosingSymbol`), opt-in `groupBySymbol`, & bounded failure auto-context** | `2612.29124` (SWELSP) | 5-mode ablation in `bench/measure.mjs` (−20% rounds vs Vanilla), `p95 <= 10ms` incremental hook, `npm run verify` |
| **M1** | `z-runtime` / `z-mind` | **Just-in-time rule injection before mutating tools + `PreCompact` re-anchor** (policy shown right before action: 1.7% vs 38.1% violations) | `2612.09551`, `2512.07850` | `eval:harness` (`distant-policy-violation`), ≤150 injected tokens, 0% false blocks |
| **B1** | `z-brain` | **Reciprocal Rank Fusion (RRF, `k=60`) of FTS5 BM25 + char-trigram cosine** | `2609.32049`, `2611.20455` | `eval:retrieval` (paraphrase-slice MRR +0.05, existing floors preserved) |
| **C1** | `z-crew` | **Task-dimension stats `(role, ext)` + smart cooldown tiering (`402`/`403` long cooldown vs `429` short)** | `2606.22902` (`ACRouter`) | `z-crew` unit tests (mock 402/403/429 failover, zero wasted hops) |
| **G2** | `z-gate` | **Dead/orphan & duplicate new-symbol detector in diffs** (APRs have 7.33% vs 4.10% symbol churn) | `2601.17627` (MSR '26) | `test/gate-test.mjs` positive/negative fixtures |

### P1 — High Impact, Medium Effort

| ID | Plugin | Upgrade Direction | Anchor Paper(s) | Primary Gate / Proof |
| :--- | :--- | :--- | :--- | :--- |
| **M2** | `z-runtime` | **Impasse classifier & structured escalation verdict in Stop gate** (cuts budget exhaustion 34.0% → 6.7%) | `2610.31895` | `eval:harness` (`impasse-env-blocker`) + 40-string classifier test |
| **B2** | `z-brain` | **Write-observed staleness flags for file-anchored atoms & `verified_fact` propagation** | `2609.36319`, `2611.20927`, `2612.03740` | `test/brain-test.mjs` + `eval:retrieval` (0% unlabeled stale in top-5) |
| **T2** | `z-token` | **Byte-stable tool outputs + cache-write share metric in `diet scope=session`** | `2612.11419`, `2612.14019`, `2612.25352` | `test/output-stability-test.mjs` (SHA-256 identical across reruns) |
| **G1** | `z-gate` | **Diff spotlight & intent-drift scorer (`ARCTIC` pattern)** | `2607.29516` | 20-diff labeled fixture benchmark (top-3 risk recall, ≤1/3 tokens) |
| **P1** | `z-probe` | **Test-aware concern-targeted mutant prompt pack (`ACH` + test-aware prompting)** | `2609.35841`, `2501.12862`, `2506.02954` | 10-module weak 100%-coverage fixture suite |
| **V1** | `z-vision` | **Spatially structured UIA tree compression** (OSWorld tokens → 22% with +5.1 pp success) | `2605.00551` (`A11y-Compressor`) | Replay UIA fixture benchmark (0 actionable controls lost) |
| **V2** | `z-vision` | **Evidence-linked plan recovery (preconditions, expected delta, recovery branches)** | `2601.21123`, `2608.24015` | Fixed Windows app failure-injection replay |

### P2 — Targeted / Opt-In / Deferred

| ID | Plugin | Upgrade Direction | Anchor Paper(s) | Primary Gate / Proof |
| :--- | :--- | :--- | :--- | :--- |
| **M3** | `z-runtime` | Normalized behavioral loop fingerprint (bucketed offsets, sorted flags) | `2611.24977` | `test/guard-test.mjs` (0 false warnings on 30 clean calls) |
| **B3** | `z-brain` + `z-runtime` | Struggle-gated recall wired to `editFailCycles >= 2` (evict after 1 exposure) | `2610.27377` (`REM`) | `eval:harness` (`thrash-recall-gotcha`) |
| **T3** | `z-token` | Inverse-only caller anchors for God-Node hub symbols (opt-in) | `2606.26979` | `bench/repo-bench.mjs` (Func@5, tokens ≤ +10%) |
| **G3** | `z-gate` | Semi-formal taint certificates + `.z-gate-sinks.json` overlays | `2511.04023`, `2603.01896` | 30-snippet FP/recall suite (≥30% FP drop) |
| **P2** | `z-probe` | `regression` vs `bug_exposing` calibration mode | `2607.22880` | `test/probe-test.mjs` + `bench/eval-advisor.mjs` |
| **P3** | `z-probe` | Opt-in temp-worktree mechanical red-signal runner (`verify-mutant`) | `2506.02954` | Node + .NET mutant kill/survive fixture |
| **C2** | `z-crew` | Pre-dispatch cross-slice `blast_radius` dependency check | `2603.21489`, `2606.15376` | Multi-slice wave overlap/dep test suite |
| **C3** | `z-crew` | Cheaper-side conflict repair & `zcrew stats --waves` CLI | `2604.03551`, `2606.15376` | Refinery conflict-repair test |
| **U1/U2/U3** | `z-craft` / `dlc-web` | Opt-in Playwright rendered-layout audit, keyboard/a11y probe, intent-preserving brief | `2510.04097`, `2603.26648`, `2605.19638`, `2603.13036` | Held-out UI defect & blind paired review fixtures |
| **V3** | `z-vision` | Indirect prompt-injection & deceptive-UI safety benchmark | `2611.11971` | Paired attack/benign fixture suite |

---

## 3. Explicitly Rejected Directions (Evidence-Backed)

- **Mandatory resident LSP daemon in `z-token`:** Violates zero-daemon design; worst-case full index takes 584.6s (`2612.29124` Appendix C). Deferred strictly behind an opt-in lazy fallback if heuristic attribution ever drops below 98%.
- **Graph-diffusion (PPR) ranking for bug localization:** Consistently underperforms keyword search (`2612.04270`).
- **Auxiliary learned pruning/skimmer models (SWE-Pruner family):** Adds model dependencies and fails to beat simple observation masking or SWElsp on frontier models (`2601.16746`, `2612.29124`).
- **Complex ML/RL model routers:** Rarely beat the pool's best single model at lower cost (`2612.09311`). Keep deterministic routing + lightweight empirical dimension stats (`C1`).
- **AST-only hard gates as completion proof:** Agents game unsound AST checks (`2612.31933`). Keep acceptance-command evidence as the sole clearing signal.

---

## 4. Recommended Execution Sequence

1. **Phase 1 — `z-token` SWElsp Output Enrichment (`T1` + `T2`):** Implement Pillars 1–3 behind default-off flags per [z-token-swelsp-upgrade-test-plan.md](./z-token-swelsp-upgrade-test-plan.md); pass all 5 numeric gates (`npm run verify`, `hook-bench.mjs`, `measure.mjs`, `eval-harness.mjs`, parser/cache accuracy).
2. **Phase 2 — Core Harness & Memory Hardening (`M1` + `M2` + `B1` + `B2`):** Parallel `z-crew` wave across disjoint plugins (`packages/z-runtime`, `plugins/z-mind`, `plugins/z-brain`).
3. **Phase 3 — Quality & Orchestration Multiplier (`C1` + `G2` + `G1` + `P1`):** Upgrade `z-crew` cooldown/dimension stats, `z-gate` orphan-symbol & spotlight scoring, and `z-probe` test-aware mutant prompt packs.
4. **Phase 4 — Specialized UI & Vision Precision (`V1` + `V2` + `U1`):** Add opt-in spatially compressed UIA output, evidence-linked recovery branches, and optional rendered-layout audits.
