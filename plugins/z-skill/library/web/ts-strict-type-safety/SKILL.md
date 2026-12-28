---
id: ts-strict-type-safety
name: TypeScript Strict Type Safety
description: Keep strict TypeScript codebases free of any-leaks, unchecked casts, unused locals, and React/DOM typing mismatches.
domain: web
facet: concern
scope: universal
composes_with: [react-4state-anti-slop, web-api-contract-validation]
overlaps_with: []
roles: [frontend, backend, refactor, review]
extensions: [.ts, .tsx]
keywords: [typescript, strict, type, interface, generic, any, unknown, isolatedmodules, tsc, tsconfig]
conflicts_with: []
priority: 82
card: |
  - MUST: Use `import type` under `isolatedModules`, narrow `unknown` with type guards, and satisfy `strict` + `noUnusedLocals`.
  - MUST: Share a single source-of-truth contract file (`types.ts`) between API clients, engines, and UI components.
  - DO NOT: Silence errors with `as any`, `@ts-ignore`, or non-null assertions `!` on external API payloads.
  - VERIFY: Run `tsc --noEmit` (or `npm run build`) with exit code `0`.
---

# TypeScript Strict Type Safety

## Gotchas
- On React `KeyboardEvent`, check `e.nativeEvent.isComposing || e.keyCode === 229` for Vietnamese/CJK IME safety.
- Prefer discriminated unions over bags of optional booleans for UI selection and modal states.
- Validate JSON fetched from APIs at boundaries before passing into strict domain logic.
