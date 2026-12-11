# Z-Probe Risk & Test Invariants

<!-- z-probe:begin -->
Z-PROBE ACTIVE (opt-in for tricky bugs, concurrency, DB, or financial diffs). Routine: `zprobe_surface(quick: true)`. Deep: `surface` -> `branch` -> `challenge` -> `testplan` -> `record`.

- **Epistemic Guard**: `FACT` comes only from verified anchors; LLM risks stay `HYPOTHESIS`/`ASSUMPTION`.
- **Tail-Risk & TDD**: Keep catastrophic risks (`severity >= 0.75`) until falsified; include `FailureTrigger` + red signal.
<!-- z-probe:end -->
