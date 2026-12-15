# z-plugin Roadmap

Current release: **v1.18.0** (upgrade train toward **v1.19 / v1.20** on branch). Every milestone below is grounded in measured repository benchmarks and test gates.

---

## Completed Milestones (v1.5 – v1.11+)

- **Cross-IDE Portability & Single Memory (v1.5 – v1.10)**: Shared `~/.z-plugin/brain.sqlite` with `PRAGMA user_version` schema guards, automatic legacy adoption, leader-leased observer, incremental git reconcile, and Qoder / Codex / Cursor / Claude / Antigravity exporters.
- **Pre-Flight Intelligence & Telemetry Dashboard (v1.7 – v1.8)**: Hard-capped ~300-token `zbrain_impact(file, brief: true)` pre-edit briefs and zero-daemon visual telemetry dashboard (`z-plugin dashboard`).
- **Retrieval Evaluation & Semantic Recall (v1.11+)**: Automated `bench/retrieval-eval.mjs` regression harness (`hit@3 >= 95%`, `recall@5 >= 90%`, `MRR >= 0.90`, `p95 <= 60ms`), cross-lingual EN/VI concept expansion + semantic fallback closing the paraphrase gap, and generational compaction (`zbrain_compact`, `superseded_by`).
- **Canonical Anti-AI-Slop & Unified Gate (v1.11+)**: Unified `AS-01..AS-12`, `AS-C1..AS-C5`, `AS-I1`, `AS-S1`, `AS-D1..AS-D4` taxonomy, WCAG 2.1 AA token contrast auditor, host CSP-compliant previews (`gstatic` Tailwind + `<agent-embed>`), and `z-gate` delegation to `z-craft` + Windows-safe DLC loading (`pathToFileURL`).
- **Token Search & Outline Precision (v1.11+)**: Adaptive sparse context (`contextSparse: 1` when matches `<= 10`), non-destructive `windows-1258` legacy encoding fallback, and multiline C#/TypeScript declaration folding in `outline`.
- **Live Cognitive Orchestration (v1.11+)**: `z-runtime` `orchestrateTask()` wired into `zmind_route` and the unified `z-plugin` CLI (`route`, `review`, `lint`, `preflight`, `doctor`, real-symbol `canvas`).
- **Execution Harness, Repo Wiki, Shared Runtime & Domain DLCs (v1.12 – v1.17)**: Zero-daemon session harness + 12-scenario A/B evaluation via `eval:harness` (8 Claude-style + 4 Cursor defects + clean runs; gate floor catchRate ≥ 85%, 0% false blocks), deterministic `z-wiki` architecture viewer, `z-probe` 7-axis risk & UX Design DNA advisor, unified MCP stdio / SQLite / `capability-loader` shared runtime (`test/` vs `bench/`), hardened Antigravity hooks, and workspace-scoped DLC packs (`dlc-erp`, `dlc-desktop-devexpress`, `dlc-security`).

---

## Shipped in this upgrade train (v1.19 / v1.20 candidates)

- **Cursor ↔ Claude/Antigravity harness parity**: Shared `harness-hook-runner.mjs`; Cursor `beforeReadFile` size guard; `afterFileEdit` → z-brain `file_events`; harvest nudge + sessionStart continuity brief; dogfood `.cursor/hooks.json`.
- **Kernel hardening**: `orchestrateTask` loads plugins via `capability-loader` (monorepo `plugins/` discovery); sync-shared documents that harness/DLC still need full `packages/z-runtime`.
- **Quality gates**: Restored GitHub Actions CI (`check` + `test` + `eval:harness`); `npm run verify`; README/ROADMAP claim floors aligned to ≥85% catch / 0% false block; `install.sh` included in npm `files`.
- **`dlc-web`**: Next.js / Tailwind / WCAG rules + gate checks (`WEB-CLIENT-SECRET`, `WEB-IMG-ALT`, `WEB-ARBITRARY-TAILWIND`, `WEB-USE-CLIENT-FETCH`).
- **Visual regression (static)**: `z-craft` `visual-regression.mjs` density / focal / overflow audit wired into `zcraft_preview` and `cli visual-audit`.
- **Ledger calibration**: `npm run calibrate` / `calibrate-thresholds.mjs` recommends `guard.read.maxBytes` and `search.sparseThreshold` from 30-day ledger distributions (`--apply` optional).

---

## Next Horizon (Still Open)

1. **Optional Local Vector Index (Zero-Daemon Opt-In)**:
   - Support optional local ONNX INT8 embedding plugin for repositories exceeding 5,000+ knowledge atoms while keeping the default install 100% zero-dependency. Deferred until measured need on large corpora.
2. **Interactive / live DOM visual regression**:
   - Extend the static preview auditor with a bounded computed-style harness (optional headless browser) for layout density and overflow under real CSSOM.
3. **Additional DLC packs** beyond `dlc-web` as workspace demand appears.

---

## Non-Goals (By Platform Design)

- Rewriting third-party tool outputs after they return to the host.
- Running permanent heavyweight background daemons (Docker, Neo4j, Qdrant) for local coding sessions.
- Sandboxing arbitrary user shell execution.

---

## Reproducing Measurements

```bash
npm run check
npm test
npm run eval:harness
npm run eval:retrieval
npm run bench
# or: npm run verify
```
