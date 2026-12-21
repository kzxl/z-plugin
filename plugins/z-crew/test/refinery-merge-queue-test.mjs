import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine } from '../scripts/lib/crew-engine.mjs';
import { startHttpServer } from '../scripts/lib/http-server.mjs';
import { runArtifactGc } from '../scripts/lib/gc.mjs';
import { canonicalRepoPath } from '../scripts/lib/repo-config.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mcpServerPath = path.resolve(__dirname, '..', 'scripts', 'mcp-server.mjs');
const cliPath = path.resolve(__dirname, '..', 'scripts', 'cli.mjs');

async function initFixture(t) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'zcrew-refinery-test-'));
  const repoPath = path.join(root, 'repo');
  const dataDir = path.join(root, 'data');
  await fsp.mkdir(repoPath, { recursive: true });
  const git = (...args) => execFileAsync('git', args, { cwd: repoPath, windowsHide: true });
  await git('init', '-b', 'main');
  await git('config', 'user.name', 'Crew Test');
  await git('config', 'user.email', 'test@zcrew.local');
  await git('config', 'core.autocrlf', 'false');
  await fsp.writeFile(path.join(repoPath, 'shared.txt'), 'line1\n', 'utf8');
  await git('add', 'shared.txt');
  await git('commit', '-m', 'chore: init');

  const db = new CrewDb(dataDir, { seedDefaults: false });
  const engine = new CrewEngine(db);
  const srv = await startHttpServer(engine, { port: 0 });
  await engine.addMember({ id: 'worker', driver: 'mock', roles: ['bugfix'], maxConcurrency: 3 });

  t.after(async () => {
    await engine.shutdown();
    await srv.close();
    db.close();
    await fsp.rm(root, { recursive: true, force: true });
  });

  return { root, repoPath, dataDir, db, engine, srv, git };
}

test('refinery serial wave merge runs fast-path #1 then auto-rebases and re-verifies #2 against landed main', async (t) => {
  const { repoPath, engine } = await initFixture(t);
  const sentinelPath = path.join(path.dirname(repoPath), 'after-dispatch.flag').replaceAll('\\', '/');

  const j1 = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    waveId: 'wave-refinery-1',
    allowedFiles: ['a.txt'],
    verifyCommand: `node -e "process.exit(0)"`,
    prompt: 'Create a.txt [MOCK_WRITE:a.txt=from-job-1]',
  });
  const j2 = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    waveId: 'wave-refinery-1',
    allowedFiles: ['c.txt'],
    verifyCommand: `node -e "const fs = require('node:fs'); if (fs.existsSync('${sentinelPath}') && !fs.existsSync('a.txt')) process.exit(2);"`,
    prompt: 'Create c.txt [MOCK_WRITE:c.txt=from-job-2]',
  });

  const w = await engine.waitForJobs({ jobIds: [j1.id, j2.id], timeoutMs: 12_000 });
  assert.equal(w.settled, true);
  assert.equal(engine.getJob(j1.id).status, 'completed');
  assert.equal(engine.getJob(j2.id).status, 'completed');
  assert.equal(engine.getJob(j2.id).verifyExitCode, 0);

  // Flip sentinel so Refinery re-verification strictly requires a.txt from j1 on main.
  await fsp.writeFile(sentinelPath, '1', 'utf8');

  const enq1 = engine.enqueueMerge({ jobId: j1.id, strategy: 'merge' });
  const enq2 = engine.enqueueMerge({ jobId: j2.id, strategy: 'squash' });
  const drained = await engine.waitForMergeQueue({ itemIds: [enq1.item.id, enq2.item.id], timeoutMs: 15_000 });
  assert.equal(drained.settled, true);
  assert.equal(drained.items[0].status, 'merged');
  assert.equal(drained.items[0].rebased, false);
  assert.equal(drained.items[1].status, 'merged');
  assert.equal(drained.items[1].rebased, true);
  assert.equal(drained.items[1].verifyExitCode, 0);
  assert.equal(drained.items[1].strategy, 'squash');
  assert.equal(fs.existsSync(path.join(repoPath, 'a.txt')), true);
  assert.equal(fs.existsSync(path.join(repoPath, 'c.txt')), true);
  assert.equal(engine.getJob(j1.id).status, 'merged');
  assert.equal(engine.getJob(j2.id).status, 'merged');
  assert.equal(engine.getJob(j2.id).finalizeStrategy, 'squash');
});

