---
id: ci-build-release-hygiene
name: CI, Build, Versioning & Release Hygiene
description: Keep monorepo solutions, NuGet/Cargo/npm versions, lockfiles, and publish workflows deterministic and green.
domain: devops
facet: workflow
scope: universal
composes_with: [docker-multistage-minimal-image, git-worktree-safe-merge, powershell-windows-automation-safe]
overlaps_with: []
roles: [devops, architecture, review]
extensions: [.yml, .yaml, .props, .csproj, .toml, .json]
keywords: [ci, cd, build, release, version, nuget, workflow, github actions, lockfile, publish, docker]
conflicts_with: []
priority: 73
card: |
  - MUST: Keep solution/workspace coverage complete, avoid unintended lockstep version bumps, and verify dependency advisories cleanly.
  - MUST: Re-run clean build + tests + lint after bumping versions or modifying workflow manifests.
  - DO NOT: Edit `Cargo.lock`/`package-lock.json` casually without dependency intent or commit build artifacts (`bin/`, `obj/`, `dist/`).
  - VERIFY: Confirm CI/build command exits `0` with zero new warnings or untracked stray files.
---

# CI, Build, Versioning & Release Hygiene

## Checklist
- Separate subsystem release tags (`<scope>-v*`) in monorepos so unrelated packages do not churn versions.
- Guard publish steps with package-existence checks to make reruns idempotent.
- Verify reproducible local builds with explicit environment variables and no hidden global state.
