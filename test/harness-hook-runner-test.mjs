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
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

console.log('harness-hook-runner-test: ok');
