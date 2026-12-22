import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine, buildTaskBrief } from '../scripts/lib/crew-engine.mjs';
import { startHttpServer } from '../scripts/lib/http-server.mjs';
import {
  advanceTeam, parseStructuredJson, validateEditorResponsePayload, validatePreflightPayload, validateReviewPayload,
} from '../scripts/lib/team-workflow.mjs';

const execGit = promisify(execFile);

async function initFixture(t, handler) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-delib-test-'));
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
  const srv = await startHttpServer(engine, { port: 0 });
  t.after(async () => {
    await engine.shutdown();
    await srv.close();
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  await engine.addMember({ id: 'editor', driver: 'mock', roles: ['bugfix'], maxConcurrency: 1 });
  await engine.addMember({ id: 'challenger', driver: 'mock', roles: ['review'], priority: 10 });
  await engine.addMember({ id: 'reviewer-2', driver: 'mock', roles: ['review'], priority: 20 });

  if (handler) {
    engine.executeSingleAttempt = async (id, member, prompt, resumed) => {
      const job = engine.getJob(id);
      const out = await handler(job, member, prompt, resumed);
      if (out && typeof out === 'object' && 'exitCode' in out) return out;
      return { exitCode: 0, durationMs: 1, summary: out };
    };
  }

  return { root, repoPath, db, engine, srv };
}

test('structured JSON extraction and schema validation enforce schemaVersion 1', () => {
  const wrapped = 'Sure:\n```json\n{"schemaVersion":1,"decision":"proceed","items":[]}\n```';
  assert.equal(validatePreflightPayload(parseStructuredJson(wrapped)).ok, true);
  assert.equal(validatePreflightPayload(parseStructuredJson('REVIEW: PASS')).ok, false);
  assert.equal(
    validatePreflightPayload({
      schemaVersion: 1,
      decision: 'challenge',
      items: [{ id: 'p1', severity: 'blocker', claim: 'bad', evidence: [{ kind: 'bogus', ref: 'x' }] }],
    }).ok,
    false,
  );
  assert.equal(
    validateEditorResponsePayload({
      schemaVersion: 1,
      responses: [{ findingId: 'rv-1', action: 'counter', rationale: 'already covered', evidence: [{ kind: 'test', ref: 't1' }] }],
    }).ok,
    true,
  );
});

test('a worker discovers an in-scope task and the crew hands it to the editor through review and merge', async (t) => {
  const { root, repoPath, engine, srv } = await initFixture(t);
  await fs.writeFile(path.join(repoPath, 'format.txt'), 'orchid');
  await execGit('git', ['add', 'format.txt'], { cwd: repoPath });
  await execGit('git', ['commit', '-m', 'test: add local formatting guide'], { cwd: repoPath });
  const workerPath = path.join(root, 'worker.cjs');
  await fs.writeFile(workerPath, String.raw`
    const fs = require('node:fs');
    const brief = fs.readFileSync(process.argv[2], 'utf8');
    const color = fs.readFileSync('format.txt', 'utf8');
    let result;
    if (brief.includes('Perform a read-only pre-flight')) {
      result = { schemaVersion: 1, decision: 'augment', items: [
        { id: 'pf-color', severity: 'suggestion', claim: 'Include the format color: ' + color,
          evidence: [{ kind: 'file', ref: 'format.txt' }] }
      ] };
    } else if (brief.includes('Review the editor')) {
      const text = fs.readFileSync('delivery.txt', 'utf8');
      const findings = text.endsWith('\n') ? [] : [
        { id: 'rv-newline', severity: 'blocker', claim: 'Add a final newline.',
          evidence: [{ kind: 'file', ref: 'delivery.txt' }] }
      ];
      if (!text.includes(color)) process.exit(2);
      result = { schemaVersion: 1, decision: findings.length ? 'changes' : 'pass', findings };
    } else if (brief.includes('rv-newline')) {
      fs.appendFileSync('delivery.txt', '\n');
      result = { schemaVersion: 1, responses: [
        { findingId: 'rv-newline', action: 'accept', rationale: 'Added the final newline.' }
      ] };
    } else {
      const match = brief.match(/\[pf-color\] Include the format color: (\w+)/);
      if (!match) throw new Error('The preflight handoff did not reach the editor.');
      fs.writeFileSync('delivery.txt', match[1]);
      result = 'Created delivery.txt';
    }
    console.log(JSON.stringify({ result: JSON.stringify(result) }));
  `);
  for (const id of ['editor', 'challenger', 'reviewer-2']) {
    await engine.updateMember(id, {
      driver: 'generic-cli', binaryOverride: process.execPath, customArgs: [workerPath, '{promptFile}'],
    });
  }
  const post = async (route, body, status = 200) => {
    const response = await fetch(srv.url + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const payload = await response.json();
    assert.equal(response.status, status, payload.error);
    return payload;
  };
  const job = await post('/api/jobs', {
    repoPath,
    memberId: 'editor',
    allowedFiles: ['delivery.txt'],
    verifyCommand: 'node -e "if (!require(\'node:fs\').readFileSync(\'delivery.txt\', \'utf8\').trim()) process.exit(1)"',
    prompt: 'Create delivery.txt using the local formatting guide.',
    team: { mode: 'collaborative', challengerId: 'challenger', reviewerId: 'reviewer-2' },
  }, 201);
  const result = await post('/api/wait', { jobIds: [job.id], timeoutMs: 30_000 });
  assert.equal(result.settled, true);
  const finished = result.jobs[0];
  const errors = engine.getEvents(job.id).filter((event) => event.kind === 'stderr').map((event) => event.text);
  assert.equal(finished.team.stage, 'ready', [finished.errorMessage, ...errors].join('\n'));
  assert.equal(engine.getJob(finished.team.preflightId).memberId, 'challenger');
  assert.equal(engine.getJob(finished.team.reviewId).memberId, 'reviewer-2');
  assert.equal(finished.team.reviewRepairs, 1);
  assert.equal(finished.verifyExitCode, 0);
  const treeResponse = await fetch(srv.url + '/api/jobs/' + job.id + '/mission-tree');
  assert.equal(treeResponse.status, 200);
  const tree = await treeResponse.json();
  const [followUp] = tree.children.flatMap((phase) => phase.children).filter((node) => node.kind === 'follow-up');
  assert.equal(followUp.title, 'Add a final newline.');
  assert.equal(followUp.status, 'verified');
  assert.equal(followUp.memberId, 'editor');
  assert.equal(followUp.reportedBy, 'reviewer-2');
  assert.equal((await post('/api/jobs/' + job.id + '/finalize', { action: 'merge' })).status, 'merged');
  assert.equal(await fs.readFile(path.join(repoPath, 'delivery.txt'), 'utf8'), 'orchid\n');
});

test('review handoff blocks when the editor omits, invents, or repeats a finding ID', async () => {
  const valid = { findingId: 'rv-1', action: 'accept', rationale: 'Fixed' };
  const finding = { id: 'rv-1', claim: 'Add a final newline.' };
  assert.equal(validateReviewPayload({ schemaVersion: 1, decision: 'changes', findings: [finding, finding] }).ok, false);
  const findings = [finding, { id: 'rv-2', claim: 'Retain the heading.' }];
  for (const responses of [[], [valid], [valid, { ...valid, findingId: 'unrelated' }], [valid, valid]]) {
    const root = {
      id: 'root',
      status: 'completed',
      summary: JSON.stringify({ schemaVersion: 1, responses }),
      team: { kind: 'root', stage: 'editor_response', round: 2, reviewFindings: findings },
    };
    const engine = {
      getJob: () => root,
      updateAndEmitJob: (_id, patch) => {
        Object.assign(root, patch);
        return null;
      },
      emitAndStoreEvent: () => {},
      scheduler: { kick: () => {} },
    };
    await advanceTeam(engine, root.id);
    assert.equal(root.team.stage, 'blocked');
    assert.match(root.errorMessage, /each review finding exactly once/i);
  }
});

test('collaborative pre-flight challenge pauses before worktree creation, wakes zcrew_wait, applies decision once, and verifies before review', async (t) => {
  const order = [];
  let editorSawDirective = false;
  const { repoPath, db, engine, srv } = await initFixture(t, async (job, member, prompt) => {
    order.push(`${member.id}:${job.team?.kind}`);
    if (job.team?.kind === 'preflight') {
      return JSON.stringify({
        schemaVersion: 1,
        decision: 'challenge',
        items: [
          {
            id: 'pf-1',
            severity: 'blocker',
            claim: 'Helper already exists; choose reuse vs new file.',
            evidence: [{ kind: 'symbol', ref: 'existingHelper' }],
            failureMode: 'Duplicated logic diverges.',
            options: [{ id: 'reuse', summary: 'Reuse existingHelper' }],
          },
          {
            id: 'pf-2',
            severity: 'suggestion',
            claim: 'Keep edge case comment concise.',
            evidence: [{ kind: 'invariant', ref: 'R_NEV' }],
          },
        ],
      });
    }
    if (job.team?.kind === 'review') {
      // Verify MUST have already passed before reviewer ran
      assert.equal(engine.getJob(job.team.rootId).verifyExitCode, 0);
      return JSON.stringify({ schemaVersion: 1, decision: 'pass', findings: [] });
    }
    // Editor (executeSingleAttempt stub receives rawPrompt; verify real buildTaskBrief output from persisted team state)
    const brief = buildTaskBrief({
      prompt,
      workingDir: job.workingDir,
      allowedFiles: job.allowedFiles,
      teamSuggestions: job.team?.acceptedSuggestions ?? job.team?.suggestions,
      teamDirective: job.team?.directive,
    });
    if (brief.includes('Selected option [reuse]') && brief.includes('[pf-2]')) editorSawDirective = true;
    assert.equal(job.team?.originalPrompt, 'Add feature');
    await fs.writeFile(path.join(job.workingDir, 'out.txt'), 'ok\n', 'utf8');
    return 'Implemented';
  });

  const rootJob = await engine.dispatch({
    repoPath,
    memberId: 'editor',
    role: 'bugfix',
    allowedFiles: ['out.txt'],
    verifyCommand: 'node -e "process.exit(0)"',
    prompt: 'Add feature',
    team: { mode: 'collaborative', challengerId: 'challenger', reviewerId: 'challenger' },
  });

  // waitForJobs wakes immediately on awaiting_decision with zero worktree and zero slot held
  const paused = await engine.waitForJobs({ jobIds: [rootJob.id], timeoutMs: 8000 });
  assert.equal(paused.settled, true);
  assert.equal(paused.jobs[0].team.stage, 'awaiting_decision');
  assert.equal(paused.jobs[0].team.pendingDecision.kind, 'preflight_challenge');
  assert.equal(db.getJob(rootJob.id).worktreePath, null);
  assert.equal(db.countActiveJobsByMember('editor'), 0);
  assert.equal(db.listJobsHoldingWorktreeLeases().length, 0);

  // Resolve via HTTP POST /api/jobs/:id/decide
  const decisionId = paused.jobs[0].team.pendingDecision.id;
  const decRes = await fetch(`${srv.url}/api/jobs/${rootJob.id}/decide`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decisionId, action: 'pick_option', optionId: 'reuse' }),
  });
  assert.equal(decRes.status, 200);

  // Duplicate decision MUST be rejected (applied at most once)
  const dupRes = await fetch(`${srv.url}/api/jobs/${rootJob.id}/decide`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decisionId, action: 'override_challenge' }),
  });
  assert.equal(dupRes.status, 400);

  const done = await engine.waitForJobs({ jobIds: [rootJob.id], timeoutMs: 12_000 });
  assert.equal(done.jobs[0].team.stage, 'ready');
  assert.equal(done.jobs[0].status, 'completed');
  assert.equal(editorSawDirective, true);
  assert.equal(done.jobs[0].proof.deliberation.decisions.length, 1);
  assert.equal(done.jobs[0].proof.review.verifyOrder, 'before_review');
  assert.deepEqual(order, ['challenger:preflight', 'editor:root', 'challenger:review']);
});

