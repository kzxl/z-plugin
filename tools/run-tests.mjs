#!/usr/bin/env node
/**
 * Discovers and runs every test script sequentially (tests share temp dirs and SQLite files).
 *
 *   node tools/run-tests.mjs              run all
 *   node tools/run-tests.mjs gate brain   run tests whose path contains any filter
 *   node tools/run-tests.mjs --list       print the discovered list
 *
 * Discovery: test/**\/*-test.mjs, bench/*-test.mjs, plugins/*\/test(s)/*.mjs, plus EXTRA_TESTS.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Test scripts whose names do not end in -test.mjs. */
const EXTRA_TESTS = ["bench/retrieval-eval.mjs", "bench/probe-ui-experiment.mjs"];

/** Tests that validate a build artifact; skipped until the artifact exists (e.g. `npm run package:qoder`). */
const VERSION = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const ARTIFACT_TESTS = {
  "qoder-package-test.mjs": { file: `dist/z-plugin-qoder-${VERSION}.zip`, build: "npm run package:qoder" },
};

function missingArtifact(rel) {
  const spec = ARTIFACT_TESTS[path.posix.basename(rel)];
  if (!spec) return null;
  return fs.existsSync(path.join(root, spec.file)) ? null : spec.build;
}

function listDir(rel, predicate, recursive = false) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) return [];
  const out = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const childRel = path.posix.join(rel, entry.name);
    if (entry.isDirectory()) {
      if (recursive && entry.name !== "fixtures") out.push(...listDir(childRel, predicate, true));
    } else if (predicate(entry.name)) {
      out.push(childRel);
    }
  }
  return out;
}

export function discoverTests() {
  const isTest = (name) => name.endsWith("-test.mjs");
  const found = new Set([
    ...listDir("test", isTest, true),
    ...listDir("bench", isTest),
    ...EXTRA_TESTS.filter((t) => fs.existsSync(path.join(root, t))),
  ]);
  const pluginsDir = path.join(root, "plugins");
  const plugins = fs.readdirSync(pluginsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  for (const plugin of plugins) {
    for (const dir of ["test", "tests"]) {
      for (const t of listDir(`plugins/${plugin}/${dir}`, (n) => n.endsWith(".mjs"))) found.add(t);
    }
  }
  return [...found].sort();
}

function runOne(rel) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [rel], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("close", (code) => resolve({ rel, code, ms: Date.now() - started, output }));
  });
}

async function main() {
  const args = process.argv.slice(2);
  const filters = args.filter((a) => !a.startsWith("--"));
  const tests = discoverTests().filter((t) => !filters.length || filters.some((f) => t.includes(f)));

  if (args.includes("--list")) {
    tests.forEach((t) => console.log(t));
    return;
  }

  const failures = [];
  let skipped = 0;
  for (const rel of tests) {
    const build = missingArtifact(rel);
    if (build) {
      skipped++;
      console.log(`SKIP ${rel} (artifact missing; run \`${build}\` first)`);
      continue;
    }
    const result = await runOne(rel);
    const status = result.code === 0 ? "PASS" : "FAIL";
    console.log(`${status} ${rel} (${(result.ms / 1000).toFixed(1)}s)`);
    if (result.code !== 0) {
      failures.push(result);
      console.log(result.output.split(/\r?\n/).slice(-25).join("\n"));
    }
  }
  console.log(`run-tests: ${tests.length - skipped - failures.length}/${tests.length - skipped} test files passed, ${skipped} skipped`);
  process.exit(failures.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
