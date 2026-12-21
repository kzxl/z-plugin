import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine } from '../scripts/lib/crew-engine.mjs';
import { runArtifactGc } from '../scripts/lib/gc.mjs';
import { createWorktree, getWorktreeDiff, hydrateWorktree } from '../scripts/lib/git-worktree.mjs';
import { startHttpServer } from '../scripts/lib/http-server.mjs';
import { isCommandTrusted, isSecretPath, loadRepoConfig, revokeRepoTrust, trustRepoCommands, validateRelativeRepoPath } from '../scripts/lib/repo-config.mjs';

const execFileAsync = promisify(execFile);

async function git(cwd, ...args) {
  return (await execFileAsync('git', args, { cwd, windowsHide: true })).stdout.trimEnd();
}

async function initRepo(root, name = 'repo') {
  const repo = path.join(root, name);
  await fs.mkdir(repo, { recursive: true });
  await git(repo, 'init', '-b', 'main');
  await git(repo, 'config', 'user.name', 'Crew Test');
  await git(repo, 'config', 'user.email', 'test@zcrew.local');
  await git(repo, 'config', 'core.autocrlf', 'false');
  await fs.writeFile(path.join(repo, 'README.md'), '# test\n', 'utf8');
  await git(repo, 'add', 'README.md');
  await git(repo, 'commit', '-m', 'chore: init');
  return repo;
}

test('repo-config validates paths, blocks traversal and secrets, and hashes trusted commands', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-cfg-test-'));
  const repo = await initRepo(root);
  const dataDir = path.join(root, 'data');
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  assert.equal(isSecretPath('.env'), true);
  assert.equal(isSecretPath('.env.local'), true);
  assert.equal(isSecretPath('certs/server.pem'), true);
  assert.equal(isSecretPath('id_rsa'), true);
  assert.equal(isSecretPath('.env.example'), false);

  assert.throws(() => validateRelativeRepoPath('../escape', repo), /traversal|escape/i);
  assert.throws(() => validateRelativeRepoPath(path.resolve(root, 'abs'), repo), /relative/i);
  assert.throws(() => validateRelativeRepoPath('.git/config', repo), /\.git/i);

  await fs.writeFile(
    path.join(repo, '.zcrew.json'),
    JSON.stringify({
      verifyCommand: 'node --version',
      symlinkPaths: ['deps'],
      copyPaths: ['.env.example'],
      setupCommand: 'node -e "process.exit(0)"',
      cleanupCommand: 'node -e "process.exit(0)"',
      promptAppend: 'Always keep diffs minimal.',
    }),
    'utf8',
  );
  await fs.mkdir(path.join(repo, '.zcrew'), { recursive: true });
  await fs.writeFile(path.join(repo, '.zcrew', 'WORKFLOW.md'), 'Follow repo ADR-001.', 'utf8');

  const loaded = loadRepoConfig(repo);
  assert.equal(loaded.config.verifyCommand, 'node --version');
  assert.equal(loaded.workflowMarkdown, 'Follow repo ADR-001.');

  assert.equal(isCommandTrusted(dataDir, repo, 'setupCommand', loaded.config.setupCommand), false);
  trustRepoCommands(dataDir, repo, {
    setupCommand: loaded.config.setupCommand,
    cleanupCommand: loaded.config.cleanupCommand,
    allowedSecretCopyPaths: ['.env'],
  });
  assert.equal(isCommandTrusted(dataDir, repo, 'setupCommand', loaded.config.setupCommand), true);
  assert.equal(isCommandTrusted(dataDir, repo, 'setupCommand', 'node -e "process.exit(1)"'), false);
  revokeRepoTrust(dataDir, repo);
  assert.equal(isCommandTrusted(dataDir, repo, 'setupCommand', loaded.config.setupCommand), false);
});

