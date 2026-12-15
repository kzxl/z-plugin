#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'plugins/z-token/scripts/calibrate-thresholds.mjs');
const res = spawnSync(process.execPath, [script, '--days', '30'], { encoding: 'utf8', cwd: root });
assert.equal(res.status, 0, `calibrate exit 0, stderr=${res.stderr}`);
assert.ok(/recommended/.test(res.stdout), 'prints recommended block');

const { calibrate, applyCalibration } = await import(pathToFileURL(script).href);
const fixture = Array.from({ length: 12 }, (_, i) => ({
  at: Date.now() - i * 1000,
  t: 'deny',
  event: 'read',
  bytes: 200_000 + i * 10_000,
}));
for (let i = 0; i < 12; i++) {
  fixture.push({ at: Date.now(), t: 'tool', event: 'search', reason: i < 5 ? '0 matches' : 'ok' });
}
const report = calibrate(fixture, { guard: { read: { maxBytes: 131072 } }, search: { sparseThreshold: 10 } });
assert.ok(report.recommended.guardReadMaxBytes >= 64 * 1024, 'recommends a bounded maxBytes');
assert.equal(typeof report.changed, 'boolean');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'z-calibrate-'));
try {
  if (report.changed) {
    const written = applyCalibration(report, tmp);
    assert.ok(written && fs.existsSync(written), 'applyCalibration writes .zero-token.json');
    const cfg = JSON.parse(fs.readFileSync(written, 'utf8'));
    assert.equal(cfg.guard.read.maxBytes, report.recommended.guardReadMaxBytes);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('calibrate-thresholds-test: ok');
