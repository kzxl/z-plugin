# Z-Probe — Heuristic Risk-Surface Scanner & Test-Matrix Planner

`z-probe` is a zero-dependency Node.js 22+ plugin for `z-plugin` that scans source files or unified diffs using **regex and structural heuristics**, stores candidate risk hypotheses in a local SQLite graph, and generates template test stubs prioritized by severity.

## What It Actually Does (and Does Not Do)

- **Static scanner (`surface-scanner.mjs`)**: Runs line-by-line regex matching across 7 risk categories plus 4 structural heuristic detectors (`MISSING_FINALLY_GUARD`, `TOCTOU_CHECK_THEN_ACT`, `EMPTY_CATCH_SWALLOW`, `DELETED_GUARD_REGRESSION`) and filename/regex test-coverage checks. It is **not** a full AST compiler, symbolic execution engine, or formal verifier.
- **Framework detection (`framework-detector.mjs`)**: Inspects target file extensions, walks ancestor directories for project/test configs, and recognizes standard runners (`xunit`, `nunit`, `mstest`, `vitest`, `jest`, `node-test`, `mocha`, `playwright`, `pytest`, `unittest`, `go-test`, `cargo-test`, `junit`), custom C# test-runner consoles (`dotnet-custom`), and WinForms/WPF UI (`z-vision`).
- **Risk graph (`store.mjs` & `epistemic.mjs`)**: Persists hypotheses in `<workspace>/.z-probe/probe.sqlite` (overridable via `ZPROBE_DB_PATH` / `ZPROBE_DATA_DIR`), blocks LLM inputs from claiming `epistemic_class: "FACT"`, deduplicates overlapping entries via character 3-gram cosine similarity, and keeps high-severity entries (`severity >= 0.75`) unless marked `FALSIFIED`.
- **Self-review helpers (`probe-engine.mjs` & `test-compiler.mjs`)**: Strips priority/producer metadata when emitting review envelopes (including a local code excerpt), attaches target method signatures when found on disk, and emits skeleton test stubs.

## Isolation Guarantees

- **Zero external dependencies**: Uses built-in `node:sqlite` (WAL mode), `node:crypto`, and `node:readline`.
- **No global hooks**: Contains no `hooks.json`; never blocks or intercepts `PreToolUse` / `PostToolUse`.
- **One-way optional integration**: Reads `z-brain` gotchas when available via guarded dynamic import and degrades cleanly when absent.

## MCP Tools

1. `zprobe_surface` — Scans target files or git diffs with regex/heuristic rules across 7 risk categories, detects test frameworks and coverage gaps, pairs co-located anchors, and opens a session.
2. `zprobe_branch` — Saves risk hypotheses to SQLite with trigram dedup, `source_ref` path/line checks, and severity floor protection (`severity >= 0.75`).
3. `zprobe_challenge` — Emits metadata-stripped review envelopes with code excerpts (`prepare`) and records Skeptic verdicts (`SUPPORTED`, `CONTESTED`, `FALSIFIED`) (`verdict`).
4. `zprobe_testplan` — Compiles surviving risks into prioritized test stub templates (`xunit`, `nunit`, `mstest`, `dotnet-custom`, `vitest`, `jest`, `node-test`, `mocha`, `playwright`, `pytest`, `unittest`, `go-test`, `cargo-test`, `junit`, `node-assert`, `z-vision`).
5. `zprobe_record` — Logs execution outcomes (`CAUGHT_BUG`, `PASSED`, `FALSE_POSITIVE`) to adjust per-category precision weights.

## Standalone CLI

```bash
node plugins/z-probe/scripts/cli.mjs surface src/OrderService.cs
node plugins/z-probe/scripts/cli.mjs status
node plugins/z-probe/scripts/cli.mjs testplan <session_id> --format markdown
```

## Limitations

- Regex/line heuristics can miss multi-statement dataflows and still produce false positives on unusual control flow.
- Blind envelopes only strip metadata fields; if the same LLM grades its own proposals in the same context, self-grading bias remains unless delegated to a separate subagent.
- Test skeletons are TODO templates that require the author/agent to fill in concrete assertions and fixtures.
