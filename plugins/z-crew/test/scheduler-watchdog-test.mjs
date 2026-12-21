import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine } from '../scripts/lib/crew-engine.mjs';
import { startHttpServer } from '../scripts/lib/http-server.mjs';
import { findPathLeaseConflict, pathsOverlap } from '../scripts/lib/scheduler.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, '..', 'scripts', 'cli.mjs');

async function initRepo(root, name = 'repo') {
  const repo = path.join(root, name);
  await fs.mkdir(repo, { recursive: true });
  const git = (...args) => execFileAsync('git', args, { cwd: repo, windowsHide: true });
  await git('init', '-b', 'main');
  await git('config', 'user.name', 'Crew Test');
  await git('config', 'user.email', 'test@zcrew.local');
  await git('config', 'core.autocrlf', 'false');
  await fs.writeFile(path.join(repo, 'README.md'), '# test\n', 'utf8');
  await git('add', 'README.md');
  await git('commit', '-m', 'chore: init');
  return repo;
}

async function createEnv(t, name) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), `zcrew-sched-${name}-`));
  const repo = await initRepo(root);
  const db = new CrewDb(path.join(root, 'data'), { seedDefaults: false });
  const engine = new CrewEngine(db);
  t.after(async () => {
    await engine.shutdown();
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  return { root, repo, db, engine };
}

test('durable queue defers worktree creation until claimed and respects priority, FIFO, and anti-starvation', async (t) => {
  const { repo, engine } = await createEnv(t, 'queue');
  await engine.addMember({ id: 'solo', driver: 'mock', roles: ['dev'], maxConcurrency: 1 });

  const order = [];
  const gates = new Map();
  engine.executeSingleAttempt = async (id) => {
    order.push(id);
    if (gates.has(id)) await gates.get(id).promise;
    return { exitCode: 0, durationMs: 5, summary: `done ${id}` };
  };

  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const j1 = await engine.dispatch({ memberId: 'solo', repoPath: repo, allowedFiles: ['a.txt'], prompt: 'first', queuePriority: 50 });
  gates.set(j1.id, { promise: firstGate });
  await delay(120);

  const j2 = await engine.dispatch({ memberId: 'solo', repoPath: repo, allowedFiles: ['b.txt'], prompt: 'low-fifo-1', queuePriority: 50 });
  const j3 = await engine.dispatch({ memberId: 'solo', repoPath: repo, allowedFiles: ['c.txt'], prompt: 'high-1', queuePriority: 10 });
  const j4 = await engine.dispatch({ memberId: 'solo', repoPath: repo, allowedFiles: ['d.txt'], prompt: 'high-2', queuePriority: 10 });
  const j5 = await engine.dispatch({ memberId: 'solo', repoPath: repo, allowedFiles: ['e.txt'], prompt: 'high-3', queuePriority: 10 });
  const j6 = await engine.dispatch({ memberId: 'solo', repoPath: repo, allowedFiles: ['f.txt'], prompt: 'high-4', queuePriority: 10 });

  // Queued jobs hold no worktree and show a blockedReason
  const j2Queued = engine.getJob(j2.id);
  assert.equal(j2Queued.status, 'queued');
  assert.equal(j2Queued.worktreePath, null);
  assert.match(j2Queued.blockedReason || '', /busy/);

  // Cancel j6 while queued — must never create a worktree
  const cancelled = await engine.cancel(j6.id);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.worktreePath, null);

  releaseFirst();
  await engine.waitForJobs({ jobIds: [j1.id, j2.id, j3.id, j4.id, j5.id], mode: 'all', timeoutMs: 15_000 });
  assert.deepEqual(order.slice(0, 2), [j1.id, j3.id]);
  assert.equal(order.length, 5);
  assert.ok(!order.includes(j6.id));
});

test('path-lease serialization blocks overlapping writes, treats empty scope as wildcard, and allows disjoint & read_only', () => {
  assert.equal(pathsOverlap(['src/'], ['src/a.js']), true);
  assert.equal(pathsOverlap(['src/'], ['src-old/a.js']), false);
  assert.equal(pathsOverlap([], ['src/a.js']), true);
  if (process.platform === 'win32') {
    assert.equal(pathsOverlap(['SRC/App.ts'], ['src/app.ts']), true);
  }

  const active = [
    { id: 'job-a', repoPath: '/tmp/repo', permissionMode: 'auto_edit', allowedFiles: ['src/'], dispatchOpts: {} },
  ];
  assert.equal(
    findPathLeaseConflict(
      { id: 'job-b', repoPath: '/tmp/repo', permissionMode: 'auto_edit', allowedFiles: ['src/mod.js'], dispatchOpts: {} },
      active,
    ),
    'job-a',
  );
  assert.equal(
    findPathLeaseConflict(
      { id: 'job-c', repoPath: '/tmp/repo', permissionMode: 'auto_edit', allowedFiles: ['src-old/mod.js'], dispatchOpts: {} },
      active,
    ),
    null,
  );
  assert.equal(
    findPathLeaseConflict(
      { id: 'job-d', repoPath: '/tmp/repo', permissionMode: 'read_only', allowedFiles: ['src/mod.js'], dispatchOpts: {} },
      active,
    ),
    null,
  );
  assert.equal(
    findPathLeaseConflict(
      { id: 'job-e', repoPath: '/tmp/repo', permissionMode: 'auto_edit', allowedFiles: [], dispatchOpts: {} },
      active,
    ),
    'job-a',
  );
});

