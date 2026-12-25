#!/usr/bin/env node
import assert from 'node:assert/strict';
import {
  TEST_COMMAND_REGEX,
  checkHarvestAdvice,
  isTestCommand,
  updateHarnessPost,
} from '../packages/z-runtime/src/harness-hook-runner.mjs';
import {
  createEmptyState,
  loadHarnessState,
  mergeAcceptance,
  recordEditEvent,
  recordTestEvent,
  saveHarnessState,
} from '../packages/z-runtime/src/harness-state.mjs';
import { evaluateStopGate, parseTestOutcome } from '../packages/z-runtime/src/harness-gate.mjs';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

assert.ok(TEST_COMMAND_REGEX.test('pnpm test'), 'pnpm test matched');
assert.ok(TEST_COMMAND_REGEX.test('yarn test'), 'yarn test matched');
assert.ok(TEST_COMMAND_REGEX.test('vitest'), 'vitest matched');
assert.ok(TEST_COMMAND_REGEX.test('node --test plugins/z-crew/test/*.mjs'), 'node --test matched');
assert.ok(isTestCommand('npm run test'), 'isTestCommand npm run test');

const msg = checkHarvestAdvice(
  { session_id: `runner-test-${Date.now()}`, tool_result: { exit_code: 0, output: 'PASS' } },
  { command: 'npm test' }
);
assert.ok(msg && msg.includes('zbrain_harvest'), 'harvest advice on green npm test');

const fail = checkHarvestAdvice(
  { session_id: `runner-test-fail-${Date.now()}`, tool_result: { exit_code: 1, output: 'FAIL' } },
  { command: 'npm test' }
);
assert.equal(fail, null, 'no harvest advice on failed suite');

// Non-test shell command returning { exit_code: 0 } must NOT pollute contract.evidence or trigger UNSCOPED_EVIDENCE.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'z-runner-ev-'));
const prevDir = process.env.Z_HARNESS_DIR;
process.env.Z_HARNESS_DIR = tmpDir;
try {
  const sid = 'non-test-shell';
  const st = recordEditEvent(createEmptyState(sid, tmpDir), 'src/app.mjs', tmpDir, 100);
  saveHarnessState(st, { harnessDir: tmpDir });
  const h = {
    loadHarnessState: (id, cwd) => loadHarnessState(id, cwd, { harnessDir: tmpDir }),
    saveHarnessState: (s) => saveHarnessState(s, { harnessDir: tmpDir }),
    mergeAcceptance,
    matchAcceptance: () => '',
    isTestCommand,
    parseTestOutcome,
    recordTestEvent,
    detectThrashLoop: () => null,
    appendHarnessTrace: () => {},
  };
  updateHarnessPost(h, { harness: { enabled: true, trace: { enabled: false } } }, {
    sessionId: sid,
    cwd: tmpDir,
    tool: 'run_command',
    input: { command: 'git status --short' },
    toolResult: { exit_code: 0, output: 'M src/app.mjs' },
  });
  const after = loadHarnessState(sid, tmpDir, { harnessDir: tmpDir });
  assert.equal(after.contract.evidence.length, 0, 'non-test shell exit 0 must not record evidence');
  const gate = evaluateStopGate(after, { harness: { stopGate: { mode: 'warn' } } });
  assert.ok(!gate.issues.includes('UNSCOPED_EVIDENCE'), 'must not emit false UNSCOPED_EVIDENCE');
} finally {
  if (prevDir === undefined) delete process.env.Z_HARNESS_DIR;
  else process.env.Z_HARNESS_DIR = prevDir;
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// Claude Code sends `tool_response` without an exit code. Reading only `tool_result` recorded every run as green.
{
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'z-runner-claude-'));
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const harnessDir = path.join(work, 'harness');
  const run = (script, sid, command, response) => spawnSync(process.execPath, [path.join(repoRoot, script), 'post'], {
    cwd: work,
    encoding: 'utf8',
    env: { ...process.env, Z_HARNESS_DIR: harnessDir, TEMP: work, TMP: work, TMPDIR: work },
    input: JSON.stringify({
      hook_event_name: 'PostToolUse', session_id: sid, cwd: work,
      tool_name: 'Bash', tool_input: { command }, tool_response: response,
    }),
  }).stdout;
  const RED = 'FAIL test/a-test.mjs\nAssertionError [ERR_ASSERTION]: x\nrun-tests: 1/2 test files passed, 0 skipped';
  const claude = { stdout: '', stderr: '', interrupted: false };
  const cases = [
    ['masked-red', 'npm test | tail -5', { ...claude, stdout: RED }, false, false],
    ['stderr-red', 'npx jest; true', { ...claude, stdout: 'done', stderr: 'Tests: 1 failed, 2 passed' }, false, false],
    ['green', 'npm test', { ...claude, stdout: 'run-tests: 2/2 test files passed, 0 skipped' }, true, true],
    ['quiet-green', 'cd app && npm test 2>&1', claude, true, true],
    ['quiet-masked', 'npm test > log.txt || true', claude, false, false],
    ['empty-run', 'pytest', { ...claude, stdout: 'collected 0 items' }, false, false],
    ['interrupted', 'npm test', { ...claude, interrupted: true }, false, false],
    ['background', 'npm test', { ...claude, backgroundTaskId: 'b1' }, null, false],
    ['reading', 'cat old.log', { ...claude, stdout: RED }, null, false],
  ];
  try {
    for (const [sid, command, response, recorded, advised] of cases) {
      const out = run('plugins/z-token/scripts/unified-hook.mjs', sid, command, response);
      const last = loadHarnessState(sid, work, { harnessDir }).lastTest;
      assert.equal(last ? last.passed : null, recorded, `Claude ${sid}: recorded verdict`);
      assert.equal(out.includes('zbrain_harvest'), advised, `Claude ${sid}: harvest advice`);
      const advisor = run('plugins/z-brain/scripts/harvest-advisor.mjs', `advisor-${sid}`, command, response);
      assert.equal(advisor.includes('zbrain_harvest'), advised, `Claude ${sid}: standalone advisor agrees`);
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

console.log('harness-hook-runner-test: ok');
