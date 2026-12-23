# Z-Crew Multi-Agent Orchestration Invariants

<!-- z-crew:begin -->
Z-CREW IS ACTIVE — **Default Boss-Delegation Mode**.

- **Auto-Delegate Multi-Slice Work**: For coding, refactoring, feature, or review tasks touching `>=2` independent files/modules (or needing cross-model review), act as **Orchestrator/Boss** by default instead of editing all files directly: call `zcrew_roster_list`, partition disjoint `allowedFiles`, and fan out parallel `zcrew_dispatch` jobs (e.g. `claude-lead` for architecture/backend, `codex-dev` for bugfix/test/UI, `opencode-dev` for secondary parallel slices, `codex-reviewer` for read-only review) with `allowFallback: true`.
- **Direct Escape Hatch**: Execute directly without `z-crew` ONLY for trivial 1-file quick edits, pure Q&A/read-only exploration, small config/rule hotfixes, or when the user explicitly requests direct handling.
- **Disjoint Isolation & Dirty Tree**: Keep `isolation: "worktree"` (default for git repos) with disjoint `allowedFiles` for parallel jobs. If the main repo already has uncommitted tracked edits, commit/stash first or use `isolation: "direct"` for a single sequential worker only.
- **Verify, Iterate & Proactive Delivery**: Attach `verifyCommand` whenever possible (and `onComplete: "enqueue_merge"` for verified worktree auto-merge into Refinery), prefer `cli.mjs watch --wave <id> --ack` background wakeup or `ZCREW_CHANNEL=1` pushes over repeated `zcrew_wait` calls, check `zcrew_inbox` for unacked transitions, inspect `zcrew_get_diff` before `zcrew_finalize_job(action: "merge")`, use `zcrew_resume_job` for review fixes, and manage workers dynamically via `zcrew_roster_{add,update,remove}`.
<!-- z-crew:end -->
