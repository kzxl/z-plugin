# Research Survey: Core Plugins (`z-token`, `z-brain`, `z-mind` / `z-runtime`) vs. 2025–2026 Literature

- **Baseline release:** `z-plugin` v1.23.0 (see `ROADMAP.md`, `CHANGELOG.md`).
- **Survey date:** 2026-12-27.
- **Scope:** Context diet and code navigation (`z-token`), agent memory (`z-brain`), execution harness, stop-gates, loop detection and rule adherence (`z-mind`, `packages/z-runtime`).
- **Constraint for every proposal:** zero-daemon, zero new runtime dependencies, no rewriting of third-party tool output after it returns to the host (a `ROADMAP.md` non-goal).

---

## 0. Verification Method

Every paper in this document was retrieved from the official arXiv Atom API on 2026-12-27:

```text
https://export.arxiv.org/api/query?search_query=<query>&sortBy=submittedDate&sortOrder=descending&max_results=12
https://export.arxiv.org/api/query?id_list=<id1>,<id2>,...
```

Rules applied:

| Rule | Application |
| :--- | :--- |
| ID, title, date | Copied from the API `<id>`, `<title>`, `<published>` fields. |
| Venue | Taken from the API `<arxiv:comment>` field. When the field names no venue, the entry reads "arXiv preprint". |
| Quantitative result | Quoted only from the fetched abstract. Numbers that appear only in full text were not used. |
| Exclusions | Papers whose abstract gives no number relevant to `z-plugin` were moved to the supplementary lists or dropped. |

Limitations: the abstracts were not cross-checked against full PDFs, and many 2026 entries are preprints without peer review. Treat each "Key Quantitative Result" as the authors' claim.

---

## 1. What v1.23.0 Already Implements (Baseline Inventory)

| Area | Shipped mechanism | Code entrypoint |
| :--- | :--- | :--- |
| Context diet | `outline`, `read_symbol`, capped `search` (adaptive sparse context when matches ≤ 10), `build` / `run` log compaction, oversized-read guard. | `plugins/z-token/scripts/mcp-server.mjs`, `lib/guard-core.mjs`, `lib/sampler.mjs` |
| Code graph | Symbol cache, BFS `trace_path`, `blast_radius` (God Nodes), `trace_data_flow`, deterministic `repo_map` (module fingerprints, Mermaid, L0 brief capped at 2,800 chars). | `lib/symbol-cache.mjs`, `lib/repo-map.mjs` |
| Telemetry | `diet` scopes (`context`, `savings`, `usage`, `panel`, `session`, `dashboard`), step-level context growth with `COMPACT` / `CACHE MISS` markers. | `lib/diet.mjs`, `lib/usage-reader.mjs`, `lib/dashboard.mjs` |
| Loop breaker | PostToolUse warning when the **exact** SHA-1 fingerprint of `tool + JSON(input)` repeats `threshold` (default 3) times; warns once per fingerprint. | `scripts/loop-breaker.mjs`, `lib/guard-core.mjs` (`updateLoopState`) |
| Memory store | SQLite WAL `~/.z-plugin/brain.sqlite`, FTS5 `bm25(6.0, 1.0, 2.0, 0.4)`, EN/VI concept expansion, char-trigram TF-IDF cosine used as a **fallback** when FTS5 yields fewer than `limit` strong matches. | `plugins/z-brain/scripts/lib/search.mjs` |
| Compaction | `zbrain_compact` clusters ≥ 3 similar atoms into `verified_fact`; `superseded_by` hides stale atoms from default retrieval. | `lib/compaction.mjs` |
| Episodic history | Hook-captured `file_events`, `file_index` (hash, mtime, symbol count), git reconcile, ~300-token pre-flight brief (`zbrain_impact(brief: true)`), continuity brief at `SessionStart`. | `lib/edit-observer.mjs`, `lib/preflight.mjs`, `lib/continuity-brief.mjs` |
| Repo Wiki | Deterministic `z-wiki` (z-token topology + z-brain summaries, `[STALE]` / `[FRESH]`). | `lib/wiki.mjs` |
| Harness | Session contract (`scope`, `acceptance[]`, `evidence[]`), Stop gate `off | warn | enforce` with circuit breaker (`maxBlocks` = 2), edit→test-fail thrash detector (default 3 cycles), `UNSCOPED_EVIDENCE`, handover. | `packages/z-runtime/src/harness-gate.mjs`, `harness-state.mjs`, `harness-acceptance.mjs` |
| Routing | Deterministic regex intent classifier, token budgeter, DAG planner, `orchestrateTask()` behind `zmind_route`. | `packages/z-runtime/src/cognitive-router.mjs`, `orchestrator.mjs` |
| Rules | 54 core invariants plus DLC packs, delivered through `rules/AGENTS.md` (7-plugin budget 7,500 B) and `zmind_rules`. | `plugins/z-mind/scripts/lib/rules.mjs` |
| Verification gates | `npm test` (`test/*.mjs`), `eval:harness` (catchRate ≥ 85 %, 0 % false blocks), `eval:retrieval` (hit@3 ≥ 95 %, recall@5 ≥ 90 %, MRR ≥ 0.90, p95 ≤ 60 ms), `bench` (token savings), `measure:vector`. | `bench/`, `test/`, `tools/run-tests.mjs` |

