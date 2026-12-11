#!/usr/bin/env node
// Offline evaluation of the z-probe advisor (no LLM): detection quality, learning loop, token cost,
// and the advisor -> harness delivery link. Uses the order-form sample (before/after) as ground truth.
//
//   A. Detection   recall/precision of the 12 seeded defects on the "before" app, false positives on the fixed "after" app
//   B. Learning    two-app replay: the user accepts/rejects proposals on app 1; on app 2, DNA-guided vs cold-start
//                  proposals are compared on hit rate (accepted patterns shown) and bloat rate (rejected patterns shown)
//   C. Cost        approximate tokens of the surface payload and the proposal matrix
//   D. Delivery    accepted proposals become tracked deliverables and cannot be closed without their verify command
//   E. Held-out    C# and Python fixtures written after the rules (different languages, same five backend defects)
//   F. Real code   every source file of this repo is scanned; only reviewed true positives may appear
//   G. Claim       a chat that accepted a proposal is held until it starts it
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const imp = (...p) => import(pathToFileURL(path.join(root, ...p)).href);

const demo = await imp("bench", "advisor-demo.mjs");
const adv = await imp("plugins", "z-probe", "scripts", "lib", "advisor-engine.mjs");
const proposals = await imp("packages", "z-runtime", "src", "harness-proposals.mjs");
const state = await imp("packages", "z-runtime", "src", "harness-state.mjs");
const gate = await imp("packages", "z-runtime", "src", "harness-gate.mjs");

const beforeDir = path.join(root, "bench", "fixtures", "advisor", "order-form-before");
const afterDir = path.join(root, "examples", "order-form");
const EXPECTED = [
  "MISSING_TABULAR_NUMS_ON_TABLE", "MODAL_FILTER_BOTTLENECK", "DESTRUCTIVE_WITHOUT_SAFE_RECOVERY", "ADJACENT_PRIMARY_DESTRUCTIVE_BUTTONS",
  "MISSING_4STATE_COVERAGE", "EXCESSIVE_CHROME_OR_DECORATION", "MISSING_KEYBOARD_ACCESS", "WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY",
  "LIST_ENDPOINT_WITHOUT_PAGINATION", "ERROR_DETAIL_LEAK", "JOB_WITHOUT_RETRY_OR_CANCEL", "MIGRATION_WITHOUT_ROLLBACK",
];
// Simulated reviewer: in this ERP, hard-delete is audited elsewhere and jobs are owned by the platform team.
const REJECTED = new Set(["soft_delete_with_undo", "job_retry_and_cancel"]);

const tokens = (text) => Math.ceil(String(text || "").length / 4);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "z-eval-advisor-"));

async function pass(dir, dnaPath) {
  const t0 = performance.now();
  const p = await demo.runAdvisorPass({ dir, dnaPath });
  p.ms = performance.now() - t0;
  return p;
}
const close = (p) => {
  p.engine.close();
  fs.rmSync(p.workDir, { recursive: true, force: true });
};

const KNOWN_TRUE_POSITIVES = new Set([
  "plugins/z-brain/scripts/lib/wiki-viewer.mjs", // local viewer returns err.message in a 500
  "plugins/z-token/scripts/lib/dashboard.mjs", // local dashboard returns err.message in a 500
]);
const readTree = (dir, base = dir, out = {}) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) readTree(full, base, out);
    else out[path.relative(base, full).replace(/\\/g, "/")] = fs.readFileSync(full, "utf8");
  }
  return out;
};
const backendIds = (files) => adv.extractBackendStructuralSignals({ targetFiles: Object.keys(files), contentByFile: files }).map((s) => s.signal_id);

function repoSweep() {
  const SKIP = new Set(["node_modules", ".git", "fixtures", ".z-probe", ".cursor", "dist", "sample-ui"]);
  const EXT = /\.(html|mjs|cjs|js|ts|tsx|jsx|cs|py|java|go|sql|xaml|css)$/i;
  const files = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (EXT.test(e.name)) files[path.relative(root, full).replace(/\\/g, "/")] = fs.readFileSync(full, "utf8").slice(0, 200000);
    }
  };
  for (const d of ["plugins", "packages", "tools", "bin", "bench", "examples"]) if (fs.existsSync(path.join(root, d))) walk(path.join(root, d));
  const hits = [];
  for (const f of Object.keys(files)) {
    for (const s of [
      ...adv.extractBackendStructuralSignals({ targetFiles: [f], contentByFile: files }),
      ...adv.extractUiStructuralSignals({ targetFiles: [f], contentByFile: files }),
    ]) hits.push({ id: s.signal_id, file: f, ref: s.source_ref });
  }
  const unexpected = hits.filter((h) => !KNOWN_TRUE_POSITIVES.has(h.file));
  return { scanned: Object.keys(files).length, hits: hits.length, knownTruePositives: hits.length - unexpected.length, unexpected };
}

