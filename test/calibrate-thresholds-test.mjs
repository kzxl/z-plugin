#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'plugins/z-token/scripts/calibrate-thresholds.mjs');
const res = spawnSync(process.execPath, [script, '--days', '30'], { encoding: 'utf8', cwd: root });
assert.equal(res.status, 0, `calibrate exit 0, stderr=${res.stderr}`);
assert.ok(/recommended/.test(res.stdout), 'prints recommended block');
console.log('calibrate-thresholds-test: ok');
