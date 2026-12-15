#!/usr/bin/env node
import assert from 'node:assert/strict';
import { TEST_COMMAND_REGEX, checkHarvestAdvice, isTestCommand } from '../packages/z-runtime/src/harness-hook-runner.mjs';

assert.ok(TEST_COMMAND_REGEX.test('pnpm test'), 'pnpm test matched');
assert.ok(TEST_COMMAND_REGEX.test('yarn test'), 'yarn test matched');
assert.ok(TEST_COMMAND_REGEX.test('vitest'), 'vitest matched');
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

console.log('harness-hook-runner-test: ok');
