---
id: web-css-design-tokens-wcag
name: Web Design Tokens, Contrast & Motion Hygiene
description: Enforce semantic CSS design tokens, WCAG 2.1 AA contrast, visible focus states, and reduced-motion-safe compositor animations.
domain: web
facet: concern
scope: universal
roles: [frontend, review, refactor]
extensions: [.css, .scss, .tsx, .jsx, .html]
keywords: [css, design tokens, variable, wcag, contrast, a11y, accessibility, focus-visible, prefers-reduced-motion, animation, dark mode, tailwind]
composes_with: [react-4state-anti-slop, canvas-isometric-hidpi, web-api-contract-validation]
overlaps_with: []
conflicts_with: []
priority: 80
card: |
  - MUST: Use semantic CSS custom properties/tokens (no raw hex spam), enforce WCAG 2.1 AA contrast (`>= 4.5:1` text, `>= 3:1` controls), and show `:focus-visible` outlines.
  - MUST: Animate compositor-only properties (`transform`, `opacity`) gated with `@media (prefers-reduced-motion: reduce)`.
  - DO NOT: Disable keyboard focus rings (`outline: none` without replacement) or rely solely on color to convey status.
  - VERIFY: Audit keyboard tab order, contrast ratios, and responsive layout across narrow/wide viewports.
---

# Web Design Tokens, Contrast & Motion Hygiene

## Patterns
- Pair status colors with text labels or crisp 16px icons so color-blind users never lose meaning.
- Use `font-variant-numeric: tabular-nums` on aligned tables, KPIs, prices, and timestamps.
- Prefer flat 1px hairline borders and clear elevation steps over noisy multi-layer shadows/gradients.

## When NOT to Use
- Pure backend APIs or CLI tools with no HTML/CSS rendering.
