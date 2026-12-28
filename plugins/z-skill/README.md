# Z-Skill

Portable multi-skill engineering library and deterministic orthogonal skill selector for `z-plugin`, `z-crew`, `z-runtime`, and any MCP-compatible AI coding agent.

## Architecture: 3-Tier Progressive Disclosure
- **L0 (Index)**: Compact frontmatter metadata (`id`, `domain`, `facet`, `scope`, `roles`, `extensions`, `keywords`, `composes_with`, `overlaps_with`, `conflicts_with`, `priority`) used for `<5ms` deterministic routing across all 86 skills.
- **L1 (Card)**: Dense `MUST` / `DO NOT` / `VERIFY` checklist (`<= 220` tokens per card, `<= 550` tokens combined default budget) with cross-card bullet deduplication and **slim-card fallback** (~60–80 tokens) under tight budgets.
- **L2 (Full Body)**: Deep gotchas, concrete patterns, and verification steps loaded strictly on demand via `zskill_view(id)` or the linked file path.

## Catalog Overview (86 Skills)
- **64 universal curated skills (`library/`, `scope: universal`)** across 14 domains:
  - `dotnet` (9), `web` (7), `rust` (6), `database` (6), `devops` (5), `testing` (4), `go` (4), `mobile` (4), `python` (4), `embedded-media` (4), `security` (3), `ai` (3), `game` (3), `architecture` (2)
- **22 auto-discovered sibling plugin skills** (`plugins/*/skills/*/SKILL.md`).
- **Repo-local overrides (`.z-skills/` or `.agents/skills/`, `scope: repo`)**: Highest precedence layer. Supports `.z-skills/config.json`:
  ```json
  { "disable": ["winforms-devexpress-craft"], "pin": ["my-repo-rule"] }
  ```

## Orthogonal Multi-Skill Composition
Tasks rarely fit a single dimension. `selectSkills` iteratively selects **1–3 complementary skills** across facets (`stack` + `concern` + `workflow`):
- **Anchor**: Picks the highest-scoring candidate (`baseScore >= 3.0`) matching file extensions, role, Unicode EN/VI keywords (NFC + NFD accent-folded, `đ -> d`), trigram Dice similarity, and repo stack fingerprints.
- **Iterative marginal scoring**:
  - `composes_with` synergy boost (`+2.5` first edge, `+1.0` second edge, capped at `+3.5` when `baseScore >= 1.5`).
  - Orthogonal facet diversity bonus (`+1.5`).
  - Hard exclusion of bidirectional `conflicts_with` and same-facet `overlaps_with`.
  - Redundancy penalties for same `(domain, facet)` (`-4.0`), cross-domain same facet (`-1.5`), and keyword Jaccard `> 0.6` (`-2.0`).
- **Noise guards**: Negation window (`not`, `no`, `without`, `avoid`, `never`, `khong`, `ko`, `dung`, `bo`, `tranh`), ambiguous 2-character token gating (`ai`, `go`, `c`), and strict round gates so weak secondary skills are never forced into the brief (`compositionStop: 'gate' | 'budget' | 'limit'`).

## 3-Layer Portability Lint
`validateSkillCatalog()` separates universal playbooks from project context and episodic memory:
- **Group A (hard leak — error in `library/` and `.z-skills/`)**: absolute Windows/POSIX/UNC paths, loopback ports, private IPs, secrets, internal hosts.
- **Group B (ecosystem coupling — error in `library/`, warn in `.z-skills/`)**: internal plugin/project names and rule IDs.
- **Group C (episodic markers — error in both)**: job IDs, commit SHAs, ISO dates, and incident narrative (`we fixed`, `last sprint`, `hôm qua`). Store these in episodic memory (`z-brain`), not skill files.
- **Domain identifier heuristic**: Flags repeated domain-specific class names inside `library/` cards.

## Asymmetric Skill Yield & Sanitized Distiller
- **Yield Feedback Loop (`~/.z-plugin/skill-yield.sqlite`, override via `ZSKILL_YIELD_DB`)**:
  - Records pass/fail outcomes with asymmetric co-equipped attribution: **`1 / sqrt(k)` on pass**, **`1 / k` on fail**.
  - Skips infrastructure failures (`quota`, `auth`, `timeout`, `network`, `rate_limit`, `sandbox`).
  - Applies Laplace-smoothed ranking adjustment in `[-1.8, +1.8]` once `rawRuns >= 3`.
  - Surfaces `needsTuning` skills (`rawRuns >= 4` and pass rate `< 50%`) and `toxicPairs` (pairs failing `>= 60%` together while passing `>= 60%` solo).
- **Safe Distiller (`scripts/lib/skill-distiller.mjs`)**: Clusters recurring memory atoms, redacts Group A leaks, rejects Group C episodic text and prompt-injection strings, quotes YAML safely, and writes distilled playbooks to repo-local `.z-skills/` (`dry_run: true` by default).

## MCP Tools (7)
| Tool | Purpose |
| :--- | :--- |
| `zskill_select` | Select 1–3 complementary non-overlapping skills with L1 budget clamping, negation guard, and slim-card fallback. |
| `zskill_list` | Filter skills by `domain`, `facet`, `role`, `extension`, or `query`. |
| `zskill_view` | Inspect full L2 markdown body and metadata of a skill by `id`. |
| `zskill_validate` | Audit catalog integrity, Portability Lint, L1 card caps (`<= 220` tok), and graph symmetry. |
| `zskill_record_outcome` | Record pass/fail outcomes with asymmetric co-equipped attribution (`errorKind` skips infra failures). |
| `zskill_stats` | Return domain/facet breakdown plus Yield telemetry (`topPerformers`, `needsTuning`, `toxicPairs`). |
| `zskill_distill` | Discover gotcha clusters (`candidates`) or synthesize a sanitized `SKILL.md` (`synthesize`, `dry_run: true`). |

## CLI
```powershell
z-plugin skill select --prompt "Fix SQL deadlock in .NET service" --files "OrderRepo.cs,query.sql" --role bugfix
z-plugin skill list --facet concern
z-plugin skill view dotnet-efcore-query-hygiene
z-plugin skill validate
z-plugin skill stats
z-plugin skill yield
z-plugin skill distill-candidates --min 3
```

## Validation & Tests
```powershell
node plugins/z-skill/scripts/cli.mjs validate
node --test plugins/z-skill/test/z-skill-test.mjs
node --test plugins/z-skill/test/z-skill-golden-test.mjs
```
