---
id: flutter-state-frame-budget
name: Flutter State & 60/120fps Frame Budget
description: Keep Flutter apps smooth by minimizing widget rebuilds, isolating heavy compute, disposing controllers, and avoiding jank.
domain: mobile
facet: stack
scope: universal
roles: [frontend, refactor, bugfix]
extensions: [.dart]
keywords: [flutter, dart, widget, rebuild, const, isolate, jank, controller, dispose, provider, riverpod, bloc, fps]
composes_with: [mobile-offline-sync-storage, web-css-design-tokens-wcag]
overlaps_with: [android-kotlin-coroutines-lifecycle]
conflicts_with: []
priority: 82
card: |
  - MUST: Use `const` constructors, scoped selectors (`Selector`/`ref.watch(...select)`), and `ListView.builder` for large lists to preserve 60/120fps.
  - MUST: Offload JSON parsing, image decoding, and heavy loops to `Isolate.run(...)`; dispose all `AnimationController`, `TextEditingController`, and `StreamSubscription` objects.
  - DO NOT: Trigger async network/DB calls inside `build()` or call `setState()` after `dispose()` without checking `if (!mounted) return;`.
  - VERIFY: Run `flutter analyze` and `flutter test` with zero warnings/errors.
---

# Flutter State & 60/120fps Frame Budget

## Gotchas
- Avoid allocating `RegExp`, `Paint`, or large filtered lists inside `build()` on every frame.
- Use `RepaintBoundary` selectively around independently animating subtrees (verify in DevTools raster stats).
- Always handle loading, empty, and error UI states explicitly instead of hanging on endless spinners.

## When NOT to Use
- Native Kotlin/Compose-only Android screens without Flutter.
