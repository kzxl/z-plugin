# GitHub Source Management Workflow (`R_GIT`, `R_VER`)

Standard lifecycle for repositories whose `origin` remote points to GitHub (`github.com` or GitHub Enterprise).

## Scope & Stop Conditions

- **Applies when:** `git remote get-url origin` resolves to a GitHub host and the task ships code, rules, manifests, or docs.
- **Skip when:** the repository is local-only (no GitHub remote), the task is read-only Q&A/exploration, or the user explicitly scopes work to local edits only.
- **Authorization:** run `git push`, `gh pr merge`, `git tag`, and `gh release create` only when requested by the user or governed by an approved workflow.
- **Check auth silently (`R_SEC`):** verify CLI access with `gh auth status` without printing tokens or dumping environment variables.

## Decision Table

| Stage | Do | Never | Verify |
| :--- | :--- | :--- | :--- |
| **1. Issue & Branch** | Create or link an Issue (`gh issue create`), then branch off default branch (`feat/<slug>`, `fix/<slug>`, `docs/<slug>`, `chore/<slug>`). | Commit non-trivial changes directly on `main`/`master`. | `gh issue view <id>` and `git branch --show-current`. |
| **2. Staging & Commits (`R_GIT`)** | Stage exact paths (`git add <files>`); write atomic Conventional Commits (`<type>(<scope>): <subject>`). Keep functional commits separate from `chore(release)` bump commits. | Use `git add -A` / `git add .`, include unrelated untracked workspace files, or bundle independent features into one commit. | `git status --short` and `git log -n 5 --oneline`. |
| **3. Docs & Contract Sync** | Update affected docs (`CHANGELOG.md`, `ROADMAP.md`, `README*`, `SKILL.md`, `AGENTS.md`) and run repo sync/build generators (e.g. `sync:shared`, `sync:version`, `build:manifests`) before opening the PR. | Ship behavior, tool-count, or schema changes with stale docs, manifests, or version strings. | Repo manifest/version/sync checks exit `0`. |
| **4. Pull Request & Review (`R_PROOF`)** | Open a PR (`gh pr create`) with `Closes #<id>`, concise delta summary, and empirical verification evidence matching CI env flags. Run `zgate_review` for zero `P0` findings. | Include subjective self-praise, hide skipped/env-dependent gates, or open a PR with unverified edits. | `gh pr view <num>` shows `Closes #<id>` and concrete test counts. |
| **5. Merge & Sync** | Merge via `gh pr merge <num> --merge --delete-branch` (or `--squash` if repo convention requires) only after required checks pass. Checkout default branch and `git pull origin <default>`. | Force-push default branch or leave merged feature branches/issues dangling. | `gh pr view <num> --json state,mergedAt` (`MERGED`) and `gh issue view <id> --json state` (`CLOSED`). |
| **6. Tag & GitHub Release (`R_VER`)** | Bump SemVer SSoT, sync manifests/tables, update `CHANGELOG.md`, commit `chore(release): bump vX.Y.Z ...`, push to default branch, create annotated tag `git tag -a vX.Y.Z -m "Release vX.Y.Z"`, push tag, and publish `gh release create vX.Y.Z`. | Move, delete, or reuse a published version tag. Use forward-only patch/minor reverts for rollbacks. | `gh release view vX.Y.Z --json tagName,url`. |

## Ordered 6-Step Checklist

1. **Issue & Branch:** Confirm `gh auth status` exits `0` and `git status --short` reveals any pre-existing untracked files to leave untouched. Create/locate the Issue and switch to a scoped branch off the default branch.
2. **Implement & Verify:** Write minimal changes and tests, run repo lint/build/test commands matching `.github/workflows/*.yml` env flags, and confirm exit code `0`.
3. **Sync Docs & Contracts:** Update `CHANGELOG.md` (release or notable behavior changes), `ROADMAP.md` (milestones), `README*`, and affected `SKILL.md` / `AGENTS.md`. Run repo sync/manifest generators and re-verify exit `0`.
4. **Commit Atomically:** Stage exact file paths (read [partial-staging.md](partial-staging.md) when a file mixes your changes with unrelated user edits). Commit functional changes separately from `chore(release)` version bumps.
5. **PR & Merge:** Push branch, open PR with `Closes #<id>` and verification summary, resolve any review findings or CI failures, merge into default branch with `--delete-branch`, then switch back and `git pull`.
6. **Release (only when shipping a version):** Confirm release readiness via `pre-release-checklist`, tag `vX.Y.Z` on the merged default branch commit, push the tag, and run `gh release create vX.Y.Z --title "<name> vX.Y.Z" --notes "<changelog notes>"`.

## Reporting Contract (`R_PROOF`)

Report:
- **Issue / PR / Release URLs** and final states (`CLOSED`, `MERGED`, tag name).
- **Exact commit SHAs** and untouched untracked workspace files.
- **Verification commands** with pass/fail/skip counts and any CI-parity env flag used (for example `ZVISION_SKIP_GUI=1`).