async function run() {
  // A. Detection
  const before = await pass(beforeDir);
  const got = new Set(before.signals.map((s) => s.signal_id));
  const tp = EXPECTED.filter((id) => got.has(id)).length;
  const detection = {
    recall: tp / EXPECTED.length,
    precision: got.size ? tp / got.size : 0,
    falsePositivesOnFixedApp: 0,
    archetypes: before.surface.detected_archetypes.map((a) => a.archetype),
  };
  const surfaceTokens = tokens(JSON.stringify(before.surface));
  const matrixTokens = tokens(before.plan.markdown);
  close(before);
  const after = await pass(afterDir);
  detection.falsePositivesOnFixedApp = after.signals.length;
  close(after);

  // B. Learning loop across two apps
  const dnaPath = path.join(tmp, "learned-dna.sqlite");
  const app1 = await pass(beforeDir, dnaPath);
  const shown1 = app1.plan.proposals;
  for (const p of shown1) {
    app1.engine.record({
      session_id: app1.sessionId,
      node_id: p.node_id,
      outcome: REJECTED.has(p.pattern_key) ? "REJECTED_BLOAT" : "ACCEPTED",
      explicit_rule: true,
    });
  }
  const truth = new Set(shown1.filter((p) => !REJECTED.has(p.pattern_key)).map((p) => p.pattern_key));
  const bloat = [...REJECTED];
  close(app1);

  const app2Dir = path.join(tmp, "app2");
  fs.cpSync(beforeDir, app2Dir, { recursive: true });
  const cold = await pass(app2Dir);
  const guided = await pass(app2Dir, dnaPath);
  const replay = adv.evaluateReplayExperiment({
    baselineProposals: cold.plan.proposals,
    dnaProposals: guided.plan.proposals,
    groundTruthPatterns: [...truth],
    bloatPatterns: bloat,
  });
  const guidedWarn = guided.plan.proposals.filter((p) => p.dna_matched_avoid?.length).length;
  close(cold);
  close(guided);

  // D. Delivery link
  const work = path.join(tmp, "work");
  fs.mkdirSync(work, { recursive: true });
  const opts = { harnessDir: path.join(tmp, "harness") };
  const accepted = shown1.filter((p) => !REJECTED.has(p.pattern_key));
  for (const p of accepted) {
    proposals.registerProposal(work, {
      nodeId: p.node_id, sessionId: "eval", title: p.title, sourceRef: p.source_ref, patternKey: p.pattern_key,
      outcome: "ACCEPTED", verify: "node verify.mjs",
    }, opts);
  }
  const chat = state.createEmptyState("eval-chat", work);
  const cfg = { harness: { stopGate: { mode: "enforce" } } };
  for (const p of accepted) state.recordEditEvent(chat, p.source_ref.replace(/:\d+$/, ""), work, Date.now() + 5);
  const premature = gate.evaluateStopGate(chat, cfg, { proposals: proposals.evaluateProposals(chat, proposals.openProposals(work, opts)) });
  state.recordTestEvent(chat, { command: "node verify.mjs", passed: true, conclusive: true, at: Date.now() + 50 });
  const evAfter = proposals.evaluateProposals(chat, proposals.openProposals(work, opts));
  const delivery = {
    tracked: proposals.openProposals(work, opts).length,
    acceptedShown: accepted.length,
    prematureStopCaught: premature.issues.includes("PROPOSAL_UNVERIFIED"),
    deliveredAfterVerify: evAfter.delivered.length,
  };

  // E. Held-out polyglot fixtures
  const polyRoot = path.join(root, "bench", "fixtures", "advisor", "polyglot");
  const BACKEND_EXPECTED = ["ERROR_DETAIL_LEAK", "JOB_WITHOUT_RETRY_OR_CANCEL", "LIST_ENDPOINT_WITHOUT_PAGINATION", "MIGRATION_WITHOUT_ROLLBACK", "WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY"];
  const heldOut = {};
  for (const lang of ["cs", "py"]) {
    const found = new Set(backendIds(readTree(path.join(polyRoot, `${lang}-before`))));
    heldOut[lang] = { recall: BACKEND_EXPECTED.filter((id) => found.has(id)).length / BACKEND_EXPECTED.length, falsePositivesOnFixed: backendIds(readTree(path.join(polyRoot, `${lang}-after`))).length };
  }

  // F. Real code sweep
  const sweep = repoSweep();

  // G. Claim
  const claimWork = path.join(tmp, "claim");
  fs.mkdirSync(claimWork, { recursive: true });
  proposals.registerProposal(claimWork, { nodeId: "k1", sessionId: "eval", title: "Claimed", sourceRef: "a.mjs:1", outcome: "ACCEPTED" }, opts);
  proposals.claimProposal(claimWork, "eval:k1", "chat-claim", opts);
  const claimer = state.createEmptyState("chat-claim", claimWork);
  const bystander = state.createEmptyState("chat-other", claimWork);
  const heldGate = gate.evaluateStopGate(claimer, cfg, { proposals: proposals.evaluateProposals(claimer, proposals.openProposals(claimWork, opts), { sessionId: "chat-claim" }) });
  const otherGate = gate.evaluateStopGate(bystander, cfg, { proposals: proposals.evaluateProposals(bystander, proposals.openProposals(claimWork, opts), { sessionId: "chat-other" }) });
  const claim = { claimerHeld: heldGate.issues.includes("PROPOSAL_NOT_STARTED"), bystanderHeld: otherGate.issues.length > 0 };

  return {
    heldOut,
    sweep,
    claim,
    detection,
    learning: {
      replay,
      truth: [...truth],
      rejected: bloat,
      avoidWarningsShown: guidedWarn,
      repeatRejectsShown: { coldStart: replay.baseline.patterns.filter((k) => REJECTED.has(k)).length, dnaGuided: replay.dna_guided.patterns.filter((k) => REJECTED.has(k)).length },
    },
    cost: { surfaceTokens, matrixTokens, surfaceMs: Number(before.ms.toFixed(0)) },
    delivery,
  };
}

