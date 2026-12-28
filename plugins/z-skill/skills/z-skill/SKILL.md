---
name: z-skill
description: Portable multi-skill engineering library and deterministic orthogonal skill selector (`zskill_*` MCP tools & CLI). Use when discovering, composing, validating, distilling, or tuning tactical skills across AI coding agents.
---

# Z-Skill: Portable Library & Orthogonal Selector Engine

Equip AI agents with 1–3 complementary, non-overlapping portable skills within a strict token budget (`<= 550` tokens, `<10ms` deterministic routing).

## 3-Tier Progressive Disclosure
- **L0 (Index)**: Metadata (`id`, `domain`, `facet`, `scope`, `roles`, `extensions`, `keywords`, `composes_with`, `overlaps_with`, `conflicts_with`, `priority`) used for Unicode EN+VI matching.
- **L1 (Card)**: Dense `MUST` / `DO NOT` / `VERIFY` checklist (`<= 220` tokens) with cross-card bullet deduplication.
- **L2 (Full Body)**: Deep gotchas, patterns, and commands read on demand via `zskill_view(id)` or file path.

## Scopes & Portability
- **`library/` (`scope: universal`)**: Pure engineering playbooks usable in any repo. Enforced by Portability Lint (Groups A/B/C: zero absolute paths, internal tools, or episodic markers).
- **`.z-skills/` (`scope: repo`)**: Project-local overrides and distilled playbooks; supports `config.json` (`disable`, `pin`).

## MCP Tools (7)
- `zskill_select`: Greedy orthogonal composition (`stack` + `concern` + `workflow`) with `composes_with` synergy and `overlaps_with`/`conflicts_with` suppression.
- `zskill_list`: Filter skills by `domain`, `facet`, `role`, `extension`, or `query`.
- `zskill_view`: Read full L2 body and metadata for a skill `id`.
- `zskill_validate`: Audit catalog integrity, Portability Lint, L1 card caps, and graph symmetry.
- `zskill_record_outcome`: Record pass/fail with asymmetric attribution (`1/sqrt(k)` pass, `1/k` fail; skips infra errors).
- `zskill_stats`: Return domain/facet counts plus Yield telemetry (`topPerformers`, `needsTuning`, `toxicPairs`).
- `zskill_distill`: Discover recurring gotcha clusters or synthesize a sanitized `SKILL.md` into `.z-skills/` (`dry_run: true` by default).

## CLI
```powershell
z-plugin skill select --prompt "Fix SQL deadlock in .NET service" --files "OrderRepo.cs,query.sql" --role bugfix
z-plugin skill list --facet concern
z-plugin skill view dotnet-async-concurrency
z-plugin skill validate
z-plugin skill stats
z-plugin skill yield
z-plugin skill distill-candidates --min 3
```
