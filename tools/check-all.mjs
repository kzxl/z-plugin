#!/usr/bin/env node
/**
 * Syntax-checks every .mjs/.js source file in the repository with `node --check`.
 * Replaces the hand-maintained file list in package.json so new files are covered automatically.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCAN_DIRS = ["bin", "bench", "extensions", "packages", "plugins", "test", "tools"];
const SKIP_DIRS = new Set(["node_modules", "dist", "fixtures", ".git", "data"]);
const EXTENSIONS = new Set([".mjs", ".js"]);

export function collectSources(baseDir = root) {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".")) walk(path.join(dir, entry.name));
      } else if (EXTENSIONS.has(path.extname(entry.name))) {
        files.push(path.join(dir, entry.name));
      }
    }
  };
  for (const d of SCAN_DIRS) {
    const full = path.join(baseDir, d);
    if (fs.existsSync(full)) walk(full);
  }
  return files.sort();
}

function checkFile(file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--check", file], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => resolve({ file, code, stderr }));
  });
}

async function main() {
  const files = collectSources();
  const concurrency = Math.max(2, Math.min(8, os.cpus().length));
  const failures = [];
  let index = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (index < files.length) {
      const result = await checkFile(files[index++]);
      if (result.code !== 0) failures.push(result);
    }
  });
  await Promise.all(workers);

  for (const f of failures) console.error(`FAIL ${path.relative(root, f.file)}\n${f.stderr.trim()}`);
  console.log(`check-all: ${files.length - failures.length}/${files.length} files passed node --check`);
  process.exit(failures.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
