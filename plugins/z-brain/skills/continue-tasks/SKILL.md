---
name: continue-tasks
description: Pick up unfinished tasks from previous sessions by scanning plans, workspace handovers, git status, and z-brain memory before resuming execution. Use when the user asks to continue previous work, resume pending tasks, or inspect unfinished state after a break or restart.
---

# Continue Tasks

**Goal:** Resume unfinished work deterministically after a session break or restart without re-reading the entire codebase.

## 1. Scan Existing State (Parallel)
1. **Git state:** `git status --short`, `git diff --stat`, `git stash list`.
2. **Plans & handovers:** Check `.agent/plans/*.md`, `**/TODO*.md`, `**/PLAN*.md`, and any active workspace handover state (`zbrain_fetch` / `zbrain_timeline`).
3. **Recent edits:** Call `zbrain_changes` or `zbrain_history` for recently modified files if context is thin.

## 2. Prioritize & Confirm
Present a compact status table and resume **one task at a time**:

| # | Task | Source | State | Next Action |
| :-: | :--- | :--- | :--- | :--- |

- Auto-resume when only one clear unfinished task exists; otherwise let the user pick.

## 3. Execute & Update
- Read the active plan/diff around the last completed step only (use `outline` / bounded `read_file`).
- Continue from the next unchecked step and update checkboxes/state as steps complete.
- Never discard uncommitted user edits without explicit confirmation (`R_GIT`).
