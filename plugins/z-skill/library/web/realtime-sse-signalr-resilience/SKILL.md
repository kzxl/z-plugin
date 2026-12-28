---
id: realtime-sse-signalr-resilience
name: Realtime SSE & SignalR Resilience
description: Reliable reconnect, heartbeats, backpressure channels, and cleanup for SSE streams and ASP.NET Core SignalR hubs.
domain: web
facet: concern
scope: universal
composes_with: [node-esm-zero-dep-server, react-4state-anti-slop]
overlaps_with: []
roles: [backend, frontend, bugfix]
extensions: [.ts, .tsx, .mjs, .cs]
keywords: [sse, eventsource, signalr, websocket, realtime, heartbeat, reconnect, channel, backpressure, hub]
conflicts_with: []
priority: 75
card: |
  - MUST: Guard SSE reconnect timers with a `closed` flag cleared on `req.on('close')` / unmount; emit periodic `: heartbeat` comments.
  - MUST: Decouple high-frequency ticks (e.g. 60Hz) from SignalR/DB I/O using bounded `DropOldest` channels.
  - DO NOT: Block simulation loops awaiting network broadcasts or leak open upstream HTTP sockets after client disconnect.
  - VERIFY: Test client disconnect, upstream restart recovery, and fallback polling behavior.
---

# Realtime SSE & SignalR Resilience

## Checklist
- Pair `EventSource` with a lightweight fallback poll (e.g., 10s) for degraded network states.
- Validate hub payloads server-side with hub filters/guards and never trust client timestamps or rates.
- Avoid spamming React state updates per packet; coalesce or throttle UI state emissions.
