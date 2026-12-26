# NETWORK_BLOCKED

> **Status: NETWORK_BLOCKED (2026-12-27).** No research paper could be retrieved or verified in this run.
> This document therefore contains **zero citations**. No arXiv ID, title, author, venue, or number has been
> written from memory, because unverified citations are not allowed for this report.
> Re-run the research task in a runtime with outbound access (see [Resume Procedure](#resume-procedure)).

## Access Attempts

| # | Channel | Target | Result |
| :-- | :-- | :-- | :-- |
| 1 | Bash `curl` | `https://export.arxiv.org/api/query?search_query=all:taint+AND+all:LLM` | Denied by the runtime permission layer (approval required, non-interactive session) |
| 2 | `WebSearch` tool (6 queries covering z-gate, z-probe, z-crew topics) | Web search | Denied: permission not granted |
| 3 | PowerShell `Invoke-WebRequest` | `https://export.arxiv.org/api/query` | Denied by the runtime permission layer |
| 4 | `WebFetch` (via `web-fetch` subagent) | `https://export.arxiv.org/api/query` | Denied: permission not granted |

Per the task contract, the run stops here instead of producing an unverified paper table.

## Scope That Remains Open

The verified report must cover 12–18 papers (2025–2027) in three groups:

| Plugin | Research topics to verify |
| :-- | :-- |
| `z-gate` | LLM + static hybrid taint / security analysis; automated PR and diff review precision; detection of AI code bloat, dead abstractions, and helper duplication |
| `z-probe` | Fault-revealing and falsification-first test generation; LLM-driven mutation testing; epistemic calibration and multi-agent / blind critique; race and TOCTOU detection |
| `z-crew` | Multi-agent software engineering frameworks; task decomposition and conflict-free parallel editing; adaptive LLM routing and failover; structured debate / rebuttal versus single-pass review |

Each section must contain: a Verified Paper Table (`arXiv ID / URL`, `Title`, `Year/Venue`, `Core Technique`, `Key Quantitative Result`), a Gap Analysis against v1.23.0, and three ranked Zero-Daemon Upgrade Proposals (Impact / Effort / Risk) with a verification or benchmark plan.

## v1.23.0 Capability Baseline (Repository-Verified)

This baseline was extracted from `README.md`, `ROADMAP.md`, and the plugin `SKILL.md` / `README.md` files. It is the reference for the gap analysis in the next run. It contains no external claims.

### `z-gate`

- `zgate_review`: multi-pillar diff review with severity tiers P0–P3.
  - P0: raw SQL concatenation (`R_DB`), hardcoded secrets, shell command injection, `BindingSource` (`R_WPF`).
  - P1: sync-over-async (`.Result`, `.Wait()`, `.GetAwaiter().GetResult()`), `async void`, `Thread.Sleep` in async code, single-implementation interfaces (Wrapper Hell, `R_NEV`), LOC expansion > 30% on refactors.
  - P2: `z-brain` historical gotcha cross-reference, UI Anti-Slop via `z-craft`.
  - P3: nesting depth ≥ 5, Conventional Commit violations.
  - Integrates `z-token` blast radius / taint and `dlc-erp` checks.
- `zgate_find_helpers`: heuristic helper discovery over `Helpers/`, `Extensions/`, `Utils/`, `Common/`, `Shared/`, including C# extension-method detection; sub-5 ms disk cache.
- `zgate_audit_diff`: NEV Deletion Test, LOC inflation guard, Anti-Slop (`AS-01`, `AS-05`, `AS-06`, `AS-08`, `AS-I1`), `R_PROOF` self-praise check.
- Git guard (`R_GIT`, `R_SEC`): blocks `git add -A` / `.`, `.env` reads, environment dumps; optional `pre-commit` hook via `zgate_install_hook`.
- Detection is pattern- and heuristic-based; there is no recorded precision/recall benchmark for review findings in `ROADMAP.md` (the harness gate measures catch rate ≥ 85% and 0% false blocks over 12 scenarios).

### `z-probe`

- `zprobe_surface`: 7-axis risk heuristics, empty-catch / `LOG_ONLY_CATCH` detectors, cross-file `z-token` call-graph taint (`TAINT_DATAFLOW_SINK`), LCOV / Cobertura / Istanbul coverage ingestion, git bugfix churn, opt-in compiler / AST diagnostics (`deep: true`), role perspectives (`ATTACKER`, `CHAOS_CONCURRENCY`, `DOMAIN_AUDITOR`, `SKEPTIC`).
- `zprobe_branch`: risk branching, 2-factor `CONJUNCTION_OF` compounds, mandatory `t0 → t1 → t2` failure chain for catastrophic risks, trigram dedup, +0.15 cross-lens convergence boost, `FACT` minting forbidden for LLM input.
- `zprobe_challenge`: blind envelopes (producer identity, perspective, priority stripped) delegated to an isolated `SKEPTIC`; verdicts `SUPPORTED` / `CONTESTED` / `FALSIFIED`.
- `zprobe_testplan`: falsification-first specs (`FailureTrigger` + `ExpectedRedSignal`) for 15+ test frameworks plus `z-vision` UI batches.
- `zprobe_record`: per-axis yield calibration (`CAUGHT_BUG` / `PASSED` / `FALSE_POSITIVE`) in `.z-probe/probe.sqlite`.
- No mutation-testing loop is present; the red-signal requirement is stated but not mechanically checked by mutant execution.

### `z-crew`

- Heterogeneous CLI roster (`claude-cli`, `codex-cli`, `grok-cli`, `gemini-cli`, `opencode-cli`, `aip-cli`, `generic-cli`), role routing by priority and `maxConcurrency`, cooldown + `fallbackTo` failover (`aip-cli` excluded, v1.23.0).
- Git worktree isolation, `zcrew_dispatch_wave` pairwise `allowedFiles` overlap guard (`409 WAVE_OVERLAP`), path leases, durable SQLite queue, idle watchdog.
- Refinery serial merge queue: per-repo serialization, auto-rebase, `verifyCommand` re-run, clean conflict abort, startup recovery; `git merge-tree` conflict preflight in `zcrew_get_diff`.
- Team modes: `fast` (edit → review → verify) and `collaborative` (pre-flight challenge → edit → verify with auto-repair → independent review with failover → bounded accept/counter rebuttal); anti-thrashing `repairHistory` guard.
- Pre-review gates (`z-gate`, `z-craft`, advisory `z-probe` with max 3 anchors), opt-in `enrichBrief` (≤ 600 tokens).
- Routing is static (priority + health); no cost / difficulty-aware model selection is recorded.

## Resume Procedure

1. Grant outbound access for one of: `WebSearch`, `WebFetch`, or `curl` / `Invoke-WebRequest` to `export.arxiv.org`.
2. For each candidate paper, confirm the exact title, authors, and submission date via `https://export.arxiv.org/api/query?id_list=<ID>` before adding it to a table.
3. Record the key quantitative result only from the paper abstract or body, never from secondary summaries.
4. Replace the `NETWORK_BLOCKED` header with the verified report; keep the capability baseline above as the gap-analysis reference.
