# Z-Probe — 3-Layer Hybrid Risk-Surface Scanner & Test-Matrix Planner

`z-probe` is a zero-dependency Node.js 22+ plugin for `z-plugin` combining fast heuristic scanning, cross-file call-graph taint/guard checks, real coverage & git churn evidence, and opt-in native compiler/AST diagnostics.

## 3-Layer Hybrid Architecture

1. **Layer 1 — Structural Heuristics & Cross-File Call Graph (`surface-scanner.mjs` + `graph-analyzer.mjs`)**:
   - Line-level 7-axis risk matching + 4 structural detectors (`MISSING_FINALLY_GUARD`, `TOCTOU_CHECK_THEN_ACT`, `EMPTY_CATCH_SWALLOW`, `DELETED_GUARD_REGRESSION`) + diff-aware enclosing-function recovery.
   - Reuses `z-token`'s `symbol-cache.mjs` (in memory when uncached, zero disk pollution) for inter-procedural taint tracing (`TAINT_DATAFLOW_SINK`), caller-side atomic guard suppression (`suppressed_by_caller_guard`), compact blast radius (`graph_context`), and `call-path:` compound pairs.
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

## MCP Tools

1. `zprobe_surface` — Runs Layer 1 + Layer 2 (plus Layer 3 when `deep: true`, and role-based exploration briefs when `perspectives: true`), detects frameworks and coverage gaps, pairs co-located or call-path anchors, and opens a SQLite session.
2. `zprobe_branch` — Saves risk hypotheses (`perspective`, `T0 -> T1 -> T2` `failure_chain`) to SQLite with trigram dedup, cross-lens convergence priority boost (`+0.15`), `source_ref` path/line checks, and severity floor protection (`severity >= 0.75`).
3. `zprobe_challenge` — Emits metadata-stripped review envelopes (hiding `_perspective` and priority scores while exposing `failure_chain` and code excerpts) plus `skeptic_dispatch_prompt` (`prepare`), and records Skeptic verdicts (`SUPPORTED`, `CONTESTED`, `FALSIFIED`) with `broken_link` notes (`verdict`).
4. `zprobe_testplan` — Compiles surviving risks (weaving `T0 -> T1 -> T2` triggers, fault states, and red signals) into prioritized test stub templates (`xunit`, `nunit`, `mstest`, `dotnet-custom`, `vitest`, `jest`, `node-test`, `mocha`, `playwright`, `pytest`, `unittest`, `go-test`, `cargo-test`, `junit`, `node-assert`, `z-vision`).
5. `zprobe_record` — Logs execution outcomes (`CAUGHT_BUG`, `PASSED`, `FALSE_POSITIVE`) to adjust per-category precision weights.

## Standalone CLI

```bash
node plugins/z-probe/scripts/cli.mjs surface src/OrderService.cs --deep --perspectives
node plugins/z-probe/scripts/cli.mjs status
node plugins/z-probe/scripts/cli.mjs testplan <session_id> --format markdown
```

## Limitations

- Default mode (`deep: false`) relies on regex/structural heuristics plus `z-token`'s symbol extractor; complex dynamic dispatch or reflection can be missed.
- Layer 3 (`deep: true`) only runs tools already installed in the target workspace/PATH (e.g., `dotnet`, `tsc`, `ruff`, `python`, `go`).
- Blind envelopes strip metadata fields; if the same LLM grades its own proposals in the same context, self-grading bias remains unless delegated to an isolated subagent.
