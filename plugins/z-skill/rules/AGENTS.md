# Z-Skill Operational Rules

- **L0/L1/L2 Progressive Disclosure**: Inject only compact L1 `card` briefs (`<= 450` tokens total, max 2–3 skills) into crew task prompts; read the full L2 `SKILL.md` only on demand.
- **Deterministic Routing (`capability:skill-router`)**: Let `z-crew` and `z-runtime` auto-select skills from file extensions, role, EN/VI keywords, trigram similarity, and repo fingerprints.
- **Validate Before Shipping**: Run `node plugins/z-skill/scripts/cli.mjs validate` after adding or editing any skill; keep curated L1 cards `<= 220` tokens with concrete `MUST`, `DO NOT`, and `VERIFY` bullets.