test('refinery catches semantic regression on post-rebase re-verify, preserves worktree, and drains next item', async (t) => {
  const { repoPath, engine } = await initFixture(t);
  const j1 = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    allowedFiles: ['conflict-api.txt'],
    prompt: 'Write marker [MOCK_WRITE:conflict-api.txt=v2]',
  });
  const j2 = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    allowedFiles: ['consumer.txt'],
    // Fails once conflict-api.txt == v2 lands on main.
    verifyCommand: `node -e "const fs = require('node:fs'); if (fs.existsSync('conflict-api.txt') && fs.readFileSync('conflict-api.txt', 'utf8').includes('v2')) process.exit(5);"`,
    prompt: 'Write consumer [MOCK_WRITE:consumer.txt=ok]',
  });
  const j3 = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    allowedFiles: ['independent.txt'],
    verifyCommand: `node -e "process.exit(0)"`,
    prompt: 'Write independent [MOCK_WRITE:independent.txt=safe]',
  });
  await engine.waitForJobs({ jobIds: [j1.id, j2.id, j3.id], timeoutMs: 12_000 });
  assert.equal(engine.getJob(j2.id).status, 'completed');

  const q1 = engine.enqueueMerge({ jobId: j1.id });
  const q2 = engine.enqueueMerge({ jobId: j2.id });
  const q3 = engine.enqueueMerge({ jobId: j3.id });
  const drained = await engine.waitForMergeQueue({ itemIds: [q1.item.id, q2.item.id, q3.item.id], timeoutMs: 15_000 });
  assert.equal(drained.settled, true);
  assert.equal(drained.items[0].status, 'merged');
  assert.equal(drained.items[1].status, 'failed');
  assert.equal(drained.items[1].errorKind, 'verification_failed');
  assert.equal(drained.items[1].verifyExitCode, 5);
  assert.equal(drained.items[2].status, 'merged');

  const j2After = engine.getJob(j2.id);
  assert.equal(j2After.status, 'failed');
  assert.equal(j2After.verifiedTree, null);
  assert.equal(fs.existsSync(j2After.worktreePath), true);
  assert.equal(fs.existsSync(path.join(repoPath, 'consumer.txt')), false);
  assert.equal(fs.existsSync(path.join(repoPath, 'independent.txt')), true);
});

test('refinery aborts real git conflict cleanly without head-of-line blocking', async (t) => {
  const { repoPath, engine } = await initFixture(t);
  const j1 = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    allowedFiles: ['shared.txt'],
    prompt: 'Edit shared [MOCK_WRITE:shared.txt=version-one]',
  });
  const j2 = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    allowedFiles: ['shared.txt'],
    prompt: 'Edit shared conflicting [MOCK_WRITE:shared.txt=version-two]',
  });
  const j3 = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    allowedFiles: ['tail.txt'],
    prompt: 'Write tail [MOCK_WRITE:tail.txt=ok]',
  });
  await engine.waitForJobs({ jobIds: [j1.id, j2.id, j3.id], timeoutMs: 12_000 });

  const q1 = engine.enqueueMerge({ jobId: j1.id });
  const q2 = engine.enqueueMerge({ jobId: j2.id });
  const q3 = engine.enqueueMerge({ jobId: j3.id });
  const drained = await engine.waitForMergeQueue({ itemIds: [q1.item.id, q2.item.id, q3.item.id], timeoutMs: 15_000 });
  assert.equal(drained.items[0].status, 'merged');
  assert.equal(drained.items[1].status, 'conflict');
  assert.deepEqual(drained.items[1].conflictFiles, ['shared.txt']);
  assert.equal(drained.items[2].status, 'merged');

  const j2Wt = engine.getJob(j2.id).worktreePath;
  assert.equal(fs.existsSync(j2Wt), true);
  assert.equal(fs.readFileSync(path.join(j2Wt, 'shared.txt'), 'utf8'), 'version-two\n');
  assert.equal(fs.existsSync(path.join(repoPath, 'tail.txt')), true);
});

test('refinery enforces guards for unready team, finalize/resume, GC protection, cancel, and retry', async (t) => {
  const { repoPath, db, engine } = await initFixture(t);
  await engine.addMember({ id: 'reviewer', driver: 'mock', roles: ['review'], defaultPermission: 'read_only' });

  // Hold worktree lock via unready team job
  const teamJob = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    allowedFiles: ['team.txt'],
    verifyCommand: `node -e "process.exit(0)"`,
    prompt: 'Team task [MOCK_WRITE:team.txt=ok]',
    team: { mode: 'fast', reviewerId: 'reviewer' },
  });
  assert.throws(() => engine.enqueueMerge({ jobId: teamJob.id }), /not have an isolated Git worktree|active job|until stage/i);

  const j = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    allowedFiles: ['guard.txt'],
    prompt: 'Create guard [MOCK_WRITE:guard.txt=ok]',
  });
  await engine.waitForJobs({ jobIds: [j.id], timeoutMs: 10_000 });

  // Insert a synthetic queued item directly to test active guards deterministically before drain runs
  const now = new Date().toISOString();
  const mq = db.createMergeQueueItem({
    id: 'mq-guard-1',
    jobId: j.id,
    repoPath: canonicalRepoPath(repoPath),
    targetBranch: 'main',
    strategy: 'merge',
    priority: 50,
    queueSeq: db.nextMergeQueueSeq(),
    status: 'queued',
    createdAt: now,
    updatedAt: now,
  });

  assert.throws(() => engine.enqueueMerge({ jobId: j.id }), /already has an active merge queue item/i);
  await assert.rejects(() => engine.finalize(j.id, { action: 'merge' }), /active merge queue item/i);
  await assert.rejects(() => engine.resume(j.id, { feedback: 'more edits' }), /active merge queue item/i);

  const gcPreview = await runArtifactGc(db, { dryRun: true, maxAgeDays: 0 });
  assert.equal(gcPreview.removedWorktrees.includes(j.id), false);

  const cancelled = engine.cancelMergeQueueItem(mq.id);
  assert.equal(cancelled.status, 'cancelled');

  const retried = engine.retryMergeQueueItem(mq.id);
  assert.equal(retried.status, 'queued');
  const settled = await engine.waitForMergeQueue({ itemIds: [mq.id], timeoutMs: 10_000 });
  assert.equal(settled.items[0].status, 'merged');
});

