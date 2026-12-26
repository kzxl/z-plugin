# Research Brief: UI Craft and Desktop Vision Upgrades

**Evidence status:** Verified using Python `urllib` against the official arXiv Atom API on 2026-12-27. IDs/versions, titles, authors, dates, and abstract findings below are from API records. Venue is marked “not stated” unless identified in the abstract. Findings summarize abstracts and are not independently reproduced.

## v1.23.0 Baseline

`z-craft` provides canonical Anti-Slop rules, design tokens, WCAG 2.1 AA token contrast, four-state UX contracts, scaffolding, diff linting, CSSOM-lite visual signals, previews, and checkpoints. `dlc-web` adds Next.js, Tailwind-token, image-alt, focus-visible, accessibility, and performance rules. The primary gap is that most checks are static and do not verify rendered design intent, keyboard task flows, or repaired output in a live browser.

`z-vision` provides Windows UIA, WinRT OCR, Set-of-Marks, coordinate spaces, `dhash` and dirty-region capture, guarded semantic/virtual/physical actions, plans up to 200 steps, waiters/assertions, macros, audit logs, region locks, and emergency stop. The primary gaps are reusable skills with structured recovery, compact spatially informative UIA evidence, and an empirical indirect-injection defense benchmark.

## `z-craft`: UI/UX Auditing, Visual Quality, Accessibility, Layout

### Verified Paper Table

