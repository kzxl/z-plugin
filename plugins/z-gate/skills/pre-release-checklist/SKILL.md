---
name: pre-release-checklist
description: Parallel pre-release verification gate checking code review, security, clean build, automated tests, database migrations, and dependency health before shipping. Use when the user asks to run a pre-release check or verify release readiness.
---

# Pre-Release Verification Checklist

**Goal:** Gate production releases with empirical checks (`GO` vs `BLOCKED`) across code quality, build, tests, migrations, and dependencies.

## 1. Parallel Verification Matrix

Run or inspect each gate and record concrete evidence (exit codes, counts, findings):

1. **Code Quality & Security (`zgate_review`):** Zero unresolved `P0` security/concurrency blockers across pending release changes; check installed domain DLCs (`dlc-erp`, `dlc-security`, `dlc-desktop-devexpress`) and `git status` for stray files.
2. **Clean Build (`build`):** Release configuration builds with exit code `0` and zero new compiler warnings.
3. **Automated Tests (`run`):** Full unit and integration test suites pass (`exit 0`, `0 failed`).
4. **Database & Migrations:** Forward migration scripts verified; backward rollback path documented; no destructive `DROP` without quarantine.
5. **Dependencies & Config (`R_PKG`):** Zero hardcoded local drive paths, zero committed secrets/`.env`, and release version/tag consistency verified.
6. **Docs, Manifests & GitHub Release (`R_GIT`, `R_VER`):** Verify `CHANGELOG.md`, `ROADMAP.md`, `README*`, and synced manifests/versions match the target release; on GitHub-hosted repos, confirm the PR is merged into the default branch with `Closes #<id>` and follow `z-gate/references/github-workflow.md` for annotated `vX.Y.Z` tag and `gh release create`.

## 2. Output Format

Report a concise markdown scorecard:

- **Status:** `READY` or `BLOCKED (<N> blocker(s))`
- **Gate Table:** `Gate | Status | Evidence | Action`
- **Blockers (Must Fix):** numbered list with `file:line` pointers
- **Warnings (Recommended):** non-blocking follow-ups

Only report `READY` when every blocking gate has empirical `exit 0` proof from the current state.