test('refinery startup crash recovery fails dead interrupted items and drains queued tail', async (t) => {
  const { repoPath, db, engine } = await initFixture(t);
  const j1 = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    allowedFiles: ['crash1.txt'],
    prompt: 'Write crash1 [MOCK_WRITE:crash1.txt=1]',
  });
  const j2 = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    allowedFiles: ['crash2.txt'],
    prompt: 'Write crash2 [MOCK_WRITE:crash2.txt=2]',
  });
  await engine.waitForJobs({ jobIds: [j1.id, j2.id], timeoutMs: 10_000 });

  const now = new Date().toISOString();
  db.createMergeQueueItem({
    id: 'mq-dead-1',
    jobId: j1.id,
    repoPath: canonicalRepoPath(repoPath),
    targetBranch: 'main',
    strategy: 'merge',
    priority: 10,
    queueSeq: db.nextMergeQueueSeq(),
    status: 'rebasing',
    ownerPid: 999999,
    createdAt: now,
    startedAt: now,
    updatedAt: now,
  });
  db.createMergeQueueItem({
    id: 'mq-queued-2',
    jobId: j2.id,
    repoPath: canonicalRepoPath(repoPath),
    targetBranch: 'main',
    strategy: 'merge',
    priority: 20,
    queueSeq: db.nextMergeQueueSeq(),
    status: 'queued',
    createdAt: now,
    updatedAt: now,
  });

  const recovered = await engine.refinery.recoverInterrupted();
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].id, 'mq-dead-1');
  assert.equal(recovered[0].status, 'failed');
  assert.equal(recovered[0].errorKind, 'host_interrupted');

  const drained = await engine.waitForMergeQueue({ itemIds: ['mq-queued-2'], timeoutMs: 10_000 });
  assert.equal(drained.items[0].status, 'merged');
  assert.equal(fs.existsSync(path.join(repoPath, 'crash2.txt')), true);
});

test('refinery REST, MCP zcrew_merge_queue, and CLI daemon proxy integrate end-to-end', async (t) => {
  const { repoPath, dataDir, engine, srv } = await initFixture(t);
  const j = await engine.dispatch({
    memberId: 'worker',
    repoPath,
    allowedFiles: ['api.txt'],
    prompt: 'Write api [MOCK_WRITE:api.txt=ok]',
  });
  await engine.waitForJobs({ jobIds: [j.id], timeoutMs: 10_000 });

  // MCP stdio client attached to srv.port
  const child = spawn(process.execPath, [mcpServerPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ZCREW_PORT: String(srv.port), ZCREW_DATA_DIR: dataDir },
  });
  t.after(() => child.kill());

  const pending = new Map();
  let buf = '';
  let nextId = 1;
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`MCP timeout: ${method}`)), 8000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  const enqCall = await rpc('tools/call', {
    name: 'zcrew_merge_queue',
    arguments: { action: 'enqueue', jobId: j.id, strategy: 'merge' },
  });
  const enqData = JSON.parse(enqCall.result.content[0].text);
  assert.equal(enqData.item.jobId, j.id);

  const waitCall = await rpc('tools/call', {
    name: 'zcrew_merge_queue',
    arguments: { action: 'wait', itemIds: [enqData.item.id], timeoutSec: 15 },
  });
  const waitData = JSON.parse(waitCall.result.content[0].text);
  assert.equal(waitData.settled, true);
  assert.equal(waitData.items[0].status, 'merged');

  // CLI daemon proxy check
  const { stdout } = await execFileAsync(
    process.execPath,
    [cliPath, 'merge-queue', 'list', '--port', String(srv.port)],
    { env: { ...process.env, ZCREW_DATA_DIR: dataDir }, windowsHide: true },
  );
  const cliList = JSON.parse(stdout);
  assert.equal(cliList.some((it) => it.id === enqData.item.id && it.status === 'merged'), true);

  // REST job detail includes mergeQueueItem
  const jobRes = await fetch(`${srv.url}/api/jobs/${j.id}`);
  assert.equal(jobRes.status, 200);
  const jobJson = await jobRes.json();
  assert.equal(jobJson.mergeQueueItem?.id, enqData.item.id);
});
