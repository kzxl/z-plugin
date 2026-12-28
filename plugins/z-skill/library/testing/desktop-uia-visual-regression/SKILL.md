---
id: desktop-uia-visual-regression
name: Desktop UIA & Visual Replay Regression
description: Reliable Windows desktop UI verification using UI Automation selectors, 64-bit dHash perceptual diffing, OCR, and replay reports.
domain: testing
facet: workflow
scope: universal
roles: [test, bugfix, frontend]
extensions: [.mjs, .cs, .xaml]
keywords: [uia, uiautomation, dhash, ocr, replay, visual regression, desktop qa, macro, winforms, wpf, screenshot]
composes_with: [winforms-devexpress-craft, wpf-mvvm-dispatcher-craft, root-cause-4phase-diagnosis]
overlaps_with: []
conflicts_with: []
priority: 78
card: |
  - MUST: Prefer stable UI Automation `automation_id` / control-tree selectors over brittle screen coordinates; skip unchanged frames with perceptual hashing (dHash).
  - MUST: Capture a fresh UI tree snapshot after each state-changing action and never bypass OS elevation or credential prompts.
  - DO NOT: Hardcode DPI-dependent pixel offsets without declaring the coordinate space (`image` / `window` / `client` / `screen`).
  - VERIFY: Compare baseline vs replay steps and inspect the first divergent step, dHash delta, OCR text diff, and missing controls.
---

# Desktop UIA & Visual Replay Regression

## Workflow
1. Record each interaction step with expected perceptual hash (`dHash`), OCR anchor text, and control identifiers.
2. Replay the flow under the target DPI and compare against baseline assertions with a tight dHash tolerance.
3. On divergence, isolate whether the root cause is a layout shift, async timing race, or changed selector before updating baselines.

## When NOT to Use
- Headless CLI/API services or browser-only DOM pages (use Playwright/DevTools selectors instead).
