---
id: android-kotlin-coroutines-lifecycle
name: Android Kotlin Coroutines & Lifecycle Safety
description: Write leak-free Android Kotlin code with structured concurrency, repeatOnLifecycle, dispatcher hygiene, and CancellationException handling.
domain: mobile
facet: stack
scope: universal
roles: [backend, frontend, bugfix]
extensions: [.kt, .kts]
keywords: [android, kotlin, coroutine, flow, viewmodelscope, lifecyclescope, repeatonlifecycle, dispatchers, cancellationexception, compose]
composes_with: [mobile-offline-sync-storage, android-camera2-raw-pipeline]
overlaps_with: [flutter-state-frame-budget]
conflicts_with: []
priority: 82
card: |
  - MUST: Launch work in `viewModelScope` or `lifecycleScope` (never `GlobalScope`); collect Flows in UI using `repeatOnLifecycle(Lifecycle.State.STARTED)`.
  - MUST: Inject `CoroutineDispatcher` for testability, run blocking I/O on `Dispatchers.IO`, and rethrow `CancellationException` in catch blocks.
  - DO NOT: Hold `Activity`/`View` references inside `ViewModel` or singletons, or swallow `CancellationException` with broad `catch (e: Exception)`.
  - VERIFY: Run Gradle unit tests (`./gradlew testDebugUnitTest`) and lint checks with exit code `0`.
---

# Android Kotlin Coroutines & Lifecycle Safety

## Patterns
- Expose immutable `StateFlow<UiState>` from `ViewModel`; keep `MutableStateFlow` private.
- Use `ensureActive()` inside CPU-bound loops so coroutine cancellation stops promptly.
- Prefer `SupervisorJob` only when sibling failures must stay isolated.

## When NOT to Use
- Pure Dart/Flutter UI layers without native Kotlin coroutine logic.