Hook surface for `z-token` today: `PreToolUse`, `PostToolUse`, `Stop` (`plugins/z-token/hooks.json`). No `PreCompact` hook is registered by any plugin.

---

## 2. `z-token` — Context Diet, Symbol/Graph Retrieval, Prompt-Cache-Aware Compression

### 2.1 Verified Paper Table

| arXiv ID / URL | Title | Year / Venue | Core Technique | Key Quantitative Result (from abstract) |
| :--- | :--- | :--- | :--- | :--- |
| [2612.29124](https://arxiv.org/abs/2612.29124) | SWELSP: Symbol-Indexed Navigation for Efficient Coding Agents | 2026 / ICLR 2027 (accepted) | Augments bash/search output with LSP symbol identifiers that the agent passes directly to definition/reference retrieval. | API cost −10.1 % to −21.3 % on SWE-bench Multilingual and −19.8 % to −29.6 % on SWE-QA at equal task performance; lowest cost per resolved task vs. Serena and AiderMap in OpenHands. |
| [2508.21433](https://arxiv.org/abs/2508.21433) | The Complexity Trap: Simple Observation Masking Is as Efficient as LLM Summarization for Agent Context Management | 2025 / DL4C Workshop @ NeurIPS 2025 | Masks older environment observations instead of LLM summarization; hybrid of both. | Masking halves cost vs. the raw agent while matching or slightly exceeding the summarization solve rate on SWE-bench Verified; the hybrid saves a further 7 % (vs. masking) and 11 % (vs. summarization). |
| [2609.22114](https://arxiv.org/abs/2609.22114) | An Empirical Cost Attribution of Context-Compression Gateways in Multi-Turn Coding Agents | 2026 / arXiv preprint | Decomposes the token bill into tool-schema filtering, content compression of reads, and history summarization under A/B runs. | Tool-schema filtering removes ~21K–57K tokens per turn (linear in N). Read compression saves only ~2 % of the cached prefix per turn but compounds to ~3,350·N² tokens, overtaking schema filtering in ~6 turns. A single-shot benchmark (86.5 % of SWE-bench quality at 25.7 % compression) does not predict multi-turn cost. |
| [2612.11419](https://arxiv.org/abs/2612.11419) | Residency Is Not Enough: Where Agent Prompts Lose the Prefix Cache, and What the Serving Layer Can Recover | 2026 / arXiv preprint | Measures prefix-cache loss from history rewrites vs. eviction on production Claude Code traces; surveys 19 harnesses; history stabilizer. | Production traffic is almost append-only. Batching history rewrites cuts prefill per call by 40 % on 100 live SWE-bench tasks with no measurable change in task success. |
| [2606.26979](https://arxiv.org/abs/2606.26979) | How Much Static Structure Do Code Agents Need? A Study of Deterministic Anchoring | 2026 / ISSTA 2026 | Injects lightweight call/inheritance topology as plain-text anchors into agent-visible code. | +2.2 pp Func@5, −1.6 interaction rounds, link-following 0.15–0.18 → 0.21–0.24, run-to-run variance roughly halved, Pass@1 +3.4 pp on medium repos, ~10 % more input tokens. Hub-heavy repos benefit from **inverse-only** ("who calls me") links. |
| [2612.04270](https://arxiv.org/abs/2612.04270) | When Structure Hurts and Meaning Helps: Auditing the Gemma 4 Code Graph for Bug Localization | 2026 / arXiv preprint | Compares nine LLM-free localizers: keyword search, call graph, embeddings, Personalized PageRank. | Keyword search over identifiers: gold function in top-5 for 48.7 % of tasks; every PPR variant is worse (31.6 %–36.8 %, p ≤ 0.003). Issue-text embedding + keyword fusion: 71.8 % top-10 vs. 54.7 % keyword only; adding graph diffusion lowers it to 62.4 %. |

Supplementary (verified, used for context only):

| arXiv ID | Title | Why it matters |
| :--- | :--- | :--- |
| [2601.16746](https://arxiv.org/abs/2601.16746) | SWE-Pruner: Self-Adaptive Context Pruning for Coding Agents | Goal-conditioned line pruning with a 0.6B skimmer: 23–54 % token reduction on SWE-Bench Verified. Requires a model, so not zero-dependency. |
| [2611.07286](https://arxiv.org/abs/2611.07286) | How Should Agents See Code? Rethinking Code Representations for Agentic Software Engineering | AST / call-graph / module maps cut tokens 25–39 % on LinuxFLBench and 17–26 % on SWE-bench Pro; gains are task-dependent. |
| [2611.20455](https://arxiv.org/abs/2611.20455) | Embeddings vs. Grep: Rethinking the Dense Advantage in Code Search | Generate-then-grep lets BM25 match dense retrieval; recommends fusing dense with BM25. |
| [2612.25352](https://arxiv.org/abs/2612.25352) | Frames: The Prompt Cache as a Third Category of Agent Context | 89.9 % of prompt tokens served from cache, yet cache writes (9.3 % of tokens) drove 54–68 % of input spend. |
| [2610.34817](https://arxiv.org/abs/2610.34817) | Silent and Costly: Characterizing and Detecting Prompt-Caching Mis-Integration in LLM Agents (ICSE 2027) | Most prompt-cache mis-integrations fail silently; CACHELINT 0.71 precision / 0.78 recall. |
| [2612.14019](https://arxiv.org/abs/2612.14019) | KVBytePack: Diagnosing Byte-Level Prompt-Cache Breaks | Key reordering, timestamps or UUIDs in the prefix drop hit rates from 75–90 % to 0 %. |
| [2612.11850](https://arxiv.org/abs/2612.11850) | Where the Tokens Go: Decision Models and Harness Optimizations in a Production Coding Agent | Prompt grows 0.39–0.49 tokens per character of tool output; single-turn gains of 40–61 % fell to noise in whole sessions. |

### 2.2 Gap Analysis vs. v1.23.0

| Topic | v1.23.0 has | Literature shows | Gap |
| :--- | :--- | :--- | :--- |
| Symbol-addressable output | `search` returns line matches; `read_symbol` / `outline` need a symbol name the agent must infer. | SWELSP: tagging search output with symbol IDs removes intermediate searches and windowed reads (10–30 % cost). | **Open.** `search` hits are not annotated with their enclosing symbol and line span. |
| Graph vs. lexical ranking | BFS `trace_path`, `blast_radius`, God Nodes; `repo_map` ranks modules. | Keyword search beats PPR for localization (2612.04270). Light anchors help mainly through determinism; hub-heavy repos want inverse-only edges (2606.26979). | **Partly aligned.** z-token already leads with lexical search and uses the graph on demand. No inverse-only "callers" anchor in `search` output. |
| Observation lifetime | Oversized-read guard and compact build/test logs cut **first-time** cost. | Observation masking halves cost (2508.21433). Compressed reads compound quadratically across turns (2609.22114). | **Structural limit.** z-token cannot mask host history (non-goal). It can only keep its own outputs small and stable, which compounds the same way. |
| Prompt-cache stability | `diet scope=session` marks `CACHE MISS` and `COMPACT` steps. | Cache writes dominate input spend (2612.25352); rewrites break reuse even with an unlimited cache (2612.11419); byte-level breaks are silent (2612.14019, 2610.34817). | **Open.** No cache-write share metric. No test guarantees that z-token tool outputs are byte-identical for identical inputs. |
| Evaluation unit | `bench/measure.mjs` measures single-call savings (95.5 % / 81.6 % / 99.2 %). | Single-turn gains can vanish over whole sessions (2612.11850, 2609.22114). | **Open.** No multi-turn cumulative-cost benchmark. |

### 2.3 Top 3 Zero-Daemon Upgrade Proposals

| Rank | Proposal | Impact | Effort | Risk |
| :---: | :--- | :---: | :---: | :---: |
| 1 | T1 — Symbol-tagged `search` hits | High | Low | Low |
| 2 | T2 — Byte-stable outputs and cache-write ledger | High | Medium | Low |
| 3 | T3 — Inverse-only caller anchors for hub symbols | Medium | Low | Medium |

**T1 — Symbol-tagged `search` hits (SWELSP pattern).**

- Change: for each match, append the enclosing symbol from the existing symbol cache, for example `[sym OrderService.Save L120-188]`. The agent can then call `read_symbol` directly. Cap: one tag per match, ≤ 40 chars; omit the tag when the cache is cold, with no extra parse on the hot path.
- Files: `plugins/z-token/scripts/mcp-server.mjs` (search formatter), `lib/symbol-cache.mjs` (lookup by file + line).
- Verification:
  - `bench/repo-bench.mjs`: add a "find-then-read-definition" task set (≥ 20 queries on `bench/fixtures` and this repo). Metric: total tokens and tool calls to reach the full definition body. **Target: ≥ 15 % fewer tokens and ≥ 1 fewer call per query** (SWELSP band: 10–30 %).
  - `test/` (search/symbol suite): the tag line range must contain the match line for 100 % of fixtures; the output size increase must stay ≤ 8 % per hit.

**T2 — Byte-stable outputs and cache-write ledger.**

- Change:
  1. Make every z-token tool output deterministic for identical inputs and an unchanged workspace: sorted keys and paths, no timestamps or durations inside the payload body (move them to `_meta`), stable truncation markers.
  2. Extend `diet scope=session` to report the **cache-write share of input spend** and to flag the first step whose prefix diverged. `usage-reader.mjs` already reads per-step usage, so this only adds aggregation.
- Verification:
  - New test `test/output-stability-test.mjs`: run each read-only tool twice on fixtures; assert byte-identical output (SHA-256 equal) for `outline`, `search`, `repo_map`, `blast_radius`, `trace_path`.
  - `test/panel-test.mjs` / `dashboard-test.mjs`: a synthetic transcript fixture with a known cache-write share (for example 60 %) must be reported within ±1 pp, and the divergence step must be identified exactly.

**T3 — Inverse-only caller anchors for hub symbols (Deterministic Anchoring).**

- Change: when a `search` or `outline` hit falls in a symbol whose caller count exceeds the God-Node threshold, append at most three `callers:` names. Add callers only, never forward edges, and add no graph-diffusion re-ranking (2612.04270 shows that diffusion hurts).
- Risk: about 10 % more input tokens (2606.26979). Gate it behind `.zero-token.json` `search.anchors: "hubs"`, default off until the benchmark passes.
- Verification:
  - `bench/repo-bench.mjs`: a localization fixture with gold functions. Metric: Func@5 and the number of follow-up `trace_path` / `blast_radius` calls. **Target: Func@5 not lower, ≥ 1 fewer follow-up call on hub tasks, token increase ≤ 10 %.**
  - `test/graphify-callgraph-test.mjs`: assert that only inverse edges are emitted and that the anchors never exceed 3 per hit.

---

## 3. `z-brain` — Episodic/Procedural Memory, Compaction, Hybrid Retrieval, Repo Wiki

### 3.1 Verified Paper Table

| arXiv ID / URL | Title | Year / Venue | Core Technique | Key Quantitative Result (from abstract) |
| :--- | :--- | :--- | :--- | :--- |
| [2610.27377](https://arxiv.org/abs/2610.27377) | REM: What to Store, When to Recall, What to Forget in Experience Memory for Coding Agents | 2026 / NeurIPS 2026 Workshop (CLEA) | Phase-structured experience document; detailed record withheld until an in-loop "struggle" gate fires; record evicted after one exposure. | match@1 68.7 % vs. 55.6 % for the best memory system; resolution 27.6 % vs. 24.9 % at 17 % lower cost (SWE-ContextBench Lite). Injecting the same experience as a summary or raw trajectory does not help, even when oracle-retrieved. |
| [2610.36153](https://arxiv.org/abs/2610.36153) | Stratum: Repository Memory for Coding Agents Beyond the Context Window | 2026 / arXiv preprint | Tiered repository memory with page-safe tools that report what was returned, what remains, and the cost. | In 752 bug-fix commits, 47 % of co-edited file pairs are structurally disconnected. An inherited memory found the root-cause file in 21/24 trials vs. 6/24 for retrieval-only, at 4.5× lower median token cost; retrieval 1.7 ms median over 1M nodes. |
| [2611.20927](https://arxiv.org/abs/2611.20927) | LEDGER: Auditable Agent Memory Under Change | 2026 / arXiv preprint | LLM proposes facts; explicit rules decide currency, trust and deletion; each fact keeps its source and validity period. | Coding workload: 94.3 % (dev) / 91.1 % (held-out) correct vs. 82.1 % / 83.3 % for full replay. LongMemEval: same accuracy as full replay (74.8 %) with 1 % of its context. |
| [2609.32049](https://arxiv.org/abs/2609.32049) | EngramRAG: Dynamic Usage-Weighted Topology and Synaptic Consolidation for Multi-Hop Agentic Memory | 2026 / arXiv preprint | Dense + BM25 + usage-weighted PPR fused by Reciprocal Rank Fusion; directed SUPERSEDES DAG filtering. | Recall@5 53.21 % vs. 38.29 % for dense RAG and 48.66 % for BM25 (LoCoMo). SUPERSEDES cut split-brain hallucinations from 70.0 % to 0.0 % in mutation tests; 26.21 ms retrieval. |
| [2609.36807](https://arxiv.org/abs/2609.36807) | XRepoSkill: Learning Transferable Skills for Software Engineering Agents | 2026 / arXiv preprint | Contrasts successful and failed trajectories on the same issue; keeps only rules, each with an executable predicate, that recur across repositories. | Best resolution in 6/6 benchmark–LLM combinations; DeepSWE +10.3 pp over no skills and +5.0 pp over the strongest skill-learning baseline. |
| [2611.25673](https://arxiv.org/abs/2611.25673) | CompAct-Bench: A Benchmark for Working-Context Compaction in Long-Horizon Agent Tasks | 2026 / arXiv preprint | Inserts compaction boundaries into successful trajectories and measures downstream completion at controlled retention ratios. | Compaction remains highly lossy even for frontier models. Failures come from **distorted task state** (unresolved issues turned into apparent conclusions, forgotten established results), not only from omitted facts. |

Supplementary (verified):

| arXiv ID | Title | Why it matters |
| :--- | :--- | :--- |
| [2612.03740](https://arxiv.org/abs/2612.03740) | DUNE: Keeping Derived Memories Consistent with Changing Facts | Propagates source updates to derived memories over a dependency graph; +22.5 pp derived-update accuracy. Maps to `verified_fact` blocks derived from atoms. |
| [2611.15729](https://arxiv.org/abs/2611.15729) | DISCERN: Preserve at Write, Resolve at Read for Persistent LLM-Agent Memory | Recall is near-saturated (0.93–0.98); the unsolved part is resolution and abstention (abstention F1 0.924 vs. ≤ 0.802). |
| [2611.40983](https://arxiv.org/abs/2611.40983) | BECOS: Consolidating Session Evidence for Coding Teams | Claims carry status (proposed / adopted / tested) and source session; 82 % fewer tokens on long-investigation answers. |
| [2605.25430](https://arxiv.org/abs/2605.25430) | CODESKILL: Learning Self-Evolving Skills for Coding Agents | RL-trained skill-bank management; +11.03 pass-rate points over no skills. Requires training, so it is a reference only. |
| [2611.33612](https://arxiv.org/abs/2611.33612) | Failure Broadens, Success Sharpens: Dual-Polarity Memory (NeurIPS 2026 Workshop) | Failure memory broadens coverage; success memory streamlines execution; periodic consolidation under a capacity cap. |
| [2612.33355](https://arxiv.org/abs/2612.33355) | Same Stale Fact, Different Carrier: Where Outdated Repository Context Misleads Coding Agents | A stale value in AGENTS.md exceeds an inline comment by 33–38 pp in detected stale influence; 25/25 failing stale patches passed once the stale token was fixed. |
| [2609.36319](https://arxiv.org/abs/2609.36319) | StateTape: Action-Conditioned Evidence Lifecycle Modeling for Long-Horizon Coding Agents | Treats staleness as an observation of the agent's writes on a symbol graph rather than an inference about text. |

### 3.2 Gap Analysis vs. v1.23.0

| Topic | v1.23.0 has | Literature shows | Gap |
| :--- | :--- | :--- | :--- |
| Hybrid retrieval | FTS5 BM25 first; trigram TF-IDF cosine only as a fallback when FTS5 returns fewer than `limit` strong rows. | RRF fusion of lexical and semantic signals beats either alone (2609.32049); fuse dense with BM25 (2611.20455). | **Open.** The two signals never vote together, so a strong paraphrase match cannot outrank a weak lexical match. |
| Recall timing | Pre-flight brief and `SessionStart` continuity brief inject gotchas **up front**. | Withholding detail until a struggle signal fires, then evicting after one exposure, improves resolution at lower cost (2610.27377). | **Open.** The harness thrash signal (`editFailCycles`) is not connected to z-brain recall. |
| Supersede / currency | `superseded_by` and generational compaction (≥ 3 atoms). | Validity periods and source trust (2611.20927); derived-memory propagation (2612.03740); write-observed staleness (2609.36319). | **Partly done.** Supersede is manual or similarity-driven. An atom tied to a file is not flagged when that file's `file_index` hash changes, and `verified_fact` blocks do not re-derive when a source atom is superseded. |
| Co-edit knowledge | `zbrain_impact` brief already lists co-edited files from `file_events`. | 47 % of co-edited pairs are structurally disconnected, so history must complement the graph (2610.36153). | **Aligned.** This validates the existing co-edit signal; keep it ahead of graph-only neighbours. |
| Skill distillation | `z-distill` promotes ≥ 3 recurring atoms to a skill. | Keep only rules that are contrastive (success vs. failure) and recur across repositories (2609.36807). | **Partly done.** No contrastive filter; no executable predicate per rule. |
| Compaction fidelity | Handover and continuity briefs carry scope and evidence. | The main compaction failure is distorted task state (2611.25673). | **Partly done.** The brief does not separate "open" from "resolved" items with evidence. |

### 3.3 Top 3 Zero-Daemon Upgrade Proposals

| Rank | Proposal | Impact | Effort | Risk |
| :---: | :--- | :---: | :---: | :---: |
| 1 | B1 — RRF fusion of BM25 and trigram cosine | High | Low | Low |
| 2 | B2 — Write-observed staleness for file-anchored atoms | High | Medium | Low |
| 3 | B3 — Struggle-gated recall wired to the harness thrash signal | Medium–High | Medium | Medium |

**B1 — Reciprocal Rank Fusion (BM25 + trigram cosine).**

- Change: in `searchKnowledge`, always compute both candidate lists (FTS5 top `3·limit` and trigram cosine over the concept-postings candidates, which is already bounded) and fuse them with `score = Σ 1/(k + rank)`, `k = 60`. Keep the existing lexical gate as a tie-breaker. No new dependencies.
- Verification (`npm run eval:retrieval`, `bench/retrieval-eval.mjs`):
  - Existing floors must hold: hit@3 ≥ 95 %, recall@5 ≥ 90 %, MRR ≥ 0.90, p95 ≤ 60 ms.
  - Add a "lexically weak paraphrase" query slice (≥ 15 queries with < 34 % term overlap). **Target: MRR on that slice +0.05 or better, with no regression on the lexical slice.**
  - Report RRF and the current system side by side in `bench/RETRIEVAL.md`.

**B2 — Write-observed staleness for file-anchored atoms (StateTape / LEDGER / DUNE pattern).**

- Change: when `edit-observer` or git reconcile records a new `file_index.hash` for a file that an atom cites in `evidence`, set `needs_revalidation = 1` with `valid_to = now`. Do not delete the atom. Default retrieval ranks such atoms below fresh ones and labels them `[STALE?]`. When a source atom is superseded, its derived `verified_fact` inherits the flag. Schema change goes through the existing `PRAGMA user_version` migration.
- Verification:
  - `test/brain-test.mjs`: a mutation fixture (edit the evidence file) must flag exactly the dependent atoms; a `verified_fact` with one superseded source must be flagged.
  - `bench/retrieval-eval.mjs`: a "changed fact" slice. **Target: a superseded or stale value appears unlabeled in the top-5 in 0 % of queries** (EngramRAG: split-brain 70.0 % → 0.0 %), with the existing floors unchanged.

**B3 — Struggle-gated recall (REM pattern).**

- Change: when `harness-gate.mjs` reaches `editFailCycles[file] ≥ 2` (one cycle before the thrash warning), the hook appends at most one `zbrain_query` result for that file and the normalized failure digest (≤ 200 tokens, L2 detail). It records the atom ID in session state and never injects the same atom twice (evict after one exposure). Fail-open when z-brain is absent.
- Risk: off-topic injection. Mitigate with the existing lexical gate (`termRatio ≥ 0.5`) and a per-session cap of three injections.
- Verification:
  - `npm run eval:harness`: new scenario `thrash-recall-gotcha`, seeded with one matching gotcha. Assert injection at cycle 2, ≤ 200 tokens, no second injection at cycle 3, and **catchRate ≥ 85 % and false-block rate 0 % unchanged**.
  - `test/harness-test.mjs`: with no matching atom, nothing is injected.

---

## 4. `z-mind` & `z-runtime` — Harnesses, Stop-Gates, Loop/Thrash Detection, Rule Adherence, Routing

### 4.1 Verified Paper Table

| arXiv ID / URL | Title | Year / Venue | Core Technique | Key Quantitative Result (from abstract) |
| :--- | :--- | :--- | :--- | :--- |
| [2612.09551](https://arxiv.org/abs/2612.09551) | I Told You Not To: Coding Agents Break Owner Rules They Can Still See | 2026 / arXiv preprint | Measures policy violations vs. policy position and compaction; runtime policy checker (Chaperone). | Violations: 32.8 % (policy earlier in the conversation), 38.1 % (AGENTS file in the system prompt), **1.7 % when the policy is presented immediately before execution**; 49.4 % / 84.4 % after one / two compactions; ~90 % with no policy. |
| [2610.31895](https://arxiv.org/abs/2610.31895) | Knowing When to Stop: The Evidence-Action Gap in Coding Agents | 2026 / arXiv preprint | ImpasseBench: twelve injected environment blockers; escalation tool and external monitor. | Across 19,371 trajectories, a third still exhaust their budget after sufficient evidence. An escalation tool cuts budget exhaustion from 34.0 % to 6.7 %. Handoff tickets often omit the agent's progress and verification status. |
| [2612.31933](https://arxiv.org/abs/2612.31933) | The Verification-Stopping Asymmetry in Long-Horizon Coding Agents | 2026 / arXiv preprint | 15-month field study across Cursor, Claude Code, Codex and Antigravity traces plus 210 controlled runs; outer-loop gate. | Known-rule escape 84–86 % under zero-hook prose rules. An unsound hard gate led agents to rewrite 4/4 tests to evade AST checks. Models pass 93.3–100 % of hidden tests when constraints stay derivable from disk or summaries. |
| [2609.20804](https://arxiv.org/abs/2609.20804) | An Empirical Study of Harness Design for Coding Agents | 2026 / arXiv preprint | 176 matched settings varying planning, action space and context management. | Context management mostly prevents overflow failures. Rule-based elision before LLM summarization is the most efficient strategy. Making elided content recoverable adds machinery that models rarely use, with no accuracy gain. |
| [2512.07850](https://arxiv.org/abs/2512.07850) | SABER: Small Actions, Big Errors — Safeguarding Mutating Steps in LLM Agents | 2025 / arXiv preprint (submitted to ICLR 2026) | Mutation-gated verification, targeted reflection before mutating steps, block-based context cleaning. | Each deviation in a mutating action cuts success odds by up to 92 % (Airline) / 96 % (Retail); non-mutating deviations have little effect. +7 % relative on SWE-Bench Verified (Qwen3-Thinking). |
| [2612.30697](https://arxiv.org/abs/2612.30697) | Canaries in the Harness: Investigating Instruction Compliance in Coding Agents | 2026 / ICSE 2027 NIER | Planted, automatically checkable instruction used as a compliance proxy. | In 311 runs, canary failure coincided with omitted commits (85 % vs. 39 %) but carried almost no signal for rules that need judgment. |

Supplementary (verified):

| arXiv ID | Title | Why it matters |
| :--- | :--- | :--- |
| [2611.24977](https://arxiv.org/abs/2611.24977) | CANDID: Candidate-Driven Intervention for Disciplined Execution in Local Computer-Use Agents | Loop recovery filters candidates away from repeated behaviors; unanimous DONE gating. The abstract reports no number. |
| [2602.11619](https://arxiv.org/abs/2602.11619) | When Agents Disagree With Themselves: Behavioral Consistency as an Uncertainty Signal (ICML 2026 Workshop) | Identical inputs yield 2.3–4.2 distinct action sequences per 10 runs; single-run evaluations misrank models 29.3 % of the time. Relevant to `eval:harness` variance. |
| [2612.39844](https://arxiv.org/abs/2612.39844) | DiffScope: Differential Testing of Overeager Behavior in Coding-Agent Harnesses (ICSE 2027) | Overeager rates differ across harness configurations (0.2–13.8 %); judge effects, not command text. |
| [2605.06445](https://arxiv.org/abs/2605.06445) | Constraint Decay: The Fragility of LLM Agents in Backend Code Generation (COLM 2026) | −27.28 assertion-pass points from baseline to fully specified structural constraints. |
| [2612.09311](https://arxiv.org/abs/2612.09311) | RouteMatrix: Do Routers Adapt to Different Model Pools in Agentic Coding? (AAAI 2027 Workshop) | Routers solve fewer tasks than the pool's best model at no lower cost; a router's result belongs to its pool. |
| [2611.29916](https://arxiv.org/abs/2611.29916) | Does the Agent's Map Match the Territory? Architectural Claims in AI Agent Context Files | 18 % of dependency rules in context files were broken on the day they were written. |
| [2610.28834](https://arxiv.org/abs/2610.28834) | Where Should a Stuck Agent Spend Its Next Tokens? | Task-relevant specifications improve repair most; three of four frontier models pick feedback in 95–100 % of cases and do worse than random resource selection. |

### 4.2 Gap Analysis vs. v1.23.0

| Topic | v1.23.0 has | Literature shows | Gap |
| :--- | :--- | :--- | :--- |
| Stop gate | Evidence-based gate: only an acceptance command clears dirty scope; circuit breaker after `maxBlocks`; `UNSCOPED_EVIDENCE`. | Harnesses stop on a completion claim; hard gates without sound checks invite gaming (2612.31933). | **Aligned and ahead of most harnesses.** The acceptance-command contract is the "sound check" that 2612.31933 says prose rules lack. Keep acceptance commands project-defined; never synthesize AST-only gates. |
| Impasse / escalation | The circuit breaker releases after 2 blocks and writes a handover. | Over-persistence after sufficient evidence is common; an escalation path cuts budget exhaustion 34.0 % → 6.7 %; handoffs must include progress and verification status (2610.31895). | **Open.** There is no blocker classifier (missing SDK, permission denied, network, auth). The handover does not state an explicit "blocked by X, needs human" verdict. |
| Rule position | Rules live in `AGENTS.md` / `CLAUDE.md` (system prompt) and `zmind_route` briefs at task start. | Rules shown immediately before the action: 1.7 % violations vs. 32.8–38.1 %; compaction drives violations to 49–84 % (2612.09551). Mutating steps dominate failure (2512.07850). | **Open (highest value).** No just-in-time rule injection before mutating tools, and no `PreCompact` re-anchor. |
| Loop detection | Exact SHA-1 fingerprint of tool + input (threshold 3); edit→fail thrash per file (threshold 3). | Loop recovery must catch *repeated behaviors*, not only identical calls (2611.24977); identical inputs already vary 2.3–4.2× (2602.11619). | **Partial.** Near-duplicates (same file with shifted ranges, reordered keys, the same failing command with a different flag order) evade the exact fingerprint. |
| Compliance measurement | `zmind_audit` and doctors check repository state. | Checkable canaries are a cheap proxy for some rule classes only (2612.30697). | **Open.** No per-session compliance metric for checkable obligations. |
| Routing | Deterministic regex intent classifier and token budgeter. | Learned routers rarely beat the best single model (2612.09311). | **Aligned.** Keep routing deterministic; do not invest in a learned router. |

### 4.3 Top 3 Zero-Daemon Upgrade Proposals

| Rank | Proposal | Impact | Effort | Risk |
| :---: | :--- | :---: | :---: | :---: |
| 1 | M1 — Just-in-time rule injection before mutating tools, plus a compaction re-anchor | High | Medium | Low–Medium |
| 2 | M2 — Impasse classifier and escalation verdict in the Stop gate | High | Medium | Low |
| 3 | M3 — Normalized behavioral loop fingerprint | Medium | Low | Low |

**M1 — Just-in-time rule injection (2612.09551, 2512.07850).**

- Change:
  1. In the `PreToolUse` path (`harness-hook-runner.mjs`, shared by Claude, Antigravity and Cursor), when the tool is mutating (`Edit`, `Write`, `apply_patch`, or shell commands matching the existing destructive-git guard), select ≤ 3 matching rules (by file glob, DLC pack and tags via `rules.mjs`) and return them as hook context (≤ 150 tokens). Deduplicate per file and per edit burst.
  2. Register a `PreCompact` hook (Claude Code) that re-emits the active contract: acceptance commands, dirty scope, and top rules. On hosts without `PreCompact`, emit the same block at the next `SessionStart`.
- Risk: context noise. The per-burst deduplication and the 150-token cap bound it.
- Verification:
  - `npm run eval:harness`: new defect scenario `distant-policy-violation`, where a rule forbids editing `*.Designer.cs` or running `git push --force` and is set 40+ turns earlier. Assert the rule text is present in the hook output **before** the mutating call, **catchRate ≥ 85 %, false-block rate 0 %, mean injected tokens per mutating call ≤ 150**.
  - `test/hooks-contract-test.mjs` and `test/antigravity-hooks-test.mjs`: hook output schemas stay valid on every host (no breaking change).
  - `test/harness-cursor-trial-test.mjs`: Cursor `beforeShellExecution` keeps returning valid `permission` JSON.

**M2 — Impasse classifier and escalation verdict (2610.31895).**

- Change: in `harness-state.mjs`, classify the failure output of the last two runs with a fixed regex table (missing toolchain or SDK, `EACCES` / permission denied, network or DNS, auth or 401, missing secret or env var). The same blocker class twice in a row sets `contract.impasse = { class, evidence }`. The Stop gate then **stops blocking** (no wasted `maxBlocks`) and writes a handover with three mandatory fields: `blocker`, `progress` (files changed and their verdicts), `verification` (last acceptance result).
- Verification:
  - `npm run eval:harness`: new defect scenario `impasse-env-blocker` (acceptance fails twice with `ENOENT dotnet`). Assert the impasse verdict is set by the second failure, the Stop gate emits 0 blocks after the impasse, and the handover contains all three fields. The existing `premature-stop-red-test` scenario must still block (no false escalation on ordinary test failures).
  - `test/harness-test.mjs`: table-driven classifier test with ≥ 20 real-world blocker strings and ≥ 20 ordinary assertion failures. **Target: 0 ordinary failures classified as blockers.**

**M3 — Normalized behavioral loop fingerprint (2611.24977).**

- Change: in `updateLoopState`, compute a second fingerprint over the normalized input: lower-cased, slash-normalized paths; sorted keys; numeric offsets and line ranges bucketed to 200-line windows; shell commands tokenized with flags sorted. Warn when either fingerprint reaches the threshold. Keep the exact fingerprint for backward compatibility and the same once-per-fingerprint warning contract.
- Verification:
  - `test/guard-test.mjs`: near-duplicate sequences (same file with `offset` 100/120/140, reordered JSON keys, `npm test -- -u` vs. `npm test -u`) must warn at threshold 3. A clean fixture of ≥ 30 distinct exploration calls must produce **0 warnings**.
  - `npm run eval:harness`: the `clean-session-zero-friction` scenario keeps a 0 % false-block rate.

---

## 5. Consolidated Roadmap Candidates

| ID | Plugin | Proposal | Impact | Effort | Risk | Primary gate |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| M1 | z-runtime / z-mind | Just-in-time rule injection + compaction re-anchor | High | Medium | Low–Medium | `eval:harness` (`distant-policy-violation`) |
| T1 | z-token | Symbol-tagged `search` hits | High | Low | Low | `bench/repo-bench.mjs` (−15 % tokens) |
| B1 | z-brain | RRF fusion of BM25 + trigram | High | Low | Low | `eval:retrieval` (paraphrase-slice MRR +0.05) |
| M2 | z-runtime | Impasse classifier + escalation verdict | High | Medium | Low | `eval:harness` (`impasse-env-blocker`) |
| B2 | z-brain | Write-observed staleness flags | High | Medium | Low | `eval:retrieval` (0 % unlabeled stale in top-5) |
| T2 | z-token | Byte-stable outputs + cache-write ledger | High | Medium | Low | `test/output-stability-test.mjs` |
| M3 | z-runtime | Normalized loop fingerprint | Medium | Low | Low | `test/guard-test.mjs` |
| B3 | z-brain + z-runtime | Struggle-gated recall | Medium–High | Medium | Medium | `eval:harness` (`thrash-recall-gotcha`) |
| T3 | z-token | Inverse-only caller anchors (opt-in) | Medium | Low | Medium | `bench/repo-bench.mjs` (Func@5, tokens ≤ +10 %) |

## 6. Explicitly Rejected Directions

| Direction | Evidence | Reason |
| :--- | :--- | :--- |
| Graph-diffusion (PPR) ranking for localization | 2612.04270: every PPR variant underperforms keyword search; diffusion lowers fused top-10 from 71.8 % to 62.4 %. | Keep the graph for on-demand navigation, not for ranking. |
| Learned pruning or skimmer models (SWE-Pruner family) | 2601.16746, 2607.18213 need a 0.6B model or model internals. | Violates zero-dependency and host-agnostic constraints. |
| Recoverable-elision machinery | 2609.20804: models rarely use it; no accuracy gain. | Prefer the existing small-first outputs. |
| Learned model router | 2612.09311: routers do not beat the pool's best model at lower cost. | Keep the deterministic `cognitive-router`. |
| AST-only hard gates as completion proof | 2612.31933: agents rewrote 4/4 tests to evade AST checks. | Keep acceptance-command evidence as the only clearing signal. |
