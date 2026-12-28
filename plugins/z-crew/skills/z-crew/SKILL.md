---
name: z-crew
description: Dynamic local multi-agent CLI orchestrator (`zcrew_*` MCP tools & HTTP SSE dashboard). Default Boss-delegation mode for coding, refactoring, feature, or review tasks touching `>=2` independent files/modules (or needing cross-model review) across Claude, Codex, Grok, Gemini, OpenCode, or custom CLI agents with dynamic roster management, role-based routing, automatic failover, and git worktree isolation.
---

# Z-Crew Orchestrator

Coordinate heterogeneous CLI coding agents as a dynamic, resilient crew with zero external dependencies.

## Delegation Policy (Default Boss Mode)

- **Delegate by default** for coding, refactoring, feature, or review tasks touching `>=2` independent files/modules, or requiring cross-model review.
- **Execute directly** only for trivial 1-file quick edits, pure Q&A/read-only exploration, small config/rule hotfixes, or when the user explicitly requests direct handling.

## Workflow

1. **Inspect roster & health**: Call `zcrew_roster_list` (or `zcrew_roster_health` to probe binary availability and versions).
2. **Manage crew dynamically**:
   - `zcrew_roster_add`: Register a new profile backed by a protocol driver (`claude-cli`, `codex-cli`, `grok-cli`, `gemini-cli`, `opencode-cli`, `aip-cli`, `generic-cli`, `mock`). `aip-cli` members are bound to one account; see "Account-bound members (aip)".
   - `zcrew_roster_update`: Tune `roles`, `model`, `priority`, `maxConcurrency`, `fallbackTo`, `enabled`, or `clearCooldown: true`.
   - `zcrew_roster_remove`: Remove an idle member and clear dangling `fallbackTo` references.
3. **Dispatch in parallel with isolation**:
   - Partition work into disjoint file scopes (`allowedFiles`) so parallel jobs merge cleanly.
   - Keep `isolation: "worktree"` (default for git repos). If the main repo already has uncommitted **tracked** changes, commit/stash them before `worktree` merge, or use `isolation: "direct"` for a single sequential worker only. (Unrelated untracked files do not block `merge` unless they collide with a merged path.)
   - Call `zcrew_dispatch` with either `memberId` or `role` (auto-routes to the highest-priority healthy member below `maxConcurrency`).
   - For flat multi-slice batches, call `zcrew_dispatch_wave` (`POST /api/waves/dispatch`) to validate disjoint `allowedFiles` pairwise upfront before creating any job under a shared `waveId` (returns `409 WAVE_OVERLAP` on collisions unless `allowOverlap: true` or a slice is `read_only`).
   - Pass `onComplete: "enqueue_merge"` (with optional `mergeStrategy: "merge" | "squash"`) when verified worktree / team-ready jobs should automatically enqueue into the Refinery serial merge queue without waking the boss first.
   - Leave `allowFallback: true` so rate limits, quota exhaustion, auth failures, sandbox errors, or crashes automatically cool down the failing member and fail over along the `fallbackTo` chain or sibling role members. Account-bound `aip-cli` members are the exception: they never fail over (see below).
4. **Proactive delivery, wait & inspect**:
   - **Claude Code Channels**: Set `ZCREW_CHANNEL=1` (or connect as a Claude client without `ZCREW_CHANNEL=0`) to receive session-scoped `notifications/claude/channel` pushes on `job_completed`, `job_failed`, `awaiting_decision`, `wave_settled`, and `merge_*`.
   - **Antigravity Reactive Wakeup**: After `zcrew_dispatch` / `zcrew_dispatch_wave`, launch `node scripts/cli.mjs watch --wave <waveId> --ack --timeout 1800` as a background shell task and end the turn; the SSE watcher exits `0` immediately on settlement or early exit (`awaiting_decision` / `failed`).
   - **Durable Inbox & Cross-IDE Hooks**: `crew_inbox` persists terminal/decision transitions and atomically mirrors unacked items into `<dataDir>/inbox-hint.json` (`<2ms` read). `scripts/crew-hook.mjs` (`SessionStart`, `PostToolUse`, `Stop`) surfaces unacked updates across Antigravity, Claude Code, ZCode, and Cursor with loop guards, and MCP tools piggyback `_pendingInbox` (object results) or a compact second text block (array results). Query or acknowledge explicitly via `zcrew_inbox` (`action: "list" | "ack"`), or read/subscribe to `zcrew://inbox`, `zcrew://jobs/{jobId}`, and `zcrew://waves/{waveId}`.
   - **Hardened `zcrew_wait`**: Emits `notifications/progress` when `_meta.progressToken` is supplied and exits `mode: "all"` early on `earlyExitOn` (default `["awaiting_decision"]`; add `"failed"` for fail-fast waves, or `[]` to disable).
   - Inspect `zcrew_get_job` (includes Proof-of-Work packet `proof` + `deliberation`, auto-acks inbox) and `zcrew_get_diff` (base-aware diff from `merge-base`, scope check, and `git merge-tree` conflict preflight).
