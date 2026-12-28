---
id: react-4state-anti-slop
name: React 4-State & Anti-Slop UI Craft
description: Build flat, dense, WCAG AA React components with semantic CSS tokens, zero hardcoded hexes, and all 4 UX states.
domain: web
facet: stack
scope: universal
composes_with: [ts-strict-type-safety, web-css-design-tokens-wcag]
overlaps_with: []
roles: [frontend, bugfix, refactor]
extensions: [.tsx, .jsx, .css]
keywords: [react, ui, ux, css, component, modal, table, form, accessibility, wcag, anti-slop, token, giao diện, nút, bảng]
conflicts_with: []
priority: 86
card: |
  - MUST: Use semantic CSS custom properties from `tokens.css` (zero hardcoded `#hex` in components/app CSS), WCAG `>=4.5:1` text, `:focus-visible`, and `tabular-nums`.
  - MUST: Implement all 4 states on data-bound views: Populated, Loading (skeleton), Empty (+ action), and Error (+ Retry).
  - DO NOT: Add unrequested 4-KPI banner cards, nested cards, chrome emojis, no-op click handlers, or width/height CSS transitions.
  - VERIFY: Run `zcraft_lint_ui` (0 MUST errors, score >=90) plus token contrast check.
---

# React 4-State & Anti-Slop UI Craft

## Discipline
- Keep motion compositor-only (`transform`, `opacity`) and honor `@media (prefers-reduced-motion: reduce)`.
- Use Sentence case headings and imperative verb button labels (1–3 words, single active language).
- Guard `Enter` / `Escape` shortcuts against IME composition (`e.nativeEvent.isComposing || e.keyCode === 229`).
- Clean up `EventSource`, `ResizeObserver`, timers, and `requestAnimationFrame` in `useEffect` return hooks.
