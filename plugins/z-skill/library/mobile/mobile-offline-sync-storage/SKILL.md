---
id: mobile-offline-sync-storage
name: Mobile Offline-First Sync & Secure Storage
description: Design resilient offline queues, idempotent sync, conflict resolution, and encrypted credential storage on mobile apps.
domain: mobile
facet: concern
scope: universal
roles: [backend, architecture, security]
extensions: [.dart, .kt, .swift, .sql]
keywords: [offline, sync, queue, conflict resolution, room, drift, sqlite, keystore, keychain, idempotency, mobile]
composes_with: [flutter-state-frame-budget, android-kotlin-coroutines-lifecycle, security-owasp-injection-guard]
overlaps_with: []
conflicts_with: []
priority: 76
card: |
  - MUST: Persist outbound mutations locally with a client-generated UUID idempotency key before attempting network sync; retry with exponential backoff + jitter.
  - MUST: Store tokens/secrets in OS Keystore/Keychain (never plain SharedPreferences or unencrypted SQLite columns).
  - DO NOT: Drop failed sync operations silently or overwrite newer server edits with stale offline payloads without a conflict strategy.
  - VERIFY: Test airplane-mode writes, reconnect replay, duplicate retry dedupe, and schema migration upgrades.
---

# Mobile Offline-First Sync & Secure Storage

## Patterns
- Define explicit conflict resolution per entity (LWW timestamp with server clock, field merge, or user prompt).
- Keep sync batches small and transactional so partial network drops leave local state consistent.
- Separate UI read cache from authoritative pending-mutation outbox tables.

## When NOT to Use
- Purely stateless read-only viewers with no local persistence or mutations.