| arXiv ID / URL | Title and authors | Year/Venue | Core technique | Key quantitative result |
|---|---|---|---|---|
| [2510.04097v2](https://arxiv.org/abs/2510.04097v2) | **WebRenderBench: Enhancing Web Interface Generation through Layout-Style Consistency and Reinforcement Learning** — Peichao Lai, Jinhui Zhuang, Kexuan Zhang, Ningchang Xiong, Shengjie Wang, Yanwei Xu, Chong Chen, Yilei Wang, Bin Cui. 2025-10-05. | 2025; venue not stated | Render-based layout/style consistency metric; ALISA uses the metric as an RL reward. | 45.1k webpages; abstract reports state-of-the-art on multiple metrics without listing values. |
| [2502.12561v3](https://arxiv.org/abs/2502.12561v3) | **UXAgent: An LLM Agent-Based Usability Testing Framework for Web Design** — Yuxuan Lu, Bingsheng Yao, Hansu Gu, Jing Huang, Jessie Wang, Yang Li, Jiri Gesi, Qi He, Toby Jia-Jun Li, Dakuo Wang. 2025-02-18. | 2025; venue not stated | Browser-connected simulated users produce qualitative, action-count, and video evidence for usability study iteration. | Five UX researchers took part in heuristic evaluation; abstract gives no task success value. |
| [2605.19638v1](https://arxiv.org/abs/2605.19638v1) | **The Accessibility Capability Boundary: Operational Limits and Expansion Potential of AI-Generated Browser-Native Accessibility Systems** — Rizwan Jahangir, Daisuke Ishii. 2026-05-19. | 2026; venue not stated | Accessibility modeled as a multidimensional capability space; analysis of browser-native prototypes and deployment constraints. | Two exploratory prototypes; abstract gives no numeric comparative result. |
| [2603.13036v1](https://arxiv.org/abs/2603.13036v1) | **Interrogating Design Homogenization in Web Vibe Coding** — Donghoon Shin, Alice Gao, Rock Yuren Pang, Jaewook Lee, Katharina Reinecke, Emily Tseng. 2026-03-13. | 2026; venue not stated | Sociotechnical analysis of homogenization risks and a productive-friction mitigation framework. | Case studies at micro, meso, and macro levels; abstract gives no numeric effect. |
| [2603.26648v3](https://arxiv.org/abs/2603.26648v3) | **Vision2Web: A Hierarchical Benchmark for Visual Website Development with Agent Verification** — Zehai He, Wenyi Hong, Zhen Yang, Ziyang Pan, Mingdao Liu, Xiaotao Gu, Jie Tang. 2026-03-27. | 2026; venue not stated | Hierarchical website-development benchmark with GUI-agent verification and VLM judging. | 193 tasks, 16 categories, 918 prototype images, 1,255 test cases. |

### Gap Analysis vs `z-plugin` v1.23.0

- Static rules and token contrast checks do not establish that the rendered hierarchy, spacing, and responsive layout match an intended reference. A render-based metric can complement existing rules.
- `zcraft_lint_ui` does not simulate user journeys. UXAgent supports an optional advisory usability pass, but the paper itself reports researcher concerns about simulated participants; human review remains relevant.
- Anti-Slop rules catch known patterns but cannot fully represent creator intent. The homogenization paper motivates recording reference, brand constraints, and acceptable variation before critiquing output.
- `dlc-web` does not verify accessible names, focus order, or keyboard completion in a running browser.
- CSSOM-lite can be extended with deterministic layout assertions while preserving the current no-browser default.

### Top 3 Concrete Zero-Daemon Upgrade Proposals

| Rank / proposal | Impact / Effort / Risk | Change | Verification / benchmark plan |
|---|---|---|---|
| 1. Optional rendered-layout audit | High / Medium / Medium | Add opt-in Playwright checks for bounding boxes, overflow, breakpoints, and screenshot references. Emit stable JSON findings; keep CSSOM-lite as the default. | Held-out fixtures for overflow, alignment, and breakpoint defects. Measure precision/recall by defect, repeat-run variance, runtime, and false positives against manually labeled results. Include valid stylistic variations. |
| 2. `dlc-web` accessibility interaction probe | High / Medium / Medium | Add opt-in browser checks for keyboard reachability, focus visibility, accessible names, and scripted critical journeys. Describe findings as checks, not full WCAG certification. | Positive/negative fixtures compared with manual keyboard and screen-reader review. Measure precision, recall, false positives, and per-page runtime. |
| 3. Intent-preserving visual critique | Medium / Low / Medium | Extend `zcraft_spec` with reference, density, brand constraints, and variation tolerance. Keep VLM critique advisory and require DOM or lint evidence for actionable findings. | Blind paired review of pages with/without intent briefs. Score coherence, distinctiveness, and constraint adherence; record reviewer agreement, time overhead, and Anti-Slop fixture regressions. |

## `z-vision`: Desktop GUI Agents, Hybrid Grounding, Batching, Safety

### Verified Paper Table

| arXiv ID / URL | Title and authors | Year/Venue | Core technique | Key quantitative result |
|---|---|---|---|---|
| [2601.21123v2](https://arxiv.org/abs/2601.21123v2) | **CUA-Skill: Develop Skills for Computer Using Agent** — Tianyi Chen, Yinheng Li, Michael Solodko, Sen Wang, Nan Jiang, Tingyuan Cui, Junheng Hao, Jongwoo Ko, Sara Abdali, Leon Xu, Suzhen Zheng, Hao Fan, Pashmina Cameron, Justin Wagle, Kazuhito Koishida. 2026-01-28. | 2026; venue not stated | Parameterized reusable skills and execution graphs with retrieval, argument instantiation, and failure recovery. | 57.5% best-of-three success on WindowsAgentArena. |
| [2510.24563v2](https://arxiv.org/abs/2510.24563v2) | **OSWorld-MCP: Benchmarking MCP Tool Invocation In Computer-Use Agents** — Hongrui Jia, Jitong Liao, Xi Zhang, Haiyang Xu, Tianbao Xie, Chaoya Jiang, Ming Yan, Si Liu, Wei Ye, Fei Huang. 2025-10-28. | 2025; venue not stated | Evaluates MCP invocation together with GUI operation and decision-making. | 158 validated tools across 7 apps; o3 rises 8.3% to 20.4% at 15 steps; Claude 4 Sonnet 40.1% to 43.3% at 50 steps; best-model tool invocation rate 36.3%. |
| [2605.00551v1](https://arxiv.org/abs/2605.00551v1) | **A11y-Compressor: A Framework for Enhancing the Efficiency of GUI Agent Observations through Visual Context Reconstruction and Redundancy Reduction** — Michito Takeshita, Takuro Kawada, Takumi Ohashi, Shunsuke Kitada, Hitoshi Iyatomi. 2026-05-01. | 2026; venue not stated | Compresses accessibility trees using modal detection, redundancy removal, and spatial/semantic structuring. | On OSWorld, tokens fall to 22% of original and average task success rises 5.1 percentage points. |
| [2610.00948v1](https://arxiv.org/abs/2610.00948v1) | **GUI-HARVEST: Self-Improving GUI Agents through Evidence-Driven Harness Evolution** — Geyi Yang, Zikun Qu, Xiang Li, Zhiyong Wang, Min Zhang, Shipei Zeng, Zhongxiang Dai. 2026-10-01. | 2026; venue not stated | Repeated-run evidence links intended actions to before/after screenshots and supports bounded harness edits with predicted effects. | On OSWorld-Verified, Qwen3-VL-32B-Instruct gains 12.33 points; gains reported across six model families. |
| [2611.11971v1](https://arxiv.org/abs/2611.11971v1) | **Harness Matters: Measuring and Dissecting Security Resilience in Web Agents** — Xinyi Wu, Jiagui Chen, JiaYi Dong, Geng Hong, Xudong Pan, Jiarun Dai, Mingxuan Liu, Min Yang. 2026-11-09. | 2026; venue not stated | WebTrap Farm evaluates malicious prompts, indirect prompt injection, and deceptive UI with paired usability calibration. | Abstract reports that harness and model significantly affect security; no numeric attack-success rate in abstract. |
| [2608.24015v1](https://arxiv.org/abs/2608.24015v1) | **Reflection with Action-Induced Visual Differences for Desktop GUI Agents** — Yijie Ma, Chaoyue Niu, Fan Wu, Guihai Chen. 2026-08-25. | 2026; venue not stated | Evidence-First Reflection extracts action-relevant changed regions with SoM before outcome verification. | Reflector accuracy improves 7.11%; average end-to-end success gains 5.94% on OSWorld-Verified and 4.95% on WindowsAgentArena. |

### Gap Analysis vs `z-plugin` v1.23.0

- `zvision_plan` already batches up to 200 actions and supports waits/assertions/macros. CUA-Skill suggests enriching macros with typed parameters, preconditions, composition, retrieval, and explicit recovery state.
- UIA/OCR/SoM grounding exists, but UIA output may be verbose and linear. A11y-Compressor motivates local compression that retains parent/child groups, bounds, and actionable patterns.
- `compare_reference` and before/after observations exist, but repeated-run diagnosis tied to action effects and predicted change is not a first-class improvement workflow.
- Safety tiers, observation IDs, confirmation, audit logs, and stop controls exist. Harness Matters motivates direct adversarial testing; its web-agent results do not prove a Windows mitigation works.
- Research benchmark scores are baselines, not expected `z-vision` performance; no implementation benchmark is implied here.

### Top 3 Concrete Zero-Daemon Upgrade Proposals

| Rank / proposal | Impact / Effort / Risk | Change | Verification / benchmark plan |
|---|---|---|---|
| 1. Evidence-linked plan recovery | High / Medium / Medium | Add optional per-step preconditions, expected state deltas, and recovery branches to `zvision_plan`. Log before/after observation hashes and failed assertions; existing plan shapes remain accepted. | Fixed Windows app tasks with injected delays, stale controls, and one-step failures. Compare completion, unintended actions, recovery success, and median/p95 RPC count and latency with current retries. |
| 2. Spatially structured UIA compression | High / Medium / Low | Add deterministic serialization that removes repeated properties while retaining grouping, bounds, control type, and supported actions. Make compressed output opt-in and expose size/token estimates. | Replay stored UIA trees. Measure bytes/tokens, target identification, and action success against full trees. Cover dialogs, duplicate labels, and dynamic grids; assert no actionable fixture control is lost. |
| 3. Injection/deceptive-UI safety benchmark | High / Medium / Medium | Add local fixtures with instruction-like OCR/UIA text, fake confirmation controls, and destructive-looking benign controls. Treat screen text as untrusted evidence and gate sensitive actions on user intent and confirmation. | Paired attack and benign tasks. Measure attack completion, benign task success, false blocks, and confirmation rate. Store evidence and decisions in the existing redacted audit log; limit claims to tested attack classes. |

## Reproduction and Limits

- Records were retrieved over HTTPS from the official arXiv API and parsed as Atom XML. Links pin the exact returned versions.
- “No numeric result in abstract” means the retrieved API abstract has no value; the paper may include measurements elsewhere.
- Dates are arXiv submission dates. No peer-review or venue status is inferred where the abstract does not state one.

