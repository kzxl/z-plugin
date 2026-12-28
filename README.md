# 🔌 z-plugin — The Context-Saving & Quality Engine for AI Coding Agents

[![Version](https://img.shields.io/badge/version-1.23.0-blue.svg)](package.json)
[![Runtime](https://img.shields.io/badge/Runtime-Node.js%2022+-339933?logo=node.js)](https://nodejs.org)
[![Platform](https://img.shields.io/badge/Platform-Cursor%20%7C%20Claude%20Code%20%7C%20Antigravity%20%7C%20ZCode%20%7C%20Qoder%20%7C%20Windsurf-FF6F00)](https://github.com/kzxl/z-plugin)
[![Protocol](https://img.shields.io/badge/Protocol-MCP%20JSON--RPC%202.0-8A2BE2)](https://modelcontextprotocol.io)
[![Tests](https://img.shields.io/badge/Tests-41%20passing%20%7C%20900%2B%20assertions-brightgreen)](package.json)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/kzxl/z-plugin?style=social)](https://github.com/kzxl/z-plugin/stargazers)

[Tiếng Việt](README.vi.md) · [English](README.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)

> **Stop burning tokens, stop breaking changes, and only install what you need.**  
> `z-plugin` is a modular, zero-dependency MCP toolkit for **Cursor**, **Claude Code**, **Google Antigravity**, **ZCode**, **Qoder**, **Codex**, and **Windsurf**. Start with 1–2 plugins for your biggest pain point — you never have to install or understand all 7 at once.

---

## 🎯 Pick What You Need (Start Here)

| Your Problem | Start With | 1-Line Setup (Cursor / Claude) | Guide |
| :--- | :--- | :--- | :--- |
| **Agent reads giant files / greps burn 40k+ tokens** | `z-token` | `npx @kzxl/z-plugin init cursor --only z-token` | [z-token](plugins/z-token/README.md) |
| **Agent repeats past mistakes across sessions** | `z-token` + `z-brain` (`core`) | `npx @kzxl/z-plugin init cursor --preset core` | [z-brain](plugins/z-brain/README.md) |
| **Agent stops without testing / repeats edit-fail loops** | `core` (`z-token` + `z-runtime`) | `npx @kzxl/z-plugin init claude --preset core` | [z-token](plugins/z-token/README.md) |
| **Refactors break callers / security / missed edge cases** | `quality` preset | `npx @kzxl/z-plugin init cursor --preset quality` | [z-gate](plugins/z-gate/README.md) |
| **Agent misses stack/security/testing best practices** | `z-skill` (included in `quality`/`crew`) | `npx @kzxl/z-plugin init cursor --only z-skill` | [z-skill](plugins/z-skill/README.md) |
| **Agent generates AI slop UI (neon gradients, dead buttons)** | `ui` preset | `npx @kzxl/z-plugin init cursor --preset ui` | [z-craft](plugins/z-craft/README.md) |
| **Agent needs to control Windows desktop apps (UIA/OCR)** | `desktop` preset (`z-vision`) | `npx @kzxl/z-plugin init cursor --preset desktop` | [z-vision](plugins/z-vision/README.md) |

---

## ⚡ 30-Second Quick Start (Choose a Preset)

No cloning required. Run in your project root and pick only the preset that fits your workflow:

```bash
# Recommended for most developers: token firewall + persistent memory
npx @kzxl/z-plugin init cursor --preset core
npx @kzxl/z-plugin init claude --preset core

# Install a single plugin only
npx @kzxl/z-plugin init cursor --only z-token

# Windows desktop automation only (UIA + WinRT OCR + SendInput)
npx @kzxl/z-plugin init cursor --preset desktop

# Full quality suite (token + brain + mind + gate + probe)
npx @kzxl/z-plugin init all --preset quality

# Or install all 9 plugins at once (default when --preset/--only is omitted)
npx @kzxl/z-plugin init all
```

### Install Presets

| Preset | Included Plugins | Best For |
| :--- | :--- | :--- |
| `core` | `z-token`, `z-brain` | **Recommended start:** 95% token savings + cross-session memory |
| `quality` | `z-token`, `z-brain`, `z-mind`, `z-gate`, `z-probe`, `z-skill` | Backend/full-stack rigor, taint review, falsification-first tests, and portable skills |
| `ui` | `z-token`, `z-brain`, `z-craft` | Frontend & desktop UI craftsmanship (Anti-Slop + WCAG 2.1 AA) |
| `desktop` | `z-vision` | Windows desktop GUI automation (standalone, zero cross-plugin deps) |
| `crew` | `z-token`, `z-brain`, `z-crew`, `z-skill` | Multi-agent CLI orchestration with auto-routed portable skills |
| `full` | All 9 plugins | Complete Agent Engineering Operating System (default without flags) |

For **Google Antigravity 2.0** and **ZCode**, synchronize selected plugins and native hooks directly:
```powershell
# Recommended minimal start
powershell -ExecutionPolicy Bypass -File install.ps1 -Preset core

# Or single plugin / full suite
powershell -ExecutionPolicy Bypass -File install.ps1 -Plugin z-token
powershell -ExecutionPolicy Bypass -File install.ps1
```

On **Linux / macOS**:
```bash
./install.sh --preset core
# Or single plugin: ./install.sh z-token
```

For **Qoder Desktop**, download `z-plugin-qoder-<version>.zip` from the [latest release](https://github.com/kzxl/z-plugin/releases/latest) and import it through Qoder's Plugin installer (see [Qoder Desktop](#qoder-desktop)).

### Useful CLI Workflows

```bash
# Unified pre-flight brief (rules + gotchas + blast radius)
npx @kzxl/z-plugin route "Fix stock transfer deadlock" --file src/StockService.cs

# Audit staged/unstaged changes (Security, NEV, Anti-Slop, Gotchas)
npx @kzxl/z-plugin review

# Probe files or git diff for non-obvious structural risks & coverage gaps
npx @kzxl/z-plugin probe src/OrderService.cs

# Lint UI files, git diff, or CSS token WCAG 2.1 AA contrast
npx @kzxl/z-plugin lint --diff
npx @kzxl/z-plugin lint --tokens src/styles/globals.css

# Per-file pre-flight brief, workspace doctor, Repo Wiki, or Execution/Eval Harness
npx @kzxl/z-plugin preflight src/OrderService.cs
npx @kzxl/z-plugin wiki map
npx @kzxl/z-plugin harness status
npx @kzxl/z-plugin harness sessions
npx @kzxl/z-plugin harness accept "npm test"
npx @kzxl/z-plugin eval
npx @kzxl/z-plugin doctor
npx @kzxl/z-plugin skill select --prompt "Fix SQL deadlock in .NET service" --files "OrderRepo.cs,query.sql" --role bugfix
npx @kzxl/z-plugin skill validate
npx @kzxl/z-plugin skill stats
npx @kzxl/z-plugin skill yield
npx @kzxl/z-plugin demo
npx @kzxl/z-plugin dashboard --open
```

---

## 💥 Why `z-plugin`? (Before vs. After)

| Common AI Agent Pain Point | With `z-plugin` Active | Verified Impact |
| :--- | :--- | :---: |
| **Context Window Blowout:** Agent opens 5 large files or runs recursive `grep`, burning 40k–80k tokens per turn. | **AST Context Diet (`z-token`):** Extracts exact method signatures & targeted ranges; blocks oversized file reads. | **95.5% Token Saved** |
| **Hidden Regressions:** Refactoring method `A` silently breaks 6 distant services without the agent noticing. | **Sub-2ms Call-Graph (`z-token`):** Instant BFS traversal (`trace_path`) across interfaces and CQRS dispatchers. | **Zero Regressions** |
| **Silent Security Sinks:** Agent passes unsanitized user inputs straight into SQL queries or shell execs. | **Inter-Procedural Taint Engine (`z-gate`):** Traces data flow down to sensitive sinks with branch-guard detection. | **Taint Defense** |
| **AI Amnesia:** Repeating the exact same bug fix or gotcha explanation across different chat sessions. | **Episodic Memory Engine (`z-brain`):** Embedded SQLite WAL with hybrid BM25 + Trigram semantic recall. | **Continuous Learning** |
| **AI Slop & Gradients:** Agent generates random neon gradients, floaty shadows, and dead click handlers. | **Anti-Slop AST Linter (`z-craft`):** Enforces design tokens, clean enterprise surfaces, and a mandatory 4-state UX matrix. | **Craftsmanship $\ge$ 90/100** |
| **Blind Desktop GUI Automation:** Agent clicks wrong DPI coordinates, hijacks the user cursor, or fails on unlabelled custom canvases. | **Sovereign Desktop Arm (`z-vision`):** On-the-fly C# 5 host with `dhash`, UIA/OCR/SoM targeting, `mode: "auto"` (`virtual`/`pen`/`physical`), and region input-lock HUD. | **200-Step 1-RPC Arm** |
| **Happy-Path-Only Tests & Blind Spots:** Agent writes trivial tests that always pass while missing TOCTOU races or compound failures. | **Adversarial Risk & Test Matrix (`z-probe`):** 7-axis Zwicky scanner, blind cross-review, Catastrophic Severity Floor, and falsification-first test specs. | **Falsification-First** |
| **Premature Stops & Edit-Fail Thrash Loops:** Agent edits files, stops without testing, or loops blindly on the same failing test. | **Zero-Daemon Execution & Eval Harness (`z-runtime` + `z-token`):** Atomic session contract, 3-cycle thrash detector, circuit-broken `Stop` gate (`off \| warn \| enforce`), cross-session handover, and 12-scenario A/B evaluation via `eval:harness` (incl. Cursor). | **≥85% Catch / 0% False Block** |

---

## 🧩 3-Tier Modular Suite

Every plugin runs independently over MCP and degrades gracefully when sibling plugins are omitted.

- **Tier 1 — Core (Recommended Start):** [`z-token`](plugins/z-token/README.md) (Context Diet & Call-Graph) · [`z-brain`](plugins/z-brain/README.md) (Episodic Memory & Pre-Flight Briefs)
- **Tier 2 — Engineering Quality, Testing & Skills:** [`z-mind`](plugins/z-mind/README.md) (58+ Rules & Orchestration) · [`z-gate`](plugins/z-gate/README.md) (Taint & Pre-Commit Review) · [`z-probe`](plugins/z-probe/README.md) (Adversarial Risk & Test Matrix) · [`z-skill`](plugins/z-skill/README.md) (86 Portable Skills & Orthogonal Selector)
- **Tier 3 — Specialized Domains (Opt-In):** [`z-craft`](plugins/z-craft/README.md) (Anti-Slop UI Linter & 4-State Scaffolder) · [`z-vision`](plugins/z-vision/README.md) (Windows Desktop Vision & Arm) · Workspace-scoped DLC packs via `.project-rule.md` `extensions: [...]` ([`dlc-erp`](extensions/dlc-erp), [`dlc-desktop-devexpress`](extensions/dlc-desktop-devexpress), [`dlc-security`](extensions/dlc-security), [`dlc-web`](extensions/dlc-web))

```
                    ┌──────────────────────────────────────────────┐
                    │      AI Coding Agent (Cursor / Claude / ...)  │
                    └──────────────────────┬───────────────────────┘
                                           │ MCP JSON-RPC / CLI
                    ┌──────────────────────▼───────────────────────┐
                    │          z-runtime (Cognitive Router)        │
                    └──────┬──────────┬──────────┬──────────┬──────┘
                           │          │          │          │
             ┌─────────────▼┐   ┌─────▼────────┐ │    ┌─────▼────────┐
             │   z-token    │   │   z-brain    │ │    │   z-craft    │
             │ Context Diet │   │ Episodic Mem │ │    │   Anti-Slop  │
             └──────────────┘   └──────────────┘ │    └──────────────┘
             ┌─────────────────────────┬─────────▼──────────┬────────────────┐
             │    z-mind  &  z-gate    │      z-probe       │    z-vision    │
             │   Engineering Quality   │  Risk & Test Gen   │  Desktop Arm   │
             └─────────────────────────┴────────────────────┴────────────────┘
```

### 1. 🛡️ `z-token` — Context Firewall & Call-Graph Engine
- **Token Protection:** Cuts context consumption by up to **95.5%** on large file inspections and **99.2%** on warning-heavy build logs.
- **Multiline AST Outline:** One-shot extraction of classes, interfaces, and methods with multiline C#/TypeScript signature folding across 16+ languages (`outline`).
- **Adaptive Sparse Search & Legacy Encoding:** Automatically trims context to 1 line when matches are sparse ($\le 10$) and falls back cleanly to `windows-1258` only when UTF-8 yields replacement chars on legacy ERP files.
- **Sub-2ms BFS Call-Graph:** Traces the shortest invocation path between any two symbols (`trace_path`) across polymorphic interfaces (`IService` ↔ `Service`) and MediatR/CQRS pipelines in $<1\text{ms}$.
- **Blast Radius & God Node Detection:** Identifies upstream dependents, downstream callees, and high-degree God Nodes before edits are made.

### 2. 🧠 `z-brain` — Episodic Memory & Semantic Gotchas
- **Persistent Knowledge:** Automatically saves and retrieves past debugging lessons, domain rules, and gotchas across chat sessions.
- **Cross-Lingual Hybrid Retrieval:** SQLite FTS5 BM25 combined with bilingual EN/VI engineering concept expansion and zero-dependency TF-IDF trigram cosine fallback (`100%` lexical Hit@1, `100%` paraphrase Recall@5, `p95 <= 1.26ms`).
- **Generational Compaction & Temporal Supersede (`zbrain_compact`):** Clusters recurring lessons ($\ge 3$) into canonical `verified_fact` blocks and marks superseded atoms (`superseded_by`) so stale gotchas stay out of default retrieval (`R_ACP`).
- **Progressive Disclosure:** Compact L0 index (~30 tokens/entry) for pre-task context sweep; fetches L2 detailed code fixes strictly on-demand.
- **Automatic Edit History:** Host hooks capture every file edit (tool, line counts, redacted patch) into `file_events`; a git-aware watcher and reconcile pass cover hosts without hooks, so no manual logging is needed.
- **Workspace File Index:** `file_index` tracks path, mtime, size, hash, language and symbol count; `zbrain_history`, `zbrain_changes` and `zbrain_impact` query what changed and what depends on it.
- **Pre-flight Brief:** `zbrain_impact(file, brief: true)` (or `z-brain preflight <file>`) returns a hard-capped ~300-token brief before an edit: 30-day churn, call-graph blast radius and God Nodes, co-edited files, impacted test files, past gotchas, and the matching `z-mind` invariant. Missing caches or plugins degrade gracefully.
- **One Memory, Every IDE:** the database lives at `~/.z-plugin/brain.sqlite` (override with `ZBRAIN_DB_PATH`), so knowledge harvested in Qoder, ZCode or Antigravity is shared. A pre-1.9 database is adopted automatically, `PRAGMA user_version` gates schema upgrades, and `z-brain db info|backup|restore|import` manages it.
- **Token-Capped Answers:** history views show the newest 10–12 events with at most two short patch previews, and timeline/file answers clip long summaries, so lookups stay cheap in context.
- **Async Write Queue:** Serializes concurrent SQLite write locks under multi-agent workloads with exponential backoff, with a JSONL spool fallback when the database is busy.

### 3. ⚖️ `z-mind` — Cognitive Framework & Live Orchestration
- **58+ Canonical Invariants:** Mechanically enforces SOLID (`R_CORE`), Test-Driven Development (`R_TDD`), Net Engineering Value (`R_NEV`), and Zero-Trust Empirical Proof (`R_PROOF`) with deduplicated Single Source of Truth (`AGENTS.md`) rules.
- **Live Cognitive Router (`zmind_route`):** Executes `z-runtime` `orchestrateTask()` in one call — classifying intent, budgeting tokens, and assembling matching invariants, `z-brain` gotchas, `z-token` blast radius, and `z-craft`/`z-gate` hints.
- **Autonomous 4-Tier Subagent Routing (`R_TEAM`):** Routes `scout` (`flash_lite`), parallel `self` coding workers (`flash`), and specialist `architect` / `investigator` / `reviewer` subagents (`pro` / `inherit`) under zero-collision file ownership contracts.
- **4-Phase Bugfix Diagnosis & Workspace-Scoped DLC Packs:** Structured root-cause isolation plus opt-in extension rule packs loaded per workspace via `dlc-loader` (`dlc-erp`, `dlc-desktop-devexpress`, `dlc-security`, `dlc-web`).

### 4. 🔍 `z-gate` — Asset Discovery, Taint Flow & Unified Pre-Commit Review
- **Codebase Asset Discovery (`R_REUSE`):** Scans existing utilities and extension methods to stop the agent from re-inventing existing helpers.
- **Inter-Procedural Taint Analysis (`trace_data_flow`):** Detects SQL injections, shell command executions, and path traversals with early-return guard awareness (`if return`, `ThrowIfNull`).
- **Unified Pre-Commit Diff Audit (`zgate_review`):** Catches wrapper hell (single-impl interfaces), sync-over-async deadlocks (`.Result`, `.Wait()`), production LOC bloat (excluding test files), workspace-scoped DLC checks via `dlc-loader`, and delegates UI diffs directly to `z-craft`'s canonical Anti-Slop linter.

### 5. ✨ `z-craft` — Canonical Anti-Slop Linter & UI Craftsmanship
- **Canonical Anti-AI-Slop Linter (`AS-01..AS-12`, `AS-C1..AS-C5`, `AS-I1`, `AS-S1`, `AS-D1..AS-D8`):** Enforces token discipline, flat surfaces, neutral elevation, one-shot compositor motion (`enterprise`/`expressive` GSAP allowlist), inline `anti-slop-ignore` suppressions, git `--diff` scoping, and **WCAG 2.1 AA CSS token contrast math** (`--tokens`).
- **Mandatory 4-State UX Matrix & Scaffolder (`zcraft_spec`, `zcraft_scaffold`):** Generates compliant Populated, Loading skeleton, Empty, and Error+Retry components across React/Tailwind, WPF XAML, and WinForms DevExpress.
- **Host-Aligned Interactive Previews & Real Topology Canvas (`zcraft_preview`, `z-plugin canvas`):** Renders Antigravity CSP-compliant (`gstatic` Tailwind + host CSS tokens + `<agent-embed>`) previews and force-directed SVG topology graphs from real indexed workspace symbols.
- **Vibe Time-Machine (`zcraft_checkpoint`):** 1-click snapshot checkpoints to safely experiment with UI redesigns without polluting Git history.

### 6. 👁️ `z-vision` — Sovereign Windows Desktop Vision & Precision Agent Arm
- **Zero-Dependency Native Host & Token-Diet Perception:** Compiles `ZVisionHost.exe` on-the-fly from C# 5 sources via stock `.NET Framework 4.x` `csc.exe`, combining 64-bit `dhash` frame suppression, direct foreground `roi` capture, cached/diff UIA (`SelectionPattern` included), Set-of-Marks (`with_som`), explicit coordinate spaces, and stock WinRT `Windows.Media.Ocr`.
- **Auto/Multi-Mode Actuation & Region Lock HUD (`zvision_act`, `zvision_parallel`, `zvision_stop`):** Chooses `mode: "auto"` (UIA -> cached/probed `pen` or background `virtual` -> `physical` fallback), manages windows (`move_window`, `snap_window`, `#32770` `file_dialog`), draws native vector primitives (`draw_shape`), fans out up to 8 `zvision_parallel` lanes, and guards the target region with a dimmed click-through `RegionLockOverlay` + `Esc` / `Ctrl+Alt+F12` emergency stop.
- **200-Step 1-RPC Batching, Branching & Macros (`zvision_plan`):** Runs `plan_batch` with per-step `retry`, UIA/OCR/pixel/template waiters, conditional `if_*` branches, `assert_*` E2E checks, and 0-token parameterized macros (`macro_action`).
- **Visual Analysis & Redacted Audit Log (`zvision_analyze`):** Auto-scrolls virtualized grids (`extract_table`), reads/writes `clipboard` (`text`/`image`/`files`), matches multi-scale UI templates (`match_template`), vectorizes raster art, and writes secret-redacted JSONL audit logs.

### 7. 🔬 `z-probe` — Adversarial Risk Exploration & Falsification-First Test Matrix
- **7-Axis Zwicky Surface & Structural Detectors:** Extracts line-anchored `FACT` risks (`CONCURRENCY_LOCK`, `DB_TRANSACTION_CONSISTENCY`, `DATA_BOUNDARY_PRECISION`, etc.), detects missing `finally` guards (`MISSING_FINALLY_GUARD`) and non-atomic check-then-act races (`TOCTOU_CHECK_THEN_ACT`), and flags happy-path-only suites or unused test mocks.
- **Anti-Hallucination & Tail-Risk Protection:** Enforces 6-class epistemic typing (blocking LLM `FACT` promotion), trigram cosine deduplication, `CONJUNCTION_OF` compound failure branches, and a Catastrophic Severity Floor (`>= 0.75`).
- **Blind Review & Falsification-First Test Specs:** Strips producer identity/scores for Skeptic review (`zprobe_challenge`), compiles prioritized test skeletons (`FailureTrigger` + `ExpectedRedSignal`) across `xunit`/`nunit`/`vitest`/`jest`/`pytest`/`z-vision`, and calibrates per-axis bug yield (`zprobe_record`).
- **Opt-In Advisory User-Simulation & Cross-App Design DNA (`mode: "advisor"`):** Surfaces comment-aware multi-file UX/UI structural signals (plus optional `z-craft` `craft_lint` & `ui_snapshot`), runs Anti-Bloat Skeptic checks into a bounded Proposal Matrix (`<= 5`), and transfers learned `PREFER`/`AVOID` design taste across apps with context-compatibility decay and scope narrowing.

### 8. 🎯 `z-skill` — Portable Multi-Skill Library & Orthogonal Selector
- **86 Skills, Zero Context Blowout:** Combines **64 universal curated playbooks** across 14 domains (`dotnet`, `web`, `rust`, `database`, `devops`, `go`, `mobile`, `python`, `embedded-media`, `testing`, `security`, `ai`, `game`, `architecture`) with **22 auto-discovered sibling plugin skills** and repo-local `.z-skills/` overrides.
- **Orthogonal Composition (`stack` + `concern` + `workflow`):** Selects 1–3 complementary, non-overlapping skills in `<5ms` warm latency (`<= 550` tokens total) using `composes_with` synergy, symmetric `conflicts_with`/`overlaps_with` suppression, EN/VI accent-folded keyword matching, negation guards, bullet deduplication, and slim-card fallback.
- **3-Layer Portability Lint:** Enforces clean separation between universal `library/` playbooks (`scope: universal`), repo-local `.z-skills/` rules (`scope: repo`), and episodic memory (`z-brain`), blocking local paths, internal tool leaks, and dated incident narratives.
- **Asymmetric Yield Feedback & Safe Distiller:** Tracks task outcomes with `1/sqrt(k)` pass / `1/k` fail credit weighting, skips infra failures, flags `needsTuning` skills and `toxicPairs`, and distills sanitized recurring lessons into `.z-skills/` (`dry_run: true` by default).

---

## 📦 Monorepo Modules & Extensions

| Component | Type | Version | Focus & Core Capabilities |
| :--- | :---: | :---: | :--- |
| [**`z-runtime`**](packages/z-runtime) | **Kernel** | `1.23.0` | **Core Micro-Kernel & Execution Harness:** Shared MCP stdio & SQLite helpers, manifest-resolved `capability-loader` & workspace `dlc-loader`, EventBus, Service Registry, <1ms Cognitive Router & `orchestrateTask()`, and circuit-broken `Stop` gate. |
| [**`z-token`**](plugins/z-token) | **Plugin** | `1.23.0` | **Context Diet & Call-Graph:** Sub-2ms shortest-path BFS (`trace_path`), blast radius, AST outline, capped search, and lean build log filter. |
| [**`z-brain`**](plugins/z-brain) | **Plugin** | `1.23.0` | **Episodic Memory:** Embedded SQLite WAL, hybrid BM25 + Trigram search, code gotchas graph, async harvest queue, automatic edit history + workspace file index, token-capped pre-flight briefs, and one shared per-user database. |
| [**`z-mind`**](plugins/z-mind) | **Plugin** | `1.23.0` | **Cognitive OS & Invariants:** Core engineering invariants across 6 pillars, 4-phase bug diagnosis, and Net Engineering Value refactor gate. |
| [**`z-gate`**](plugins/z-gate) | **Plugin** | `1.23.0` | **Safety & Review Gate:** Taint data-flow analysis, helper reuse discovery (`R_REUSE`), pre-commit diff audit, and Git/secret PreToolUse hook. |
| [**`z-craft`**](plugins/z-craft) | **Plugin** | `1.23.0` | **UI Craftsmanship:** Anti-slop AST linter, 4-state UX micro-spec generator, interactive SVG topology canvas, and vibe time-machine. |
| [**`z-vision`**](plugins/z-vision) | **Plugin** | `1.23.0` | **Desktop Vision & Agent Arm:** Native C#/Rust host routing, dHash/UIA/WinRT OCR/SoM, auto/virtual/pen/physical actuation, region input-lock HUD, 200-step 1-RPC batching with macros/assertions, and redacted audit log. |
| [**`z-probe`**](plugins/z-probe) | **Plugin** | `1.23.0` | **Adversarial Risk, Test Matrix & Design Advisor:** Workspace-isolated SQLite PDAG, 7-axis Zwicky + TOCTOU/`finally` detectors, blind challenge envelopes, falsification-first test specs, bug-yield calibration, and opt-in UX/UI Advisory & cross-app Design DNA (`mode: "advisor"`). |
| [**`z-crew`**](plugins/z-crew) | **Plugin** | `1.23.0` | **Multi-Agent CLI Orchestrator:** Local zero-dependency daemon, dynamic roster, role routing, worktree isolation, Refinery merge queue, isometric office UI, durable inbox, and `aip-cli` support. |
| [**`z-skill`**](plugins/z-skill) | **Plugin** | `1.23.0` | **Portable Multi-Skill Library & Selector:** 64 universal playbooks + 22 plugin skills (86 total), orthogonal `stack`/`concern`/`workflow` composition (`<= 550` tok, `<5ms`), Portability Lint, asymmetric Yield feedback, and sanitized Distiller. |
| [**`dlc-erp`**](extensions/dlc-erp) | **DLC** | `1.23.0` | **ERP Domain Extension:** Financial precision audits (`decimal` vs `double`), WMS handover validation, and SQL `UPDLOCK` enforcement. |
| [**`dlc-desktop-devexpress`**](extensions/dlc-desktop-devexpress) | **DLC** | `1.23.0` | **WinForms / DevExpress Extension:** Detects banned `BindingSource` wiring, `Application.DoEvents` reentrancy, and unmarshaled cross-thread UI mutations. |
| [**`dlc-security`**](extensions/dlc-security) | **DLC** | `1.23.0` | **App Security Extension:** Blocks unsafe deserialization (`BinaryFormatter`), TLS certificate bypasses, weak crypto hashes/ciphers, and shell/SQL injection sinks. |
| [**`dlc-web`**](extensions/dlc-web) | **DLC** | `1.23.0` | **Web Extension:** Next.js / Tailwind / WCAG rules plus gates for client secrets, img alt, arbitrary utilities, page fetch, focus-visible, and raw `<img>` (prefer `next/image`). |

---

## 💻 Supported AI Agents & IDE Setup

### Cursor
Run `npx @kzxl/z-plugin init cursor`. This creates:
- `.cursorrules`: Instructs Cursor to follow `z-mind` engineering invariants and use token-saving tools.
- `.cursor/mcp.json`: Configures the MCP servers for `outline`, `search`, `trace_path`, `zbrain_fetch`, and `zgate_review`.

### Claude Code
Native plugin marketplace (recommended — installs MCP servers, skills, commands, agents and hooks):
```bash
claude plugin marketplace add kzxl/z-plugin
claude plugin install z-token@z-plugin z-brain@z-plugin z-mind@z-plugin z-gate@z-plugin z-craft@z-plugin z-vision@z-plugin z-probe@z-plugin z-crew@z-plugin z-skill@z-plugin
```

Per-project scaffold — run `npx @kzxl/z-plugin init claude`. This creates:
- `CLAUDE.md`: Compact instructions and invariants for Claude Code CLI.
- `.mcp.json`: MCP server endpoints (Claude Code project-scoped MCP config).
- `.claude/commands/wiki.md`: `/wiki` slash command.

### Google Antigravity 2.0 & ZCode
Run `powershell -ExecutionPolicy Bypass -File install.ps1` (add `-Target zcode|all` to include ZCode CLI). This synchronizes selected plugins plus shared `packages/z-runtime` to `~/.gemini/config/` (with native Antigravity subagent schemas) and `~/.zcode/`, registers MCP servers, and activates single-process `PreToolUse` / `PostToolUse` / `Stop` + `SessionStart` handover hooks.

For a per-project Antigravity setup, run `node tools/agent-bridge.mjs export antigravity`. It merges (never overwrites) `.agents/hooks.json` under the `z-brain` group and registers MCP servers in `.agents/mcp_config.json`, so file edits are recorded automatically.

### Codex
Run `node tools/agent-bridge.mjs export codex`. This writes `AGENTS.md`, appends missing `[mcp_servers.z-*]` blocks to `.codex/config.toml` (existing tables are preserved), and installs `.codex/hooks.json` so `apply_patch` / file edits feed the z-brain observer.

### Qoder Desktop Project Hooks
The Qoder plugin package has no host hooks; z-brain automation still runs through the MCP server's watcher and git reconcile pass on first tool call. If you prefer project-level hooks, run `node tools/agent-bridge.mjs export qoder`. It deeply merges `.qoder/settings.json`, preserving existing `mcpServers` and hook groups.

### Qoder Desktop
Requires Node.js >=22.13 (with `node:sqlite`) and `node` on PATH. Build and verify the plugin ZIP:

```bash
npm run package:qoder
npm run test:qoder
```

This creates `dist/z-plugin-qoder-<version>.zip` (also attached to each GitHub Release). Import it through Qoder's Plugin installer. The package contains 6 MCP servers launched via `${QODER_PLUGIN_ROOT}` and 10 Qoder-adapted Skills. Tools work in the host process's current directory; set `Z_PLUGIN_WORKSPACE` to an absolute project path if Qoder does not start them in your workspace.

The Qoder package intentionally omits hooks, agents, commands, UI registration and the ERP DLC, and does not load extensions from Antigravity/ZCode directories. Do not use `install.ps1` for Qoder.

### Windsurf, Copilot, Cline, Codex, Qoder, Antigravity
Run `npx @kzxl/z-plugin init all` to scaffold Cursor, Claude Code, Windsurf, Cline, Copilot, Codex, Qoder and Antigravity in one step. Copilot receives instructions only (no MCP config). Continue and Roo Code are not yet supported.

---

## 🗺️ Repo Wiki (`z-wiki`) Interactive Architecture Viewer

Generate a persistent, deterministic module topology map and interactive architecture viewer combining `z-token` call/dependency graphs with `z-brain` FTS5 summaries and automatic staleness tracking:

![z-wiki Interactive Repo Wiki & Architecture Viewer](docs/assets/z-wiki-demo.jpg)

- **Grouped Dependency Diagram & Mermaid Source:** Inspect cross-module edges, hub modules, and zoom/fit layouts interactively or switch to raw Mermaid source.
- **L0/L1 Summaries & Staleness Guard:** Browse module summaries, exported symbols, and automatic `[STALE]` / `[FRESH]` detection backed by `.z-wiki/` Markdown sync.
- **Antigravity MCP App + Ephemeral Local View:** Open directly inside Antigravity (`aux_pane` / `global` sidebar via `zbrain_wiki(action="view")`) or via CLI:

```bash
z-plugin wiki init
z-plugin wiki view --serve --open
```

---

## Z-Crew Office (web UI)

The z-crew daemon serves an isometric office at `http://127.0.0.1:4789/` (start it with `node plugins/z-crew/scripts/cli.mjs serve`, or let the z-crew MCP server boot it). Every object shows live state: lit monitors are running missions, crates in the bay are branches ready to merge, the belt by the door is the merge queue, and the round table seats a team mission.

![Z-Crew Office](docs/assets/z-crew-office-demo.png)

- **Act from the floor:** merge, queue, or discard branches; stop a mission; send it back with notes; answer team decisions (pre-flight challenge, review dispute, repair thrashing).
- **Run the crew:** recruit, edit, or remove agents, wake one from cooldown, and run a roll call that checks every CLI.
- **Stay informed:** inbox tray with unread count, optional sounds and desktop alerts, a favicon badge, and a weekly report PNG.
- **Scale:** rooms per role for large crews, zoom and pan with a mini-map, `Ctrl+K` command palette, and `J`/`K`/`M`/`D`/`Esc` shortcuts.

The previous dashboard stays available at `/classic`.

## Z-Crew HQ for Windows

Run `npm run hq:windows` from the repository root to open Mission Control in its own window. The dashboard puts decisions, blockers, failed missions, and merge approvals first. The mission overview shows progress, the target branch, and the next action.

Select a follow-up in the workflow to inspect its reporter, assignee, and review evidence. Switch to **Agents** to check workload or dispatch a mission. Merge approval stays explicit in HQ.

See the [Windows launcher guide](plugins/z-crew/windows/README.md) for prerequisites, local state, and startup options.

## 📈 Zero-Daemon Visual Telemetry Dashboard

Inspect blocked context bloat, MCP tool efficiency (`Search` vs. `Symbol` ratio), permanent session context diet across both Antigravity (`~/.gemini/config`) and ZCode (`~/.zcode`), and `z-brain` SQLite FTS5 knowledge atoms without running a permanent background service (`0 MB` idle RAM):

**Antigravity MCP App Cockpit (`ui://z-token/panel.html`):**

![z-token Adaptive 3-Column Telemetry Cockpit (Antigravity MCP App)](docs/assets/z-token-cockpit-demo.jpg)

**Standalone HTML Telemetry Dashboard (`z-plugin dashboard --open`):**

![z-token Standalone HTML Telemetry Dashboard](docs/assets/z-token-dashboard-demo.jpg)

```bash
# 1. Inside Antigravity / Claude / Cursor chat from ANY project (or no workspace):
/z-token dashboard

# 2. Global CLI from ANY folder on your machine (linked automatically by install.ps1):
z-plugin dashboard --open

# 3. Ephemeral local HTTP server (127.0.0.1) with live /api/metrics refresh (Ctrl+C to stop):
z-plugin dashboard --serve --open
```

Key dashboard capabilities:
- **Adaptive 3-Column MCP App Cockpit (`ui://z-token/panel.html`):** Collapses to a 4-tab view in narrow sidebars (`<840px`) and expands into a 3-column cockpit in full-width views, featuring Dual SVG Ring Gauges (Context Fill % & Cache Hit %), Context Growth Curve with `COMPACT`/`CACHE MISS` markers, Step Inspector, Context Diet breakdown, and live Health Alerts.
- **Z-Brain Edit Activity:** Edits today, tracked files, 7-day churn leaders, and the latest file edits with operation and line deltas, read directly from SQLite with zero daemon and zero context cost.
- **Multi-Window Ledger Audit:** Toggle `24h`, `7d`, `30d`, and `All-Time` firewall blocks and compact tool call metrics from `~/.zero-token/ledger.jsonl`.
- **Frontier Model Cost & Cache Simulator:** Estimate compounded multi-turn USD savings and monthly session tax across **Gemini 4 Carbon**, **Gemini 4 Argon**, **Gemini 3.8 Flash**, and **Claude Fable 5.2** at `0%–95%` prefix cache hit rates.
- **4-State Anti-Slop UI (`100/100` `z-craft` Score):** Built with semantic host theme tokens and built-in `Populated`, `Loading`, `Empty`, and `Error` states.

---

## 📊 Real-World Empirical Benchmarks

*Measured on enterprise C# (.NET Framework & SDK-style) and TypeScript production codebases.*

| Scenario | Raw Agent (Before) | With `z-plugin` (After) | Token Savings |
| :--- | ---:| ---:| :---: |
| Inspecting 1 large service class (full read) | 38,749 tokens | 1,761 tokens (`outline`) | **95.5%** |
| Searching a symbol across repo (`grep -rn`) | 9,218 tokens | 1,698 tokens (`search`) | **81.6%** |
| Build log with multiple warnings | 55,783 tokens | 461 tokens (`build`) | **99.2%** |
| Real 59-project .NET Framework MSBuild solution | 27,258 tokens | 2,104 tokens | **92.3%** |
| Multi-hop Call-Path Traversal (`trace_path`) | Minutes of manual file browsing | **0.97 ms** (BFS cache) | **Instant** |

---

## 🧭 Execution Harness: Task Contract & Cursor Adapter

The Stop gate judges **evidence**, not activity. Each chat keeps a small contract in its session state:

- `contract.scope` — files edited since the last proof.
- `contract.acceptance[]` — commands that count as proof. Declare them in `.zero-token.json` (or run `z-plugin harness accept "<cmd>"`); `z-plugin route` / `zmind_route` suggest one from project markers (`package.json`, `.sln`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `pom.xml`, Gradle).
- `contract.evidence[]` — passing/failing runs, recorded only from observed shell output or a verifier.

Only a passing run that matches an acceptance command clears dirty files. A green command outside the acceptance list is recorded as `UNSCOPED_EVIDENCE` and does not unblock Stop.

```json
{ "harness": { "stopGate": { "mode": "enforce", "maxBlocks": 2 }, "acceptance": [{ "id": "tests", "cmd": "npm test" }] } }
```

**Cursor.** `z-plugin init cursor` writes `.cursor/hooks.json` (when `z-token` is selected) with six hooks backed by `plugins/z-token/scripts/cursor-hook.mjs`: `beforeShellExecution`, `beforeReadFile` (secret and `git add -A` guards, token guard), `afterFileEdit`, `afterShellExecution`, `stop`, `sessionStart`. Notes:

- Cursor sends no exit code, so the verdict is parsed from output (dotnet, jest/vitest, pytest, mocha, node:test, cargo, go, Maven, JUnit/TRX). Output with no clear verdict is *inconclusive* and keeps the gate shut.
- `stop` uses `followup_message` with `loop_limit: 2`. In `warn` mode Cursor gets one nudge per edit burst; `enforce` blocks up to `maxBlocks`, then the circuit breaker lets the agent go.
- Hooks are fail-open (no `failClosed`): a crashing hook never wedges the editor. The pre-hooks always return valid `permission` JSON.
- State is keyed by `conversation_id`, so parallel chats in one workspace do not gate each other. `z-plugin harness sessions` lists them.
- `beforeReadFile` cannot see ranges, so it can deny secrets but cannot judge large reads or deliver warnings.

---

## 🧪 Testing & Empirical Verification (`R_PROOF`)

All modules are backed by rigorous automated test suites adhering to Level 3+ empirical verification:

```bash
# Check syntax across all packages & plugins
npm run check

# Run all 44 test suites (900+ passing assertions)
npm test

# Run 12-scenario Execution Harness A/B evaluation (8 Claude-style + 4 Cursor; off vs warn vs enforce)
npm run eval:harness

# Build and verify the Qoder plugin ZIP
npm run package:qoder
npm run test:qoder

# Run MCP server smoke tests
npm run smoke

# Run token-diet benchmark measurements
npm run bench

# Measure z-brain retrieval quality (generates bench/RETRIEVAL.md with --report)
npm run eval:retrieval

# Measure latency and empty-result rate on the real database
npm run eval:retrieval:live
```

---

## 📄 License

This monorepo is open source under the [MIT License](LICENSE).

---

If `z-plugin` saves you tokens or catches a breaking regression before commit, consider giving it a ⭐ on GitHub!
