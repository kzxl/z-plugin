---
id: desktop-uia-visual-regression
name: Desktop UIA & Visual Replay Regression
description: Reliable Windows desktop UI verification using z-vision UIA selectors, 64-bit dHash diffing, WinRT OCR, and ReplaySmith reports.
domain: testing
roles: [test, bugfix, frontend]
extensions: [.mjs, .cs, .xaml]
keywords: [z-vision, uia, dhash, ocr, replay, replay-smith, visual regression, desktop qa, macro, winforms, screenshot]
conflicts_with: []
priority: 78
card: |
  - MUST: Prefer exact UIA `automation_id` / `index` selectors over brittle screen coordinates; use `with_image: "auto"` to suppress unchanged dHash frames.
  - MUST: Capture fresh `observation_id` after each action and never bypass `blocked_process` (UAC/credentials) or `restricted_process` fences.
  - DO NOT: Hardcode DPI-dependent pixel offsets without specifying `coord_space` (`image` / `window` / `client` / `screen`).
  - VERIFY: Run `replay-diff` / `replay-smith` and inspect `firstDivergenceStep`, dHash delta, and missing controls.
---

# Desktop UIA & Visual Replay Regression

## Workflow
1. Record flow steps via `z-vision` (`expectedDhash`, `expectedOcrText`, `expectedControls`).
2. Replay with `cli.mjs replay-diff <sessionDir> --max-dhash 6`.
3. On divergence, generate repair brief via `cli.mjs replay-heal <sessionDir> --repo <path>` (dry-run first).
