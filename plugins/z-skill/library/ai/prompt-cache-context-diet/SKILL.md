---
id: prompt-cache-context-diet
name: Prompt Cache & Context-Diet Engineering
description: Keep static prompt heads byte-identical for KV cache hits and apply L0/L1/L2 progressive disclosure to cut token spend.
domain: ai
facet: concern
scope: universal
composes_with: [llm-agent-tool-loop-safety, mcp-server-protocol-craft]
overlaps_with: []
roles: [architecture, backend, refactor]
extensions: [.mjs, .ts, .md, .cs]
keywords: [token, prompt, cache, context diet, progressive disclosure, l0, l1, l2, budget, compact, truncate]
conflicts_with: []
priority: 75
card: |
  - MUST: Place static directives byte-identically at the prompt head (no timestamps/GUIDs/nonces before dynamic user content).
  - MUST: Prefer L0 index -> L1 compact summary -> L2 full read-on-demand instead of stuffing raw files or pretty-printed JSON into prompts.
  - DO NOT: Dump full logs or bloated JSON trees when a compact text tree or exact line slice answers the question.
  - VERIFY: Measure estimated token footprint before and after; enforce hard caps with clean truncation markers.
---

# Prompt Cache & Context-Diet Engineering

## Tactics
- Use `outline` / bounded `search` (`<= 30` matches) before reading specific line ranges.
- Write large audit/review outputs to files and pass only compact summaries back into chat context.
- Cap injected skill cards at `<= 450` tokens total per task dispatch.
