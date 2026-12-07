# Z-Brain Operational Rules

- **PRE-Task (`zbrain_fetch`)**: Before refactoring, features, non-trivial bugfixes, or architecture work, read the **L0 Index** first; call `zbrain_view(id)` only when summaries lack needed details.
- **Repo Wiki (`zbrain_wiki`)**: Read L0 map (`action:"map"`) before exploring unfamiliar repos; refresh `[STALE]` modules after architectural edits.
- **POST-Task (`zbrain_harvest`)**: After verified fixes/tasks, call `zbrain_harvest(lesson: "<problem> | <cause> | <fix>", tags: [>=1 domain, >=1 tech], project, evidence)`; set `trust_level: "verified_fact"` only with passing tests.
- **Compaction & Distillation (`R_ACP`)**: Distill `>=3` recurring patterns via `zbrain_compact` or package repeated multi-step workflows into skills via `z-distill`. Read `z-brain/references/diagnostics.md` if SQLite WAL/workspace issues occur.
