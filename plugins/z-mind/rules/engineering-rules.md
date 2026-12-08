---
trigger: model_decision
description: Core engineering rules index and dynamic extension rule catalog across invariants, languages, architecture, cognition, database, and operations.
---

# Engineering Rules Index (Z-Mind)

Canonical definitions live in `zmind_rules(topic)` (SSoT in `scripts/lib/rules.mjs`). Query by rule code, category, or tag instead of loading unrelated language stacks into context.

- **1. Universal Core Invariants (`invariants`)**: `R_CORE`, `R_TDD`, `R_PERF`, `R_GIT`, `R_NEV`, `R_PROOF`, `R_REUSE`, `R_TEAM`, `R_CACHE`, `R_ACP`
- **2. Languages & Runtime Stacks (`lang`)**: `R_NODE`, `R_REACT`, `R_CS`, `R_WPF`, `R_GO`, `R_PHP`, `R_CPP`, `R_ANDROID`, `R_GAME`, `R_GODOT`, `R_EMBEDDED`, `R_RUST`, `R_PY`
- **3. Architecture & Design (`arch`)**: `R_API`, `R_UNIVERSE`, `R_EVT`, `R_RES`, `R_PIPE`, `R_STATE`, `R_ENG_OS`, `R_ROUTE`
- **4. Cognitive & Empirical (`cognition`)**: `R_ACT`, `R_RESEARCH`, `R_RES_MEM`, `R_DEAD_LOOP`, `R_BUDGET`, `R_INFO_GAIN`, `R_QGEN`, `R_COG_LOOP`, `R_PRE_MORTEM`, `R_EPISTEMIC`
- **5. Database & Domain Extensions (`domain`)**: `R_DB` (core); domain packs such as `R_DOMAIN_*` load dynamically from installed extensions (e.g. `extensions/dlc-erp`).
- **6. Operations, Security, UI & Governance (`ops`)**: `R_PUB`, `R_SEC`, `R_LLM_GOV`, `R_LICENSE`, `R_BENCH`, `R_PENTEST`, `R_PKG`, `R_SEC_STD`, `R_UI`, `R_REVERSE`, `R_VER`, `R_ANTI_SLOP`

## Usage
- Lookup one rule or stack: `zmind_rules(topic: "R_CS")` or `zmind_rules(topic: "csharp")`
- Lookup a pillar: `zmind_rules(topic: "invariants")` or `zmind_rules(topic: "domain")`
- Full catalog dump (only if needed): `zmind_rules(topic: "all")`

