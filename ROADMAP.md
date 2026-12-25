# z-plugin Roadmap

Current release: **v1.23.0**. Every milestone below is grounded in measured repository benchmarks and test gates.

---

## Completed Milestones (v1.5 – v1.11+)

- **Cross-IDE Portability & Single Memory (v1.5 – v1.10)**: Shared `~/.z-plugin/brain.sqlite` with `PRAGMA user_version` schema guards, automatic legacy adoption, leader-leased observer, incremental git reconcile, and Qoder / Codex / Cursor / Claude / Antigravity exporters.
- **Pre-Flight Intelligence & Telemetry Dashboard (v1.7 – v1.8)**: Hard-capped ~300-token `zbrain_impact(file, brief: true)` pre-edit briefs and zero-daemon visual telemetry dashboard (`z-plugin dashboard`).
- **Retrieval Evaluation & Semantic Recall (v1.11+)**: Automated `bench/retrieval-eval.mjs` regression harness (`hit@3 >= 95%`, `recall@5 >= 90%`, `MRR >= 0.90`, `p95 <= 60ms`), cross-lingual EN/VI concept expansion + semantic fallback closing the paraphrase gap, and generational compaction (`zbrain_compact`, `superseded_by`).
- **Canonical Anti-AI-Slop & Unified Gate (v1.11+)**: Unified `AS-01..AS-12`, `AS-C1..AS-C5`, `AS-I1`, `AS-S1`, `AS-D1..AS-D4` taxonomy, WCAG 2.1 AA token contrast auditor, host CSP-compliant previews (`gstatic` Tailwind + `<agent-embed>`), and `z-gate` delegation to `z-craft` + Windows-safe DLC loading (`pathToFileURL`).
- **Token Search & Outline Precision (v1.11+)**: Adaptive sparse context (`contextSparse: 1` when matches `<= 10`), non-destructive `windows-1258` legacy encoding fallback, and multiline C#/TypeScript declaration folding in `outline`.
- **Live Cognitive Orchestration (v1.11+)**: `z-runtime` `orchestrateTask()` wired into `zmind_route` and the unified `z-plugin` CLI (`route`, `review`, `lint`, `preflight`, `doctor`, real-symbol `canvas`).
- **Execution Harness, Repo Wiki, Shared Runtime & Domain DLCs (v1.12 – v1.17)**: Zero-daemon session harness + 12-scenario A/B evaluation via `eval:harness` (8 Claude-style + 4 Cursor defects + clean runs; gate floor catchRate ≥ 85%, 0% false blocks), deterministic `z-wiki` architecture viewer, `z-probe` 7-axis risk & UX Design DNA advisor, unified MCP stdio / SQLite / `capability-loader` shared runtime (`test/` vs `bench/`), hardened Antigravity hooks, and workspace-scoped DLC packs (`dlc-erp`, `dlc-desktop-devexpress`, `dlc-security`).

---

## Shipped in v1.19.0

- **Cursor ↔ Claude/Antigravity harness parity (deep)**: Shared `harness-hook-runner.mjs`; Cursor loop-breaker, opt-in vibe-guard, optional `runGateDiff`, harvest-on-green, full continuity brief; dogfood `.cursor/hooks.json`.
- **Kernel hardening**: thrash scoped to post-evidence edits; `ServiceRegistry` + `orchestrateTask` via `capability-loader`; CI + `npm run verify`.
- **`dlc-web` deep**: focus-visible / next-image rules + `WEB-FOCUS-NONE` / `WEB-RAW-IMG`; held-out fixtures; `.project-rule.md` docs.
- **Visual regression CSSOM-lite**: density / focal / overflow + bounded `<style>` computed-style hints (no headless browser required).
- **Ledger calibrate apply**: dashboard hints + `--apply` write path; deterministic fixture coverage.
- **Vector readiness gate**: `npm run measure:vector` records corpus size / paraphrase signal into `bench/VECTOR-INDEX.md` before any ONNX work.

---

## Shipped in v1.23.0

