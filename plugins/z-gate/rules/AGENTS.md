# Z-Gate Engineering Invariants

<!-- z-gate:begin -->
Z-GATE IS ACTIVE.

## 1. Asset-First Discovery (R_REUSE)
- Call `zgate_find_helpers` or inspect `Helpers/`, `Extensions/`, `Utils/`, and `Common/` before writing any utility or formatter.
- Before adding a cross-cutting hook (timing, logging, auth, caching), list the existing pipeline components in `Handlers/`, `Filters/`, and `Middleware/` and extend the matching one.

## 2. Net Engineering Value (R_NEV, R_CORE)
- Keep nesting <=3, preserve 100% test contracts, avoid >30% LOC bloat on refactors, and delete single-implementation `IFoo` wrappers.

## 3. Git & Safe Credentials (R_GIT, R_SEC)
- Atomic commits in the repository's own commit format (`.project-rule.md`, `GEMINI.md`, or recent `git log`); default to Conventional Commits (`<type>(<scope>): <subject>`) when none is defined. Targeted `git add <files>` only (never `git add -A`), and no subjective self-praise (`R_PROOF`).
- Never read `.env` or dump secret env vars into context; read `z-gate/references/safe-credentials.md` for silent exit-code checks and masked user prompts.
- When a file you must commit also holds the user's unrelated uncommitted edits, stage only your hunks; read `z-gate/references/partial-staging.md`.
<!-- z-gate:end -->
