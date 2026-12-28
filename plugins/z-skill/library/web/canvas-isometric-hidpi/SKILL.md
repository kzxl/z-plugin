---
id: canvas-isometric-hidpi
name: HTML5 2.5D Isometric Canvas & HiDPI Rendering
description: Crisp DPR-scaled HTML5 Canvas 2D isometric projection, depth sorting, polygon hit-testing, and camera damping.
domain: web
facet: stack
scope: universal
composes_with: [react-4state-anti-slop, web-css-design-tokens-wcag]
overlaps_with: []
roles: [frontend, refactor]
extensions: [.ts, .tsx]
keywords: [canvas, isometric, hidpi, dpr, resizeobserver, requestanimationframe, renderer, camera, zoom, pan, minimap, rpg, sprite]
conflicts_with: []
priority: 80
card: |
  - MUST: Scale canvas backing store by `Math.min(devicePixelRatio, 2)` via `ResizeObserver` and clamp `dtSec <= 0.05` inside `requestAnimationFrame`.
  - MUST: Read colors from cached CSS custom properties (zero hardcoded hexes in TS) and hit-test extruded buildings in reverse painter's order.
  - DO NOT: Recompute static terrain/layout geometry per frame or ignore `prefers-reduced-motion` for ambient pulsing.
  - VERIFY: Run `tsc --noEmit && vite build` and verify zoom-at-cursor, drag pan, and DPR sharpness.
---

# HTML5 2.5D Isometric Canvas & HiDPI Rendering

## Architecture
- Separate pure math (`isoMath.ts`), layout (`cityLayout.ts`), simulation (`agentSim.ts`), and drawing (`cityRenderer.ts`).
- Use exact diamond projection via `gridToWorld` for pads, roads, and building footprints so geometry aligns at all zoom levels.
- Cap floating particle/text arrays (e.g., `<= 24`) to prevent GC spikes during active waves.
