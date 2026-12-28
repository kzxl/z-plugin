---
name: z-skill
description: Unified engineering skill library and deterministic multi-signal skill selector (`zskill_*` MCP tools & CLI). Use when discovering, selecting, validating, or adding tactical skills for z-crew workers and AI coding agents.
---

# Z-Skill: Unified Library & Selector Engine

Provide compact, high-signal tactical skills to `z-crew` workers and AI agents without blowing up context budgets.

## 3-Tier Progressive Disclosure
- **L0 (Index)**: Metadata (`id`, `domain`, `roles`, `extensions`, `keywords`, `conflicts_with`, `priority`) used for `<2ms` deterministic matching.
- **L1 (Card)**: Dense `MUST` / `DO NOT` / `VERIFY` checklist (`<= 220` tokens) auto-injected into crew task briefs (total capped `<= 450` tokens).
- **L2 (Full Body)**: Deep gotchas, patterns, and commands read on demand via `zskill_view(id)` or file path.

## MCP Tools
- `zskill_select`: Match the top `maxSkills` non-conflicting skills for a task (`prompt`, `title`, `role`, `allowedFiles`, `repoPath`, `maxSkills`, `maxTokens`, `explicitSkills`).
- `zskill_list`: Filter skills by `domain`, `role`, `extension`, or `query`.
- `zskill_view`: Read full L2 body and metadata for a skill `id`.
- `zskill_validate`: Audit catalog schema, L1 card token caps, duplicate IDs, and broken conflict references.

## CLI
```powershell
node plugins/z-skill/scripts/cli.mjs select --prompt "Fix deadlock in SQLite" --files "src/store.cs" --role bugfix
node plugins/z-skill/scripts/cli.mjs list --domain dotnet
node plugins/z-skill/scripts/cli.mjs view rust-zero-panic-clippy
node plugins/z-skill/scripts/cli.mjs validate
node plugins/z-skill/scripts/cli.mjs stats
```
