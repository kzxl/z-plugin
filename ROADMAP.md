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

- **Cursor ↔ Claude/Antigravity harness parity (deep)**: Shared `harness-hook-runner.mjs`; Cursor loop-breaker, opt-in vibe-guard, optional `runGateDiff`, harvest-on-green, full continuity brief; dogfood `.cursor/hooks.json`.
- **Kernel hardening**: thrash scoped to post-evidence edits; `ServiceRegistry` + `orchestrateTask` via `capability-loader`; CI + `npm run verify`.
- **`dlc-web` deep**: focus-visible / next-image rules + `WEB-FOCUS-NONE` / `WEB-RAW-IMG`; held-out fixtures; `.project-rule.md` docs.
- **Visual regression CSSOM-lite**: density / focal / overflow + bounded `<style>` computed-style hints (no headless browser required).
- **Ledger calibrate apply**: dashboard hints + `--apply` write path; deterministic fixture coverage.
- **Vector readiness gate**: `npm run measure:vector` records corpus size / paraphrase signal into `bench/VECTOR-INDEX.md` before any ONNX work.

---

## Next Horizon (Still Open)

1. **Optional Local Vector Index (Zero-Daemon Opt-In)**:
   - ONNX INT8 embedding only when `measure:vector` recommends `implement` (atoms ≥5k or measured paraphrase gap). Default remains zero-dep FTS5+trigram.
2. **Interactive / live DOM visual regression**:
   - Optional headless browser pass beyond the shipped CSSOM-lite auditor when dogfood UIs need true layout metrics.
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
