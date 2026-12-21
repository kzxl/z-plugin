import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine } from '../scripts/lib/crew-engine.mjs';
import { recoverTeamMissions } from '../scripts/lib/team-workflow.mjs';

const execGit = promisify(execFile);

async function fixture(t, run) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-team-test-'));
  const repoPath = path.join(root, 'repo');
  await fs.mkdir(repoPath);
  const git = (...args) => execGit('git', args, { cwd: repoPath, windowsHide: true });
  const db = new CrewDb(path.join(root, 'data'), { seedDefaults: false });
  const engine = new CrewEngine(db);
  t.after(async () => {
    await engine.shutdown();
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  await git('init', '-b', 'main');
  await git('config', 'user.name', 'Crew Test');
  await git('config', 'user.email', 'test@zcrew.local');
  await git('config', 'core.autocrlf', 'false');
  await git('commit', '--allow-empty', '-m', 'chore: initialize fixture');
  await engine.addMember({ id: 'editor', driver: 'mock', roles: ['bugfix'] });
  await engine.addMember({ id: 'reviewer', driver: 'mock', roles: ['review'] });
  engine.executeSingleAttempt = async (id, member, prompt, resumed) => {
    const summary = await run(engine.getJob(id), member, prompt, resumed);
    return { exitCode: 0, durationMs: 1, summary };
  };
  const dispatch = (verifyCommand, extra = {}) => engine.dispatch({
    repoPath, role: 'bugfix', prompt: 'Create the delivery file', allowedFiles: ['delivery.txt'],
    verifyCommand, team: { reviewerId: 'reviewer' }, ...extra,
  });
  const wait = async (id) => {
    for (let i = 0; i < 400; i++) {
      const job = engine.getJob(id);
      if (['ready', 'blocked'].includes(job.team?.stage)) return job;
      if (!job.team && ['completed', 'failed'].includes(job.status)) return job;
      await delay(50);
    }
    throw new Error('Team mission did not reach a terminal stage');
  };
  return { engine, repoPath, dispatch, wait };
}

test('team passes work to a separate reviewer, applies feedback once, and verifies the reviewed tree', async (t) => {
  const turns = [];
  const { engine, repoPath, dispatch, wait } = await fixture(t, async (job, member, prompt, resumed) => {
    turns.push(member.id);
    const file = path.join(job.workingDir, 'delivery.txt');
    if (member.id === 'editor') {
      if (resumed) assert.match(prompt, /Add the missing detail/);
      await fs.writeFile(file, resumed ? 'revised\n' : 'draft\n');
      return 'Edited the delivery file.';
    }
    assert.equal(job.permissionMode, 'read_only');
    return (await fs.readFile(file, 'utf8')) === 'draft\n'
      ? 'REVIEW: CHANGES\nAdd the missing detail.'
      : 'REVIEW: PASS';
  });
  const job = await dispatch('node -e "if (!require(\'node:fs\').readFileSync(\'delivery.txt\', \'utf8\').includes(\'revised\')) process.exit(1)"');
  const result = await wait(job.id);
  assert.equal(result.team?.stage, 'ready');
  assert.deepEqual(turns, ['editor', 'reviewer', 'editor', 'reviewer']);
  assert.equal(result.verifyExitCode, 0);
  await assert.rejects(fs.access(path.join(repoPath, 'delivery.txt')));
  await fs.writeFile(path.join(result.workingDir, 'delivery.txt'), 'changed after verification\n');
  await assert.rejects(() => engine.finalize(job.id, { action: 'merge' }), /changed after review|reviewed tree/i);
  await fs.writeFile(path.join(result.workingDir, 'delivery.txt'), 'revised\n');
  assert.equal((await engine.finalize(job.id, { action: 'merge' })).status, 'merged');
});

test('verification failure blocks finalization and keeps the team worktree', async (t) => {
  const { engine, dispatch, wait } = await fixture(t, async (job, member) => {
    if (member.id === 'reviewer') return 'REVIEW: PASS';
    await fs.writeFile(path.join(job.workingDir, 'delivery.txt'), 'draft\n');
    return 'Edit complete.';
  });
  const job = await dispatch('node -e "process.exit(7)"');
  const result = await wait(job.id);
  assert.equal(result.team?.stage, 'blocked');
  assert.equal(result.verifyExitCode, 7);
  await assert.rejects(() => engine.finalize(job.id, { action: 'merge' }), /team mission/i);
  await fs.access(path.join(result.workingDir, 'delivery.txt'));
});

test('an interrupted verification recovers as blocked and can restart from the editor', async (t) => {
  const { engine, dispatch, wait } = await fixture(t, async (job, member) => {
    if (member.id === 'reviewer') return 'REVIEW: PASS';
    await fs.writeFile(path.join(job.workingDir, 'delivery.txt'), 'draft\n');
    return 'Edit complete.';
  });
  const job = await dispatch('node --version');
  const finished = await wait(job.id);
  assert.equal(finished.team.stage, 'ready');

  engine.db.updateJob(job.id, { status: 'verifying', team: { ...finished.team, stage: 'testing', ownerPid: 0 } });
  recoverTeamMissions(engine);
  assert.equal(engine.getJob(job.id).team.stage, 'blocked');
  assert.match(engine.getJob(job.id).team.note, /host stopped/);
  await assert.rejects(() => engine.finalize(job.id, { action: 'merge' }), /team mission/i);

  await engine.resume(job.id, { feedback: 'Resume the interrupted mission.' });
  assert.equal((await wait(job.id)).team.stage, 'ready');
});

test('concurrent submissions cannot claim the same editor slot', async (t) => {
  let releaseEditor;
  const editorGate = new Promise((resolve) => { releaseEditor = resolve; });
  const { dispatch, wait } = await fixture(t, async (job, member) => {
    if (member.id === 'reviewer') return 'REVIEW: PASS';
    await editorGate;
    await fs.writeFile(path.join(job.workingDir, 'delivery.txt'), 'delivered\n');
    return 'Edit complete.';
  });
  const attempts = await Promise.allSettled([
    dispatch('node --version', { queueIfBusy: false, allowedFiles: ['delivery-1.txt'] }),
    dispatch('node --version', { queueIfBusy: false, allowedFiles: ['delivery-2.txt'] }),
  ]);
  releaseEditor();
  const started = attempts.filter((item) => item.status === 'fulfilled');
  const rejected = attempts.filter((item) => item.status === 'rejected');
  assert.equal(started.length, 1);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].reason.message, /busy/);
  assert.equal((await wait(started[0].value.id)).team.stage, 'ready');
});
