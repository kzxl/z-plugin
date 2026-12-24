# Z-Gate Engineering Invariants

<!-- z-gate:begin -->
Z-GATE IS ACTIVE.

## 1. Asset-First Discovery (R_REUSE)
- Call `zgate_find_helpers` or inspect `Helpers/`, `Extensions/`, `Utils/`, and `Common/` before writing any utility or formatter.
- Before adding a cross-cutting hook (timing, logging, auth, caching), list the existing pipeline components in `Handlers/`, `Filters/`, and `Middleware/` and extend the matching one.

## 2. Net Engineering Value (R_NEV, R_CORE)
- Keep nesting <=3, preserve 100% test contracts, avoid >30% LOC bloat on refactors, and delete single-implementation `IFoo` wrappers.

## 3. Git & Safe Credentials (R_GIT, R_SEC)
- PreToolUse enforces targeted staging (blocks `git add -A`/`.`), secret guards (blocks `.env` reads/dumps), and Windows `Get-ChildItem -Hidden`.
- Commit atomically in the repo's format (`.project-rule.md` or recent `git log`; fallback Conventional Commits), without subjective self-praise (`R_PROOF`).
- Read `z-gate/references/safe-credentials.md` for silent checks/masked prompts, and `z-gate/references/partial-staging.md` when files hold unrelated user edits.
- For GitHub-hosted repos (issue, branch, docs sync, PR, merge, or tag/release), read `z-gate/references/github-workflow.md` before pushing, opening a PR, or releasing (`R_VER`).
<!-- z-gate:end -->