test('malformed preflight JSON blocks cleanly instead of silently proceeding', async (t) => {
  const { repoPath, engine } = await initFixture(t, async (job) => {
    if (job.team?.kind === 'preflight') return 'Looks fine to me, proceed!';
    return 'never';
  });

  const rootJob = await engine.dispatch({
    repoPath,
    memberId: 'editor',
    verifyCommand: 'node --version',
    prompt: 'Do thing',
    team: { mode: 'collaborative', challengerId: 'challenger' },
  });
  const waited = await engine.waitForJobs({ jobIds: [rootJob.id], timeoutMs: 8000 });
  assert.equal(waited.jobs[0].team.stage, 'blocked');
  assert.equal(waited.jobs[0].status, 'failed');
  assert.match(waited.jobs[0].team.note, /schemaVersion 1/);
});

test('verifyOrder before_review auto-repairs verify failure before calling reviewer, and reviewer failover excludes editors', async (t) => {
  let editCalls = 0;
  let reviewCalls = 0;
  const { repoPath, engine } = await initFixture(t, async (job, member) => {
    if (job.team?.kind === 'preflight') {
      return JSON.stringify({ schemaVersion: 1, decision: 'proceed', items: [] });
    }
    if (job.team?.kind === 'review') {
      reviewCalls++;
      if (member.id === 'challenger') {
        return { exitCode: 1, stderrTail: 'HTTP 429 rate limit', errorMessage: '429', durationMs: 1 };
      }
      assert.notEqual(member.id, 'editor');
      assert.equal(member.id, 'reviewer-2');
      return JSON.stringify({ schemaVersion: 1, decision: 'pass', findings: [] });
    }
    editCalls++;
    await fs.writeFile(
      path.join(job.workingDir, 'flag.txt'),
      editCalls === 1 ? 'bad' : 'good',
      'utf8',
    );
    return 'edited';
  });

  const rootJob = await engine.dispatch({
    repoPath,
    memberId: 'editor',
    allowedFiles: ['flag.txt'],
    verifyCommand: 'node -e "if (require(\'node:fs\').readFileSync(\'flag.txt\', \'utf8\') !== \'good\') process.exit(1)"',
    prompt: 'Write good flag',
    team: {
      mode: 'collaborative',
      verifyOrder: 'before_review',
      maxVerifyRepairs: 1,
      reviewerFallback: true,
      reviewerId: 'challenger',
      challengerId: 'challenger',
    },
  });

  const waited = await engine.waitForJobs({ jobIds: [rootJob.id], timeoutMs: 15_000 });
  assert.equal(waited.jobs[0].team.stage, 'ready');
  assert.equal(editCalls, 2);
  assert.equal(reviewCalls, 2);
  assert.equal(waited.jobs[0].verifyExitCode, 0);
});

