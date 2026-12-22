import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine, buildTaskBrief } from '../scripts/lib/crew-engine.mjs';
import { loadRepoConfig } from '../scripts/lib/repo-config.mjs';
import { startHttpServer } from '../scripts/lib/http-server.mjs';
import { buildEnrichedContext, validateGatesList } from '../scripts/lib/runtime-bridge.mjs';

const execGit = promisify(execFile);

async function initFixture(t, handler) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-bridge-test-'));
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
  await engine.addMember({ id: 'editor', driver: 'mock', roles: ['bugfix'], maxConcurrency: 1 });
  await engine.addMember({ id: 'reviewer', driver: 'mock', roles: ['review'], defaultPermission: 'read_only' });

  engine.executeSingleAttempt = async (id, member, prompt, resumed) => {
    const job = engine.getJob(id);
    const out = await handler(job, member, prompt, resumed);
    if (out && typeof out === 'object' && 'exitCode' in out) return out;
    return { exitCode: 0, durationMs: 1, summary: out };
  };

  t.after(async () => {
    await engine.shutdown();
    await srv.close();
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  return { root, repoPath, db, engine, srv };
}

test('repo-config rejects unknown gate names (no arbitrary shell DSL)', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-gates-cfg-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, '.zcrew.json'), JSON.stringify({ gates: ['z-gate', 'rm -rf /'] }), 'utf8');
  assert.throws(() => loadRepoConfig(root), /Allowed gates: z-gate, z-craft, z-probe/);
  assert.deepEqual(validateGatesList(['z-gate', 'z-craft', 'z-probe', 'z-gate']), ['z-gate', 'z-craft', 'z-probe']);
});

