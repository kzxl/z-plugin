# Z-Skill

Unified multi-domain engineering skill library and deterministic multi-signal skill selector for `z-plugin`, `z-crew`, and `z-runtime`.

## Features
- **36 curated technical skills** across 10 domains (`dotnet`, `rust`, `web`, `database`, `game`, `testing`, `security`, `architecture`, `ai`, `devops`) in `library/`.
- **Auto-discovery** of existing `plugins/*/skills/*/SKILL.md` skills and repo-local `.z-skills/` or `.agents/skills/` overrides.
- **Deterministic `<2ms` selector** (`scripts/lib/skill-router.mjs`) combining file extensions, agent role, EN/VI keywords, trigram Dice similarity, repo stack fingerprints, priority, and bidirectional `conflicts_with` exclusion.
- **Strict L0/L1/L2 token discipline**: only compact L1 cards (`<= 450` tokens total by default) are injected into `z-crew` prompts; full L2 bodies are loaded on demand.

## Validation & Tests
```powershell
node plugins/z-skill/scripts/cli.mjs validate
node --test plugins/z-skill/test/z-skill-test.mjs
```