5. **Iterate, decide, or finalize**:
   - `zcrew_team_decide`: Resolve a collaborative team mission paused in `awaiting_decision` (`approve_spec`, `override_challenge`, `pick_option`, `request_fix`, or `cancel`).
   - `zcrew_resume_job`: Send concise review feedback to continue the existing worker session/worktree.
   - `zcrew_finalize_job`: Finalize with `action: "merge"` (`strategy: "merge" | "squash" | "keep_branch"`; never silently switches the main repo branch), `action: "discard"`, or `action: "mark_merged"`.
     - When the branch, its base, or the worktree link was removed outside Z-Crew, `zcrew_get_diff` returns `branchIssue`. `state: "landed"`: the work is in history (matched by job id or identical patches); close the job with `mark_merged`, which changes no git state. `state: "lost"`: no evidence was found; `folder` may hold the only copy, so recover it or ask the user before `discard`.
   - `zcrew_merge_queue`: Manage the Refinery serial merge queue (`action: "enqueue" | "list" | "cancel" | "retry" | "wait"`). Serializes merges per repo, auto-rebases when the target branch advances, re-runs `verifyCommand` on the rebased tree, aborts conflicts cleanly without blocking subsequent items, and recovers interrupted passes on startup.
   - `zcrew_cancel_job`: Kill an active worker process tree or cancel a queued job cleanly.
   - `zcrew_wave_note`: Share compact handoff notes across jobs in the same `waveId`.
   - `zcrew_gc`: Preview (`dryRun: true`) or prune stale finalized artifacts without touching active or retained worktrees.

## CLI, Team Modes & Repo Config

- **Team modes**: `team: { mode: "fast" }` (default: edit -> review -> verify) or `team: { mode: "collaborative" }` (read-only pre-flight challenge/supplements -> edit -> verify with auto-repair -> independent review with failover -> bounded accept/counter rebuttal). Malformed JSON never silently becomes `proceed` or `pass`.
- **Repo config (`.zcrew.json` & `.zcrew/WORKFLOW.md`)**: Supports default `verifyCommand`, `symlinkPaths` (Windows junctions), `copyPaths` (traversal/secret guarded + `.git/info/exclude` verified via `git check-ignore`), `promptAppend`, fixed pre-review `gates` allowlist (`["z-gate", "z-craft", "z-probe"]`, in-process via `capability-loader`, bound to `treeHash`; `z-probe` is strictly advisory with max 3 anchors injected into reviewer prompt), and opt-in `enrichBrief: true` (reuses `z-runtime` `orchestrateTask()`, capped `<= 600` tokens, graceful no-op if unavailable). Team repair loops include a deterministic anti-thrashing guard (`repairHistory` of normalized error digests & tree hashes) that halts on no-op edits or repeated consecutive failures. Arbitrary `setupCommand` and `cleanupCommand` hooks run only after explicit repo + SHA-256 trust via `/api/trust`.
- **Durable queue & watchdog**: Jobs enqueue into SQLite (`queueIfBusy: true`), serialize overlapping writes via path leases, inject `ZCREW_WORKTREE_SLOT` / `ZCREW_PORT_BASE`, and monitor idle output (`idleTimeoutSec`, optional `failoverOnIdle`). Omit `timeoutSec` (default 900 s) or raise it for large tasks; a lower value kills workers mid-task, while hung workers are already stopped by `idleTimeoutSec` (default 180 s).

```powershell
node scripts/cli.mjs serve --port 4789
node scripts/cli.mjs roster health
node scripts/cli.mjs dispatch --role bugfix --repo E:/path/to/repo --prompt "Fix failing unit test"
node scripts/cli.mjs dispatch --team --team-mode collaborative --role bugfix --repo E:/path/to/repo --prompt "Fix failing unit test" --verify "npm test"
node scripts/cli.mjs wait --wave <waveId> --mode all --timeout 120
node scripts/cli.mjs watch --wave <waveId> --ack --timeout 1800
node scripts/cli.mjs decide <jobId> --decision <decisionId> --action approve_spec
node scripts/cli.mjs merge-queue list --repo E:/path/to/repo
node scripts/cli.mjs merge-queue enqueue --wave <waveId> --strategy merge
node scripts/cli.mjs merge-queue retry <itemId>
```

## Account-bound members (aip)

Run a worker on one specific account managed by aip profiles (isolated `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, ...):

```json
{ "id": "codex-work", "driver": "aip-cli", "binaryOverride": "C:\\Users\\<you>\\.ai-profiles\\runtime\\aip.exe", "customArgs": ["codex/work"], "roles": ["dev"], "maxConcurrency": 2 }
```

- `binaryOverride` can be omitted when `aip` is on PATH. The runtime copy (created by `aip connect install`) is kept current by aip and never blocks rebuilding aip itself.
- Runs `aip exec <tool> <profile> --stream --cwd <worktree> --sandbox read-only|workspace-write`; z-crew still owns the worktree, review, verify and merge. Resume continues the same aip task session.
- Dispatch these members **by `memberId` only**. They are never chosen by `role`, never used as a `fallbackTo` target, and never fail over: `allowFallback` has no effect on them.
- A profile that hit a usage limit is refused by aip; the job fails with `errorKind: rate_limit` and aip's reason (retry time included). Pick another member yourself if you want to, or retry later on the same one.
- `permissionMode: "full"` is refused (aip never grants full access). z-crew keeps no cooldown for them; aip's cooldown is the source of truth (`aip list`).

## Notes

- Persistent state lives in `~/.z-crew/z-crew.db` (override with `ZCREW_DATA_DIR`).
- Override dashboard port with `ZCREW_PORT` (default `4789`).
- All `generic-cli` members support template tokens `{prompt}`, `{promptFile}`, `{model}`, `{cwd}`, `{permission}` in `customArgs`.
