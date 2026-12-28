---
id: wpf-mvvm-dispatcher-craft
name: WPF MVVM & Dispatcher Threading Craft
description: Thread-safe WPF updates, ResourceDictionary sealing, STA test hygiene, and clean MVVM separation.
domain: dotnet
facet: stack
scope: universal
composes_with: [dotnet-async-concurrency, desktop-uia-visual-regression]
overlaps_with: []
roles: [frontend, bugfix, refactor]
extensions: [.cs, .xaml]
keywords: [wpf, xaml, mvvm, dispatcher, invokeasync, resourcedictionary, seal, sta, binding, direct3d, drawingcontext]
conflicts_with: [winforms-devexpress-craft]
priority: 80
card: |
  - MUST: Marshal background updates to UI via `await Dispatcher.InvokeAsync(...)`; never mutate `ObservableCollection` off-thread.
  - MUST: Call `style.Seal()` on shared `ResourceDictionary` styles created once on an STA thread to avoid cross-thread crashes.
  - DO NOT: Mutate global skin/theme state in parallel xUnit tests (apply localized theme to the control instance instead).
  - VERIFY: Run STA unit tests and confirm zero XAML binding errors or `InvalidOperationException` cross-thread access.
---

# WPF MVVM & Dispatcher Threading Craft

## Gotchas
- Keep heavy Direct3D/`DrawingContext` rendering decoupled from UI layout callbacks and freeze `Brush`/`Pen`/`Geometry` objects.
- Keep `x:Type` targets aligned whenever renaming or removing compatibility shims.
- Unsubscribe event handlers or use weak events to prevent long-lived window memory leaks.