test('cooldown wakeup runs queued job automatically once cooldown expires', async (t) => {
  const { repo, engine } = await createEnv(t, 'cooldown');
  await engine.addMember({ id: 'cool', driver: 'mock', roles: ['dev'], maxConcurrency: 1 });
  await engine.applyMemberCooldown('cool', 0.35, 'temp rate limit');

  const job = await engine.dispatch({
    memberId: 'cool',
    repoPath: repo,
    isolation: 'direct',
    prompt: 'After cooldown',
  });
  assert.equal(job.status, 'queued');
  assert.match(job.blockedReason || '', /cooldown/);

  const waited = await engine.waitForJobs({ jobIds: [job.id], timeoutMs: 8000 });
  assert.equal(waited.settled, true);
  assert.equal(waited.jobs[0].status, 'completed');
});

test('runtime env injection populates worker and verifyCommand env vars', async (t) => {
  const { root, repo, engine } = await createEnv(t, 'env');
  const script = path.join(root, 'env-worker.mjs');
  const outFile = path.join(root, 'worker-env.json');
  await fs.writeFile(
    script,
    `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(outFile)}, JSON.stringify({
      jobId: process.env.ZCREW_JOB_ID,
      memberId: process.env.ZCREW_MEMBER_ID,
      waveId: process.env.ZCREW_WAVE_ID,
      slot: process.env.ZCREW_WORKTREE_SLOT,
      portBase: process.env.ZCREW_PORT_BASE,
    })); console.log(JSON.stringify({ type: 'message', text: 'ok' }));\n`,
    'utf8',
  );
  await engine.addMember({
    id: 'env-bot',
    driver: 'generic-cli',
    binaryOverride: process.execPath,
    customArgs: [script],
    roles: ['dev'],
  });
  const verifyOut = path.join(root, 'verify-env.json');
  const verifyScript = path.join(root, 'verify-env.mjs');
  await fs.writeFile(
    verifyScript,
    `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(verifyOut)}, JSON.stringify({ slot: process.env.ZCREW_WORKTREE_SLOT, portBase: process.env.ZCREW_PORT_BASE }));\n`,
    'utf8',
  );
  const verifyCmd = `node "${verifyScript}"`;

  const job = await engine.dispatch({
    memberId: 'env-bot',
    repoPath: repo,
    isolation: 'direct',
    waveId: 'wave-env-1',
    verifyCommand: verifyCmd,
    prompt: 'check env',
  });
  const waited = await engine.waitForJobs({ jobIds: [job.id], timeoutMs: 10_000 });
  assert.equal(waited.jobs[0].status, 'completed');

  const wEnv = JSON.parse(await fs.readFile(outFile, 'utf8'));
  const vEnv = JSON.parse(await fs.readFile(verifyOut, 'utf8'));
  assert.equal(wEnv.jobId, job.id);
  assert.equal(wEnv.memberId, 'env-bot');
  assert.equal(wEnv.waveId, 'wave-env-1');
  assert.ok(Number(wEnv.slot) >= 1);
  assert.equal(Number(wEnv.portBase), 10000 + Number(wEnv.slot) * 100);
  assert.equal(vEnv.slot, wEnv.slot);
  assert.equal(vEnv.portBase, wEnv.portBase);
});

test('tier-0 watchdog detects stalled worker and supports failoverOnIdle policy', async (t) => {
  const { root, repo, engine } = await createEnv(t, 'watchdog');
  const silentScript = path.join(root, 'silent.mjs');
  await fs.writeFile(silentScript, 'setTimeout(() => {}, 10000);\n', 'utf8');
  await engine.addMember({
    id: 'staller',
    driver: 'generic-cli',
    binaryOverride: process.execPath,
    customArgs: [silentScript],
    roles: ['fix'],
    priority: 10,
    fallbackTo: 'rescuer',
  });
  await engine.addMember({ id: 'rescuer', driver: 'mock', roles: ['fix'], priority: 20 });

  // Without failoverOnIdle: fails with worker_stalled
  const jNoFb = await engine.dispatch({
    memberId: 'staller',
    repoPath: repo,
    isolation: 'direct',
    allowFallback: true,
    failoverOnIdle: false,
    idleTimeoutMs: 250,
    prompt: 'hang without failover',
  });
  const resNoFb = await engine.waitForJobs({ jobIds: [jNoFb.id], timeoutMs: 8000 });
  assert.equal(resNoFb.jobs[0].status, 'failed');
  assert.equal(resNoFb.jobs[0].errorKind, 'worker_stalled');
  assert.ok(engine.getEvents(jNoFb.id, 0, 50).some((e) => e.data?.event === 'worker_stalled'));

  // With failoverOnIdle: fails over to rescuer and completes
  await engine.updateMember('staller', { clearCooldown: true });
  const jFb = await engine.dispatch({
    memberId: 'staller',
    repoPath: repo,
    isolation: 'direct',
    allowFallback: true,
    failoverOnIdle: true,
    idleTimeoutMs: 250,
    prompt: 'hang with failover',
  });
  const resFb = await engine.waitForJobs({ jobIds: [jFb.id], timeoutMs: 8000 });
  assert.equal(resFb.jobs[0].status, 'completed');
  assert.equal(resFb.jobs[0].memberId, 'rescuer');
});

