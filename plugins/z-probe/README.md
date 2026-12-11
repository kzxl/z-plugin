# Z-Probe — 3-Layer Hybrid Risk-Surface Scanner & Test-Matrix Planner

`z-probe` is a zero-dependency Node.js 22+ plugin for `z-plugin` combining fast heuristic scanning, cross-file call-graph taint/guard checks, real coverage & git churn evidence, and opt-in native compiler/AST diagnostics.

> Part of the [`z-plugin` modular suite](../../README.md) — included in `--preset quality`.

## Quick Install

```bash
# Cursor / Claude Code (z-probe only, or --preset quality)
npx @kzxl/z-plugin init cursor --only z-probe
npx @kzxl/z-plugin init cursor --preset quality
```

From the `z-plugin` monorepo (Antigravity / ZCode):

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1 -Plugin z-probe
# Or full quality preset: powershell -ExecutionPolicy Bypass -File install.ps1 -Preset quality
```

```bash
# Linux / macOS
./install.sh z-probe
```

## 3-Layer Hybrid Architecture

1. **Layer 1 — Structural Heuristics & Cross-File Call Graph (`surface-scanner.mjs` + `graph-analyzer.mjs`)**:
   - Line-level 7-axis risk-vs-context matching (ranking risky forms ahead of safe context like `using` or `DateTime.UtcNow`, plus WinForms cross-thread/GDI checks) + 5 structural detectors (`MISSING_FINALLY_GUARD`, `TOCTOU_CHECK_THEN_ACT`, `EMPTY_CATCH_SWALLOW` with Allman-brace support, `LOG_ONLY_CATCH`, `DELETED_GUARD_REGRESSION`) + diff-aware enclosing-function recovery.
   - Reuses `z-token`'s `symbol-cache.mjs` (in memory when uncached, zero disk pollution) for inter-procedural taint tracing (`TAINT_DATAFLOW_SINK`), caller-side atomic guard suppression (`suppressed_by_caller_guard`), disambiguated blast radius (`graph_context` with `resolution`, `impacted_files_total`, and `impacted_modules`), and `call-path:` compound pairs.
2. **Layer 2 — Real Coverage & Churn Evidence (`evidence-collector.mjs`)**:
   - Reads existing **LCOV** (`lcov.info`), **Cobertura XML** (`*.cobertura.xml`), and **Istanbul/V8 JSON** (`coverage-final.json` / `coverage-summary.json`) reports without executing builds/tests, plus recent `git log` bugfix churn (`hotspots`).
3. **Layer 3 — Opt-In Compiler, SARIF & Native AST (`deep: true`, `deep-analyzer.mjs`)**:
   - When `deep: true` is passed to `zprobe_surface` (or `--deep` on CLI), ingests Roslyn/ESLint `*.sarif` files and runs available local toolchain checks (`dotnet build`, `tsc --noEmit`, `ruff`, `go vet`, Python `ast.parse`, local TypeScript AST).

## Isolation & Capabilities

- **Zero external npm dependencies**: Uses built-in `node:sqlite` (WAL mode), `node:crypto`, and `node:readline`.
- **No global hooks**: Contains no `hooks.json`; never blocks or intercepts `PreToolUse` / `PostToolUse`.
- **Framework detection (`framework-detector.mjs`)**: Target-first ancestor walk supporting `xunit`, `nunit`, `mstest`, `dotnet-custom`, `vitest`, `jest`, `node-test`, `mocha`, `playwright`, `pytest`, `unittest`, `go-test`, `cargo-test`, `junit`, `node-assert`, and `z-vision`.
- **One-way optional integration**: Reads `z-token` symbol helpers and `z-brain` gotchas via guarded dynamic imports and degrades cleanly when absent.
- **Multi-Perspective Adversarial Reasoning (`perspectives.mjs`)**: Supports 4 lenses (`ATTACKER`, `CHAOS_CONCURRENCY`, `DOMAIN_AUDITOR`, `SKEPTIC`) via `perspectives: true` (`--perspectives` on CLI), structured `T0 -> T1 -> T2` `failure_chain` validation, `+0.15` cross-lens convergence priority boost on canonical risks, and zero-leakage `skeptic_dispatch_prompt` generation for isolated subagent falsification.

## Advisory User-Simulation & Cross-App Design DNA (`mode: "advisor"`)

Opt-in `mode: "advisor"` runs across the same 5 MCP tools while keeping default `mode: "risk"` 100% isolated:

- **Archetype & Context Inference (`advisor-engine.mjs`)**: Infers `context_profile` (`platform`, `audience`, `risk_profile`) and feature/UI archetypes (`HIGH_VOLUME_GRID`, `FILTER_TOOLBAR`, `MODAL_DIALOG_FLOW`, `DASHBOARD_METRICS`, `DESTRUCTIVE_ACTION`, `CLI_WORKFLOW`, etc.) across 8 advisory axes (including `UI_LAYOUT_DENSITY` and `UI_VISUAL_HIERARCHY`) and 5 personas (`OPERATOR_EFFICIENCY`, `FIRST_TIME_USER`, `RECOVERY_SAFETY`, `UI_VISUAL_CRAFT`, `ALT_PERSPECTIVE`).
- **Comment-Aware Multi-File UI Inspection & `z-craft` Bridge**: `extractUiStructuralSignals` strips HTML/block/line comments while preserving line numbers, shares CSS/component signals across split files, checks primary-vs-destructive button adjacency within a ±5-line window, accepts runtime `ui_snapshot` payloads, and optionally invokes `z-craft`'s `lintUiFiles` (`craft_lint`) via guarded dynamic import.
- **Backend & API signals (`extractBackendStructuralSignals`)**: beyond UI, advisor mode now returns anchored `backend_signals` for non-UI files: `WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY`, `LIST_ENDPOINT_WITHOUT_PAGINATION`, `ERROR_DETAIL_LEAK`, `JOB_WITHOUT_RETRY_OR_CANCEL`, `MIGRATION_WITHOUT_ROLLBACK`, plus archetypes `REST_API_ENDPOINT`, `BACKGROUND_JOB`, `DB_MIGRATION`. Batch-level capabilities (an idempotency helper in a sibling file) suppress a signal. `signalsToHypotheses()` turns any signal into a branch-ready proposal with a canonical `pattern_key` and a severity (a financial write risk outranks a cosmetic one).
- **Harness link (`zprobe_record` `verify`)**: an `ACCEPTED`/`ACCEPTED_MODIFIED` decision is also registered in the z-runtime harness (`harness-proposals.mjs`) as a deliverable: anchor file from `source_ref` plus an optional `verify` command. A chat that edits the anchor cannot stop (`PROPOSAL_UNVERIFIED`) until `verify` passes; the chat that accepted it is also held (`PROPOSAL_NOT_STARTED`) until it starts, which needs the host hook for the MCP call (`afterMCPExecution` in Cursor, `PostToolUse` in Claude); other chats only get a reminder. `DEFERRED` never blocks; `REJECTED_*` closes it. See `examples/order-form/README.md` for a walkthrough and `npm run eval:advisor` for the measurements.
- **Cross-App Design DNA (`design-dna.mjs`)**: Persists learned preferences (`PREFER`), anti-preferences (`AVOID`), and context narrowings in `~/.z-plugin/z-probe-design-dna.sqlite` (overrideable via `ZPROBE_DNA_PATH`). Features context-gated transfer decay (`DIRECT_TRANSFER` / `PRINCIPLE_TRANSFER` / `BLOCKED_BY_SCOPE`), trigram + synonym token-overlap anti-drift matching, chronological `repeat_reject_count`, polarity conflict narrowing, bounded Proposal Matrix (`<= 5` proposals, max `1` `[Alt Perspective]`), and 5 decision outcomes (`ACCEPTED`, `ACCEPTED_MODIFIED`, `DEFERRED`, `REJECTED_CONTEXT`, `REJECTED_BLOAT`).

## MCP Tools

1. `zprobe_surface` — Runs Layer 1 + Layer 2 (plus Layer 3 when `deep: true`, and role-based exploration briefs when `perspectives: true`), detects frameworks and coverage gaps, pairs co-located or call-path anchors, routes desktop UI files to `z-vision`/`render-winform.ps1`, and opens a SQLite session (automatically adding `.z-probe/` to `.git/info/exclude`). Pass `quick: true` for a single-call top-5 risk report with zero SQLite files created.
2. `zprobe_branch` — Saves risk hypotheses (`perspective`, `T0 -> T1 -> T2` `failure_chain`) to SQLite with trigram dedup, cross-lens convergence priority boost (`+0.15`), `source_ref` path/line checks, and severity floor protection (`severity >= 0.75`).
3. `zprobe_challenge` — Emits metadata-stripped review envelopes (hiding `_perspective` and priority scores while exposing `failure_chain` and code excerpts) plus `skeptic_dispatch_prompt` (`prepare`), and records Skeptic verdicts (`SUPPORTED`, `CONTESTED`, `FALSIFIED`) with `broken_link` notes (`verdict`).
4. `zprobe_testplan` — Compiles surviving risks (weaving `T0 -> T1 -> T2` triggers, fault states, and red signals) into prioritized test stub templates (`xunit`, `nunit`, `mstest`, `dotnet-custom`, `vitest`, `jest`, `node-test`, `mocha`, `playwright`, `pytest`, `unittest`, `go-test`, `cargo-test`, `junit`, `node-assert`, `z-vision`).
5. `zprobe_record` — Logs execution outcomes (`CAUGHT_BUG`, `PASSED`, `FALSE_POSITIVE`) to adjust per-category precision weights.

## Standalone CLI

```bash
node plugins/z-probe/scripts/cli.mjs --help
node plugins/z-probe/scripts/cli.mjs surface src/OrderService.cs --quick
node plugins/z-probe/scripts/cli.mjs surface src/OrderService.cs --deep --perspectives
node plugins/z-probe/scripts/cli.mjs surface src/OrdersTable.tsx --mode advisor --prompt "Optimize grid UX/UI"
node plugins/z-probe/scripts/cli.mjs status
node plugins/z-probe/scripts/cli.mjs dna list --polarity PREFER
node plugins/z-probe/scripts/cli.mjs dna add inline_filter_toolbar --prefer --archetype FILTER_TOOLBAR --platform desktop_erp
node plugins/z-probe/scripts/cli.mjs dna forget inline_filter_toolbar
node plugins/z-probe/scripts/cli.mjs testplan <session_id> --format markdown
```

## Limitations

- Default mode (`deep: false`) relies on regex/structural heuristics plus `z-token`'s symbol extractor; complex dynamic dispatch or reflection can be missed.
- Layer 3 (`deep: true`) only runs tools already installed in the target workspace/PATH (e.g., `dotnet`, `tsc`, `ruff`, `python`, `go`).
- Blind envelopes strip metadata fields; if the same LLM grades its own proposals in the same context, self-grading bias remains unless delegated to an isolated subagent.
