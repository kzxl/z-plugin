#!/usr/bin/env node
/**
 * Plugins must not scan other checkouts of the repository. Agents keep linked git
 * worktrees inside the project (.claude/worktrees, .worktrees, ...): their files are copies on
 * another branch, so they can report tests or suggest helpers this checkout does not have.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { walkFiles } from '../plugins/z-probe/scripts/lib/framework-detector.mjs';
import { scanSurface } from '../plugins/z-probe/scripts/lib/surface-scanner.mjs';
import { findHelpers } from '../plugins/z-gate/scripts/lib/helper-discovery.mjs';
import { collectFiles } from '../plugins/z-token/scripts/lib/fsindex.mjs';
import { detectStyle, findProject } from '../plugins/z-token/scripts/lib/build.mjs';
import { auditArchitecture } from '../plugins/z-mind/scripts/lib/arch-doctor.mjs';
import { runDoctor } from '../plugins/z-mind/scripts/lib/doctor.mjs';

let passed = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  passed++;
  console.log(`  ok   ${msg}`);
}

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'zplugin-worktree-'));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const write = (base, rel, text) => {
  const full = path.join(base, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
};
const walk = (dir) => walkFiles(dir).map((f) => path.relative(dir, f).replace(/\\/g, '/'));

try {
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.test');
  git(repo, 'config', 'user.name', 'test');
  write(repo, 'src/widget-queue.mjs', 'export class WidgetQueue {\n  drain() { return 1; }\n}\n');
  write(repo, 'src/helpers/date.js', 'export function formatDate(d) {\n  return String(d);\n}\n');
  write(repo, 'src/App/App.csproj', '<Project Sdk="Microsoft.NET.Sdk"></Project>\n');
  write(repo, 'src/App/keep.ts', 'export const keep = 1;\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'init');

  const hidden = path.join(repo, '.claude', 'worktrees', 'other');
  const visible = path.join(repo, 'trees', 'other');
  const inHelperDir = path.join(repo, 'shared', 'other');
  for (const [dir, branch] of [[hidden, 'other-a'], [visible, 'other-b'], [inHelperDir, 'other-c']]) {
    git(repo, 'worktree', 'add', '-q', '-b', branch, dir);
    write(dir, 'test/widget-queue-test.mjs', "import { WidgetQueue } from '../src/widget-queue.mjs';\nnew WidgetQueue().drain();\n");
    write(dir, 'src/helpers/money.js', 'export function formatMoney(n) {\n  return String(n);\n}\n');
    write(dir, 'Other.sln', '');
    write(dir, 'Legacy.csproj', '<Project><TargetFrameworkVersion>v4.8</TargetFrameworkVersion></Project>\n');
    write(dir, 'extra.ts', 'export const extra = 1;\n');
    write(dir, 'Form.cs', 'class Form { BindingSource source; }\n');
  }
  // A submodule also has a .git file, but it is part of this checkout.
  write(repo, 'vendor/lib/.git', 'gitdir: ../../.git/modules/vendor/lib\n');
  write(repo, 'vendor/lib/lib.mjs', 'export const lib = 1;\n');
  write(repo, 'modules/lib/.git', 'gitdir: ../../.git/modules/modules/lib\n');
  write(repo, 'modules/lib/utils/text.js', 'export function trimText(t) {\n  return t.trim();\n}\n');

  const files = walk(repo);
  ok(files.includes('src/widget-queue.mjs'), 'files of this checkout are scanned');
  ok(!files.some((f) => f.startsWith('.claude/worktrees/')), 'a worktree under .claude/worktrees is skipped');
  ok(!files.some((f) => f.startsWith('trees/')), 'a worktree in any other folder is skipped');
  ok(files.includes('vendor/lib/lib.mjs'), 'a submodule is still scanned');

  const target = 'src/widget-queue.mjs';
  const main = await scanSurface({ cwd: repo, files: [target] });
  ok(!JSON.stringify(main).includes('widget-queue-test.mjs'), 'a test that exists only in another checkout is not counted as coverage');

  ok(walk(hidden).includes('test/widget-queue-test.mjs'), 'a scan started inside a worktree still sees its files');
  const inside = await scanSurface({ cwd: hidden, files: [target] });
  ok(JSON.stringify(inside.coverage[target]).includes('widget-queue-test.mjs'), 'and its tests count there');

  // z-gate helper discovery
  const helpers = (cwd) => findHelpers({ cwd }).map((h) => h.file);
  const found = helpers(repo);
  ok(found.includes('src/helpers/date.js'), 'z-gate finds the helpers of this checkout');
  ok(!found.some((f) => f.startsWith('.claude/worktrees/') || f.startsWith('trees/')), 'z-gate skips helpers of nested worktrees');
  ok(!found.some((f) => f.startsWith('shared/')), 'z-gate skips a worktree inside a helper folder');
  ok(found.includes('modules/lib/utils/text.js'), 'z-gate still finds the helpers of a submodule');
  ok(helpers(hidden).includes('src/helpers/money.js'), 'z-gate started inside a worktree finds its helpers');

  // z-token file index (search, symbol cache, repo map) and build detection
  const indexed = (dir) => collectFiles(dir, null, { cacheTtlMs: 0 }).files.map((f) => path.relative(dir, f).replace(/\\/g, '/'));
  const index = indexed(repo);
  ok(index.includes('src/widget-queue.mjs') && index.includes('vendor/lib/lib.mjs'), 'z-token indexes this checkout and its submodules');
  ok(!index.some((f) => /^(\.claude|trees|shared)\//.test(f)), 'z-token does not index nested worktrees');
  ok(indexed(hidden).includes('test/widget-queue-test.mjs'), 'z-token started inside a worktree indexes its files');
  ok(findProject(repo) === path.join(repo, 'src', 'App', 'App.csproj'), 'z-token does not pick a solution of another checkout to build');
  ok(detectStyle(path.join(repo, 'App.sln')) === 'sdk', 'z-token ignores projects of other checkouts when choosing the build tool');

  // z-mind doctors
  ok(auditArchitecture(repo).scannedCount === 1, 'z-mind arch-doctor audits only this checkout');
  ok(!runDoctor(repo).issues.some((i) => i.includes('BindingSource')), 'z-mind doctor does not report code of another checkout');
} finally {
  fs.rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

console.log(`Nested worktree tests: ${passed} passed`);
