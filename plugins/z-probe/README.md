# Z-Probe — Adversarial Risk Exploration & Falsification-First Test Matrix

`z-probe` is an isolated, zero-dependency Node.js 22+ plugin for `z-plugin` that discovers non-obvious failure modes, synthesizes compound interaction risks, filters proposals through blind adversarial review, and compiles falsification-first test specifications.

## Isolation Guarantees

- **Zero external dependencies**: Uses built-in `node:sqlite` (WAL mode), `node:crypto`, and `node:readline`.
- **No global hooks**: Contains no `hooks.json`; never blocks or intercepts `PreToolUse` / `PostToolUse`.
- **Workspace-scoped state**: Stores graph state in `<workspace>/.z-probe/probe.sqlite` (overridable via `ZPROBE_DB_PATH` / `ZPROBE_DATA_DIR`), never mutating `~/.z-plugin/brain.sqlite`.
- **One-way optional integration**: Reads `z-brain` gotchas when available via guarded dynamic import and degrades cleanly when absent.

## MCP Tools

1. `zprobe_surface` — Scans target files or git diffs across 7 Zwicky risk axes, detects test framework & coverage gaps, synthesizes compound failure pairs (`CONJUNCTION_OF`), and opens a probe session.
2. `zprobe_branch` — Persists risk hypotheses into a SQLite PDAG with 6-class epistemic enforcement, character-trigram cosine deduplication, and Catastrophic Severity Floor protection (`severity >= 0.75`).
3. `zprobe_challenge` — Produces stripped blind review envelopes (`prepare`) and records Skeptic verdicts (`SUPPORTED`, `CONTESTED`, `FALSIFIED`) plus `CONTRADICTS` edges (`verdict`).
4. `zprobe_testplan` — Compiles surviving risks into prioritized falsification-first test specs and framework skeletons (`xunit`, `nunit`, `mstest`, `vitest`, `jest`, `node-test`, `mocha`, `playwright`, `pytest`, `unittest`, `go-test`, `cargo-test`, `junit`, `node-assert`, `z-vision`).
5. `zprobe_record` — Records execution outcomes (`CAUGHT_BUG`, `PASSED`, `FALSE_POSITIVE`) for per-axis bug-yield calibration.

## Standalone CLI

```bash
node plugins/z-probe/scripts/cli.mjs surface src/OrderService.cs
node plugins/z-probe/scripts/cli.mjs status
node plugins/z-probe/scripts/cli.mjs testplan <session_id> --format markdown
```
