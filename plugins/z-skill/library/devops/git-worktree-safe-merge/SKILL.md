---
id: git-worktree-safe-merge
name: Git Worktree Isolation & Safe Targeted Staging
description: Work cleanly in parallel git worktrees with disjoint allowedFiles, targeted staging, and conflict-safe merges.
domain: devops
facet: workflow
scope: universal
composes_with: [ci-build-release-hygiene, adversarial-diff-review]
overlaps_with: []
roles: [backend, frontend, devops, refactor]
extensions: [.yml, .yaml, .ps1, .sh]
keywords: [git, worktree, branch, merge, rebase, conflict, stage, commit, dirty tree, refinery]
conflicts_with: []
priority: 79
card: |
  - MUST: Stage ONLY exact task files (`git add <file1> <file2>`); preserve unrelated uncommitted user edits untouched.
  - MUST: Keep parallel worktree slices strictly disjoint in `allowedFiles` and inspect `git diff --stat` before merging.
  - DO NOT: Run `git add -A`, `git add .`, `git reset --hard`, or `git push --force` without explicit approval.
  - VERIFY: Confirm `git status` shows only intended changes and tests pass on the merged tree.
---

# Git Worktree Isolation & Safe Targeted Staging

## Gotchas
- On Windows repos with submodules/local Cargo patches, run full verification in the main checkout after copying/merging scoped files if the worktree lacks local deps.
- Use atomic Conventional Commits (`feat(...)`, `fix(...)`, `chore(...)`) describing facts without self-praise.
