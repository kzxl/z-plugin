---
id: dotnet-efcore-query-hygiene
name: EF Core Query & DbContext Hygiene
description: Prevent N+1 queries, memory blowup, tracking overhead, and concurrent DbContext misuse in Entity Framework Core.
domain: dotnet
facet: stack
scope: universal
roles: [backend, refactor, bugfix, review]
extensions: [.cs]
keywords: [ef core, efcore, entity framework, dbcontext, asnotracking, include, split query, n+1, linq, migration, csharp]
composes_with: [sql-query-plan-indexing, mssql-locking-transactions, dotnet-di-lifetime-hygiene]
overlaps_with: []
conflicts_with: []
priority: 83
card: |
  - MUST: Add `.AsNoTracking()` on read-only queries, project DTOs directly via `.Select(...)`, and propagate `CancellationToken` to `*Async` EF calls.
  - MUST: Keep `DbContext` strictly scoped per unit of work (never share across concurrent `Task.WhenAll` branches or store in singletons).
  - DO NOT: Call `.ToList()` before `.Where()` / `.Skip()` / `.Take()`, or trigger lazy-loading/queries inside loops (N+1).
  - VERIFY: Log generated SQL (`.ToQueryString()` or EF diagnostics) and assert bounded rows and zero client-side filtering warnings.
---

# EF Core Query & DbContext Hygiene

## Gotchas
- Use `.AsSplitQuery()` cautiously when multiple collection `.Include()`s cause Cartesian explosion (wrap in transaction if consistency matters).
- Prefer `ExecuteUpdateAsync` / `ExecuteDeleteAsync` for conditional atomic mutations (zero stale read-modify-write race).
- Avoid `FromSqlRaw` with string interpolation; always use `FromSqlInterpolated` / `SqlParameter`.

## When NOT to Use
- Pure Dapper/raw ADO.NET repositories or non-.NET stacks.