test('z-probe pre-review gate is strictly advisory, creates no SQLite files, caps at 3 anchors, and injects hints into reviewer prompt', async (t) => {
  let reviewCalls = 0;
  let capturedReviewPrompt = '';
  const { repoPath, engine } = await initFixture(t, async (job, member, prompt) => {
    if (member.id === 'reviewer') {
      reviewCalls++;
      capturedReviewPrompt = prompt;
      return 'REVIEW: PASS';
    }
    await fs.writeFile(
      path.join(job.workingDir, 'risky.js'),
      [
        'export async function handle(req, db, userId) {',
        '  const sql = "SELECT * FROM users WHERE id = " + userId;',
        '  try {',
        '    return await Promise.race([db.query(sql), eval(req.body)]);',
        '  } catch (err) {',
        '  }',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );
    return 'Wrote risky.js';
  });

  const job = await engine.dispatch({
    memberId: 'editor',
    repoPath,
    allowedFiles: ['risky.js'],
    verifyCommand: 'node -e "process.exit(0)"',
    prompt: 'Write risky.js',
    team: { mode: 'fast', reviewerId: 'reviewer', gates: ['z-probe'] },
  });
  const waited = await engine.waitForJobs({ jobIds: [job.id], timeoutMs: 15_000 });
  const done = waited.jobs[0];
  assert.equal(reviewCalls, 1, 'reviewer MUST still run because z-probe is advisory-only');
  assert.equal(done.team.stage, 'ready');
  assert.equal(done.proof.gates.passed, true);
  const probeGate = done.proof.gates.results.find((g) => g.gate === 'z-probe');
  assert.ok(probeGate, 'z-probe gate result missing');
  assert.equal(probeGate.status, 'advisory');
  assert.equal(probeGate.advisory, true);
  assert.ok(probeGate.anchors.length >= 1 && probeGate.anchors.length <= 3, `expected 1..3 anchors, got ${probeGate.anchors.length}`);
  assert.match(capturedReviewPrompt, /Advisory risk anchors to verify/);
  assert.match(capturedReviewPrompt, /NOT confirmed bugs/);
  assert.ok(capturedReviewPrompt.includes(probeGate.anchors[0].sourceRef));

  const wtDir = engine.getJob(job.id).workingDir;
  await assert.rejects(() => fs.access(path.join(wtDir, '.z-probe')));
  await assert.rejects(() => fs.access(path.join(repoPath, '.z-probe')));
});

test('z-gate pre-review gate blocks bad diff before calling reviewer LLM and records proof.gates', async (t) => {
  let reviewCalls = 0;
  const { repoPath, engine } = await initFixture(t, async (job, member) => {
    if (member.id === 'reviewer') {
      reviewCalls++;
      return 'REVIEW: PASS';
    }
    await fs.writeFile(
      path.join(job.workingDir, 'query.js'),
      'const sql = "SELECT * FROM orders WHERE id = " + userId;\n',
      'utf8',
    );
    return 'Wrote query';
  });

  const job = await engine.dispatch({
    memberId: 'editor',
    repoPath,
    allowedFiles: ['query.js'],
    verifyCommand: 'node -e "process.exit(0)"',
    prompt: 'Write query.js',
    team: { mode: 'fast', reviewerId: 'reviewer', gates: ['z-gate'], maxVerifyRepairs: 0 },
  });
  const waited = await engine.waitForJobs({ jobIds: [job.id], timeoutMs: 10_000 });
  assert.equal(waited.jobs[0].team.stage, 'blocked');
  assert.equal(reviewCalls, 0, 'reviewer must NOT be invoked when z-gate fails');
  assert.equal(waited.jobs[0].proof.gates.passed, false);
  assert.equal(waited.jobs[0].proof.gates.results[0].gate, 'z-gate');
  assert.equal(waited.jobs[0].proof.gates.results[0].status, 'fail');
});

test('z-craft pre-review gate skips non-UI diffs, catches sloppy untracked UI files, passes clean UI edits, and blocks stale gate proof', async (t) => {
  const { repoPath, engine } = await initFixture(t, async (job, member) => {
    if (member.id === 'reviewer') return 'REVIEW: PASS';
    if (job.prompt.includes('sloppy')) {
      await fs.writeFile(path.join(job.workingDir, 'bad.css'), '.x { background: linear-gradient(red, blue); }\n', 'utf8');
    } else if (job.prompt.includes('clean')) {
      await fs.writeFile(path.join(job.workingDir, 'good.css'), '.x { border: 1px solid var(--border-default); }\n', 'utf8');
    } else {
      await fs.writeFile(path.join(job.workingDir, 'logic.js'), 'export const ok = 1;\n', 'utf8');
    }
    return 'Done';
  });

  // 1. Non-UI edit -> z-craft skipped, mission reaches ready
  const nonUi = await engine.dispatch({
    memberId: 'editor',
    repoPath,
    allowedFiles: ['logic.js'],
    verifyCommand: 'node -e "process.exit(0)"',
    prompt: 'Add logic.js',
    team: { mode: 'fast', reviewerId: 'reviewer', gates: ['z-craft'] },
  });
  const w1 = await engine.waitForJobs({ jobIds: [nonUi.id], timeoutMs: 10_000 });
  assert.equal(w1.jobs[0].team.stage, 'ready');
  assert.equal(w1.jobs[0].proof.gates.results[0].status, 'skipped');

  // 2. Sloppy untracked CSS -> z-craft blocks before review
  const badUi = await engine.dispatch({
    memberId: 'editor',
    repoPath,
    allowedFiles: ['bad.css'],
    verifyCommand: 'node -e "process.exit(0)"',
    prompt: 'Add sloppy CSS',
    team: { mode: 'fast', reviewerId: 'reviewer', gates: ['z-craft'], maxVerifyRepairs: 0 },
  });
  const w2 = await engine.waitForJobs({ jobIds: [badUi.id], timeoutMs: 10_000 });
  assert.equal(w2.jobs[0].team.stage, 'blocked');
  assert.equal(w2.jobs[0].proof.gates.results[0].gate, 'z-craft');
  assert.equal(w2.jobs[0].proof.gates.results[0].status, 'fail');

  // 3. Clean CSS -> passes gate + review + verify; tampering worktree blocks finalize as stale
  const goodUi = await engine.dispatch({
    memberId: 'editor',
    repoPath,
    allowedFiles: ['good.css'],
    verifyCommand: 'node -e "process.exit(0)"',
    prompt: 'Add clean CSS',
    team: { mode: 'fast', reviewerId: 'reviewer', gates: ['z-craft'] },
  });
  const w3 = await engine.waitForJobs({ jobIds: [goodUi.id], timeoutMs: 10_000 });
  assert.equal(w3.jobs[0].team.stage, 'ready');
  assert.equal(w3.jobs[0].proof.gates.results[0].status, 'pass');

  const wt = engine.getJob(goodUi.id).workingDir;
  await fs.writeFile(path.join(wt, 'good.css'), '.tampered { background: linear-gradient(red, blue); }\n', 'utf8');
  await assert.rejects(() => engine.finalize(goodUi.id, { action: 'merge' }), /changed after review|stale|gate/i);
});

test('enrichBrief reuses z-runtime orchestrateTask with hard cap and injects on initial turn only', async (t) => {
  const { repoPath, engine } = await initFixture(t, async () => 'done');
  const enriched = await buildEnrichedContext({
    repoPath,
    prompt: 'Fix SQL injection bug in order query',
    allowedFiles: ['query.js'],
    maxChars: 600,
  });
  assert.ok(enriched === null || enriched.length <= 600, 'enriched brief must respect maxChars cap');

  const initial = buildTaskBrief({
    prompt: 'Fix bug',
    workingDir: repoPath,
    isResume: false,
    enrichedBrief: '# Brief\n- R_DB: parameterized queries',
  });
  assert.ok(initial.includes('Repository intelligence brief (auto-enriched, capped):'));
  assert.ok(initial.includes('R_DB: parameterized queries'));

  const resumed = buildTaskBrief({
    prompt: 'Retry',
    workingDir: repoPath,
    isResume: true,
    enrichedBrief: '# Brief\n- R_DB: parameterized queries',
  });
  assert.ok(!resumed.includes('Repository intelligence brief'), 'resume turns must omit enrichedBrief');

  const dispatched = await engine.dispatch({
    memberId: 'editor',
    repoPath,
    isolation: 'direct',
    enrichBrief: true,
    prompt: 'Inspect repo',
  });
  assert.equal(engine.getJob(dispatched.id).dispatchOpts?.enrichBrief, true);
  await engine.waitForJobs({ jobIds: [dispatched.id], timeoutMs: 10_000 });
});
