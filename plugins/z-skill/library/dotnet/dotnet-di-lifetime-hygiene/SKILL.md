---
id: dotnet-di-lifetime-hygiene
name: .NET Dependency Injection & Lifetime Safety
description: Eliminate captive dependencies, disposable leaks, and startup resolution crashes in Microsoft.Extensions.DependencyInjection.
domain: dotnet
facet: concern
scope: universal
roles: [backend, architecture, review]
extensions: [.cs]
keywords: [dependency injection, di, singleton, scoped, transient, captive dependency, iserviceprovider, iservicescopefactory, idisposable, ioptionsmonitor]
composes_with: [dotnet-efcore-query-hygiene, dotnet-networking-resilience, dotnet-async-concurrency]
overlaps_with: []
conflicts_with: []
priority: 79
card: |
  - MUST: Never inject `Scoped` services into `Singleton` services (captive dependency); resolve via `IServiceScopeFactory.CreateScope()` inside background workers.
  - MUST: Register `IDisposable` implementations via the DI container so it manages lifetime; avoid manually disposing injected services.
  - DO NOT: Use the service-locator anti-pattern (`IServiceProvider.GetService`) across business logic or block constructors with async I/O.
  - VERIFY: Enable `ValidateScopes = true` and `ValidateOnBuild = true` in host configuration / integration tests.
---

# .NET Dependency Injection & Lifetime Safety

## Patterns
- Use `IOptionsMonitor<T>` (or `IOptionsSnapshot<T>` for Scoped) when configuration reloads dynamically at runtime.
- Prefer explicit constructor injection so missing dependencies fail loudly at startup.
- Never register `DbContext` as `Singleton`.

## When NOT to Use
- Simple static utility classes or small single-file console scripts without a DI container.
