#!/usr/bin/env node
// z-probe advisor extensions: backend/API archetypes + signals, signal-seeded proposals,
// before/after on the order-form sample, and the zmind_route advisor hint.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imp = (...p) => import(pathToFileURL(path.join(root, ...p)).href);
const adv = await imp("plugins", "z-probe", "scripts", "lib", "advisor-engine.mjs");
const demo = await imp("bench", "advisor-demo.mjs");

let n = 0;
const ok = (cond, msg) => {
  assert.ok(cond, msg);
  n++;
  console.log(`  ok   ${msg}`);
};
const ids = (files) => adv.extractBackendStructuralSignals({ targetFiles: Object.keys(files), contentByFile: files }).map((s) => s.signal_id);

console.log("backend signals: positive and negative cases");
ok(
  ids({ "api.js": "app.post('/api/orders', (req,res)=>{ db.save(req.body); res.json({}) })" }).includes("WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY"),
  "order POST without idempotency is flagged"
);
ok(
  !ids({ "api.js": "app.post('/api/orders', (req,res)=>{ if(!req.headers['idempotency-key']) return; })" }).includes("WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY"),
  "an idempotency key suppresses it"
);
ok(
  !ids({ "api.js": "app.post('/api/login', (req,res)=>{ res.json({}) })" }).includes("WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY"),
  "a POST that is not an order/payment write is not flagged"
);
ok(
  !ids({ "api.js": "app.post('/api/orders', h)", "idem.js": "export const idempotencyStore = new Map();" }).includes("WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY"),
  "an idempotency helper in a sibling file suppresses it (batch-level capability)"
);
ok(ids({ "api.js": "app.get('/x', (q,r)=> r.json(db.findAll()))" }).includes("LIST_ENDPOINT_WITHOUT_PAGINATION"), "unbounded list is flagged");
ok(!ids({ "api.js": "app.get('/x', (q,r)=> r.json(db.findAll({ limit: 20 })))" }).includes("LIST_ENDPOINT_WITHOUT_PAGINATION"), "limit suppresses it");
ok(
  ids({ "api.js": "try { x() } catch (err) {\n  res.status(500).send(err.message);\n}" }).includes("ERROR_DETAIL_LEAK"),
  "returning err.message is flagged"
);
ok(!ids({ "api.js": "try { x() } catch (err) {\n  log(err);\n  res.status(500).json({ error: { code: 'INTERNAL' } });\n}" }).includes("ERROR_DETAIL_LEAK"), "logging the error and returning a code is fine");
ok(ids({ "job.js": "setInterval(async () => { await push(order) }, 1000)" }).includes("JOB_WITHOUT_RETRY_OR_CANCEL"), "setInterval doing external work is flagged");
ok(!ids({ "ui.js": "timer = setInterval(function () {\n  refresh();\n}, ms);\nfunction later() { send({}) }" }).includes("JOB_WITHOUT_RETRY_OR_CANCEL"), "plain UI poll timer is not flagged");
ok(!ids({ "job.js": "const t = setInterval(run, 1000); retry(backoff); function stop(){ clearInterval(t) }" }).includes("JOB_WITHOUT_RETRY_OR_CANCEL"), "retry + cancel suppresses it");
ok(ids({ "migrations/001.sql": "CREATE TABLE a (id INT);" }).includes("MIGRATION_WITHOUT_ROLLBACK"), "migration without down is flagged");
ok(!ids({ "migrations/001.sql": "CREATE TABLE a (id INT);\n-- down\nDROP TABLE a;" }).includes("MIGRATION_WITHOUT_ROLLBACK"), "migration with down is fine");
ok(ids({ "api.test.js": "app.post('/orders', h); setInterval(a,1)", "x.html": "<p>hi</p>" }).length === 0, "tests and UI files are ignored by the backend scan");

console.log("archetypes beyond UI");
const arch = (files) => adv.detectFeatureArchetypes({ targetFiles: Object.keys(files), contentByFile: files }).map((a) => a.archetype);
ok(arch({ "a.js": "router.get('/x', h)" }).includes("REST_API_ENDPOINT"), "REST_API_ENDPOINT (express-style)");
ok(arch({ "A.cs": "[HttpPost] public IActionResult Create() {}" }).includes("REST_API_ENDPOINT"), "REST_API_ENDPOINT (ASP.NET attribute)");
ok(arch({ "j.cs": "class J : BackgroundService {}" }).includes("BACKGROUND_JOB"), "BACKGROUND_JOB");
ok(arch({ "m/001.sql": "ALTER TABLE a ADD COLUMN b INT;" }).includes("DB_MIGRATION"), "DB_MIGRATION");

