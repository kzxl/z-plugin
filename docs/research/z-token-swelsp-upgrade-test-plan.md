# z-token SWElsp Upgrade and Testing Plan

## 1. Scope and constraints

This implementation plan adapts SWElsp (arXiv:2612.29124, ICLR 2027) symbol-aware retrieval, reference grouping, and failure-context ideas to `z-token`. It preserves the `z-plugin` zero-daemon and zero-native-dependency principles: use Node.js, the existing heuristic parser and prefix-sharded cache; add no resident service, native parser, mandatory language server, or required package. New enrichment flags default to `false`. Existing MCP names, required arguments, default response text, hook decisions, process status, and raw output remain unchanged when flags are absent.

The roadmap's Non-Goals prohibit rewriting third-party output after it returns to the host. Hooks may add a separate host-supported `additionalContext`, but must never replace, suppress, reformat, or replay raw stdout/stderr. Enrichment is advisory and cannot change command status or harness decisions.

## 2. Architecture and exact change map

### Shared configuration and schema

Add optional config keys, all defaulting off: `search.enrichSymbols`, `search.groupBySymbol`, `failureContext.enabled`, `failureContext.includeSnippets`, and `hooks.postToolSymbolContext`. Suggested bounded defaults: `maxSnippets: 3`, `maxLinesPerSnippet: 12`, `maxTotalBytes: 4096`, `maxLocations: 8`, `maxContextBytes: 2048`, `maxLatencyMs: 10`. Clamp numeric values to documented safe maxima; malformed values fall back to defaults. Per-call `false` overrides global `true`. Extend only the optional fields of the MCP `search` schema; retain all existing required fields and tool names.

Use workspace-relative `/` paths and 1-based lines in serialized addresses. Normalize Windows drive paths and POSIX paths without splitting a drive-letter colon as a line separator. Keep cache records readable by existing code; no schema migration is needed for computed context.

### Pillar 1 — Enriched `search()` and caller-tree grouping

**Files:** `plugins/z-token/scripts/lib/scan.mjs`, `plugins/z-token/scripts/lib/symbol-cache.mjs`, `plugins/z-token/scripts/mcp-server.mjs`.

- Keep exported `search(opts)` and its current default behavior. Add optional `enrichSymbols` and `groupBySymbol` booleans. With both absent/false, preserve flat output and current `stats.matches` meaning.
- Add an internal file-level resolver that finds the innermost lexical declaration enclosing a match line. Reuse fresh `lookupSymbol`/bucket data or call `extractFileSymbols()` once per matched code file on cache miss, then store via existing cache APIs. Never parse once per match or scan the whole workspace for each hit. Respect current binary, encoding and size handling.
- Add optional match records `{ file, line, text, symbol, address }`, with `address: "relative/path.ext:line::EnclosingSymbol"`; `symbol` is null for unresolved lines. Do not change existing text unless enrichment is opted in.
- `groupBySymbol: true` emits a deterministic reference tree grouped by file and enclosing symbol, with unresolved matches retained. Leaves preserve line and match text; groups include reference counts. These are lexical text references, not semantic call-graph edges.
- MCP schema adds optional booleans only; `mcp-server.mjs` forwards arguments and config defaults without changing dispatch behavior.

### Pillar 2 — Failure and traceback auto-context

**Files:** `plugins/z-token/scripts/lib/test-runner.mjs`, `plugins/z-token/scripts/lib/run.mjs`, `plugins/z-token/scripts/lib/build.mjs`, with symbol resolution shared through `scan.mjs` / `symbol-cache.mjs`.

- Export a pure `parseSourceLocations(output, { workspaceRoot })` returning deduplicated `{ file, line, column?, framework, role }`. Strip ANSI escapes first. Parse common .NET stack/compiler forms, pytest tracebacks and `file.py:line`, node:test/Vitest/Jest URL and path frames, Go `file.go:line:column`, and Cargo/Rust `--> file.rs:line:column` and panic locations. Ignore out-of-workspace dependency/build paths under existing path policy.
- Export `enrichFailureContext(output, opts)` to resolve locations to enclosing symbols and return bounded addresses. Include source snippets only with `includeSnippets: true`. Preserve `compactTestLog()` counts, summaries and existing result fields.
- Deduplicate before ranking; prefer failing test/error frames over repeated framework internals. Enforce `maxSnippets`, `maxLinesPerSnippet`, then aggregate UTF-8 `maxTotalBytes`; omit a record that would exceed remaining budget. Missing/unreadable/non-code/binary/oversized files degrade to unresolved/address-only data without throwing. Never truncate original command output.
- `runAction()` and `runBuild()` attach context as a separate optional result/text section only when enabled and failure is detected. Do not add failure context on success; do not change exit status or compact log output. Explicit `failureContext.enabled: false` opts out.

