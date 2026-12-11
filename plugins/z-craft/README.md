# z-craft

Autonomous Software Craftsmanship & Canonical Design System Engine for autonomous AI coding agents (**Antigravity 2.0** & **ZCode**).

`z-craft` is the single self-contained design system and UI quality standard in `z-plugin`. It bundles canonical tokens, component specs, and multi-platform mappings (`references/tokens.md`, `references/components.md`, `references/platform-mapping.md`), enforces the **Anti-AI-Slop Standard** (`AS-01..AS-12`, `AS-C1..AS-C5`, `AS-I1`, `AS-D1..AS-D8`, `AS-S1`), exports CSS & W3C DTCG tokens with WCAG 2.1 AA derivation, synthesizes 4-state UX micro-contracts with `MASTER.md` + `pages/<page>.md` persistence, scaffolds compliant components, and provides interactive previews and non-destructive checkpoints.

> Part of the [`z-plugin` modular suite](../../README.md) — included in `--preset ui`.

## Quick Install

```bash
# Cursor / Claude Code (z-craft only, or --preset ui)
npx @kzxl/z-plugin init cursor --only z-craft
npx @kzxl/z-plugin init cursor --preset ui
```

From the `z-plugin` monorepo (Antigravity / ZCode):

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1 -Plugin z-craft
# Or UI preset: powershell -ExecutionPolicy Bypass -File install.ps1 -Preset ui
```

```bash
# Linux / macOS
./install.sh z-craft
```

---

## Components

| Component | What it does |
| :--- | :--- |
| MCP tool `zcraft_spec` | Synthesizes prompts into a 4-state UX Micro-Contract with declarative decision rules, quantitative dials (`density`, `motion`, `variance`), `z-gate`/`z-brain` mesh, and `MASTER.md` + `pages/<page>.md` persistence |
| MCP tool `zcraft_tokens` | Generates Living Slate CSS custom properties, W3C DTCG JSON, or contrast summaries with automated WCAG 2.1 AA light/dark derivation from `brandHex` |
| MCP tool `zcraft_scaffold` | Generates 4-state enterprise components (`react`, `wpf`, `winforms`) passing all canonical anti-slop rules |
| MCP tool `zcraft_lint_ui` | Canonical Anti-Slop linter supporting snippets, files/directories, git `--diff`, motion profiles (`enterprise`/`expressive`), inline suppressions, and WCAG 2.1 token contrast audits (`tokensFile`) |
| MCP tool `zcraft_preview` | Generates self-contained interactive HTML/Tailwind previews themed with Antigravity host semantic tokens, offline fallbacks, and optional WCAG swatch audit tab |
| MCP tool `zcraft_checkpoint` | Manages non-destructive shadow snapshots in `.zero-craft/snapshots/` for 1-click rollback |
| MCP tool `zcraft_status` | Reports active craftsmanship rule catalog, bundled reference inventory, and checkpoint inventory |
| CLI `scripts/cli.mjs` | Standalone CLI facade (`spec`, `tokens`, `scaffold`, `lint`, `preview`, `checkpoint`, `status`) |
| Skill `z-craft` + `references/` | Canonical `anti-slop-standard.md`, `tokens.md`, `components.md`, and `platform-mapping.md` |
| Rules `rules/AGENTS.md` | Positive-first universal invariants for UI craftsmanship |

---

## Canonical Rule Taxonomy

| Group | Rule IDs | Scope |
| :--- | :--- | :--- |
| **UI Visual, Motion & Ergonomics** | `AS-01`..`AS-12` | Token discipline (no arbitrary hex), neutral black elevation, one-shot compositor motion & GSAP allowlist (`AS-03a..f`), rectangular radius, icon/no-emoji chrome, flat surfaces (no gradients), dense row bands, zebra opt-in (`AS-07z`) & responsive fixed-width guard (`AS-07r`), WCAG 2.1 AA contrast & no `backdrop-blur`, `:focus-visible`, `img` `alt`, icon-button & input A11y (`AS-09a..c`) + native desktop focus, chart restraint, verb-first copy & no placeholders, 4-state matrix |
| **Interaction & Structure** | `AS-I1`, `AS-S1` | No dead click handlers/links; no nested `<Card><Card>` wrappers |
| **Desktop ERP Runtime** | `AS-D1`..`AS-D8` | DevExpress `BeginUpdate`/`EndUpdate` wrapping around loop mutations, WinForms wait indicator on async work, WPF `Dispatcher.InvokeAsync` inside `async` methods, centralized font definitions, content-sized fixed dialogs, readable secondary text (no `DisabledText`), Esc/Enter dialog keyboard contract, DPI-safe `AutoScaleMode` |
| **Code Hygiene** | `AS-C1`..`AS-C5` | Self-documenting names (diff-scoped), no commented-out dead code, no AI attribution metadata in source |

---

## CLI Usage

```bash
# Generate UX micro-contract and persist Master + Page Override files
node scripts/cli.mjs spec "Warehouse stock reconciliation screen" --persist --project erp-web --page stock-check --tokens both

# Export Living Slate tokens (CSS or W3C DTCG JSON) with custom brand derivation
node scripts/cli.mjs tokens --format css --brand "#005496" --density 8 --out tokens.css
node scripts/cli.mjs tokens --format dtcg --out tokens.dtcg.json

# Lint git diff (added lines only, default enterprise profile)
node scripts/cli.mjs lint --diff

# Lint a file or directory across web, CSS, XAML, and C#
node scripts/cli.mjs lint src/components --profile enterprise

# Audit CSS custom properties for WCAG 2.1 AA contrast (>= 4.5:1 text, >= 3:1 input/focus)
node scripts/cli.mjs lint --tokens src/styles/globals.css

# Generate interactive preview widget (with WCAG token swatch tab)
node scripts/cli.mjs preview "Inventory Dashboard" --tokens --brand "#005496"

# Create, list, and restore shadow checkpoints
node scripts/cli.mjs checkpoint create before_card_redesign src/components/Table.tsx
node scripts/cli.mjs checkpoint list
node scripts/cli.mjs checkpoint restore before_card_redesign

# Check status and active rules
node scripts/cli.mjs status
```

---

## Testing & Verification

```bash
node test/craft-test.mjs
```
