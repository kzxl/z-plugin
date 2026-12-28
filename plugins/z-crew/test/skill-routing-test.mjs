import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildTaskBrief } from '../scripts/lib/crew-engine.mjs';
import { recordSkillsOutcome, selectSkillsForTask } from '../scripts/lib/runtime-bridge.mjs';

test('selectSkillsForTask routes complementary skills automatically, honors opt-out, and supports explicit IDs', async () => {
  const autoRes = await selectSkillsForTask({
    repoPath: process.cwd(),
    prompt: 'Fix unwrap panic and satisfy strict clippy checks',
    role: 'bugfix',
    allowedFiles: ['src/guard.rs'],
    skills: 'auto',
  });
  assert.ok(autoRes, 'Expected auto skill selection to return a result');
  assert.ok(autoRes.selected.some((s) => s.id === 'rust-zero-panic-clippy'));
  assert.ok(autoRes.totalTokens <= 550);
  assert.ok(autoRes.compositionSummary);

  const offRes = await selectSkillsForTask({
    repoPath: process.cwd(),
    prompt: 'Fix unwrap panic',
    allowedFiles: ['src/guard.rs'],
    skills: false,
  });
  assert.equal(offRes, null);

  const explicitRes = await selectSkillsForTask({
    repoPath: process.cwd(),
    prompt: 'General task',
    skills: ['security-owasp-injection-guard'],
  });
  assert.ok(explicitRes);
  assert.deepEqual(explicitRes.selected.map((s) => s.id), ['security-owasp-injection-guard']);
});

test('recordSkillsOutcome writes weighted outcomes to isolated yield DB', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'z-crew-yield-'));
  const dbPath = path.join(tmpDir, 'yield.sqlite');
  try {
    const res = await recordSkillsOutcome({
      skillIds: ['rust-zero-panic-clippy', 'tdd-repro-first'],
      jobId: 'job-test-1',
      repoPath: process.cwd(),
      role: 'bugfix',
      allowedFiles: ['src/guard.rs'],
      passed: true,
      verifyExitCode: 0,
      tokensUsed: 320,
      dbPath,
    });
    assert.ok(res);
    assert.equal(res.recorded, 2);
    assert.equal(res.coEquippedCount, 2);
    assert.equal(res.weight, 0.7071);
    assert.ok(fs.existsSync(dbPath));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildTaskBrief injects skill brief on initial turn and omits it on resume', () => {
  const turn1 = buildTaskBrief({
    prompt: 'Fix bug',
    workingDir: 'E:/repo',
    allowedFiles: ['src/a.rs'],
    isResume: false,
    skillBrief: '### [Skill: rust-zero-panic-clippy] Rust Zero-Panic',
  });
  assert.match(turn1, /Selected tactical skills \(auto-routed, L1 capped\):/);
  assert.match(turn1, /rust-zero-panic-clippy/);

  const turn2 = buildTaskBrief({
    prompt: 'Follow-up fix',
    workingDir: 'E:/repo',
    allowedFiles: ['src/a.rs'],
    isResume: true,
    skillBrief: '### [Skill: rust-zero-panic-clippy] Rust Zero-Panic',
  });
  assert.doesNotMatch(turn2, /Selected tactical skills/);
});
