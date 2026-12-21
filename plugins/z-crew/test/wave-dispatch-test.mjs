import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine } from '../scripts/lib/crew-engine.mjs';
import { startHttpServer } from '../scripts/lib/http-server.mjs';

async function createTestRig() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zcrew-wave-'));
  const repoDir = path.join(tmpRoot, 'repo');
  fs.mkdirSync(repoDir, { recursive: true });
  const db = new CrewDb(path.join(tmpRoot, 'db'), { seedDefaults: false });
  const engine = new CrewEngine(db);
  await engine.addMember({
    id: 'mock-w1',
    displayName: 'Mock Wave Worker',
    driver: 'mock',
    roles: ['smoke', 'edit'],
    maxConcurrency: 4,
    priority: 10,
  });
  const srv = await startHttpServer(engine, { port: 0 });
  return {
    tmpRoot,
    repoDir,
    db,
    engine,
    srv,
    async close() {
      await engine.shutdown();
      await srv.close();
      db.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    },
  };
}

test('dispatchWave rejects exact allowedFiles overlap with HTTP 409 and creates zero jobs', async () => {
  const rig = await createTestRig();
  try {
    await assert.rejects(
      () =>
        rig.engine.dispatchWave({
          repoPath: rig.repoDir,
          isolation: 'direct',
          slices: [
            { memberId: 'mock-w1', title: 'A', allowedFiles: ['src/a.js'], prompt: 'Edit A [MOCK_WRITE:src/a.js=a]' },
            { memberId: 'mock-w1', title: 'B', allowedFiles: ['src/a.js'], prompt: 'Edit B [MOCK_WRITE:src/a.js=b]' },
          ],
        }),
      (err) => err?.code === 'WAVE_OVERLAP' && err.conflicts?.length === 1,
    );
    assert.equal(rig.engine.listJobs({}).length, 0);

    const res = await fetch(`${rig.srv.url}/api/waves/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repoPath: rig.repoDir,
        isolation: 'direct',
        slices: [
          { role: 'smoke', allowedFiles: ['src/a.js'], prompt: 'A' },
          { role: 'smoke', allowedFiles: ['src/a.js'], prompt: 'B' },
        ],
      }),
    });
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.equal(body.code, 'WAVE_OVERLAP');
    assert.equal(body.conflicts.length, 1);
    assert.equal(rig.engine.listJobs({}).length, 0);
  } finally {
    await rig.close();
  }
});

test('dispatchWave rejects directory prefix overlap and omitted allowedFiles on editable slices', async () => {
  const rig = await createTestRig();
  try {
    await assert.rejects(
      () =>
        rig.engine.dispatchWave({
          repoPath: rig.repoDir,
          isolation: 'direct',
          slices: [
            { memberId: 'mock-w1', allowedFiles: ['src/'], prompt: 'Dir scope' },
            { memberId: 'mock-w1', allowedFiles: ['src/sub/b.js'], prompt: 'Nested file' },
          ],
        }),
      (err) => err?.code === 'WAVE_OVERLAP',
    );
    await assert.rejects(
      () =>
        rig.engine.dispatchWave({
          repoPath: rig.repoDir,
          isolation: 'direct',
          slices: [
            { memberId: 'mock-w1', prompt: 'Full repo A' },
            { memberId: 'mock-w1', prompt: 'Full repo B' },
          ],
        }),
      (err) => err?.code === 'WAVE_OVERLAP',
    );
    assert.equal(rig.engine.listJobs({}).length, 0);
  } finally {
    await rig.close();
  }
});

test('dispatchWave allows read_only slice alongside editable slice with overlapping paths', async () => {
  const rig = await createTestRig();
  try {
    const wave = await rig.engine.dispatchWave({
      repoPath: rig.repoDir,
      isolation: 'direct',
      slices: [
        { memberId: 'mock-w1', permissionMode: 'auto_edit', allowedFiles: ['shared.txt'], prompt: 'Write [MOCK_WRITE:shared.txt=ok]' },
        { memberId: 'mock-w1', permissionMode: 'read_only', allowedFiles: ['shared.txt'], prompt: 'Inspect shared.txt' },
      ],
    });
    assert.equal(wave.count, 2);
    const settled = await rig.engine.waitForJobs({ waveId: wave.waveId, mode: 'all', timeoutSec: 10 });
    assert.equal(settled.settled, true);
    assert.equal(settled.jobs.length, 2);
    assert.ok(settled.jobs.every((j) => j.status === 'completed'));
  } finally {
    await rig.close();
  }
});

test('dispatchWave allows overlapping slices when allowOverlap is true', async () => {
  const rig = await createTestRig();
  try {
    const wave = await rig.engine.dispatchWave({
      repoPath: rig.repoDir,
      isolation: 'direct',
      allowOverlap: true,
      slices: [
        { memberId: 'mock-w1', allowedFiles: ['same.txt'], prompt: 'First [MOCK_WRITE:same.txt=1]' },
        { memberId: 'mock-w1', allowedFiles: ['same.txt'], prompt: 'Second [MOCK_WRITE:same.txt=2]' },
      ],
    });
    assert.equal(wave.count, 2);
    const settled = await rig.engine.waitForJobs({ waveId: wave.waveId, mode: 'all', timeoutSec: 10 });
    assert.equal(settled.settled, true);
    assert.equal(settled.jobs.length, 2);
  } finally {
    await rig.close();
  }
});

test('POST /api/waves/dispatch dispatches disjoint slices, inherits defaults, and settles', async () => {
  const rig = await createTestRig();
  try {
    const res = await fetch(`${rig.srv.url}/api/waves/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repoPath: rig.repoDir,
        parentTitle: 'Parallel Wave Op',
        isolation: 'direct',
        role: 'smoke',
        verifyCommand: 'node -e "process.exit(0)"',
        enrichBrief: true,
        slices: [
          { title: 'Alpha', allowedFiles: ['alpha.txt'], prompt: 'Write [MOCK_WRITE:alpha.txt=alpha]' },
          { title: 'Beta', allowedFiles: ['beta.txt'], prompt: 'Write [MOCK_WRITE:beta.txt=beta]' },
        ],
      }),
    });
    assert.equal(res.status, 201);
    const wave = await res.json();
    assert.match(wave.waveId, /^wave-/);
    assert.equal(wave.parentTitle, 'Parallel Wave Op');
    assert.equal(wave.count, 2);
    assert.equal(wave.jobs.length, 2);
    assert.equal(wave.jobs[0].verifyCommand, 'node -e "process.exit(0)"');
    assert.equal(wave.jobs[0].dispatchOpts?.enrichBrief, true);
    assert.equal(wave.jobs[1].parentTitle, 'Parallel Wave Op');

    const settled = await rig.engine.waitForJobs({ waveId: wave.waveId, mode: 'all', timeoutSec: 10 });
    assert.equal(settled.settled, true);
    assert.ok(settled.jobs.every((j) => j.status === 'completed'));
    assert.equal(fs.readFileSync(path.join(rig.repoDir, 'alpha.txt'), 'utf8').trim(), 'alpha');
    assert.equal(fs.readFileSync(path.join(rig.repoDir, 'beta.txt'), 'utf8').trim(), 'beta');
  } finally {
    await rig.close();
  }
});
