---
id: dotnet-aot-trim-safety
name: .NET NativeAOT & Trim Safety
description: Keep .NET libraries and CLI apps compatible with PublishAot and trimming without runtime reflection failures.
domain: dotnet
facet: concern
scope: universal
composes_with: [dotnet-perf-zero-alloc, ci-build-release-hygiene]
overlaps_with: []
roles: [backend, refactor, review]
extensions: [.cs, .csproj]
keywords: [aot, nativeaot, trim, trimming, istrimable, source generator, jsonserializercontext, reflection, il2026, il3050]
conflicts_with: []
priority: 70
card: |
  - MUST: Use `System.Text.Json` source generation (`JsonSerializerContext`) instead of reflection-based `JsonSerializer.Serialize<T>`.
  - MUST: Annotate dynamic reflection helpers with `[RequiresUnreferencedCode]` / `[DynamicallyAccessedMembers]` or replace with static delegates.
  - DO NOT: Suppress `IL2026`/`IL3050` warnings globally or use `Type.GetType` on unrooted strings.
  - VERIFY: Build with `dotnet publish -p:PublishTrimmed=true` or confirm 0 `IL20xx`/`IL30xx` warnings.
---

# .NET NativeAOT & Trim Safety

## Key Rules
- Prefer source generators for JSON, Regex (`[GeneratedRegex]`), and logging (`[LoggerMessage]`).
- Replace `Activator.CreateInstance` registries with generic factory lambdas (`Func<T>`).
- Keep `<IsTrimmable>true</IsTrimmable>` and `<IsAotCompatible>true</IsAotCompatible>` clean on core libraries.
