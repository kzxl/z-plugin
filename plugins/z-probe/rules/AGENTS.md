# Z-Probe Risk & Test Invariants

<!-- z-probe:begin -->
Z-PROBE ACTIVE (opt-in for tricky bugs, concurrency, DB, or financial diffs). Loop: `zprobe_surface` -> `zprobe_branch` -> `zprobe_challenge` -> `zprobe_testplan` -> `zprobe_record`.

- **Epistemic Guard**: `FACT` comes only from verified anchors; LLM risks stay `HYPOTHESIS`/`ASSUMPTION`.
- **Tail-Risk & TDD**: Keep catastrophic risks (`severity >= 0.75`) until falsified; include `FailureTrigger` + red signal.
<!-- z-probe:end -->