test('hydrateWorktree creates junctions/copies, guards secrets, enforces git check-ignore, and keeps diffs clean', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-hydrate-test-'));
  const repo = await initRepo(root);
  const dataDir = path.join(root, 'data');
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  await fs.mkdir(path.join(repo, 'deps'), { recursive: true });
  await fs.writeFile(path.join(repo, 'deps', 'lib.txt'), 'shared dep\n', 'utf8');
  await fs.writeFile(path.join(repo, '.env.example'), 'PORT=3000\n', 'utf8');
  await fs.writeFile(path.join(repo, '.env'), 'SECRET=top\n', 'utf8');

  const wt = await createWorktree(repo, dataDir, 'hydrate-1');

  // Untrusted secret copy must be rejected
  await assert.rejects(
    () => hydrateWorktree(repo, wt.worktreePath, { copyPaths: ['.env'] }, { dataDir }),
    (err) => err.code === 'HYDRATION_SECRET',
  );

  // Hydrate deps junction + safe .env.example copy
  const res = await hydrateWorktree(
    repo,
    wt.worktreePath,
    { symlinkPaths: ['deps'], copyPaths: ['.env.example'] },
    { dataDir },
  );
  assert.deepEqual(res.hydratedPaths.sort(), ['.env.example', 'deps']);
  assert.equal(await fs.readFile(path.join(wt.worktreePath, 'deps', 'lib.txt'), 'utf8'), 'shared dep\n');
  assert.equal(await fs.readFile(path.join(wt.worktreePath, '.env.example'), 'utf8'), 'PORT=3000\n');

  // Hydrated paths MUST be ignored and absent from diff
  const diff = await getWorktreeDiff(wt.worktreePath, 10_000, { baseRef: wt.baseCommit });
  assert.deepEqual(diff.changedFiles, []);

  // Explicitly trusting .env allows copying it while still keeping it ignored
  trustRepoCommands(dataDir, repo, { allowedSecretCopyPaths: ['.env'] });
  await hydrateWorktree(repo, wt.worktreePath, { copyPaths: ['.env'] }, { dataDir });
  assert.equal(await fs.readFile(path.join(wt.worktreePath, '.env'), 'utf8'), 'SECRET=top\n');
  const diffAfterSecret = await getWorktreeDiff(wt.worktreePath, 10_000, { baseRef: wt.baseCommit });
  assert.deepEqual(diffAfterSecret.changedFiles, []);
});