try {
  const r = await run();
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(r, null, 2));
  } else {
    const pct = (x) => `${(x * 100).toFixed(1)}%`;
    console.log("=== z-probe advisor evaluation (offline, order-form sample) ===");
    console.log(`A. Detection     recall ${pct(r.detection.recall)} | precision ${pct(r.detection.precision)} | false positives on fixed app: ${r.detection.falsePositivesOnFixedApp}`);
    console.log("B. Learning      (user rejects soft_delete + job_retry on app 1; app 2 is a copy)");
    console.log(`                 cold start : hit ${pct(r.learning.replay.baseline.hit_rate)} | bloat ${pct(r.learning.replay.baseline.bloat_rate)} | rejected patterns shown ${r.learning.repeatRejectsShown.coldStart}`);
    console.log(`                 DNA-guided : hit ${pct(r.learning.replay.dna_guided.hit_rate)} | bloat ${pct(r.learning.replay.dna_guided.bloat_rate)} | rejected patterns shown ${r.learning.repeatRejectsShown.dnaGuided}`);
    console.log(`C. Cost          surface ~${r.cost.surfaceTokens} tokens | matrix ~${r.cost.matrixTokens} tokens | ${r.cost.surfaceMs} ms`);
    for (const [lang, v] of Object.entries(r.heldOut)) console.log(`E. Held-out ${lang.padEnd(3)}   recall ${pct(v.recall)} | false positives on fixed: ${v.falsePositivesOnFixed}`);
    console.log(`F. Real code     ${r.sweep.scanned} files scanned | ${r.sweep.hits} signals | ${r.sweep.knownTruePositives} reviewed true positives | ${r.sweep.unexpected.length} unexpected`);
    console.log(`G. Claim         claiming chat held: ${r.claim.claimerHeld} | bystander held: ${r.claim.bystanderHeld}`);
    console.log(`D. Delivery      ${r.delivery.tracked}/${r.delivery.acceptedShown} accepted proposals tracked | premature stop caught: ${r.delivery.prematureStopCaught} | delivered after verify: ${r.delivery.deliveredAfterVerify}`);
  }

  assert.equal(r.detection.recall, 1, "advisor must find every seeded defect");
  assert.equal(r.detection.precision, 1, "advisor must not report extra signals on the seeded app");
  assert.equal(r.detection.falsePositivesOnFixedApp, 0, "advisor must be silent on the fixed app");
  assert.ok(r.learning.replay.dna_guided.bloat_rate < r.learning.replay.baseline.bloat_rate, "DNA must reduce the rate of proposals the user already rejected");
  assert.ok(r.learning.replay.dna_guided.hit_rate >= r.learning.replay.baseline.hit_rate, "DNA must not lose accepted patterns");
  assert.ok(r.cost.surfaceTokens <= 2600, `advisor surface should stay compact (got ~${r.cost.surfaceTokens} tokens)`);
  assert.ok(r.cost.matrixTokens <= 1500, `proposal matrix should stay compact (got ~${r.cost.matrixTokens} tokens)`);
  for (const [lang, v] of Object.entries(r.heldOut)) {
    assert.equal(v.recall, 1, `held-out ${lang} fixture: every defect must be found`);
    assert.equal(v.falsePositivesOnFixed, 0, `held-out ${lang} fixed fixture must be silent`);
  }
  assert.equal(r.sweep.unexpected.length, 0, `unexpected signals on this repo: ${JSON.stringify(r.sweep.unexpected)}`);
  assert.ok(r.claim.claimerHeld && !r.claim.bystanderHeld, "only the chat that accepted a proposal is held for it");
  assert.equal(r.delivery.tracked, r.delivery.acceptedShown, "every accepted proposal must be tracked");
  assert.ok(r.delivery.prematureStopCaught, "stop must be blocked while a proposal's verify command has not passed");
  assert.equal(r.delivery.deliveredAfterVerify, r.delivery.acceptedShown, "verify passing must deliver every accepted proposal");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
