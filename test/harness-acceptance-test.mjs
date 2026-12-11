#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { suggestAcceptance, describeAcceptance } = await import(
  pathToFileURL(path.join(root, "packages", "z-runtime", "src", "harness-acceptance.mjs")).href
);
const { orchestrateTask } = await import(
  pathToFileURL(path.join(root, "packages", "z-runtime", "src", "orchestrator.mjs")).href
);

const base = fs.mkdtempSync(path.join(os.tmpdir(), "z-accept-"));
const mk = (name, files) => {
  const dir = path.join(base, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), body, "utf8");
  return dir;
};

let n = 0;
const ok = (cond, msg) => {
  assert.ok(cond, msg);
  n++;
};

ok(suggestAcceptance(mk("node", { "package.json": '{"scripts":{"test":"node t.js"}}' }))[0].cmd === "npm test", "npm test");
ok(
  suggestAcceptance(mk("pnpm", { "package.json": '{"scripts":{"test":"vitest"}}', "pnpm-lock.yaml": "" }))[0].cmd === "pnpm test",
  "pnpm lockfile -> pnpm test"
);
ok(
  suggestAcceptance(mk("stub", { "package.json": '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}' })).length === 0,
  "npm default stub is not an acceptance command"
);
ok(suggestAcceptance(mk("dotnet", { "App.sln": "" }))[0].cmd === "dotnet test", "dotnet solution");
ok(suggestAcceptance(mk("py", { "pyproject.toml": "" }))[0].cmd === "pytest", "python");
ok(suggestAcceptance(mk("rust", { "Cargo.toml": "" }))[0].cmd === "cargo test", "cargo");
ok(suggestAcceptance(mk("go", { "go.mod": "" }))[0].cmd === "go test ./...", "go");
ok(suggestAcceptance(mk("mvn", { "pom.xml": "" }))[0].cmd === "mvn test", "maven");
ok(suggestAcceptance(mk("empty", {})).length === 0, "no markers -> no suggestion");
ok(suggestAcceptance(path.join(base, "does-not-exist")).length === 0, "missing dir is safe");

const configured = describeAcceptance(base, { harness: { acceptance: [{ id: "t", cmd: "make check" }] } });
ok(configured.configured[0].cmd === "make check" && configured.suggestions.length === 0, "configured acceptance suppresses suggestions");

// Orchestrator brief
const nodeDir = path.join(base, "node");
const fix = await orchestrateTask("fix the crash in the order service", { cwd: nodeDir });
ok(fix.execution.acceptance?.suggestions?.[0]?.cmd === "npm test", "orchestrator suggests npm test for a bugfix");
ok(/## Acceptance \(z-harness\)/.test(fix.briefMarkdown) && /harness accept/.test(fix.briefMarkdown), "brief tells how to pin acceptance");

fs.writeFileSync(path.join(nodeDir, ".zero-token.json"), JSON.stringify({ harness: { acceptance: [{ id: "x", cmd: "npm run verify" }] } }), "utf8");
const pinned = await orchestrateTask("fix the crash in the order service", { cwd: nodeDir });
ok(/Done only when this passes: `npm run verify`/.test(pinned.briefMarkdown), "brief shows the configured acceptance");

const review = await orchestrateTask("review the architecture of the module boundaries", { cwd: nodeDir });
ok(!/Acceptance \(z-harness\)/.test(review.briefMarkdown), "no acceptance section for review intents");

console.log(`PASS: ${n} acceptance suggestion checks`);
fs.rmSync(base, { recursive: true, force: true });
