# Changelog

## 1.25.0 (2026-12-28)

- **z-token SWElsp symbol enrichment, failure context & hook bridge (opt-in, default off)** (#32): added `search.enrichSymbols` and `search.groupBySymbol` (compact `## References` tree, null-prototype safe for `constructor`/`toString`, workspace-scoped symbol cache), `failureContext` (`parseSourceLocations` supporting `.NET`, `tsc`, `pytest`, `node`/`file://`, `Go`, `Rust`, paths with spaces, bounded 2 KB line scan with deadline check, and `.sln`/`.git` solution-root resolution for sibling project build errors), and `hooks.postToolSymbolContext` reading `output`, `stdout`, and `stderr`.
- **z-brain RRF hybrid retrieval fusion** (#32): replaced strict semantic fallback with dual bounded FTS5 BM25 + bilingual concept/char-trigram TF-IDF candidate lists fused via RRF (`k=60`, `RRF_SCALE=600`), excluding loose `LIKE` fallback rows from `lexicalRank`, and added the `weakParaphrase` eval slice to `bench/retrieval-eval.mjs`.
- **z-crew smart cooldown tiering & dimension-stats routing** (#32): tightened `BILLING_RE`, `QUOTA_RE`, and `AUTH_RE` so bare `402`/`401`/`403`/`credentials` do not trigger false cooldowns; split long-window usage limits (`5-hour`, `usage limit`, `quota exceeded`, `limit reached`) into a dedicated cooldown with parsed reset delay (default `1800s`); unified `(role, ext)` dimension-stats ranking into shared helpers across `selectCandidate`, `resolveCandidateForQueued`, and `findNextFallbackMember` with neutral score `50` and pre-verify failure accounting in `verifyRate`.
- **z-gate new-symbol churn guard** (#32): added `DUPLICATE_HELPER_SYMBOL` (excluding opposite-prefix/antonym and singular/plural pairs) and `ORPHAN_NEW_SYMBOL` (excluding non-source files such as `.md` and attribute/decorator/`[RelayCommand]` methods), using read-only helper discovery (`writeCache: false`) so reviews never write `.zero-gate/`.
- **z-crew job timeout** (#30): a job dispatched or resumed without `timeoutSec` may now run for 900 s instead of 600 s. The dispatch tools state this default, so that callers stop passing shorter limits that end workers mid-task. The idle watchdog (180 s without output) is unchanged.
- **z-vision reports lost virtual clicks** (#25): virtual clicks return `delivery` (`posted`, `bm_click`, or `unverified` with a `warning`) instead of plain success when another window covers the target. Covered WinForms buttons are clicked through `BM_CLICK`. Nothing is sent to a window that a modal dialog disables (`target_blocked`), and `mode: "auto"` does not repeat such a click with real input. C# host only; the Rust host reports `unverified`.

## 1.24.0 (2026-12-28)

- **Portable `z-skill` plugin & orthogonal multi-skill selector** (#27, #28):
  - Added **86 skills** across 14 universal domains (`dotnet`, `web`, `rust`, `database`, `devops`, `testing`, `go`, `mobile`, `python`, `embedded-media`, `security`, `ai`, `game`, `architecture`): **64 universal curated playbooks** (`scope: universal`) + **22 auto-discovered sibling plugin skills** + repo-local `.z-skills/` overrides (`config.json` `disable`/`pin`).
  - Added **orthogonal multi-skill composition** (`stack` + `concern` + `workflow` facets, default `maxSkills = 3`, `maxTokens = 550`): iterative `marginal(c, S)` scoring, `composes_with` synergy bonus, symmetric `conflicts_with` / same-facet `overlaps_with` suppression, Unicode NFC/NFD Vietnamese accent folding, EN+VI negation guard, short ambiguous token gating, bullet deduplication, and slim-card fallback under tight token budgets (`p50 = 5.96ms`, `p95 = 8.78ms`, `p99 = 9.93ms` on 30-prompt golden benchmark).
  - Added **3-layer Portability Lint** (Group A hard leaks, Group B internal ecosystem/project coupling, Group C episodic markers, plus domain-identifier heuristic) and **7 MCP tools** (`zskill_select`, `zskill_list`, `zskill_view`, `zskill_validate`, `zskill_record_outcome`, `zskill_stats`, `zskill_distill`).
  - Added **asymmetric Skill Yield feedback** (`1/sqrt(k)` pass, `1/k` fail, infra-error skip, toxic pair detection, backward-compatible SQLite migration) and **sanitized Distiller** targeting repo-local `.z-skills/` (`dry_run: true` by default).
  - Wired `z-skill` into `z-crew` (with mock-driver isolation to prevent test pollution), `z-runtime`, `marketplace.json`, `.claude-plugin/marketplace.json`, `install.ps1`, `install.sh`, `tools/agent-bridge.mjs` (`quality`/`crew`/`full` presets), `bin/z-plugin.mjs` (`z-plugin skill ...`), `plugins/z-skill/README.md`, `README.md`, and `README.vi.md`.
- **z-crew closes work merged outside Z-Crew** (#24): when a finished job's branch, base branch, or worktree link is gone, `zcrew_get_diff` and `/api/jobs/:id/diff` report `branchIssue` (`landed` or `lost`). `zcrew_finalize_job` accepts `action: "mark_merged"` for landed work: it updates the job only and is refused without evidence in history. A failed `merge` on such a job now explains the cause instead of returning a raw git error. The office lists these jobs under "Branch no longer available".
- **z-crew refuses requests from web pages** (#23): the daemon now rejects any request whose `Host` is not loopback or whose `Origin` is not its own page (`403`), and any body not sent as `application/json` (`415`). Previously a page open in the browser could dispatch jobs, add members, or trust repo commands. CLI and MCP clients are unaffected.
- **Test verdicts on Claude Code** (#23): hooks read `tool_response`; a red run hidden by a pipe (`npm test | tail`) is no longer recorded as passed. Without an exit code or a runner summary the result is inconclusive. `harvest-advisor` shares the same verdict.
- **z-brain observer scope and retention** (#23): the home directory and folders above it are no longer watched. Retention now runs even when the hook spool is empty, in bounded passes, and drops events of non-project folders before the oldest project events (cap: 100,000 rows).
- **z-token, z-probe, z-gate, and z-mind skip other checkouts** (#26): linked git worktrees inside the project (for example `.claude/worktrees/`) are no longer scanned. Their files duplicated z-token search and symbol results, could make its `build` tool pick a solution from another branch, inflated the z-probe payload with tests from other branches, and could make `zgate_find_helpers` suggest helpers this checkout does not have. The z-mind doctors no longer report their code. Submodules, and scans started inside a worktree, are unaffected.
- **`measure:vector`** (#23): counts live `knowledge_atoms` and exits `1` when the corpus cannot be read, instead of reporting 0 atoms.

## 1.23.0 (2026-12-25)

- **Account-bound members via aip** (#20, #21): new `aip-cli` driver runs a member on one [aip](https://github.com/kzxl/ai-profiles) profile with `aip exec <tool> <profile> --stream --cwd <worktree> --sandbox read-only|workspace-write`.
  - Dispatched by `memberId` only: never chosen by role, never a `fallbackTo` target, never fails over (`allowFallback` has no effect). `permissionMode: "full"` is refused.
  - aip's cooldown is the source of truth: a profile at its usage limit fails the job with `errorKind: rate_limit` and aip's reason; z-crew keeps no cooldown for these members. Resume continues the same aip task session.
  - Grok `thinking` deltas are no longer written to the job event log.
  - `test/aip-driver-test.mjs` covers argument building, stream parsing, refusal mapping and the no-failover rules.
- **Daemon takeover across IDEs** (#20, #21): when the IDE that owns the daemon on port `4789` closes, attached MCP servers no longer fail every call. A refused or reset connection starts an embedded daemon (serialized; the loser of a port race attaches to the winner) and retries once; the SSE push bridge reconnects the same way.
- **Version mismatch surfaced**: a daemon from another z-crew version or data directory is reported in tool results as a `WARNING:` line, not only on stderr. The daemon and MCP server now report `1.23.0`.

## 1.22.0 (2026-12-24)

- **Z-Crew Office web UI** (#12, #13): `/` now serves an isometric office (`plugins/z-crew/public/next`); the previous dashboard moves to `/classic`.
  - Live floor: desks per agent, lounge for off-duty/cooldown agents, role rooms for crews over 8, zoom/pan with mini-map, day/dusk/night lighting, courier/merge/shred effects, merge-safety straps from verify + mergeability, and a meeting table for team missions.
  - Ops: stop/cancel missions, send back with feedback (`/resume`), team decision cards for `preflight_challenge`, `review_dispute` and `repair_thrashing` (`/decide`).
  - Queue: merge-queue conveyor belt with retry/remove and a `Merge via queue` action; inbox tray with unread badge and ack.
  - Crew: in-panel recruit/edit/remove, wake from cooldown, roll call (`/api/roster/health`).
  - Extras: employee of the month, level-up confetti, weather from the recent failure rate, weekly report PNG, `Ctrl+K` palette and `J`/`K`/`M`/`D`/`Esc`/`?` shortcuts, opt-in sounds and desktop alerts, favicon badge.
  - `z-crew-test.mjs` pins the office page, its API wiring, and `buildScene` output (83 assertions).

## 1.21.1 (2026-12-24)

- **Standardized GitHub Source Management Rules** (#8, #9):
  - Added disclosed SSOT reference `plugins/z-gate/skills/z-gate/references/github-workflow.md` defining scope/stop conditions, a 6-stage decision table (Issue -> Branch -> Docs sync -> PR -> Merge -> Tag/Release), an ordered checklist, and a `R_PROOF` reporting contract.
  - Added a compact always-on pointer in `plugins/z-gate/rules/AGENTS.md` (total 7-plugin `rules/AGENTS.md` budget: `7,318 / 7,500 B`).
  - Enriched `R_GIT` and `R_VER` in `plugins/z-mind/scripts/lib/rules.mjs` in place (`github`, `pr`, `issue`, `changelog`, `docs`, `github-release` tags; exact 54 core rules preserved).
  - Aligned `z-gate`, `pre-release-checklist` (added gate #6: Docs, Manifests & GitHub Release), `feature-implementation`, and `hotfix` skills to reference the single SSOT.
  - Pinned the disclosed reference pointer and `github` tag lookup in `test/standardize-test.mjs` and `test/mind-test.mjs`.

## 1.21.0 (2026-12-24)

- **Z-Crew Proactive Cross-IDE Delivery**: Replaced passive `zcrew_wait` polling loops with a 4-pillar host-agnostic delivery architecture:
  - **Auto-merge policy (`onComplete: "enqueue_merge"`)**: Verified worktree and team-ready jobs automatically enqueue into the Refinery serial merge queue (`mergeStrategy: "merge" | "squash"`), eliminating redundant boss wakeups.
  - **Durable Completion Inbox (`crew_inbox` + `inbox-hint.json`)**: Persists `job_completed`, `job_failed`, `awaiting_decision`, `wave_settled`, `merge_completed`, `merge_conflict`, `merge_failed`, and `auto_merge_failed` transitions in SQLite with deduplication, atomic `<dataDir>/inbox-hint.json` mirroring (`<2ms` idle reads), `GET /api/inbox`, `POST /api/inbox/ack`, GC pruning for acked entries, and the 19th MCP tool `zcrew_inbox`.
  - **Shared MCP Stdio Push Transport (`packages/z-runtime/src/mcp-stdio.mjs`)**: Added `sendNotification`, client-aware `experimental` capability negotiation, `resources/subscribe` / `resources/unsubscribe`, and `ctx.sendProgress` (`notifications/progress`) synced across all plugins.
  - **Adaptive Multi-Channel Delivery (`mcp-server.mjs` + `cli.mjs watch` + `crew-hook.mjs`)**: Session-scoped lazy SSE push bridge with opt-in Claude Code Channel (`notifications/claude/channel`, `ZCREW_CHANNEL=1` or Claude client), MCP resources (`zcrew://inbox`, `zcrew://jobs/{id}`, `zcrew://waves/{id}`), `_pendingInbox` piggyback (object responses) and banner block (array responses), progress-enabled `zcrew_wait` with `earlyExitOn`, SSE-backed `cli.mjs watch` for Antigravity Reactive Wakeup, and zero-overhead cross-IDE hooks (`SessionStart`, `PostToolUse`, `Stop`) for Antigravity, Claude Code, ZCode, and Cursor.
  - **Ordering & Session Isolation Fixes**: Persisted inbox transitions and synced `inbox-hint.json` before emitting `job_updated`, and prioritized explicit `ZCREW_SESSION_KEY` over ambient host session env vars so concurrent IDE windows sharing port `4789` never leak notifications across sessions.

## 1.20.0 (2026-12-22)

- **Z-Crew HQ for Windows**: Launch the English Mission Control dashboard with `npm run hq:windows`. The dashboard prioritizes decisions, blockers, and merge approvals, shows mission progress, and puts the Details and Agents panels side by side with the workflow.
- **Review follow-ups**: Track who reported a finding, who is assigned, and which evidence supports the outcome. Review responses must address each finding exactly once, and follow-ups are marked verified after verification and an independent review pass.
- **Windows worker recovery**: If Windows denies `taskkill`, Z-Crew can stop the worker through its existing process handle so an eligible fallback agent can continue the job.
- **Z-Crew orchestration & team workflow**: durable scheduler with path-lease serialization and tier-0 watchdog, execution contract & merge preflight, Refinery serial merge queue (`zcrew_merge_queue`), deliberative team workflow v2 (`zcrew_team_decide`), flat batch `dispatchWave` with upfront `allowedFiles` overlap guard (`zcrew_dispatch_wave`), opt-in `enrichBrief`, deterministic pre-review gates (`z-gate`, `z-craft`) + advisory `z-probe` risk anchor bridge, and anti-thrashing repair guard with normalized failure digests.
- **Safety, runtime & tooling hardening**: `z-gate` irreversible destructive git command guard across PowerShell/Bash hooks; `z-token` `run.mjs` dotnet test fix and expanded `compactTestLog` runners; `z-craft` explicit `repoPath`/upward git root/`baseRef` diff support; `z-runtime` StopGate false shell evidence fix and path-scoped acceptance.

- **Claude Code native plugin support**: `npm run build:manifests` now emits `.claude-plugin/marketplace.json` and per-plugin `.claude-plugin/plugin.json`, `.mcp.json` (`${CLAUDE_PLUGIN_ROOT}`), and Claude-format `hooks/hooks.json` (`type: "command"`, timeouts in seconds) converted from the ZCode process hooks. ZCode hooks moved to `hooks/zcode-hooks.json` (declared in `.zcode-plugin/plugin.json`), `z-mind` agent YAML fixed for strict validation, `agent-bridge` Claude export writes `.mcp.json`, and README documents `claude plugin marketplace add kzxl/z-plugin` + `claude plugin install`. New `test/claude-plugin-test.mjs`; `sync:version`, version and hooks contract tests cover the Claude manifests.
- **Qoder package runtime fix**: `package-qoder.mjs` includes `z-token/scripts/calibrate-thresholds.mjs` (imported by `lib/dashboard.mjs`) so the packaged z-token MCP server starts.

## 1.19.0 (2026-12-15)

- **Cursor parity (deep)**: `cursor-hook.mjs` loop-breaker on shell, opt-in vibe-guard (`ZCRAFT_VIBE_GUARD=1` or `craft.vibeGuard`), optional `stopGate.runGateDiff`, harvest only after conclusive green tests, sessionStart via shared `continuity-brief.mjs`; Cursor scenarios in `eval:harness` + trial loop/harvest coverage.
- **Harness thrash attribution**: `recordTestEvent` only increments `editFailCycles` for files edited after the last conclusive evidence (no false thrash on earlier YAML/CI edits).
- **ServiceRegistry**: `autoBootstrapCoreServices` loads plugins exclusively through `capability-loader`.
- **`dlc-web` deep**: rules `R_WEB_FOCUS_VISIBLE` / `R_WEB_NEXT_IMAGE`; gates `WEB-FOCUS-NONE` / `WEB-RAW-IMG`; held-out fixtures under `bench/fixtures/dlc-web/`; pack README documents `.project-rule.md`.
- **Visual regression CSSOM-lite**: bounded `<style>` parse + computed-style hints (`VR-CSSOM-*`) without a browser daemon.
- **Ledger calibrate apply**: exported `calibrate` / `applyCalibration`; dashboard 30d calibration hint; `--apply` writes `.zero-token.json` safely.
- **ONNX vector**: `npm run measure:vector` → `bench/VECTOR-INDEX.md`; implement only when atoms ≥5k or paraphrase recall gap; default remains FTS5+trigram.
- **Shared harness runner**: `packages/z-runtime/src/harness-hook-runner.mjs` unifies post/stop/harvest logic for Cursor and Claude/Antigravity; `TEST_COMMAND_REGEX` drift removed.
- **Kernel**: `orchestrateTask` loads plugins through `capability-loader` (monorepo `plugins/` discovery); CI restored (`.github/workflows/ci.yml`); `npm run verify`; `install.sh` in npm `files`.

## 1.18.0 (2026-12-11)

- **Advisor -> harness link**: `zprobe_record` (advisor outcomes) now registers an accepted proposal in the harness (`z-runtime/harness-proposals.mjs`: anchor from `source_ref`, optional new `verify` argument). A chat that edits the anchor is held by the Stop gate (`PROPOSAL_UNVERIFIED`) until the verify command passes after its last edit, even when the general acceptance is green; other chats only get a reminder (Cursor/Claude session start, `zmind_route`). `DEFERRED` never blocks, `REJECTED_*` closes. State: `contract.touched` records every file a chat edited.
- **Advisor beyond UI**: `extractBackendStructuralSignals` (`WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY`, `LIST_ENDPOINT_WITHOUT_PAGINATION`, `ERROR_DETAIL_LEAK`, `JOB_WITHOUT_RETRY_OR_CANCEL`, `MIGRATION_WITHOUT_ROLLBACK`), archetypes `REST_API_ENDPOINT`/`BACKGROUND_JOB`/`DB_MIGRATION`, and `signalsToHypotheses` (per-pattern severity so a financial write risk outranks cosmetic polish). `zprobe_surface` returns `backend_signals`.
- **`zmind_route` advisor hint**: for ui/feature intents the brief adds a `Design Advisor (z-probe)` section only when there is learned Design DNA or accepted-but-undelivered proposals; never runs the advisor automatically.
- **Claim (advisor)**: the chat that accepted a proposal is now held too, even before touching the anchor. Cursor `afterMCPExecution` and Claude `PostToolUse` (matcher `mcp__.*zprobe_record`) observe the `zprobe_record` accept call and set `claimedBy`; the Stop gate adds `PROPOSAL_NOT_STARTED` for claimed proposals with no anchor edit yet. Other chats are never held for it. Disable with `harness.proposals.claimGate: "off"`. `init cursor` now also installs `afterMCPExecution`.
- **Advisor limits addressed**: `zprobe_surface` briefs are compact by default (~3.4k -> ~2.4k tokens; `brief_detail: "full"` restores the old payload); backend signals tightened after sweeping this repo (route receivers, HTTP-context leak detection, work-only timers) and extended to Python (FastAPI/apscheduler/celery/alembic) and C# (`[HttpPost]`, `BackgroundService`, EF migrations); held-out C#/Python fixtures in `bench/fixtures/advisor/polyglot/`. `eval:advisor` now also checks held-out recall, a real-code false-positive sweep of this repo (only 2 reviewed true positives allowed), the surface token budget and the claim gate.
- **Advisor evaluation + sample**: `npm run eval:advisor` / `z-plugin eval advisor` (detection recall/precision, two-app learning replay, token cost, delivery tracking); `bench/advisor-demo.mjs` (offline advisor pass, `--expect-absent` as a verify command); `examples/order-form/` (applied sample with tests) and `bench/fixtures/advisor/order-form-before/`. New tests: `harness-proposals-test`, `probe-advisor-ext-test`.

- **Harness task contract**: session state now carries `contract.scope`, `contract.acceptance[]` and `contract.evidence[]`. Only a passing run matching an acceptance command (from `.zero-token.json` or `z-plugin harness accept "<cmd>"`) clears dirty files; other green commands are recorded as `UNSCOPED_EVIDENCE`. Acceptance in session state now mirrors the config file instead of accumulating. Sessions without a conversation id no longer fall back to a shared workspace key.
- **Cursor adapter (`plugins/z-token/scripts/cursor-hook.mjs`)**: normalizes Cursor payloads (`/e:/...` roots, no exit code) into the shared lifecycle (`harness-lifecycle.mjs`: `normalizeCursorEvent`, `renderHostDecision`, `resolveEventCwd`). Covers `beforeShellExecution`/`beforeReadFile` (z-gate secret and `git add -A` guards, token guard, always-valid `permission` JSON), `afterFileEdit`, `afterShellExecution`, `stop` (`followup_message`, `loop_limit: 2`, warn-once) and `sessionStart` (handover). `z-plugin init cursor` writes/merges `.cursor/hooks.json` idempotently, preserving user hooks, with project-relative commands when the target is the repo.
- **Test-output parser**: `parseTestOutcome` now reads dotnet, jest/vitest, pytest, mocha, node:test/tap, cargo, go, Maven, JUnit and TRX summaries; fixes `Tests: 1 failed, 2 passed` being read as a pass; empty runs (`collected 0 items`, `0 total`) and output without a verdict are inconclusive and keep the gate shut. New table test `test/harness-parser-test.mjs`.
- **Acceptance suggestion**: `suggestAcceptance`/`describeAcceptance` (`harness-acceptance.mjs`) detect the project's test command; `orchestrateTask`/`zmind_route` add an `Acceptance (z-harness)` section for bugfix/refactor/feature/ui intents, and `harness status` shows the suggestion when none is configured.
- **CLI**: `z-plugin harness sessions` lists all sessions of the workspace (dirty files, latest evidence, blocks); `harness status` reports other sessions in the same workspace.
- **Eval**: `eval:harness` now replays 4 additional Cursor defect scenarios (root `/e:/...`, green command outside acceptance, ambiguous output, two chats in one workspace) and 1 clean Cursor run against the real hook: 10 defect scenarios, `off` 10% -> `warn`/`enforce` 100%, 0% false blocks.

- **WinForms desktop craft reference (`z-craft/references/winforms-desktop-craft.md`)**: Designer/code-behind split, content-driven dialog auto-fit, TaskDialog-style error/warning anatomy, verified DevExpress gotchas, and a render-to-PNG verification harness; linked from `SKILL.md`, `components.md` §4.3, `platform-mapping.md` §1, and `rules/AGENTS.md`.
- **New desktop lint rules (`anti-slop-linter.mjs`)**: `AS-D5` `CONTENT_DRIVEN_DIALOG_SIZE` flags a `MinimumSize` height floor on `FixedDialog` forms; `AS-D6` `READABLE_SECONDARY_TEXT` flags `DXSkinColors.ForeColors.DisabledText` on readable text; `AS-D7` `KEYBOARD_DIALOG_CONTRACT` flags `FixedDialog` forms without `CancelButton`/`AcceptButton`; `AS-D8` `DPI_SAFE_LAYOUT` flags `AutoScaleMode.None`. Taxonomy is now `AS-D1..AS-D8`.
- **Standards consistency pass (`z-craft` references)**: error routing table (`components.md` §4.0) so modals cover blocking failures only; platform-specific `AS-12` Loading/Empty (skeleton on Web/WPF, `SplashScreenManager` overlay and `CustomDrawEmptyForeground` on WinForms, also in `spec-generator.mjs`); desktop pt column and per-view 3-size presets (`tokens.md` §1.2–§1.3); `--glyph-*` severity icon tokens (`tokens.md` §2.3.1); token → DevExpress skin mapping and feedback-pattern mapping (`platform-mapping.md` §1.0, §1.3) with `EnterpriseTheme` demoted to non-skinned fallback; `AS-12` severity aligned between the standard and `rules/AGENTS.md`.
- **`scripts/render-winform.ps1`**: reusable render-to-PNG harness (parameterless type or factory script with interactive states), referenced by `winforms-desktop-craft.md` §6 and the desktop completion criterion.
- **`z-probe` precision, quick mode, UI routing & git-exclude hygiene**: fixed Allman-brace empty catch detection and added `LOG_ONLY_CATCH` (`surface-scanner.mjs`); split risk vs context patterns across axes and added WinForms threading/GDI patterns; qualified `graph_context` with `resolution` (`unique-name` vs `name-only`), `impacted_files_total`, and `impacted_modules` (`graph-analyzer.mjs`); added single-call `quick: true` mode with lazy DB creation (`quick-probe.mjs`, `probe-engine.mjs`); auto-added `.z-probe/` to `.git/info/exclude` in `store.mjs`; routed WinForms/WPF targets to `z-vision` / `render-winform.ps1` in `test-compiler.mjs`; fixed `cli.mjs --help`.

## 1.17.0 (2026-12-08)

- **Workspace-Scoped DLC Architecture & Core/Domain Separation (`packages/z-runtime/src/dlc-loader.mjs`, `z-gate`, `z-mind`, `z-brain`, `schemas/manifest-v2.schema.json`)**: opt-in per-workspace extension loading via `.project-rule.md` `extensions: [...]`; removed all hardcoded ERP rules, linters, synonyms, and concepts from core plugins and deleted dead `z-mind/rules/rules.json`.
- **New Extension Packs (`extensions/dlc-desktop-devexpress`, `extensions/dlc-security`)**: added WinForms/DevExpress UI safety pack (`DX-BINDING-SOURCE`, `DX-DO-EVENTS`, `DX-CROSS-THREAD-BYPASS`) and application security pack (`SEC-UNSAFE-DESER`, `SEC-TLS-BYPASS`, `SEC-WEAK-CRYPTO`, `SEC-EXEC-INJECTION`), alongside `extensions/dlc-erp`.
- **Hardened Antigravity Hooks & Unified Observer (`z-token`, `z-gate`, `z-craft`, `z-brain`)**: closed `read_file`/`view_file` `.env*`, Windows `Get-ChildItem -Hidden`, and `write_file(Overwrite: true)` config overwrite gaps; fixed Antigravity flat `Stop` hook schema (`decision: "continue"` + `continuationActive` loop guard) and `PostToolUse` `ev.error` detection; re-enabled `z-craft` `vibe-guard.mjs`; unified `z-brain` `PostToolUse`/`Stop` inside `unified-hook.mjs`.
- **Promoted & Consolidated Skills (`z-brain`, `z-mind`, `z-gate`)**: added `continue-tasks`, `hotfix`, `pre-release-checklist`, `domain-modeling`, `feature-implementation`, `writing-for-agents`, `dotnet-publish-release`, and `retro` skills into owning plugins and compacted `engineering-rules.md` / `AGENTS.md`.
- **Telemetry Cockpit & Native Rust Vision Host (`z-token`, `z-vision`)**: adaptive 3-column MCP App cockpit with Today window, session breakdown, B/T token scaling, and incremental usage reader with OOM guard; auto-discovery and fallback routing for native Rust `zvision-host`.

- **Test & check tooling (`tools/run-tests.mjs`, `tools/check-all.mjs`)**: `npm test` now discovers every `*-test.mjs` (plus plugin `tests/`), runs them sequentially with a PASS/FAIL summary, and skips artifact tests until the current-version artifact exists; `npm run check` syntax-checks all sources (previously 20 of 108 plugin/runtime files were missing from the hand-written list). Added `npm run test:list`.
- **Cross-plugin coupling contract (`test/coupling-test.mjs`, manifests)**: every runtime reference into a sibling plugin must be declared as an optional `capabilities.requires` entry with a `description` (schema extended). Declared the 12 existing edges (z-gate, z-token, z-brain, z-probe).
- **`z-gate` docs**: SKILL §3 states that the live `git-guard` runs inside the z-token `PreToolUse` hook and falls back to `zgate_install_hook`; the commit rule follows the repository's own commit format before defaulting to Conventional Commits.
- **Repo hygiene**: ignore per-machine state directories (`.agent/`, `.qoder/`, `.z-plugin/`, `.z-probe/`, `.z-wiki/`, `.zero-craft/`, `.zero-token/`).
- **Shared MCP stdio runtime (`packages/z-runtime/src/mcp-stdio.mjs`)**: all 7 MCP servers now run on one JSON-RPC 2.0 loop (`startMcpServer` / `createMcpHandler`) instead of 7 hand-written `readline` loops (servers: +304/-801 lines; shared module: ~150 lines). Unified behaviour: client `protocolVersion` echo, `-32700` on malformed JSON (z-probe, z-token, z-vision previously dropped it silently), notifications never answered, `rpcError` codes for resources. Fixed `z-mind` reporting a hard-coded `serverInfo.version` of `1.2.0` and returning JSON-RPC errors (instead of `isError` results) for unknown tools.
- **Shared SQLite helper (`packages/z-runtime/src/sqlite-store.mjs`)**: `openSqlite` (WAL, `synchronous=NORMAL`, busy timeout, optional foreign keys/cache) and `addMissingColumns` used by z-brain `db.mjs`, z-probe `store.mjs`/`design-dna.mjs`, and z-token `dashboard.mjs`.
- **Standalone-safe sharing (`tools/sync-shared.mjs`, `npm run sync:shared`)**: shared modules are copied into each plugin's `scripts/lib/` with a GENERATED header, so marketplace/Qoder single-plugin installs keep working; `test/shared-runtime-test.mjs` fails on stale copies and pins the MCP handler contract.
- **Qoder packaging**: `tools/package-qoder.mjs` now includes every `scripts/lib/*.mjs` (the hand list had drifted: z-probe `advisor-engine`/`design-dna` were missing); `qoder-package-test` passes again.
- **Hook config contract (`test/hooks-contract-test.mjs`)**: validates both Antigravity `hooks.json` and ZCode `hooks/hooks.json` (script existence, command shape, timeout budget). The two formats stay hand-written because their events and matchers differ by design.
- **Capability loader (`packages/z-runtime/src/capability-loader.mjs`)**: plugins reach sibling plugins only via `loadCapability(id, { from, module })`, resolved through the provider's manifest `provides[].contract`, and reach z-runtime via `loadRuntimeModule(name)`. Replaced 34 hard-coded paths (sibling `../../../z-*`, `~/.gemini/config/plugins/...`, `~/.zcode/plugins/...`, `packages/z-runtime`) across z-brain, z-craft, z-gate, z-mind, z-probe, and z-token (+169/-260 lines). Search order: caller siblings, `Z_PLUGIN_ROOTS`, Antigravity and ZCode install dirs. Env overrides (`ZBRAIN_MODULE_PATH`, `ZGATE_MODULE_PATH`, `ZBRAIN_SEARCH_PATH`, `ZCRAFT_LINTER_PATH`) still take precedence.
- **Stricter coupling test**: `test/coupling-test.mjs` now fails on any hard-coded cross-plugin or z-runtime path, on undeclared `loadCapability` ids, and on required capabilities without an existing provider contract. Qoder packages now ship `z-plugin.manifest.json` so capability resolution works there.
- **Layout: `test/` vs `bench/`**: the 38 `*-test.mjs` suites moved to `test/` (paths updated in `package.json`, plugin READMEs, `surface-scanner` self-test exclusion). `bench/` now holds only benchmarks, evals, and their data (`measure`, `repo-bench`, `hook-bench`, `mcp-smoke`, `eval-harness`, `retrieval-eval`, `probe-ui-experiment`).
- **Large-file splits (behaviour-preserving)**:
  - `z-brain/wiki-viewer.mjs` 1539 -> 289 lines; CSS and client script moved verbatim to `wiki-viewer-assets.mjs`.
  - `z-token/dashboard.mjs` 1546 -> 893 lines; CSS and static client script moved to `dashboard-assets.mjs`.
  - Rendered HTML verified byte-identical, apart from the embedded `generatedAt` timestamp.
  - `z-token/symbol-cache.mjs` 1635 -> 902 lines; pure parsing (`maskSourceCode`, `foldSignatureLines`, `extractParamNames`, `extractFileSymbols`, ...) moved to `symbol-parser.mjs`. Re-exports keep the 22-name public API.
  - `z-brain/db.mjs` 1390 -> ~1130 lines; `initSchema` moved to `db-schema.mjs` and re-exported.
- **Sync rule**: `capability-loader.mjs` is only copied into plugins that reference it (removed the unused z-vision copy).
- **`z-brain` rule**: `POST-Task` line now names the real `zbrain_harvest` parameters (`lesson`, `tags`, `project`, `evidence`, `trust_level`); agents previously called it with a non-existent `content` field.
- **`z-gate` rules & skill**:
  - `R_REUSE` now covers cross-cutting hooks: list existing `Handlers/`, `Filters/`, `Middleware/` components before adding timing, logging, auth, or caching hooks.
  - Added `skills/z-gate/references/partial-staging.md` (stage only the agent's hunks via `git hash-object` + `git update-index --cacheinfo` when a file also holds the user's uncommitted edits), linked from `rules/AGENTS.md` and `SKILL.md` §3.

## 1.16.0 (2026-12-03)

- **Execution Harness (`packages/z-runtime`, `z-token`, `z-brain`, `bin/z-plugin.mjs`)**:
  - Added zero-daemon atomic session state & capped JSONL trace (`packages/z-runtime/src/harness-state.mjs`), `Stop` completion gate (`off | warn | enforce`, default `warn`, max-2 circuit breaker), and 3-cycle edit-fail thrash detector (`packages/z-runtime/src/harness-gate.mjs`).
  - Consolidated `pre | post | stop` lifecycle handling inside `plugins/z-token/scripts/unified-hook.mjs`, wired `Stop` and `PostToolUse` across both Claude/ZCode (`plugins/z-token/hooks/hooks.json`) and Antigravity (`plugins/z-token/hooks.json`), added cross-session handover continuity in `plugins/z-brain/scripts/session-start.mjs`, and exposed `z-plugin harness [status|handover|reset]`.
- **A/B Evaluation Harness (`bench/eval-harness.mjs`, `bench/harness-test.mjs`)**:
  - Added 8 deterministic real-hook evaluation scenarios (`npm run eval:harness`, `z-plugin eval`) comparing `off` vs `warn` vs `enforce` (`16.7% -> 100.0%` defect catch rate, `0.0%` false blocks, `CB Safe: true`).
- **`z-gate` Blast-Radius Scoping & Installer Sync (`plugins/z-gate`, `install.ps1`)**:
  - Scoped `analyzeBlastRadius` in `plugins/z-gate/scripts/lib/code-reviewer.mjs` to modified production defining files (excluding `bench/`/`test/`/`fixtures/` cross-file symbol collisions) with TDD regression tests in `bench/gate-test.mjs`.
  - Updated `install.ps1` to synchronize shared `packages/z-runtime` for Antigravity and ZCode installs.

## 1.15.0 (2026-12-03)

- **Opt-In Advisory User-Simulation & Cross-App Design DNA (`z-probe`)**:
  - Added `mode: "advisor"` (`plugins/z-probe/scripts/lib/advisor-engine.mjs`, `design-dna.mjs`) across the 5 existing `zprobe_*` MCP tools while keeping default `mode: "risk"` 100% isolated (`T1`–`T27` unchanged).
  - Implemented feature/UI archetype detection (`HIGH_VOLUME_GRID`, `FILTER_TOOLBAR`, `MODAL_DIALOG_FLOW`, `DASHBOARD_METRICS`, `DESTRUCTIVE_ACTION`, `CLI_WORKFLOW`, etc.), context inference (`platform`, `audience`, `risk_profile`), 8 advisory axes (adding `UI_LAYOUT_DENSITY` and `UI_VISUAL_HIERARCHY`), 5 personas (adding `UI_VISUAL_CRAFT` and 1 capped `[Alt Perspective]` slot), Anti-Bloat Skeptic prompting, and bounded Proposal Matrix output (`<= 5` proposals).
- **Comment-Aware Multi-File UX/UI Inspection & `z-craft` Bridge (`z-probe`)**:
  - Added `extractUiStructuralSignals` with newline-preserving HTML/block/line comment stripping, cross-file CSS/component capability sharing (`tabular-nums`, `:focus-visible`, `keydown`, 4-state coverage, inline filter, `sharedHasUndo`), ±5-line primary-vs-destructive button proximity checks (excluding `<style>`/`.css` declarations), `ui_snapshot` grounding, and optional one-way `z-craft` `lintUiFiles` integration (`craft_lint`).
- **Context-Gated Cross-App Design DNA & CLI Management (`z-probe`)**:
  - Added global Design DNA store (`~/.z-plugin/z-probe-design-dna.sqlite`, overrideable via `ZPROBE_DNA_PATH`) supporting `PREFER`/`AVOID` atoms, platform/audience transfer scoring (`DIRECT_TRANSFER`, `PRINCIPLE_TRANSFER`, `BLOCKED_BY_SCOPE`) with 180-day decay, trigram + synonym token-overlap anti-drift matching (`TOKEN_OVERLAP`), chronological `repeat_reject_count`, polarity conflict narrowing, 5 decision outcomes (`ACCEPTED`, `ACCEPTED_MODIFIED`, `DEFERRED`, `REJECTED_CONTEXT`, `REJECTED_BLOAT`), and `cli.mjs dna [stats|list|add|forget]`.
- **Advisory & Design DNA Hardening (`z-probe`)**:
  - Resolved polarity re-acceptance deadlock in `design-dna.mjs` (clears `excluded_contexts`, restores `NARROWED` → `ACTIVE`, symmetrically narrows conflicting polarity), added cross-archetype exact `pattern_key` matching, and deterministic `rowid` tie-breaking in `getStats()`.
  - Eliminated React/TSX false positives in `advisor-engine.mjs` (`onKeyDown`/WPF/WinForms keyboard detection, template-literal `${...}` exclusion in `numericMoneyRe`, button-control-aware proximity matching, cross-file `sharedHasUndo`, static component gating), raised advisor read limit to 200 KB with inline `diff` fallback, and forwarded `--max-proposals` in `cli.mjs testplan`.
- **CLI Install Presets & Onboarding (`bin/z-plugin.mjs`, `install.ps1`, `install.sh`, `README*.md`)**:
  - Added preset installation bundles (`core`, `quality`, `ui`, `desktop`, `full`) and streamlined user-journey onboarding docs.
- **Verification & Benchmark Suites (`bench/`)**:
  - Added `bench/probe-advisor-test.mjs` (`A1`–`A8`), `bench/probe-ui-experiment.mjs` (`U1`–`U10`), and browser-runnable reference UIs (`bench/sample-ui/erp-orders-v1.html` and `erp-orders-v2-clean.html` scoring `0/100 -> 100/100` on `z-craft` and `100%` recall / `0%` false-positive rate).

## 1.14.0 (2026-12-02)

- **Deterministic Repo Wiki & Architecture Map (`z-token`, `z-brain`, `bin/z-plugin.mjs`, `agent-bridge`)**:
  - Added deterministic `repo_map` topology generation in `z-token` and persistent SQLite FTS5 Repo Wiki store (`wiki_pages`, `wiki_fts`) + bidirectional `.z-wiki/` Markdown sync (`zbrain_wiki` MCP tool, `z-plugin wiki [init|map|page|search|stale|sync|view]`).
  - Added universal `/wiki` slash command export across all supported IDEs (`Cursor`, `Claude Code`, `Windsurf`, `Copilot`, `Qoder`, `Antigravity`) via `tools/agent-bridge.mjs` and exposed Antigravity `aux_pane` + `global` side-pane entrypoints (`ui://z-brain/wiki.html`).
- **Interactive Diagram Rearrangement & Edge Density Controls (`z-brain` viewer)**:
  - Added 4 auto-layout modes (`grouped` architectural tier containers, cycle-safe `layered` with barycenter ordering, hub-centric `radial` with overlap-free dynamic radii, and compact `grid`), drag-and-drop node repositioning with live smart edge routing (`buildEdgePath`), `Arrange` reset button, `Edges: Top / All / Focus` density cycling, and workspace-scoped `localStorage` persistence.
- **Git-Incremental Staleness, System Cards & Hierarchical Tree (`z-brain`)**:
  - Added `wiki_meta` (`branch`, `baseline_commit`, `acquireWikiLease`/`releaseWikiLease`) and `wiki_audit` tracking, switching `checkWikiStale()` to fast `git diff --name-only` + `git status` (`mode: "git_incremental"`) with automatic fallback to SHA-1 content fingerprinting (`full_scan: true` or non-git workspaces).
  - Added 4 zero-token deterministic System Cards (`card/tech-stack`, `card/build-setup`, `card/conventions`, `card/architecture-hubs` including hub/cycle analysis) exported to `.z-wiki/cards/`, hierarchical `parent_slug`/`ordinal` schema migration, collapsible sidebar module tree, and `branch @ commit` topbar pill.
- **Workspace Resolution Guard (`z-brain`)**:
  - Fixed `mcp-server.mjs` (`resolveWikiWorkspace`, `lastWikiWorkspace`, `listWikiWorkspaces`), `usableWorkspaceEnv`, and iframe Reload RPC forwarding so `ui://z-brain/wiki.html` and bare `zbrain_wiki` calls never fall back to or auto-initialize plugin/system directories (`isNonProjectSystemDir`).

## 1.13.0 (2026-12-02)

- **Single-Process Consolidated Hooks (`z-token`, `z-gate`, `z-brain`)**:
  - Added `plugins/z-token/scripts/unified-hook.mjs` (`pre` / `post`) and shared `plugins/z-token/scripts/lib/guard-core.mjs` to consolidate `PreToolUse` (`z-gate` + `z-token`) and `PostToolUse` (`z-token` + `z-brain`) into a single Node process (~67ms on `run_command` vs ~400ms across 4 processes).
  - Lazy-loaded `nev-auditor.mjs` and `code-reviewer.mjs` inside `plugins/z-gate/scripts/git-guard.mjs` only on `git commit`, disabled duplicate `z-gate` `PreToolUse` hooks (`hooks.json`), and trimmed ZCode duplicate `PostToolUse` hooks from `z-brain/hooks/hooks.json`.
- **Non-Blocking `z-token` Guard by Default**:
  - Changed default `guard.mode` to `"warn"` in `plugins/z-token/scripts/config.json` and `lib/config.mjs` (allow with warning; opt-in `"deny"` via config or `ZERO_TOKEN_GUARD_MODE=deny`), and updated `ledger.mjs` to report both `Blocked calls` and `Warned calls`.
  - Preserved hard `deny` for `z-gate` `R_SEC` (`.env` / credential leaks), `R_GIT` (`git add -A`), and P0 commit blockers.
- **Installer Reliability, Opt-In Targets & No-BOM JSON (`install.ps1`, `install.sh`)**:
  - Checked `$LASTEXITCODE` explicitly for `robocopy` (running fixed `Copy-FilteredTree` fallback on exit code `>= 8`) and `npm link` instead of silently reporting success on failure.
  - Defaulted installation to Antigravity core plugins only; made ZCode (`-Target zcode|all` / `--target`) and `extensions/dlc-erp` (`-IncludeExtensions` / `--with-extensions`) opt-in.
  - Replaced `Set-Content -Encoding utf8` with `Write-Utf8NoBom` across `config.json` and `mcp_config.json`.
- **Heuristic Risk-Surface Scanner & Test-Matrix Planner (`z-probe`)**:
  - Added `z-probe` as the 7th core plugin (`zprobe_*` 5 MCP tools, `z-plugin probe` CLI, Qoder ZIP packaging) with target-first polyglot framework detection (`dotnet-custom`, `mstest`, `nunit`, `xunit`, `vitest`, `jest`, `node-test`, `mocha`, `playwright`, `pytest`, `unittest`, `go-test`, `cargo-test`, `junit`, `z-vision`), multi-axis line matching, diff-aware enclosing-function + deleted-guard scanning, co-located compound pairs, and signature-anchored skeletons (`T1`–`T21`).
  - Rewrote `plugins/z-probe/README.md` to accurately document regex/heuristic pattern scanning, SQLite risk-graph storage, and limitations.
- **Hardened `z-brain` & Runtime Cleanup**:
  - Guarded `harvest-queue.mjs` cleanup and atomic `leader.mjs` lease transactions.
  - Pruned unused `packages/z-runtime/src/{cross-process-ipc,hot-reload,lifecycle-machine}.mjs`, their standalone tests, and `.agent/research/z-plugin-evolution/`.

## 1.12.0 (2026-11-27)

- **Zero-Leak Safe Credentials Guard, File-First Reports & Progressive Disclosure (`z-gate`, `z-brain`, `z-vision`, `AGENTS.md`)**:
  - Added `R_SEC` secret-leak blocker (`detectSecretLeakCommand`) in `plugins/z-gate/scripts/git-guard.mjs` + `plugins/z-gate/skills/z-gate/references/safe-credentials.md` blocking `.env` reads, env dumps, and sensitive var echoes while allowing quiet exit-code checks (`Select-String -Quiet` / `grep -sq`) and `.env.example`/`.sample`/`.template`/`.dist`.
  - Added `--output=<path>` (`review`, `audit` CLI) and `outputPath` (`zgate_review` MCP) file-first reporting with compact stdout/context summaries.
  - Added `z-distill` workflow-to-skill distiller skill (`plugins/z-brain/skills/z-distill/SKILL.md` + `references/cli-skill-template.md`) and `references/diagnostics.md` troubleshooting tables for `z-brain` and `z-vision`.
  - Slimmed always-on `plugins/*/rules/AGENTS.md` from `11,857 B` to `5,673 B` (`-52.2%`) and tightened `bench/standardize-test.mjs` budget to `<= 7,500 B`.
- **Release Readiness, Live Manifest Parity & Cross-Platform CI (`z-gate`, `z-vision`, CI, `install.sh`)**:
  - Synchronized `zgate_install_hook` (`z-gate`) and `zvision_analyze` (`z-vision`) into `z-plugin.manifest.json`, and updated `bench/manifest-test.mjs` to spawn every MCP server and verify 1:1 `tools/list` parity.
  - Added `windows-latest` matrix job to `.github/workflows/ci.yml` with `ZVISION_SKIP_GUI=1` headless native `csc.exe` compilation and IPC verification in `bench/vision-test.mjs`.
  - Upgraded `install.sh` to feature parity with `install.ps1` (Antigravity `mcp_config.json` path resolution, ZCode subagent frontmatter conversion, IDE plugin registry sync, global `mcp_config.json` deduplication, and `npm link`).

- **Sovereign Desktop Vision & Precision Agent Arm (`z-vision`)**: Added `plugins/z-vision` powered by an on-the-fly C# 5 native host (`ZVisionHost.exe` via stock `.NET Framework 4.x` `csc.exe`), delivering 64-bit `dhash` suppression, cached/diff UIA (including `SelectionPattern`), stock WinRT `Windows.Media.Ocr`, Set-of-Marks (`with_som`), direct foreground ROI capture, `mode: "auto"` (`uia` -> probed/cached `pen`/`virtual` -> `physical`), Window Manager (`move_window`/`snap_window`/`#32770` `file_dialog`), native `draw_shape` vector primitives, 8-lane `zvision_parallel`, dimmed click-through `RegionLockOverlay` input-lock HUD, 200-step 1-RPC `plan_batch` with `retry`, conditional `if_*`/`assert_*`, and 0-token parameterized macros, `zvision_analyze` (auto-scroll `extract_table`, `clipboard_get`/`clipboard_set`, multi-scale `match_template`, vectorization), and redacted JSONL audit logging (`132` passing assertions).

- **Canonical Anti-AI-Slop standard & WCAG 2.1 linter (`z-craft`)**: Unified rule taxonomy (`AS-01..AS-12`, `AS-C1..AS-C5`, `AS-I1`, `AS-S1`, `AS-D1..AS-D4`) in `plugins/z-craft/skills/z-craft/references/anti-slop-standard.md`, rebuilt `anti-slop-linter.mjs` with comment/string-aware scanning, WCAG 2.1 AA CSS token contrast auditing (`--tokens`), git `--diff` scoping, `enterprise`/`expressive` motion & GSAP profiles, inline `anti-slop-ignore` suppressions, and brace-scoped C# Desktop ERP checks. Updated `generative-canvas.mjs` to use the Antigravity-allowlisted `gstatic` Tailwind script, host CSS variables, and `<agent-embed>`, and dogfooded all 3 scaffolds (`react`, `wpf`, `winforms`) and canvas previews to `100/100`.
- **Cross-plugin gate unification & Windows DLC fix (`z-gate`)**: Fixed `autoLoadExtensions()` in `plugins/z-gate/scripts/mcp-server.mjs` to use `pathToFileURL(entryFile).href` so `dlc-erp` checks load reliably on Windows; delegated UI diff linting in `code-reviewer.mjs` to `z-craft`'s canonical linter; aligned `nev-auditor.mjs` to canonical `AS-*` IDs; and excluded test files from refactoring LOC inflation checks in `reviewCode()`.
- **Cross-lingual semantic recall & generational compaction (`z-brain`)**: Added zero-dependency bilingual EN/VI software engineering concept expansion + character-trigram/token TF-IDF cosine fallback in `search.mjs`, lifting Paraphrase Recall@5 from `37.5%` to `100.0%` (`Hit@1`: `0.0% -> 62.5%`, `MRR`: `0.119 -> 0.813`, `Miss`: `62.5% -> 0.0%`, `p95`: `1.21ms`) and Lexical `Hit@1` from `98.0%` to `100.0%` (`MRR`: `0.990 -> 1.000`, `p95`: `1.26ms`). Added `superseded_by` / `compacted_into` columns, `compaction.mjs`, and `zbrain_compact` MCP/CLI support (`R_ACP`).
- **Adaptive sparse search, legacy encoding & multiline outline (`z-token`)**: Added `search.contextSparse` (`1` line when matches `<= sparseThreshold: 10`), non-destructive `windows-1258` legacy encoding fallback (`readTextWithMeta`) when UTF-8 decoding yields `\uFFFD` on non-binary files, and multiline C#/TypeScript declaration folding in `outline()`.
- **Live Cognitive Orchestrator & unified CLI (`z-runtime`, `z-mind`, `bin/z-plugin.mjs`)**: Added `packages/z-runtime/src/orchestrator.mjs` (`orchestrateTask`) wiring `CognitiveRouter`, `TokenBudgeter`, `ServiceRegistry`, and `EventBus` into live multi-plugin pre-flight briefs exposed via `zmind_route` and `z-plugin route`. Expanded `bin/z-plugin.mjs` with `route`, `review`, `lint`, `preflight`, `doctor`, and real workspace-indexed `canvas` topology rendering, and fixed `tools/sync-version.mjs` to keep `README.md` and `README.vi.md` badges and tables synchronized.

## 1.11.0

- **Retrieval evaluation harness**: `bench/retrieval-eval.mjs` (`npm run eval:retrieval`) seeds a labeled 50-atom corpus with near-duplicate distractors and measures hit@1/3/5, recall@5, MRR, nDCG@5, miss rate and latency for the production `searchKnowledge()` path against a raw-FTS5 baseline. A paraphrase set with no lexical overlap quantifies the semantic recall gap. The run is gated in `npm test` (hit@3 >= 95%, recall@5 >= 90%, MRR >= 0.90, miss <= 5%, p95 <= 60ms); `--report` writes `bench/RETRIEVAL.md` and `--live` reports leave-one-out self-retrieval on the real database.
- **Field-weighted BM25**: `bm25(knowledge_fts, 6.0, 1.0, 2.0, 0.4)` weights the question above the answer, gotcha/fix and tags, so a tag or generic answer match can no longer outrank a title match.
- **Bounded re-ranking**: relevance is scored on an absolute scale capped at 40 instead of `100 - rank`, and scope, trust and tag bonuses are capped. Small BM25 gaps inside a small corpus mean "no signal" instead of being stretched into a full-range difference.
- **Precision guards**: Vietnamese stopwords are dropped from the MATCH query, a single shared term from a multi-term query is penalised, and accent-insensitive query coverage plus a question-prefix bonus decide between near-duplicate atoms.
- **Measured effect**: labeled lexical set moved from hit@1 92% / MRR 0.952 with four wrong top-1 results to hit@1 98% / hit@3 100% / MRR 0.99. Paraphrase recall stayed at 37.5% recall@5, confirming the remaining gap is semantic, not lexical. Real-database self-retrieval: 100% hit@1 over 200 sampled atoms.

## 1.10.0

- **Stable project identity**: `file_events` and `file_index` now resolve `project_id` through a `project_registry` table keyed by workspace root and git remote. A folder rename no longer splits history, a clone of the same remote reuses the id, and two unrelated repositories that share a folder name (`api`, `src`) no longer merge. Legacy basename ids are kept when the workspace already owns them.
- **Leader lease for the observer**: one host per workspace runs the watcher and reconcile pass, coordinated through `observer_meta` with a 90s TTL and 30s renewal. A crashed host on the same machine is replaced immediately by a pid probe, remote hosts expire, and hook capture keeps working on every host.
- **Incremental reconcile**: steady-state passes use `git status` plus an index-vs-listing diff instead of stat-ing every file. A moved `HEAD`, a non-git workspace or a 10-minute safety window still trigger the full sweep, so committed-offline changes are never missed.
- **Batched, retried writes**: reconcile, spool flush, hook capture and watcher events write inside `BEGIN IMMEDIATE` transactions in batches, retrying `SQLITE_BUSY` with capped exponential jitter.
- **Observer status** now reports `leader`, `leaseOwner` and `leaseExpiresAt`.

## 1.9.0

- **One memory for every IDE**: z-brain now stores its database at `~/.z-plugin/brain.sqlite` (override with `ZBRAIN_DB_PATH` or `ZBRAIN_DATA_DIR`) instead of inside each host's plugin copy. Knowledge harvested in Qoder, ZCode or Antigravity is visible to all of them.
- **Automatic legacy adoption**: on first run the richest pre-1.9 database (own plugin data, ZCode, Antigravity or Qoder caches) is snapshotted with `VACUUM INTO` and linked into place; the source file is kept untouched. Disable with `ZBRAIN_ADOPT_LEGACY=0`.
- **Schema versioning**: `PRAGMA user_version` is stamped and a database written by a newer plugin is rejected instead of being silently mutated by an older host.
- **Database admin commands**: `z-brain db info` (path, schema, atoms, projects, legacy databases, spool), `db backup`, `db restore` (auto-backs up first) and `db import <file>` (deduplicated merge of atoms, file index, edit events and observations).
- **Higher write timeout**: `busy_timeout` raised to 8s so several hosts and hooks can share one database.

## 1.8.0

- **Pre-flight Brief**: `zbrain_impact(file, brief: true)`, `z-brain preflight <file>` and `observe.mjs preflight <file>` return a hard-capped (~300-token) pre-edit brief: 30-day churn with recent deltas, call-graph blast radius and God Nodes from the z-token symbol cache, co-edited files from the same sessions, impacted test files, verified gotchas, and the matching z-mind invariant.
- **Graceful degradation**: a missing symbol cache, missing z-token/z-mind install, unreadable file or empty history shortens the brief instead of failing. `budget` is clamped to 60–800 tokens.
- **Async MCP dispatch**: `tools/call` now awaits async handlers so pre-flight can lazily load optional engines without blocking other tool calls.

## 1.7.0

- **Dashboard Edit Activity panel**: edits today, tracked files, 7-day churn leaders, and latest edits with operation, tool and line deltas, read directly from SQLite with zero daemon and zero context cost.
- **Token-capped history output**: `zbrain_history` and `observe history` default to 12 events, `zbrain_changes` to 10, `zbrain_impact` to 6; only the newest two events include a two-line patch preview, with an explicit truncation footer.
- **Token-capped summaries**: timeline and file-knowledge views clip long titles, summaries and gotcha text, and cap listed files, so retrieval answers stay compact.
- **Dashboard resilience**: databases without the new observer tables render the edit panel as empty instead of failing.

## 1.6.0

- **Automatic file-edit history**: new `file_events` table records every edit (path, operation, tool, line counts, redacted patch, session, workspace). Claude/ZCode hooks and the Codex/Qoder/Antigravity exporters feed it automatically.
- **Workspace file index**: new `file_index` table tracks path, mtime, size, hash, language and symbol count. A git-aware watcher plus a budgeted reconcile pass keep it current for hosts without hooks.
- **New MCP tools**: `zbrain_history`, `zbrain_changes` and `zbrain_impact` expose per-file edit history, recent workspace changes and dependency context.
- **No secrets in history**: `.env`, key files and lockfiles are ignored; API keys, tokens, passwords and connection strings are redacted before storage; patches are capped at 4 KB.
- **Resilient writes**: `busy_timeout`, 2-minute edit coalescing, no-op suppression, JSONL spool fallback, and daily retention (30-day patches, 365-day events).
- **Universal Agent Bridge**: `export codex` writes `AGENTS.md`, `.codex/config.toml` and `.codex/hooks.json`; `export qoder` deep-merges `.qoder/settings.json`; `export antigravity` merges a `z-brain` group in `.agents/hooks.json` and MCP config. Existing user configuration is preserved.
- **Qoder package**: ships the new observer libraries, so automation still works without host hooks via the MCP watcher and reconcile pass.

## 1.5.0

- **Qoder Desktop support**: `npm run package:qoder` builds a Qoder plugin ZIP (`.qoder-plugin/plugin.json`, `.mcp.json` with 5 MCP servers via `${QODER_PLUGIN_ROOT}`, 9 Qoder-adapted Skills).
- `npm run test:qoder` verifies the ZIP structure, runtime syntax, MCP handshake, tool listing and a basic tool call per server in an isolated environment.
- `Z_PLUGIN_WORKSPACE` overrides the workspace directory for packaged MCP servers.
- The Qoder package omits hooks, agents, commands, UI registration and the ERP DLC, and does not auto-load extensions from Antigravity/ZCode directories.

## 1.4.0

- **Prefix Cache Invariance (`R_CACHE`)**: Canonical rule and automated audit checks preventing volatile tokens (dynamic timestamps, random nonces, session GUIDs) from breaking LLM KV-cache.
- **Active Context Pruning (`R_ACP`)**: LSM-Tree multi-tier memory architecture (T1 Raw Active Window, T2 Frozen Blocks, T3 Cold Archive) with on-demand retrieval tools replacing blunt history truncation.
- **Z-Gate AST Linter**: Added `[P1] Cache Invalidation Trap Detection` into code reviewer engine to flag anti-patterns in C# and TypeScript codebases.
- **Z-Brain Generational Compaction**: Structured guidelines for distilling recurring atomic lessons into immutable canonical domain knowledge blocks.
- **Z-Token Prefix Preservation**: Standardized left-to-right deterministic prefix layout across all prompt templates and agent workflows.

## 0.7.0

- Rebrand: Renamed project from `token-diet` to `zero-token`.
- Universal Dual-Platform Support: Full native integration with **Google Antigravity 2.0** alongside **ZCode**.
- Universal Guard Adapter: `guard.mjs` normalizes and intercepts both ZCode (`Read`, `Bash`) and Antigravity 2.0 (`read_file`, `run_command`).
- Antigravity 2.0 Hook & Plugin Manifest: Shipped `plugins/zero-token/plugin.json`, `hooks/hooks.json` matcher for `read_file|run_command`, and always-on rules `rules/AGENTS.md`.
- Universal PowerShell Installer: `install.ps1` sets up NTFS Junctions for both `~/.gemini/config/plugins/zero-token` and `~/.zcode/plugins/zero-token` automatically.
- Unified Configuration & Ledger Storage: Default shared directory `~/.zero-token/`, environment variable `ZERO_TOKEN_*` with backwards compatibility fallback to `TOKEN_DIET_*`.

## 0.6.0

- Panel: Reload button and auto-refresh interval (off / 3s / 5s / 10s / 30s,
  remembered in localStorage). Refresh calls `diet({scope:"panel"})` through the
  MCP Apps bridge and re-renders in place.
- `diet scope=panel` returns structured metrics for the panel.
- Panel refreshes are not written to the ledger, so watching the dashboard does
  not inflate its own numbers.

## 0.5.4

- The panel now speaks the MCP Apps handshake: it sends `ui/initialize` to the
  host, waits for the response, then sends `ui/notifications/initialized` and a
  size notification. Without it the host timed out with
  "plugin-ui: ui/initialize handshake timed out".

## 0.5.3

- Panel redesign: headline tokens kept out of context with a per-file average;
  compact blocks/files/tool calls/tool output; labelled pattern denials instead
  of a meaningless 0; update time; the per-tool list removed as noise.
- Guard ignores heredoc bodies and quoted strings when matching shell patterns,
  so a commit message mentioning a patch log command is not blocked.

## 0.5.2

- The panel asks for inline display (`_meta.ui.showInline` and
  `preferredDisplayMode: "inline"`), so `/saved` renders it in the conversation
  instead of requiring the side panel to be opened manually.

## 0.5.1

- `diet({scope:"savings"})` returns MCP Apps metadata
  (`_meta["ui/resourceUri"]`), so the host can render the panel when `/saved`
  runs. The manifest surface alone did not surface in the side panel.

## 0.5.0

- Experimental MCP App panel (`ui://token-diet/panel.html`) declared through
  `ui.surfaces`: blocked calls, tokens kept out, tool calls and tool output for
  the last 24 hours. No conversation tokens; reopening refreshes it.
- The MCP server now advertises `resources` and implements `resources/list` and
  `resources/read`.

## 0.4.0

- Local savings ledger: every blocked call and MCP tool call is appended to
  `~/.zcode/token-diet/ledger.jsonl` (`TOKEN_DIET_DATA` overrides the directory),
  and `diet({scope:"savings"})` / `/saved` summarises it.
- Guard checks every path argument of `cat`/`type`, not only the last one.
- Minified files (`.min.js`, or >20 KB with almost no newlines) get a quarter of
  the read budget, so a 49 KB bundle is blocked like a large source file.
- Per-repository config at `<repo>/.token-diet.json`, merged over the user file.
- Search header reports "at least N matches" when the 8 KB output cap stopped the
  scan, instead of implying the exact count.
- New benchmarks: `repo-bench.mjs` (nine real repositories across C, C#, Go,
  PHP, TypeScript, Rust, Kotlin, Python) and `hook-bench.mjs` (hook latency).

## 0.3.0

- `search` honours `.gitignore` and caches the file list and decoded text
  between calls (`search.respectGitignore`, `search.cacheTtlMs`,
  `search.cacheMaxBytes`).
- UTF-16 without a BOM is detected from NUL-byte parity instead of being
  treated as binary.
- New `run` tool: build/test/lint for npm/pnpm/yarn, cargo, go, maven, gradle,
  make and pytest, with per-ecosystem error extraction and `dryRun`.
- Tests: gitignore rules, UTF-16 without BOM, cache behaviour, ecosystem
  detection, command planning and log compaction (tsc, rustc, go, pytest, npm,
  maven, gradle).

## 0.2.1

- `outline` also recognises unmodified class and object methods in JS/TS
  (`run() {`, `async load(): Promise<void> {`), which 0.2.0 missed.

## 0.2.0

- Guard checks the value of `limit`, not just its presence: `limit=99999` on a
  large file is blocked like a full read (`guard.read.maxLimitLines`, default 400).
- Guard also blocks `rg` without a cap, `findstr /s` without `/m`, and
  PowerShell `[IO.File]::ReadAllText` on large files.
- Build parser no longer drops code-less errors (`error : ...`), deduplicates
  identical error lines with a count, and shows the log tail when a failed build
  produced no recognizable error line. Spawn failures are reported instead of
  producing a misleading empty summary.
- `search` is language-agnostic: no extension allowlist by default, binary
  files and NUL bytes are skipped, and an optional `search.extensions` filter
  can be set. UTF-16BE/LE sources are decoded instead of mangled.
- `outline` recognises declarations in C-family, JS/TS, Python, Ruby, PHP, Go,
  Rust, Swift/Kotlin, Scala, Dart, shell, Lua, Perl and SQL.
- User-level config override at `~/.zcode/token-diet.config.json` (or
  `$TOKEN_DIET_CONFIG`) survives plugin updates.
- New regression tests: `npm test` covers guard branches, config override,
  loop breaker, multi-language outline and UTF-16 search.

## 0.1.2

- `build` tool picks its toolchain from project style: legacy .NET Framework
  (`ToolsVersion`, `TargetFrameworkVersion`, msbuild 2003 xmlns) runs MSBuild.exe,
  SDK-style projects run `dotnet build`.
- MSBuild discovery: `build.msbuildPath`, then VS 2019 Build Tools, then Visual
  Studio 2022/18 installs, then `vswhere`.
- New `build` parameters: `toolchain`, `configuration`, `platform`, `timeoutMs`.
  The configured platform applies to the MSBuild path only.
- Guard message for oversized reads now includes a Bash fallback for agents that
  have no MCP tools.
- Agent references use the namespaced form `token-diet:scout`.
- MCP server reports its version from the manifest instead of a hardcoded string.

## 0.1.1

- Documentation fixes: namespaced agent name, branch-aware build rules.

## 0.1.0

- First working version: MCP tools `outline`, `search`, `build`, `diet`; `scout`
  agent; PreToolUse guard and PostToolUse loop breaker; `token-diet` skill;
  `/build` and `/diet` commands; local dev marketplace.