### Pillar 3 — Cross-IDE PostToolUse enrichment bridge

**Files:** `plugins/z-token/scripts/unified-hook.mjs`, `plugins/z-token/scripts/cursor-hook.mjs`.

- Add an isolated Bash PostToolUse path gated by `hooks.postToolSymbolContext`. Inspect only fields already in the event (tool name, command, result/output); never spawn or rerun a shell.
- Handle `grep`/`rg` output with parseable `file:line` locations and recognized failing test/build commands with source locations. Skip successes, non-Bash tools, no-location output, non-source paths, and more than `maxLocations` candidates.
- Resolve cache-first, then bounded file parse. Emit compact `additionalContext` mappings such as `src/x.cs:42 -> OrderService.SaveAsync`. Do not repeat matched source lines. Enforce a hard 2,048-byte UTF-8 cap and incremental p95 <= 10 ms; if exceeded, skip the whole enrichment. Preserve all original event fields, output and decisions. Do not emit context as rewritten tool output.
- Keep operation synchronous and ephemeral. No daemon or background indexer.

### Pillar 4 — Optional on-demand LSP precision hook (deferred)

Do not add LSP in the first implementation. The heuristic parser is sufficient for unambiguous lexical containment and approximate line context. Reconsider a separate opt-in, lazy adapter only if a curated corpus shows >2% wrong-symbol attribution, especially for overloaded C#/Java/Go methods or nested/generic declarations the current parser cannot disambiguate. It must have a timeout and response cap, start only on demand, fall back to heuristics, add no required native dependency, and never leave a resident process.

## 3. Unit, contract, and edge-case test matrix

Use deterministic temporary workspaces and assert compatibility with flags absent as well as opt-in behavior.

| Suite | New cases |
|---|---|
| `test/token-test.mjs` | Default flat output unchanged; enriched address for correct innermost declaration; deterministic grouping and unresolved group; one symbol extraction per file for multiple hits; cache hit/miss parity; `.md`/`.json` matches remain hits but have no symbol; missing file degrades without throw; Windows and POSIX path normalization; nested classes/methods; lambda attributed to nearest named method; multiline C# and TS signatures resolve at declaration/body lines. |
| `test/run-test.mjs` | .NET, pytest, node:test, Vitest/Jest, Go and Cargo locations; ANSI frames; repeated-frame dedupe; drive-letter and POSIX paths; line/column variants; failing test ranked before framework frames; missing/outside-workspace paths; snippet count/line/aggregate-byte caps; zero snippets, `includeSnippets: false` and global opt-out; success adds no failure context; existing pass/fail counts and compact logs unchanged. |
| `test/hooks-contract-test.mjs` | Existing manifests/timeouts pass; flags default off; supported host payload accepts additive `additionalContext`; grep/rg and failing test mapping; no locations, successful test, non-Bash tool, disabled flag, over-location/byte cap, or budget exhaustion skips enrichment; raw stdout/stderr and exit status are unchanged. |
| `test/large-repo-cache-test.mjs` | Repeated enriched search reuses cache and is deterministic; warm symbol lookup p95 <1 ms (excluding process spawn); mtime mutation invalidates and recomputes enclosing symbol and shifted line; renamed method reflected on next lookup; deleted file removes stale attribution; 500-file fixture remains bounded without per-match workspace scan. |

Include explicit minified, binary and oversized file cases (skip under existing safeguards, no snippet budget use), ANSI stripping without line shifts, repeated stack-frame deduplication, graceful missing-file handling, and non-code text matches. Lambda attribution must not invent unstable lambda names. Keep fixtures synthetic and small.

## 4. Ablation and efficiency benchmarks

Mirror SWElsp Table 3 with the following modes in `bench/measure.mjs`, `bench/hook-bench.mjs`, and `bench/eval-harness.mjs`:

