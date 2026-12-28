---
id: winforms-devexpress-craft
name: WinForms & DevExpress Desktop Craft
description: Safe WinForms/DevExpress UI coding with BeginUpdate/EndUpdate, InvokeRequired, init guards, Dispose hygiene, and DPI safety.
domain: dotnet
roles: [frontend, bugfix, refactor]
extensions: [.cs]
keywords: [winforms, devexpress, gridcontrol, gridview, xtraform, xtrareport, beginupdate, endupdate, invokerequired, erp, form]
conflicts_with: [wpf-mvvm-dispatcher-craft]
priority: 82
card: |
  - MUST: Wrap batch Grid/Tree updates in `BeginUpdate()` / `try { ... } finally { EndUpdate(); }` (never across `await`).
  - MUST: Guard constructor/load event handlers with `if (_isInitializing) return;` and check `IsDisposed` / `InvokeRequired` on callbacks.
  - DO NOT: Call database queries or `DbHelper` directly inside Form/UserControl code-behind; keep View thin.
  - VERIFY: Render forms or run UI unit tests; confirm zero `NullReferenceException` during theme/resize events.
---

# WinForms & DevExpress Desktop Craft

## Gotchas
- `ControlBase` theme callbacks and `OnResize` can fire before derived constructors finish — always null-check child fields.
- Dispose GDI+ resources (`Pen`, `Brush`, `Font`, `GraphicsPath`) deterministically via `using`.
- Preserve `Designer.cs` structure; avoid manual magic pixel overrides that break Per-Monitor DPI scaling.
- Use `tabular-nums` alignment (right-aligned numeric columns) and compact ERP row heights.
