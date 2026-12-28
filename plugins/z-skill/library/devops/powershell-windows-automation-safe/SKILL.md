---
id: powershell-windows-automation-safe
name: Safe PowerShell & Windows Automation
description: Write reliable PowerShell 5.1/7+ scripts with strict error handling, UTF-8 no-BOM I/O, LiteralPath safety, and exit-code checks.
domain: devops
facet: workflow
scope: universal
roles: [devops, bugfix, backend]
extensions: [.ps1, .psm1]
keywords: [powershell, pwsh, ps1, windows, bom, utf8, literalpath, lastexitcode, erroractionpreference, quoting, script]
composes_with: [go-cli-crossplatform-windows, ci-build-release-hygiene]
overlaps_with: []
conflicts_with: []
priority: 79
card: |
  - MUST: Set `Set-StrictMode -Version Latest` and `$ErrorActionPreference = 'Stop'`, check `$LASTEXITCODE -ne 0` after every native CLI call, and use `-LiteralPath` when paths may contain `[` or `]`.
  - MUST: Write cross-tool text/JSON files as UTF-8 **without BOM** (`[System.Text.UTF8Encoding]::new($false)`), because Windows PowerShell 5.1 adds BOM by default.
  - DO NOT: Chain PowerShell statements like `cmd && if (...)` (invalid syntax), interpolate untrusted input into `Invoke-Expression`, or assume `Select-String -Path` expands `**` recursively.
  - VERIFY: Run script under `pwsh -NoProfile -NonInteractive` and confirm expected exit code `0`.
---

# Safe PowerShell & Windows Automation

## Gotchas
- Use `Get-ChildItem -Recurse -Filter "*.md" | Select-String ...` instead of globbing `**\*.md` in `Select-String -Path`.
- Splat native CLI arguments via arrays (`& $exe @args`) to survive spaces and quotes cleanly.
- Remember PowerShell parses JSON empty arrays/single-element arrays differently unless wrapped with `@(...)`.

## When NOT to Use
- POSIX-only bash scripts targeting Linux containers.