| Mode | Navigation/search | Failure context | Hook bridge |
|---|---|---|---|
| Vanilla | Raw/full-file baseline | Off | Off |
| z-token Nav-only | Existing outline/readSymbol | Off | Off |
| +SearchEnrich | Nav-only plus enriched/grouped search | Off | Search only |
| +FailureEnrich | Nav-only | Bounded addresses/snippets | Failure only |
| Full | Nav plus enriched/grouped search | Bounded | Search and failure |

- `measure.mjs`: identical fixture/query set per mode. Report total estimated tokens, cache-miss/newly ingested tokens, repeated-context tokens, cache hit/miss counts and simulated retrieval rounds. Define cache miss as source bytes newly read/parsed in that invocation; report repeat context separately. Keep token estimator and fixture fixed across modes.
- `hook-bench.mjs`: report paired baseline and incremental enrichment p50/p95, warm and cold, with sample count. Separate process-spawn latency from enrichment latency; do not claim spawn-inclusive time is hook-only time.
- `eval-harness.mjs`: replay existing 12 defect/clean scenarios across modes using real hooks and deterministic fixtures. Report `catchRate`, `falseBlockRate`, p95 hook latency and average added tokens. Preserve existing off/warn/enforce checks and add per-mode results. Advisory enrichment cannot lower harness detection or create a false block.
- Record Node version, platform, fixture seed/revision, flags, sample count and cache state. Synthetic token estimates are not model billing measurements.

## 5. Rollout, feature flags, acceptance gates, rollback

### Rollout stages

1. Dark launch: all flags false; run tests/benchmarks; emit no hook context.
2. Opt-in local evaluation: enable search/failure enrichment per config or call; hook bridge remains off.
3. Hook canary: explicitly enable bridge in a limited opt-in workspace set; snippets remain off by default.
4. Consider defaults only after all gates pass on two consecutive runs and compatibility review is clean. Default changes require a separate reviewed change.

### Numeric go/no-go thresholds

| Gate | Go | No-go / action |
|---|---|---|
| `npm run verify` | Exit 0; all old/new checks pass; harness catchRate >= 0.85 and falseBlockRate = 0. | Any failure, catchRate <0.85 or falseBlockRate >0: block rollout. |
| `bench/hook-bench.mjs` | Incremental p95 <=10 ms warm and cold; no context >2,048 bytes; no raw-output/status mutation. | Any breach: disable `hooks.postToolSymbolContext`. |
| `bench/measure.mjs` | Full total estimated tokens <=5% above Nav-only on repeated-context fixtures; cache-miss tokens <=10% above Nav-only; simulated rounds reduced >=20% vs Vanilla for symbol/failure tasks. | Breach on two consecutive same-machine runs: keep enrichment opt-in and investigate. |
| `bench/eval-harness.mjs` | Each mode catchRate >=0.85; falseBlockRate =0; Full catchRate >= Nav-only; Full incremental p95 <=10 ms; added context <=512 estimated tokens per failing scenario. | Any false block, catch floor/regression, latency or token cap breach: disable affected pillar. |
| Parser/cache accuracy | >=98% correct enclosing-symbol attribution on curated supported cases; 100% Windows/POSIX path-line normalization; mtime mutation visible on first subsequent lookup. | Below threshold, stale result or exception on missing/binary/oversized file: disable symbol enrichment. |

`npm run verify` is the regression gate after implementation; it is not run for this documentation-only task.

### Rollback

Disable the failing pillar independently with `hooks.postToolSymbolContext`, `failureContext.enabled`, `search.enrichSymbols` or `search.groupBySymbol`; navigation and flat search remain available. Roll back the feature if default callers change output, raw third-party output is rewritten, command status/decision changes, false blocks become nonzero, p95 exceeds budget, or stale symbols survive invalidation. Keep cache format backward-compatible; disabling enrichment must not require destructive cache clearing. Record mode, platform, warm/cold state, sample count and failed metric. Re-enable only after the affected gate passes twice and its contract tests pass.

## 6. Implementation order

1. Define location/address and result contracts; implement pure location parsing and unit fixtures.
2. Add file-level search attribution and opt-in grouping; verify stable defaults and cache invalidation.
3. Add bounded failure context without changing summaries/status.
4. Add separately gated hook bridge and host contract tests; measure incremental latency.
5. Add five-mode benchmark reporting; run `npm run verify` and each benchmark gate before proposing any default change.
