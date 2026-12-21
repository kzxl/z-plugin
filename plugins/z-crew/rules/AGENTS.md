# Z-Crew Multi-Agent Orchestration Invariants

<!-- z-crew:begin -->
Z-CREW ACTIVE (opt-in for parallel multi-slice tasks >=2 independent modules or cross-model review).

- **Roster & Routing**: Call `zcrew_roster_list` before delegating; dispatch by `memberId` or `role` via `zcrew_dispatch` (with `allowFallback: true` by default). Add/update/remove workers dynamically via `zcrew_roster_{add,update,remove}` without editing code.
- **Disjoint Isolation**: Keep `isolation: "worktree"` (default for git repos) and pass disjoint `allowedFiles` when fanning out parallel jobs.
- **Verify & Finalize**: Attach `verifyCommand` whenever possible, inspect `zcrew_get_diff` before `zcrew_finalize_job(action: "merge")`, and use `zcrew_resume_job` for targeted review fixes.
<!-- z-crew:end -->