console.log("order-form sample: before vs after");
const beforeDir = path.join(root, "bench", "fixtures", "advisor", "order-form-before");
const afterDir = path.join(root, "examples", "order-form");
const EXPECTED = [
  "MISSING_TABULAR_NUMS_ON_TABLE", "MODAL_FILTER_BOTTLENECK", "DESTRUCTIVE_WITHOUT_SAFE_RECOVERY", "ADJACENT_PRIMARY_DESTRUCTIVE_BUTTONS",
  "MISSING_4STATE_COVERAGE", "EXCESSIVE_CHROME_OR_DECORATION", "MISSING_KEYBOARD_ACCESS", "WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY",
  "LIST_ENDPOINT_WITHOUT_PAGINATION", "ERROR_DETAIL_LEAK", "JOB_WITHOUT_RETRY_OR_CANCEL", "MIGRATION_WITHOUT_ROLLBACK",
];
const before = await demo.runAdvisorPass({ dir: beforeDir });
try {
  const got = new Set(before.signals.map((s) => s.signal_id));
  ok(EXPECTED.every((id) => got.has(id)) && got.size === EXPECTED.length, `before: all ${EXPECTED.length} seeded defects found, nothing extra`);
  ok(before.signals.every((s) => /:\d+$/.test(s.source_ref)), "every signal is anchored to file:line");
  ok(before.branch.accepted_count === EXPECTED.length, "every signal becomes a branch-ready proposal");
  const rows = before.plan.proposals;
  ok(rows.length <= 5 && rows[0].pattern_key === "idempotency_key_on_write", "matrix is bounded and the financial write risk ranks first");
  ok(rows.some((r) => r.archetype === "DB_MIGRATION" || r.archetype === "BACKGROUND_JOB"), "non-UI proposals reach the top 5");
} finally {
  before.engine.close();
  fs.rmSync(before.workDir, { recursive: true, force: true });
}
const after = await demo.runAdvisorPass({ dir: afterDir });
try {
  ok(after.signals.length === 0, "after: the applied sample has zero signals (no false positives on the fixed version)");
} finally {
  after.engine.close();
  fs.rmSync(after.workDir, { recursive: true, force: true });
}

console.log("zmind_route advisor hint");
const { orchestrateTask } = await imp("packages", "z-runtime", "src", "orchestrator.mjs");
const { registerProposal } = await imp("packages", "z-runtime", "src", "harness-proposals.mjs");
const { createProbeEngine } = await imp("plugins", "z-probe", "scripts", "lib", "probe-engine.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "z-advisor-hint-"));
const prevHarness = process.env.Z_HARNESS_DIR;
process.env.Z_HARNESS_DIR = path.join(tmp, "harness");
try {
  const work = path.join(tmp, "repo");
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, "package.json"), '{"name":"hint"}');
  const dnaPath = path.join(tmp, "dna.sqlite");
  const prompt = "add a new filter toolbar feature to the order grid screen";

  const cold = await orchestrateTask(prompt, { cwd: work, dnaPath });
  ok(!/Design Advisor/.test(cold.briefMarkdown), `no advisor section when there is nothing to say (intent ${cold.intent.category})`);

  process.env.ZPROBE_DB_PATH = path.join(tmp, "probe.sqlite");
  const engine = createProbeEngine({ cwd: work, dnaPath });
  const s = await engine.surface({ mode: "advisor", cwd: work, files: [], prompt, skip_craft_lint: true });
  const hyp = adv.signalsToHypotheses([{ signal_id: "MODAL_FILTER_BOTTLENECK", axis_category: "UX_EFFICIENCY", archetype: "FILTER_TOOLBAR", source_ref: "a.html:1", detail: "modal filter" }]);
  const b = engine.branch({ session_id: s.session_id, hypotheses: hyp });
  engine.record({ session_id: s.session_id, node_id: b.accepted[0].node_id, outcome: "ACCEPTED", explicit_rule: true });
  engine.close();

  registerProposal(work, { nodeId: "n1", sessionId: "s1", title: "Inline filter bar", sourceRef: "grid.html:12", outcome: "ACCEPTED", verify: "node check.mjs" });
  const warm = await orchestrateTask(prompt, { cwd: work, dnaPath });
  ok(/Design Advisor \(z-probe\)/.test(warm.briefMarkdown) && /Design DNA: 1 preferred/.test(warm.briefMarkdown), "brief shows learned Design DNA and how to run advisor mode");
  ok(/Accepted, not delivered: Inline filter bar/.test(warm.briefMarkdown) && /verify: `node check.mjs`/.test(warm.briefMarkdown), "brief lists accepted-but-undelivered proposals with their verify command");

  const bug = await orchestrateTask("fix the crash when saving an order", { cwd: work, dnaPath });
  ok(!/Design Advisor/.test(bug.briefMarkdown), "bugfix intents never get the advisor hint");
} finally {
  if (prevHarness === undefined) delete process.env.Z_HARNESS_DIR;
  else process.env.Z_HARNESS_DIR = prevHarness;
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log("held-out C# and Python fixtures (written after the rules, same five defects)");
const readTree = (dir, base = dir, out = {}) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) readTree(p, base, out);
    else out[path.relative(base, p).replace(/\\/g, "/")] = fs.readFileSync(p, "utf8");
  }
  return out;
};
const POLY_EXPECTED = ["ERROR_DETAIL_LEAK", "JOB_WITHOUT_RETRY_OR_CANCEL", "LIST_ENDPOINT_WITHOUT_PAGINATION", "MIGRATION_WITHOUT_ROLLBACK", "WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY"];
for (const lang of ["cs", "py"]) {
  const base = path.join(root, "bench", "fixtures", "advisor", "polyglot");
  const before = [...new Set(ids(readTree(path.join(base, `${lang}-before`))))].sort();
  const after = ids(readTree(path.join(base, `${lang}-after`)));
  ok(JSON.stringify(before) === JSON.stringify(POLY_EXPECTED), `${lang}: all 5 defects detected in the before fixture`);
  ok(after.length === 0, `${lang}: the fixed fixture has zero signals`);
}

console.log(`PASS: ${n} advisor extension checks`);
