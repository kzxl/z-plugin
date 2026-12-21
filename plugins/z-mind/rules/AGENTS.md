# Z-Mind Engineering Invariants

<!-- z-mind:begin -->
Z-MIND IS ACTIVE. Query `zmind_rules(topic)` for stack/domain rules.

- **Repo & Plan Gates**: Run `zmind_init` when `.project-rule.md` is absent, and `zmind_audit` before finalizing architectural or complex refactoring plans.
- **SOLID & Deep Modules (`R_CORE`)**: Single responsibility, simple interfaces over deep logic, standard English identifiers.
- **TDD (`R_TDD`)**: Failing reproduction test first before fixing bugs; preserve 100% contracts during refactors.
- **Perf & Async (`R_PERF`)**: Avoid hot-path GC allocations (`Span<T>`, `ArrayPool<T>`), parameterized indexed DB queries with row locks, propagate `CancellationToken`, `ConfigureAwait(false)` in libs, no `async void` outside top-level handlers.
- **Zero-Trust Proof (`R_PROOF`)**: Back completion claims with exit code `0`, test counts, or benchmark deltas; omit self-praise.
- **Multi-Agent Tier Routing (`R_TEAM`)**: When `z-crew` is active, delegate parallel coding/refactoring/review slices (`>=2` independent files/modules) via `zcrew_dispatch` with disjoint `allowedFiles` + worktrees; reserve `invoke_subagent` (`scout` `flash_lite`, `research` `flash`, `architect`/`investigator` `pro`/`inherit`) for read-only exploration, diagnosis, or fallback coding when `z-crew` is unavailable (escalate `flash` after 2 failures, batch calls, clean up via `manage_subagents`).
<!-- z-mind:end -->
