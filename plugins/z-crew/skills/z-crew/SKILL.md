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
   - `zcrew_roster_add`: Register a new profile backed by a protocol driver (`claude-cli`, `codex-cli`, `grok-cli`, `gemini-cli`, `opencode-cli`, `generic-cli`, `mock`).
   - `zcrew_roster_update`: Tune `roles`, `model`, `priority`, `maxConcurrency`, `fallbackTo`, `enabled`, or `clearCooldown: true`.
   - `zcrew_roster_remove`: Remove an idle member and clear dangling `fallbackTo` references.
3. **Dispatch in parallel with isolation**:
   - Partition work into disjoint file scopes (`allowedFiles`) so parallel jobs merge cleanly.
   - Keep `isolation: "worktree"` (default for git repos). If the main repo already has uncommitted **tracked** changes, commit/stash them before `worktree` merge, or use `isolation: "direct"` for a single sequential worker only. (Unrelated untracked files do not block `merge` unless they collide with a merged path.)
   - Call `zcrew_dispatch` with either `memberId` or `role` (auto-routes to the highest-priority healthy member below `maxConcurrency`).
   - Leave `allowFallback: true` so rate limits, quota exhaustion, auth failures, sandbox errors, or crashes automatically cool down the failing member and fail over along the `fallbackTo` chain or sibling role members.
4. **Inspect & verify**:
   - Poll `zcrew_get_job` (or watch the live SSE dashboard at `http://127.0.0.1:4789`).
   - Inspect `zcrew_get_diff` before finalizing.
5. **Iterate or finalize**:
   - `zcrew_resume_job`: Send concise review feedback to continue the existing worker session/worktree.
   - `zcrew_finalize_job`: Merge (`action: "merge"`) or discard (`action: "discard"`).
   - `zcrew_cancel_job`: Kill an active worker process tree cleanly.

## CLI & Dashboard

For one mission that the crew should carry through automatically, submit `zcrew_dispatch` with `team: {}` and a repository-specific `verifyCommand`, or choose **Team Mission** in Tactical HQ. Supply `team.reviewerId` to choose a reviewer. Otherwise z-crew uses a separate member with the `review` role. The crew sends findings back to the editor for one automatic repair, reviews again, and runs verification on the reviewed worktree. Inspect the result before merging. If a handoff remains blocked, use the mission's Resume action after addressing the reported reason.

```powershell
node scripts/cli.mjs serve --port 4789
node scripts/cli.mjs roster health
node scripts/cli.mjs dispatch --role bugfix --repo E:/path/to/repo --prompt "Fix failing unit test"
node scripts/cli.mjs dispatch --team --role bugfix --repo E:/path/to/repo --prompt "Fix failing unit test" --verify "npm test"
```

## Notes

- Persistent state lives in `~/.z-crew/z-crew.db` (override with `ZCREW_DATA_DIR`).
- Override dashboard port with `ZCREW_PORT` (default `4789`).
- All `generic-cli` members support template tokens `{prompt}`, `{promptFile}`, `{model}`, `{cwd}`, `{permission}` in `customArgs`.