test('trusted setup/cleanup hooks, .zcrew.json defaults, WORKFLOW.md, and wave notes integrate end-to-end', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-hooks-test-'));
  const repo = await initRepo(root);
  const dataDir = path.join(root, 'data');
  const db = new CrewDb(dataDir, { seedDefaults: false });
  const engine = new CrewEngine(db);
  const srv = await startHttpServer(engine, { port: 0 });
  t.after(async () => {
    await engine.shutdown();
    await srv.close();
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  const setupMarker = path.join(root, 'setup-ran.txt');
  const cleanupMarker = path.join(root, 'cleanup-ran.txt');
  const setupScript = path.join(root, 'setup.mjs');
  const cleanupScript = path.join(root, 'cleanup.mjs');
  await fs.writeFile(setupScript, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(setupMarker)}, 'ok');\n`, 'utf8');
  await fs.writeFile(cleanupScript, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(cleanupMarker)}, 'ok');\n`, 'utf8');
  const setupCmd = `node "${setupScript}"`;
  const cleanupCmd = `node "${cleanupScript}"`;

  await fs.writeFile(
    path.join(repo, '.zcrew.json'),
    JSON.stringify({
      verifyCommand: 'node --version',
      setupCommand: setupCmd,
      cleanupCommand: cleanupCmd,
      promptAppend: 'Append directive check.',
    }),
    'utf8',
  );
  await fs.mkdir(path.join(repo, '.zcrew'), { recursive: true });
  await fs.writeFile(path.join(repo, '.zcrew', 'WORKFLOW.md'), 'Workflow markdown check.', 'utf8');
  await engine.addMember({ id: 'dev', driver: 'mock', roles: ['dev'] });

  // Wave note via HTTP
  const noteRes = await fetch(`${srv.url}/api/waves/wave-hooks/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: 'Share contract v2', kind: 'interface', memberId: 'lead' }),
  });
  assert.equal(noteRes.status, 201);
  const notesList = await (await fetch(`${srv.url}/api/waves/wave-hooks/notes`)).json();
  assert.equal(notesList.length, 1);
  assert.equal(notesList[0].content, 'Share contract v2');

  // Untrusted run: hooks MUST be skipped
  const j1 = await engine.dispatch({ memberId: 'dev', repoPath: repo, waveId: 'wave-hooks', prompt: 'untrusted pass' });
  const w1 = await engine.waitForJobs({ jobIds: [j1.id], timeoutMs: 10_000 });
  assert.equal(w1.jobs[0].status, 'completed');
  assert.equal(w1.jobs[0].verifyExitCode, 0); // default verifyCommand from .zcrew.json
  await assert.rejects(fs.access(setupMarker), { code: 'ENOENT' });
  await assert.rejects(fs.access(cleanupMarker), { code: 'ENOENT' });

  // Check prompt file contains WORKFLOW.md, promptAppend, and wave note
  const promptText = await fs.readFile(path.join(dataDir, 'prompts', `${j1.id}-turn-1.md`), 'utf8');
  assert.match(promptText, /Workflow markdown check\./);
  assert.match(promptText, /Append directive check\./);
  assert.match(promptText, /Share contract v2/);

  // Trust exact commands via HTTP and re-run
  const trustRes = await fetch(`${srv.url}/api/trust`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repoPath: repo, setupCommand: setupCmd, cleanupCommand: cleanupCmd }),
  });
  assert.equal(trustRes.status, 200);

  const j2 = await engine.dispatch({ memberId: 'dev', repoPath: repo, waveId: 'wave-hooks', prompt: 'trusted pass' });
  const w2 = await engine.waitForJobs({ jobIds: [j2.id], timeoutMs: 10_000 });
  assert.equal(w2.jobs[0].status, 'completed');
  assert.equal(await fs.readFile(setupMarker, 'utf8'), 'ok');
  assert.equal(await fs.readFile(cleanupMarker, 'utf8'), 'ok');
});

test('artifact GC protects active and retained unfinalized worktrees while pruning finalized stale artifacts', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-gc-test-'));
  const dataDir = path.join(root, 'data');
  const db = new CrewDb(dataDir, { seedDefaults: false });
  t.after(async () => {
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  const oldIso = new Date(Date.now() - 10 * 86_400_000).toISOString();
  const makeJob = (id, status, worktreePath = null) => db.createJob({
    id, title: id, memberId: 'm', driver: 'mock', requestedRole: null, allowFallback: true,
    attempts: [], errorKind: null, repoPath: root, workingDir: worktreePath || root, worktreePath,
    branchName: worktreePath ? `crew/${id}` : null, baseBranch: 'main', baseCommit: null,
    isolation: worktreePath ? 'worktree' : 'direct', permissionMode: 'auto_edit', model: null,
    prompt: 'p', allowedFilesJson: null, waveId: null, parentTitle: null, team: null,
    verifyCommand: null, status, sessionId: null, summary: null, errorMessage: null, exitCode: 0,
    verifyExitCode: null, verifyOutput: null, verifiedTree: null, finalizeStrategy: null,
    mergedCommit: null, usage: null, queuePriority: 50, queueSeq: 1, notBefore: null,
    ownerPid: null, lastActivityAt: oldIso, blockedReason: null, dispatchOpts: null,
    changedFilesCount: 0, createdAt: oldIso, startedAt: oldIso, finishedAt: oldIso, updatedAt: oldIso,
  });

  await fs.mkdir(path.join(dataDir, 'worktrees', 'job-merged'), { recursive: true });
  await fs.mkdir(path.join(dataDir, 'worktrees', 'job-retained'), { recursive: true });
  await fs.mkdir(path.join(dataDir, 'worktrees', 'job-active'), { recursive: true });
  await fs.writeFile(path.join(dataDir, 'logs', 'job-merged.log'), 'old log', 'utf8');
  await fs.writeFile(path.join(dataDir, 'logs', 'job-active.log'), 'active log', 'utf8');
  await fs.writeFile(path.join(dataDir, 'prompts', 'job-merged-turn-1.md'), 'old prompt', 'utf8');
  await fs.writeFile(path.join(dataDir, 'prompts', 'job-retained-turn-1.md'), 'retained prompt', 'utf8');

  await db.createMember({ id: 'm', displayName: 'M', driver: 'mock', maxConcurrency: 4, roles: ['dev'] });
  makeJob('job-merged', 'merged', path.join(dataDir, 'worktrees', 'job-merged'));
  makeJob('job-retained', 'completed', path.join(dataDir, 'worktrees', 'job-retained'));
  makeJob('job-active', 'running', path.join(dataDir, 'worktrees', 'job-active'));

  const preview = await runArtifactGc(db, { maxAgeDays: 7, dryRun: true });
  assert.deepEqual(preview.removedWorktrees, ['job-merged']);
  assert.deepEqual(preview.removedLogs, ['job-merged.log']);
  assert.deepEqual(preview.removedPrompts, ['job-merged-turn-1.md']);
  assert.ok(preview.skippedActive >= 2);
  await fs.access(path.join(dataDir, 'worktrees', 'job-merged'));

  const done = await runArtifactGc(db, { maxAgeDays: 7, dryRun: false });
  assert.deepEqual(done.removedWorktrees, ['job-merged']);
  await assert.rejects(fs.access(path.join(dataDir, 'worktrees', 'job-merged')), { code: 'ENOENT' });
  await fs.access(path.join(dataDir, 'worktrees', 'job-retained'));
  await fs.access(path.join(dataDir, 'worktrees', 'job-active'));
  await fs.access(path.join(dataDir, 'logs', 'job-active.log'));
});