test('startup crash recovery reclaims orphaned non-team jobs and frees slots', async (t) => {
  const { repo, db, engine } = await createEnv(t, 'recovery');
  await engine.addMember({ id: 'worker', driver: 'mock', roles: ['dev'], maxConcurrency: 1 });
  const now = new Date().toISOString();
  db.createJob({
    id: 'orphan-job-1',
    title: 'Stale running job',
    memberId: 'worker',
    driver: 'mock',
    requestedRole: 'dev',
    allowFallback: true,
    attempts: [],
    errorKind: null,
    repoPath: repo,
    workingDir: repo,
    worktreePath: null,
    branchName: null,
    baseBranch: 'main',
    baseCommit: null,
    isolation: 'direct',
    permissionMode: 'auto_edit',
    model: null,
    prompt: 'crashed mid-run',
    allowedFilesJson: null,
    waveId: null,
    parentTitle: null,
    team: null,
    verifyCommand: null,
    status: 'running',
    sessionId: null,
    summary: null,
    errorMessage: null,
    exitCode: null,
    verifyExitCode: null,
    verifyOutput: null,
    verifiedTree: null,
    finalizeStrategy: null,
    mergedCommit: null,
    usage: null,
    queuePriority: 50,
    queueSeq: 1,
    notBefore: null,
    ownerPid: 999999,
    lastActivityAt: now,
    blockedReason: null,
    dispatchOpts: null,
    changedFilesCount: 0,
    createdAt: now,
    startedAt: now,
    finishedAt: null,
    updatedAt: now,
  });

  const recovered = engine.recoverOrphanedJobs();
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].status, 'failed');
  assert.equal(recovered[0].errorKind, 'host_interrupted');
  assert.equal(db.countActiveJobsByMember('worker'), 0);

  const fresh = await engine.dispatch({ memberId: 'worker', repoPath: repo, isolation: 'direct', prompt: 'run after recovery' });
  const waited = await engine.waitForJobs({ jobIds: [fresh.id], timeoutMs: 8000 });
  assert.equal(waited.jobs[0].status, 'completed');
});

test('POST /api/wait supports any/all/timeout and cli.mjs proxies through running daemon', async (t) => {
  const { repo, db, engine } = await createEnv(t, 'wait-cli');
  const srv = await startHttpServer(engine, { port: 0 });
  t.after(() => srv.close());
  await engine.addMember({ id: 'fast', driver: 'mock', roles: ['dev'], maxConcurrency: 2 });

  const j1 = await engine.dispatch({ memberId: 'fast', repoPath: repo, isolation: 'direct', waveId: 'w-cli', prompt: 'fast task' });
  const res = await fetch(`${srv.url}/api/wait`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ waveId: 'w-cli', mode: 'any', timeoutSec: 10 }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.settled, true);
  assert.equal(body.jobs[0].id, j1.id);

  // CLI status & dispatch --wait proxy through daemon without touching SQLite directly
  const { stdout: statusOut } = await execFileAsync(process.execPath, [cliPath, 'status', j1.id, '--port', String(srv.port)], {
    env: { ...process.env, ZCREW_DATA_DIR: path.join(path.dirname(db.dataDir), 'unused-data-dir') },
    windowsHide: true,
  });
  const parsedStatus = JSON.parse(statusOut);
  assert.equal(parsedStatus.job.id, j1.id);

  const { stdout: dispOut } = await execFileAsync(
    process.execPath,
    [cliPath, 'dispatch', '--member', 'fast', '--repo', repo, '--isolation', 'direct', '--prompt', 'cli proxy job', '--wait', '--port', String(srv.port)],
    {
      env: { ...process.env, ZCREW_DATA_DIR: path.join(path.dirname(db.dataDir), 'unused-data-dir') },
      windowsHide: true,
    },
  );
  const parsedDisp = JSON.parse(dispOut);
  assert.equal(parsedDisp.status, 'completed');
  assert.equal(parsedDisp.memberId, 'fast');
});
