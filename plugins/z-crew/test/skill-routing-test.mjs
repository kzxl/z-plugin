import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTaskBrief } from '../scripts/lib/crew-engine.mjs';
import { selectSkillsForTask } from '../scripts/lib/runtime-bridge.mjs';

test('selectSkillsForTask routes skills automatically, honors opt-out, and supports explicit IDs', async () => {
  const autoRes = await selectSkillsForTask({
    repoPath: process.cwd(),
    prompt: 'Fix unwrap panic and satisfy strict clippy checks',
    role: 'bugfix',
    allowedFiles: ['src/guard.rs'],
    skills: 'auto',
  });
  assert.ok(autoRes, 'Expected auto skill selection to return a result');
  assert.ok(autoRes.selected.some((s) => s.id === 'rust-zero-panic-clippy'));
  assert.ok(autoRes.totalTokens <= 450);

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
