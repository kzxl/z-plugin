---
id: go-cli-crossplatform-windows
name: Cross-Platform Go CLI & Windows Hygiene
description: Build reliable Go CLIs working identically on Windows and POSIX with filepath safety, exec argument arrays, and atomic writes.
domain: go
facet: stack
scope: universal
roles: [backend, bugfix, devops]
extensions: [.go]
keywords: [go, golang, cli, windows, filepath, os exec, crlf, atomic write, signal, cross-platform]
composes_with: [go-zero-alloc-io, security-owasp-injection-guard, powershell-windows-automation-safe]
overlaps_with: []
conflicts_with: []
priority: 78
card: |
  - MUST: Use `filepath.Join` / `filepath.Clean` for OS paths and `path.Join` for URLs; handle CRLF (`\r\n`) cleanly when parsing text.
  - MUST: Invoke external commands via `exec.CommandContext(ctx, bin, args...)` without shell wrapping; write config/state files via temp-file + fsync + atomic rename.
  - DO NOT: Assume POSIX signals (`SIGKILL`/`SIGTERM`), executable permissions, or forward-slash-only paths work on Windows.
  - VERIFY: Cross-check `GOOS=windows` and `GOOS=linux` builds with `go build ./...` and `go vet ./...`.
---

# Cross-Platform Go CLI & Windows Hygiene

## Gotchas
- On Windows, replacing an open file via `os.Rename` can fail with sharing violations; close handles before rename.
- Pass `HideWindow: true` via build-tagged `SysProcAttr` when spawning child CLIs from GUI/daemon hosts on Windows.
- Validate child binary paths explicitly and propagate exit codes cleanly.

## When NOT to Use
- Pure Linux-only kernel/eBPF utilities.
