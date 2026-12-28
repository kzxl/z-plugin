---
id: secret-hygiene-credentials
name: Secret Hygiene & Safe Credentials
description: Prevent committing, logging, or leaking API keys, tokens, passwords, connection strings, or .env files.
domain: security
facet: concern
scope: universal
composes_with: [docker-multistage-minimal-image, observability-structured-logging, security-owasp-injection-guard]
overlaps_with: []
roles: [security, review, devops, backend]
extensions: [.env, .json, .toml, .yml, .yaml, .cs, .mjs, .rs]
keywords: [secret, token, password, api key, credential, env, vault, redact, leak, mật khẩu, khóa]
conflicts_with: []
priority: 85
card: |
  - MUST: Redact secrets/passwords in logs, `Debug`/`ToString` impls, error messages, and verification excerpts; store credentials via vaults/env vars.
  - MUST: Keep `.env`, keystores, and token files gitignored; use silent checks / masked prompts when checking auth.
  - DO NOT: Hardcode API keys, connection passwords, or read/dump `.env` values into reports or commits.
  - VERIFY: Scan staged diffs for key prefixes, `password=`, `secret`, or bearer literals before committing.
---

# Secret Hygiene & Safe Credentials

## Checklist
- Prefer `RuntimeSecret` / zeroizing wrappers in Rust and secure vaults over plaintext JSON config files.
- Bind AAD/context when encrypting stored credentials so ciphertext cannot be swapped across profiles.
- Confirm `.gitignore` excludes `*.pem`, `*.pfx`, `*.keystore`, `.env*`, and local SQLite caches.