- **Z-Crew account-bound members and daemon takeover (#20, #21)**: `aip-cli` driver runs a member on one [aip](https://github.com/kzxl/ai-profiles) profile (dispatch by `memberId` only, never fails over, `full` refused); attached MCP servers take over the daemon when the owning IDE closes and report daemon version or dataDir mismatches in tool results.

---

## Shipped in v1.22.0

- **Z-Crew Office web UI (#12, #13)**: isometric office at `/` (classic dashboard at `/classic`) with live desks, rooms, merge bay and queue belt, inbox tray, team decision cards, stop/resume/merge/discard actions, in-panel recruiting and roll call, weekly report PNG, command palette and keyboard shortcuts.

---

## Shipped in v1.21.1

- **GitHub Source Management Standardization (#8, #9)**: Added disclosed SSOT `plugins/z-gate/skills/z-gate/references/github-workflow.md`, compact pointer in `z-gate/rules/AGENTS.md` (`7,318 / 7,500 B`), enriched `R_GIT` & `R_VER` in `z-mind`, aligned `z-gate`/`pre-release-checklist`/`feature-implementation`/`hotfix` skills, and pinned assertions in `standardize-test.mjs` & `mind-test.mjs`.

---

## Shipped in v1.21.0

- **Z-Crew Proactive Cross-IDE Delivery**: Added daemon `onComplete: "enqueue_merge"` auto-enqueue into Refinery, durable SQLite `crew_inbox` + atomic `<2ms` `inbox-hint.json`, `GET /api/inbox` & `POST /api/inbox/ack`, 19th MCP tool `zcrew_inbox`, upgraded shared `mcp-stdio.mjs` (`sendNotification`, `experimental`, `resources/subscribe`, `notifications/progress`), session-scoped lazy SSE bridge with opt-in Claude Code Channels (`notifications/claude/channel`) and MCP resources, progress-enabled `zcrew_wait` with `earlyExitOn`, SSE `cli.mjs watch` watcher for Antigravity Reactive Wakeup, and cross-IDE `crew-hook.mjs` (`SessionStart`, `PostToolUse`, `Stop`).

---

## Shipped in v1.20.0

- **Z-Crew HQ, workflow & Refinery**: Windows Mission Control dashboard (`npm run hq:windows`), mission tree API, review follow-up tracking, durable scheduler with path-lease serialization and tier-0 watchdog, Refinery serial merge queue (`zcrew_merge_queue`), deliberative team workflow v2 (`zcrew_team_decide`), batch `dispatchWave` with overlap guard (`zcrew_dispatch_wave`), opt-in `enrichBrief`, deterministic pre-review gates (`z-gate`, `z-craft`), advisory `z-probe` risk anchor bridge, anti-thrashing repair guard, and Windows worker kill fallback.
- **Claude Code native plugin support**: `.claude-plugin` marketplace and per-plugin manifests, `.mcp.json`, and Claude-format hooks generated by `build:manifests`; Qoder runtime packaging fix.
- **Safety, runtime & tooling hardening**: destructive git command guard in `z-gate` hooks, `z-token` `run.mjs` dotnet test fix and expanded `compactTestLog` runners, `z-craft` diff path/baseRef support, and `z-runtime` StopGate false evidence fix with path-scoped acceptance.

---

## Next Horizon (Still Open)

1. **Optional Local Vector Index (Zero-Daemon Opt-In)**:
   - ONNX INT8 embedding only when `measure:vector` recommends `implement` (atoms ≥5k or measured paraphrase gap). Default remains zero-dep FTS5+trigram.
2. **Interactive / live DOM visual regression**:
   - Optional headless browser pass beyond the shipped CSSOM-lite auditor when dogfood UIs need true layout metrics.
3. **Additional DLC packs** beyond `dlc-web` as workspace demand appears.

---

## Non-Goals (By Platform Design)

- Rewriting third-party tool outputs after they return to the host.
- Running permanent heavyweight background daemons (Docker, Neo4j, Qdrant) for local coding sessions.
- Sandboxing arbitrary user shell execution.

---

## Reproducing Measurements

```bash
npm run check
npm test
npm run eval:harness
npm run eval:retrieval
npm run bench
# or: npm run verify
```
