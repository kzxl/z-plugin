---
id: mcp-server-protocol-craft
name: MCP Stdio Server Protocol Craft
description: Build clean zero-pollution JSON-RPC 2.0 MCP servers with compact schemas, safe errors, and manifest capability declarations.
domain: ai
facet: stack
scope: universal
composes_with: [llm-agent-tool-loop-safety, web-api-contract-validation]
overlaps_with: []
roles: [backend, architecture, bugfix]
extensions: [.mjs, .js, .ts, .py]
keywords: [mcp, stdio, jsonrpc, tool, schema, manifest, capability, plugin, server]
conflicts_with: []
priority: 77
card: |
  - MUST: Write ONLY valid JSON-RPC 2.0 messages to `stdout`; send all logs/diagnostics strictly to `stderr`.
  - MUST: Keep tool descriptions and `inputSchema` concise (token-efficient), declare cross-plugin deps in `z-plugin.manifest.json`, and return `isError: true` on failures.
  - DO NOT: Emit unhandled promise rejections, crash on blank/malformed stdin lines, or mutate existing tool schemas breaking callers.
  - VERIFY: Spawn the server in a test verifying `initialize`, `tools/list`, happy `tools/call`, and unknown-tool error.
---

# MCP Stdio Server Protocol Craft

## Checklist
- Ignore `notifications/initialized` without writing a response.
- Clamp pagination/budget limits inside handlers so callers cannot dump unbounded payloads into context.
- Keep zero external npm dependencies where Node 22+ built-ins suffice.
