---
id: llm-agent-tool-loop-safety
name: LLM Agent & ReAct Tool-Loop Safety
description: Design bounded ReAct loops with circuit breakers, per-execution state isolation, strict JSON parsing, and timeout caps.
domain: ai
facet: stack
scope: universal
roles: [backend, architecture, review]
extensions: [.cs, .mjs, .ts, .py]
keywords: [agent, react, tool calling, loop, circuit breaker, parser, llm, orchestration, timeout, fallback]
composes_with: [mcp-server-protocol-craft, prompt-cache-context-diet, observability-structured-logging]
overlaps_with: []
conflicts_with: []
priority: 80
card: |
  - MUST: Bound agent iterations and runtime timeouts; isolate per-execution state so concurrent runs never bleed memory.
  - MUST: Treat malformed JSON/tool outputs as explicit errors (never silently convert parse failure into `pass` or `proceed`).
  - DO NOT: Execute destructive tools without explicit confirmation gates or trust model-generated file paths without root checks.
  - VERIFY: Test max-step termination, malformed JSON handling, and retry anti-thrashing guards.
---

# LLM Agent & ReAct Tool-Loop Safety

## Tactics
- Track consecutive error digests + state hashes to stop no-op repair loops early.
- Separate permanent failures (`402` billing / `403` auth) from transient `429` rate limits when assigning cooldown tiers.
- Cap tool output returned to the LLM to preserve context budget.

## When NOT to Use
- Deterministic pipelines without model-driven tool selection.
