# Z-Skill Operational Rules

<!-- z-skill:begin -->
- **L0/L1/L2 Progressive Disclosure**: Inject only compact L1 `card` briefs (`<= 550` tokens total, max 1–3 complementary skills) into task prompts; read the full L2 `SKILL.md` only on demand.
- **Orthogonal Composition (`capability:skill-router`)**: Combine complementary facets (`stack` + `concern` + `workflow`) using `composes_with` synergy while blocking `conflicts_with` and same-facet `overlaps_with`; never force weak secondary skills.
- **Portability First**: Keep curated `library/` skills universal with zero internal repo paths, local tool names, or episodic dates/commit SHAs. Place repo-specific rules in `.z-skills/` (`scope: repo`) and incident history in episodic memory.
- **Validate & Feed Yield**: Run `node plugins/z-skill/scripts/cli.mjs validate` after adding or editing any skill (must pass Portability Lint with 0 errors and L1 cards `<= 220` tokens). Use `zskill_record_outcome` (asymmetric `1/sqrt(k)` pass, `1/k` fail) to calibrate routing over time.
<!-- z-skill:end -->
