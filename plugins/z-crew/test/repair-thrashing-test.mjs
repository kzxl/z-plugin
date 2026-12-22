import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine } from '../scripts/lib/crew-engine.mjs';
import { computeFailureDigest, detectRepairThrashing, normalizeFailureText } from '../scripts/lib/team-workflow.mjs';

const execGit = promisify(execFile);

async function initFixture(t, handler) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-thrash-test-'));
  const repoPath = path.join(root, 'repo');
  await fs.mkdir(repoPath);
  const git = (...args) => execGit('git', args, { cwd: repoPath, windowsHide: true });
  await git('init', '-b', 'main');
  await git('config', 'user.name', 'Crew Test');
  await git('config', 'user.email', 'test@zcrew.local');
  await git('config', 'core.autocrlf', 'false');
  await git('commit', '--allow-empty', '-m', 'chore: init');

  const db = new CrewDb(path.join(root, 'data'), { seedDefaults: false });
  const engine = new CrewEngine(db);
  await engine.addMember({ id: 'editor', driver: 'mock', roles: ['bugfix'], maxConcurrency: 1 });
  await engine.addMember({ id: 'challenger', driver: 'mock', roles: ['review'], priority: 10, defaultPermission: 'read_only' });

  engine.executeSingleAttempt = async (id, member, prompt, resumed) => {
    const job = engine.getJob(id);
    const out = await handler(job, member, prompt, resumed);
    if (out && typeof out === 'object' && 'exitCode' in out) return out;
    return { exitCode: 0, durationMs: 1, summary: out };
  };

  t.after(async () => {
    await engine.shutdown();
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  return { root, repoPath, db, engine };
}

test('computeFailureDigest normalizes paths, line numbers, ANSI, timestamps, and durations', () => {
  const rawA = '\x1b[31mAssertionError\x1b[39m at C:\\tmp\\wt-1\\src\\calc.js:42:9 (123ms) at 2026-12-22T01:02:03.456Z 0xdeadbeef';
  const rawB = 'AssertionError at /tmp/wt-2/src/calc.js:99:1 (45.2 ms) at 2026-12-22T09:10:11Z 0x1234';
  const rawC = 'TypeError: Cannot read property foo at /tmp/wt-2/src/calc.js:99:1';

  assert.equal(normalizeFailureText(rawA), normalizeFailureText(rawB));
  assert.equal(computeFailureDigest('verify', rawA), computeFailureDigest('verify', rawB));
  assert.notEqual(computeFailureDigest('verify', rawA), computeFailureDigest('verify', rawC));
  assert.notEqual(computeFailureDigest('verify', rawA), computeFailureDigest('gate', rawA));

  assert.equal(detectRepairThrashing([{ stage: 'human_decision', errorDigest: null, treeHash: null }], { stage: 'verify', errorDigest: 'abc', treeHash: 't1' }).thrashing, false);
});

test('fast mode halts immediately on no-op repair edit without wasting remaining verify repairs', async (t) => {
  let editCalls = 0;
  const { repoPath, engine } = await initFixture(t, async (job, member) => {
    if (member.id === 'challenger') return 'REVIEW: PASS';
    editCalls++;
    if (editCalls === 1) {
      await fs.writeFile(path.join(job.workingDir, 'app.txt'), 'broken\n', 'utf8');
    }
    // Round 2 intentionally makes no edit
    return 'Edited';
  });

  const job = await engine.dispatch({
    memberId: 'editor',
    repoPath,
    allowedFiles: ['app.txt'],
    verifyCommand: 'node -e "if (require(\'node:fs\').readFileSync(\'app.txt\', \'utf8\').trim() !== \'good\') { console.error(\'ERR_BAD\'); process.exit(1); }"',
    prompt: 'Make app.txt say good',
    team: { mode: 'fast', verifyOrder: 'before_review', reviewerId: 'challenger', maxVerifyRepairs: 2 },
  });

  const waited = await engine.waitForJobs({ jobIds: [job.id], timeoutMs: 12_000 });
  const done = waited.jobs[0];
  assert.equal(editCalls, 2, 'must halt after first no-op repair instead of burning round 3');
  assert.equal(done.team.stage, 'blocked');
  assert.equal(done.errorKind, 'repair_thrashing');
  assert.match(done.team.note, /no-op edit/i);
  assert.equal(done.proof.deliberation.repairHistory.length, 2);
});

test('collaborative mode pauses on repeated normalized error digest and resumes cleanly after human request_fix', async (t) => {
  let editCalls = 0;
  const prompts = [];
  const { repoPath, engine } = await initFixture(t, async (job, member, prompt) => {
    if (job.team?.kind === 'preflight') {
      return JSON.stringify({ schemaVersion: 1, decision: 'proceed', items: [] });
    }
    if (job.team?.kind === 'review') {
      return JSON.stringify({ schemaVersion: 1, decision: 'pass', findings: [] });
    }
    editCalls++;
    prompts.push(prompt);
    const val = editCalls === 1 ? 'wrong-1\n' : editCalls === 2 ? 'wrong-2\n' : 'good\n';
    await fs.writeFile(path.join(job.workingDir, 'flag.txt'), val, 'utf8');
    return `Wrote ${val.trim()}`;
  });

  const job = await engine.dispatch({
    memberId: 'editor',
    repoPath,
    allowedFiles: ['flag.txt'],
    verifyCommand: 'node -e "if (require(\'node:fs\').readFileSync(\'flag.txt\', \'utf8\').trim() !== \'good\') { console.error(\'ERR_SAME_ASSERT\'); process.exit(1); }"',
    prompt: 'Write good flag',
    team: {
      mode: 'collaborative',
      verifyOrder: 'before_review',
      challengerId: 'challenger',
      reviewerId: 'challenger',
      maxVerifyRepairs: 3,
    },
  });

  const paused = await engine.waitForJobs({ jobIds: [job.id], timeoutMs: 12_000 });
  const pj = paused.jobs[0];
  assert.equal(editCalls, 2);
  assert.equal(pj.team.stage, 'awaiting_decision');
  assert.equal(pj.team.pendingDecision.kind, 'repair_thrashing');
  assert.equal(pj.team.pendingDecision.reason, 'repeated_failure');
  assert.match(prompts[1], /Previous failed attempts/);

  await engine.decideTeam(job.id, {
    decisionId: pj.team.pendingDecision.id,
    action: 'request_fix',
    note: 'Write good value',
  });

  const finished = await engine.waitForJobs({ jobIds: [job.id], timeoutMs: 12_000 });
  assert.equal(finished.jobs[0].team.stage, 'ready');
  assert.equal(editCalls, 3);
  assert.ok(finished.jobs[0].proof.deliberation.repairHistory.some((h) => h.stage === 'human_decision'));
});

test('distinct errors across repair rounds are not flagged as thrashing and complete cleanly', async (t) => {
  let editCalls = 0;
  const { repoPath, engine } = await initFixture(t, async (job, member) => {
    if (member.id === 'challenger') return 'REVIEW: PASS';
    editCalls++;
    const content = editCalls === 1 ? 'ERR_A\n' : editCalls === 2 ? 'ERR_B\n' : 'good\n';
    await fs.writeFile(path.join(job.workingDir, 'state.txt'), content, 'utf8');
    return 'Edited';
  });

  const job = await engine.dispatch({
    memberId: 'editor',
    repoPath,
    allowedFiles: ['state.txt'],
    verifyCommand: 'node -e "const v = require(\'node:fs\').readFileSync(\'state.txt\', \'utf8\').trim(); if (v !== \'good\') { console.error(v); process.exit(1); }"',
    prompt: 'Fix state.txt',
    team: { mode: 'fast', verifyOrder: 'before_review', reviewerId: 'challenger', maxVerifyRepairs: 3 },
  });

  const done = await engine.waitForJobs({ jobIds: [job.id], timeoutMs: 15_000 });
  assert.equal(done.jobs[0].team.stage, 'ready');
  assert.equal(editCalls, 3);
  assert.equal(done.jobs[0].proof.deliberation.repairHistory.length, 2);
  assert.notEqual(
    done.jobs[0].proof.deliberation.repairHistory[0].errorDigest,
    done.jobs[0].proof.deliberation.repairHistory[1].errorDigest,
  );
});