test('editor counter response records dissent, holds worktree lease while freeing worker slot, and human override resolves cleanly', async (t) => {
  const { repoPath, db, engine } = await initFixture(t, async (job, member, prompt) => {
    if (job.team?.kind === 'preflight') {
      return JSON.stringify({ schemaVersion: 1, decision: 'proceed', items: [] });
    }
    if (job.team?.kind === 'review') {
      return JSON.stringify({
        schemaVersion: 1,
        decision: 'changes',
        findings: [
          { id: 'rv-1', severity: 'blocker', claim: 'Unnecessary change suspected.', evidence: [{ kind: 'file', ref: 'x.txt' }] },
        ],
      });
    }
    if (job.team?.stage === 'editor_response') {
      return JSON.stringify({
        schemaVersion: 1,
        responses: [
          {
            findingId: 'rv-1',
            action: 'counter',
            rationale: 'Required by verify command.',
            evidence: [{ kind: 'test', ref: 'verifyCommand' }],
          },
        ],
      });
    }
    await fs.writeFile(path.join(job.workingDir, 'x.txt'), 'ok\n', 'utf8');
    return 'done';
  });

  const rootJob = await engine.dispatch({
    repoPath,
    memberId: 'editor',
    allowedFiles: ['x.txt'],
    verifyCommand: 'node -e "process.exit(0)"',
    prompt: 'Create x.txt',
    team: { mode: 'collaborative', challengerId: 'challenger', reviewerId: 'challenger' },
  });

  const dispute = await engine.waitForJobs({ jobIds: [rootJob.id], timeoutMs: 12_000 });
  assert.equal(dispute.jobs[0].team.stage, 'awaiting_decision');
  assert.equal(dispute.jobs[0].team.pendingDecision.kind, 'review_dispute');
  assert.equal(dispute.jobs[0].team.dissent.length, 1);
  // Post-review awaiting_decision frees worker slot BUT retains worktree lease
  assert.equal(db.countActiveJobsByMember('editor'), 0);
  assert.ok(db.listJobsHoldingWorktreeLeases().some((j) => j.id === rootJob.id));

  const resolved = await engine.decideTeam(rootJob.id, {
    decisionId: dispute.jobs[0].team.pendingDecision.id,
    action: 'override_challenge',
    note: 'Editor evidence verified.',
  });
  assert.equal(resolved.team.stage, 'ready');
  assert.equal(resolved.status, 'completed');
});
