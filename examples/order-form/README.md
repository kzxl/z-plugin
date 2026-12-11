# Order form: advisor + harness walkthrough

A small order-entry app (HTML form, order API, sync job, migration) used to try the z-probe advisor and the
harness contract on something concrete. The "before" version lives in `bench/fixtures/advisor/order-form-before/`;
this folder is the version after the accepted proposals were applied.

## 1. Ask the advisor (offline, deterministic)

```bash
node bench/advisor-demo.mjs bench/fixtures/advisor/order-form-before
```

It finds 12 anchored signals (7 UI, 5 backend) and compiles at most 5 proposals, ranked by severity and your Design DNA:

| # | Proposal | Pattern | Anchor |
|---|----------|---------|--------|
| 1 | Idempotency key on the order create endpoint | `idempotency_key_on_write` | `server.mjs:39` |
| 2 | Soft delete with undo instead of confirm-and-gone | `soft_delete_with_undo` | `index.html:44` |
| 3 | Retry with backoff and clean cancellation for the job | `job_retry_and_cancel` | `jobs.mjs:3` |
| 4 | Add a rollback (down) step to the migration | `migration_with_rollback` | `migrations/001_create_orders.sql:1` |
| 5 | Inline filter bar with keyboard focus shortcut | `inline_filter_keyboard_shortcut` | `index.html:26` |

In a real session the agent calls `zprobe_surface` (`mode: "advisor"`), adds its own hypotheses with `zprobe_branch`,
lets a skeptic run `zprobe_challenge`, and shows you `zprobe_testplan`. `signalsToHypotheses()` seeds the matrix from the
deterministic signals so the result is useful even before the model adds anything.

## 2. Accept with a verify command

```jsonc
// zprobe_record
{ "session_id": "...", "node_id": "sig_write_endpoint_without_idempotency_8", "outcome": "ACCEPTED",
  "verify": "node examples/order-form/order-api.test.mjs" }
```

The decision teaches Design DNA and also registers a tracked deliverable in the harness (anchor `server.mjs`, verify command).
Proposals without a test can use the advisor itself as the verify command:

```bash
node bench/advisor-demo.mjs examples/order-form --expect-absent MODAL_FILTER_BOTTLENECK
```

## 3. What the harness does with it

- A chat that edits `server.mjs` is now responsible for the proposal. The Stop gate reports `PROPOSAL_UNVERIFIED` until the
  verify command passes after the last edit, even if the general acceptance (`npm test`) is green.
- A chat that never touched the anchor is only reminded (session start, `zmind_route` brief, `harness status`).
- `DEFERRED` never blocks; `REJECTED_*` closes the proposal and teaches Design DNA to stop suggesting it.

## 4. Result

```bash
node examples/order-form/order-api.test.mjs                 # 6 checks: idempotency, pagination, error contract, retry, cancel
node bench/advisor-demo.mjs examples/order-form              # Signals (0): none
node bench/eval-advisor.mjs                                  # detection, learning loop, cost, delivery
```
