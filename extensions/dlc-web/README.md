# dlc-web

Workspace-scoped DLC for Next.js App Router, Tailwind tokens, and WCAG/a11y baselines.

## Enable

Add to the workspace root `.project-rule.md`:

```md
extensions: [dlc-web]
```

Or combine with other packs: `extensions: [dlc-web, dlc-security]`.

## Rules

| Id | Focus |
|----|--------|
| `R_WEB_NEXT_APP_ROUTER` | RSC / `'use client'` boundary, server-side secrets & fetches |
| `R_WEB_TAILWIND_TOKENS` | Theme tokens over arbitrary bracket utilities |
| `R_WEB_A11Y_WCAG` | Alt text, focus, labels, contrast |
| `R_WEB_PERF_CORE_WEB_VITALS` | LCP/CLS, lean client bundles |
| `R_WEB_FOCUS_VISIBLE` | Never drop outlines without `:focus-visible` |
| `R_WEB_NEXT_IMAGE` | Prefer `next/image` for content media |

## Gate checks

| Id | Catches |
|----|---------|
| `WEB-CLIENT-SECRET` | Privileged `process.env.*` / `NEXT_PUBLIC_*SECRET*` in client trees |
| `WEB-IMG-ALT` | `<img>` / `<Image>` without `alt` |
| `WEB-ARBITRARY-TAILWIND` | Clustered arbitrary Tailwind values without a token hint |
| `WEB-USE-CLIENT-FETCH` | Absolute-URL `fetch` inside `app/` or `pages/` |
| `WEB-FOCUS-NONE` | `outline-none` / `outline: none` without `focus-visible` |
| `WEB-RAW-IMG` | Raw `<img>` under `app/**/*.tsx|jsx` |

Held-out samples live under `bench/fixtures/dlc-web/`.
