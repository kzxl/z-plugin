import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine } from '../scripts/lib/crew-engine.mjs';
import { getDriver, mergeUsage, normalizeUsage } from '../scripts/lib/drivers.mjs';
import { checkMergeability, createWorktree, getWorktreeDiff, mergeWorktree } from '../scripts/lib/git-worktree.mjs';
import { startHttpServer } from '../scripts/lib/http-server.mjs';

const execGit = promisify(execFile);

async function git(cwd, ...args) {
  return (await execGit('git', args, { cwd, windowsHide: true })).stdout.trimEnd();
}

async function initRepo(root, name = 'repo') {
  const repo = path.join(root, name);
  await fs.mkdir(repo, { recursive: true });
  await git(repo, 'init', '-b', 'main');
  await git(repo, 'config', 'user.name', 'Crew Test');
  await git(repo, 'config', 'user.email', 'test@zcrew.local');
  await git(repo, 'config', 'core.autocrlf', 'false');
  await fs.writeFile(path.join(repo, 'app.txt'), 'line1\nline2\n', 'utf8');
  await git(repo, 'add', 'app.txt');
  await git(repo, 'commit', '-m', 'chore: initial commit');
  return repo;
}

async function waitForTerminal(engine, jobId, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const job = engine.getJob(jobId);
    if (job && !['queued', 'running', 'verifying'].includes(job.status)) return job;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

test('base-aware diff includes committed, staged, unstaged, and untracked changes plus mergeability preflight', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-truth-diff-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const repo = await initRepo(root);

  const { worktreePath, baseBranch, baseCommit } = await createWorktree(repo, root, 'diff-job');

  // Committed change in worktree
  await fs.writeFile(path.join(worktreePath, 'committed.txt'), 'committed body\n', 'utf8');
  await git(worktreePath, 'add', 'committed.txt');
  await git(worktreePath, 'commit', '-m', 'feat: committed file');

  // Staged change
  await fs.writeFile(path.join(worktreePath, 'staged.txt'), 'staged body\n', 'utf8');
  await git(worktreePath, 'add', 'staged.txt');

  // Unstaged modification
  await fs.writeFile(path.join(worktreePath, 'app.txt'), 'line1\nworker edit\n', 'utf8');

  // Untracked file
  await fs.writeFile(path.join(worktreePath, 'notes.txt'), 'untracked note\n', 'utf8');

  const cleanDiff = await getWorktreeDiff(worktreePath, 40_000, {
    baseRef: baseCommit,
    repoRoot: repo,
    targetBranch: baseBranch,
    allowedFiles: ['committed.txt', 'staged.txt', 'app.txt'],
  });
  assert.deepEqual(
    cleanDiff.changedFiles.slice().sort(),
    ['app.txt', 'committed.txt', 'notes.txt', 'staged.txt'],
  );
  assert.match(cleanDiff.diffText, /\+committed body/);
  assert.match(cleanDiff.diffText, /\+staged body/);
  assert.match(cleanDiff.diffText, /\+worker edit/);
  assert.match(cleanDiff.diffText, /\+untracked note/);
  assert.deepEqual(cleanDiff.outOfScopeFiles, ['notes.txt']);
  assert.equal(cleanDiff.mergeability?.status, 'clean');
  assert.equal(cleanDiff.baseCommit, baseCommit);
  assert.equal(cleanDiff.mergeBase, baseCommit);
  assert.ok(cleanDiff.treeHash && cleanDiff.headCommit);

  // Advance main with a conflicting edit to app.txt
  await fs.writeFile(path.join(repo, 'app.txt'), 'line1\nmain conflict edit\n', 'utf8');
  await git(repo, 'add', 'app.txt');
  await git(repo, 'commit', '-m', 'feat: advance main with conflict');

  const conflictDiff = await getWorktreeDiff(worktreePath, 40_000, {
    baseRef: baseCommit,
    repoRoot: repo,
    targetBranch: baseBranch,
  });
  assert.equal(conflictDiff.mergeability?.status, 'conflict');
  assert.deepEqual(conflictDiff.mergeability?.conflictFiles, ['app.txt']);

  // Unsupported/invalid target yields unknown, never clean
  const unknownCheck = await checkMergeability(repo, 'refs/heads/nonexistent-branch-xyz', cleanDiff.treeHash, baseCommit);
  assert.equal(unknownCheck.status, 'unknown');
});

test('mergeWorktree blocks silent branch switch, supports allowBranchSwitch, squash, and keep_branch', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-truth-finalize-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const repo = await initRepo(root);

  // Create another branch and leave main repo checked out on it
  const wtSwitch = await createWorktree(repo, root, 'branch-switch-job', 'main');
  await fs.writeFile(path.join(wtSwitch.worktreePath, 'switched.txt'), 'hello\n', 'utf8');
  await git(repo, 'checkout', '-b', 'other');

  await assert.rejects(
    () => mergeWorktree(repo, wtSwitch.worktreePath, wtSwitch.branchName, 'main', 'feat: switched'),
    (err) => err.code === 'BRANCH_MISMATCH' && /not target branch 'main'/.test(err.message),
  );
  assert.equal(await git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'), 'other');
  await fs.access(wtSwitch.worktreePath);

  const switchedRes = await mergeWorktree(
    repo,
    wtSwitch.worktreePath,
    wtSwitch.branchName,
    'main',
    'feat: switched allowed',
    [],
    undefined,
    { strategy: 'merge', allowBranchSwitch: true, baseCommit: wtSwitch.baseCommit },
  );
  assert.equal(switchedRes.strategy, 'merge');
  assert.equal(await git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(await fs.readFile(path.join(repo, 'switched.txt'), 'utf8'), 'hello\n');

  // Squash strategy collapses multiple worker commits into 1 commit and removes branch + worktree
  const beforeSquashCount = Number(await git(repo, 'rev-list', '--count', 'main'));
  const wtSquash = await createWorktree(repo, root, 'squash-job', 'main');
  await fs.writeFile(path.join(wtSquash.worktreePath, 's1.txt'), '1\n', 'utf8');
  await git(wtSquash.worktreePath, 'add', 's1.txt');
  await git(wtSquash.worktreePath, 'commit', '-m', 'wip: step 1');
  await fs.writeFile(path.join(wtSquash.worktreePath, 's2.txt'), '2\n', 'utf8');
  await git(wtSquash.worktreePath, 'add', 's2.txt');
  await git(wtSquash.worktreePath, 'commit', '-m', 'wip: step 2');

  const squashRes = await mergeWorktree(
    repo,
    wtSquash.worktreePath,
    wtSquash.branchName,
    'main',
    'feat: squashed feature',
    [],
    undefined,
    { strategy: 'squash', baseCommit: wtSquash.baseCommit },
  );
  assert.equal(squashRes.strategy, 'squash');
  assert.equal(Number(await git(repo, 'rev-list', '--count', 'main')), beforeSquashCount + 1);
  assert.equal(await fs.readFile(path.join(repo, 's1.txt'), 'utf8'), '1\n');
  assert.equal(await fs.readFile(path.join(repo, 's2.txt'), 'utf8'), '2\n');
  await assert.rejects(fs.access(wtSquash.worktreePath), { code: 'ENOENT' });
  await assert.rejects(() => git(repo, 'rev-parse', '--verify', `refs/heads/${wtSquash.branchName}`));

  // keep_branch succeeds even with dirty tracked edits and different branch on main repo
  const wtKeep = await createWorktree(repo, root, 'keep-job', 'main');
  await fs.writeFile(path.join(wtKeep.worktreePath, 'kept.txt'), 'keep me\n', 'utf8');
  await git(repo, 'checkout', 'other');
  await fs.writeFile(path.join(repo, 'app.txt'), 'dirty tracked edit\n', 'utf8');

  const keepRes = await mergeWorktree(
    repo,
    wtKeep.worktreePath,
    wtKeep.branchName,
    'main',
    'feat: keep branch',
    [],
    undefined,
    { strategy: 'keep_branch', baseCommit: wtKeep.baseCommit },
  );
  assert.equal(keepRes.strategy, 'keep_branch');
  assert.equal(keepRes.branchName, wtKeep.branchName);
  assert.equal(await git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'), 'other');
  await assert.rejects(fs.access(wtKeep.worktreePath), { code: 'ENOENT' });
  assert.equal(await git(repo, 'rev-parse', '--verify', `refs/heads/${wtKeep.branchName}`), keepRes.mergedCommit);
});

test('generic verified job pins verifiedTree, clears on resume, records usage, and supports keep_branch via engine & HTTP', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-truth-engine-'));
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

  await engine.addMember({ id: 'coder', driver: 'mock', roles: ['dev'] });
  const origExec = engine.executeSingleAttempt.bind(engine);
  engine.executeSingleAttempt = async (...args) => {
    const res = await origExec(...args);
    return {
      ...res,
      usage: normalizeUsage({ input_tokens: 100, output_tokens: 25, cached_input_tokens: 10, total_cost_usd: 0.0125 }),
    };
  };

  const job = await engine.dispatch({
    memberId: 'coder',
    repoPath: repo,
    isolation: 'worktree',
    prompt: 'Write artifact [MOCK_WRITE:art.txt=v1]',
    verifyCommand: 'node -e "process.exit(0)"',
  });
  const done = await waitForTerminal(engine, job.id);
  assert.equal(done.status, 'completed');
  assert.ok(done.baseCommit);
  assert.ok(done.verifiedTree);
  assert.deepEqual(done.usage, {
    inputTokens: 100,
    outputTokens: 25,
    cachedTokens: 10,
    reasoningTokens: 0,
    totalTokens: 125,
    costUsd: 0.0125,
  });

  // Mutating worktree after verification blocks finalize
  await fs.writeFile(path.join(done.workingDir, 'art.txt'), 'tampered\n', 'utf8');
  await assert.rejects(() => engine.finalize(job.id, { action: 'merge' }), /changed after review|reviewed tree/i);

  // Resume clears verifiedTree and accumulates usage
  const resumed = await engine.resume(job.id, { feedback: 'Restore [MOCK_WRITE:art.txt=v2]' });
  assert.equal(resumed.verifiedTree, null);
  const done2 = await waitForTerminal(engine, job.id);
  assert.equal(done2.status, 'completed');
  assert.ok(done2.verifiedTree);
  assert.equal(done2.usage.totalTokens, 250);
  assert.equal(done2.usage.costUsd, 0.025);

  // HTTP /api/health and /api/jobs/:id return identity and proof packet
  const health = await (await fetch(`${srv.url}/api/health`)).json();
  assert.equal(health.dataDir, db.dataDir);
  assert.ok(health.version);
  assert.ok(health.startedAt);

  const detail = await (await fetch(`${srv.url}/api/jobs/${job.id}`)).json();
  assert.equal(detail.proof.baseCommit, done2.baseCommit);
  assert.equal(detail.proof.verifiedTree, done2.verifiedTree);
  assert.equal(detail.proof.usage.totalTokens, 250);

  // Invalid finalize strategy returns 400
  const badStrategy = await fetch(`${srv.url}/api/jobs/${job.id}/finalize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'merge', strategy: 'invalid' }),
  });
  assert.equal(badStrategy.status, 400);

  // keep_branch via HTTP transitions status to 'kept'
  const keptRes = await fetch(`${srv.url}/api/jobs/${job.id}/finalize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'merge', strategy: 'keep_branch' }),
  });
  assert.equal(keptRes.status, 200);
  const keptBody = await keptRes.json();
  assert.equal(keptBody.status, 'kept');
  assert.equal(keptBody.finalizeStrategy, 'keep_branch');
  assert.ok(keptBody.mergedCommit);
  assert.equal(keptBody.worktreePath, null);
  assert.equal((await engine.listRoster())[0].stats.wins, 1);

  // Legacy DB auto-migration check
  const legacyDir = path.join(root, 'legacy');
  await fs.mkdir(legacyDir);
  const raw = new DatabaseSync(path.join(legacyDir, 'z-crew.db'));
  raw.exec(`
    CREATE TABLE jobs (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, member_id TEXT NOT NULL, driver TEXT NOT NULL,
      requested_role TEXT, allow_fallback INTEGER NOT NULL DEFAULT 1, attempts_json TEXT NOT NULL DEFAULT '[]',
      error_kind TEXT, repo_path TEXT NOT NULL, working_dir TEXT NOT NULL, worktree_path TEXT,
      branch_name TEXT, base_branch TEXT, isolation TEXT NOT NULL, permission_mode TEXT NOT NULL,
      model TEXT, prompt TEXT NOT NULL, allowed_files_json TEXT, verify_command TEXT,
      status TEXT NOT NULL, session_id TEXT, summary TEXT, error_message TEXT, exit_code INTEGER,
      verify_exit_code INTEGER, verify_output TEXT, changed_files_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, updated_at TEXT NOT NULL
    );
  `);
  raw.close();
  const migrated = new CrewDb(legacyDir, { seedDefaults: false });
  const cols = new Set(migrated.db.prepare('PRAGMA table_info(jobs)').all().map((c) => String(c.name)));
  migrated.close();
  for (const col of ['base_commit', 'verified_tree', 'finalize_strategy', 'merged_commit', 'usage_json']) {
    assert.ok(cols.has(col), `Missing migrated column ${col}`);
  }
});

test('opencode-cli driver uses --agent plan / --auto and normalizes step_finish tokens + cost', () => {
  const driver = getDriver('opencode-cli');
  const ro = driver.buildInvocation(
    { prompt: 'review', promptFilePath: '/tmp/p.md', cwd: '/repo', permissionMode: 'read_only' },
    'opencode.cmd',
    {},
  );
  assert.ok(ro.args.includes('--agent') && ro.args[ro.args.indexOf('--agent') + 1] === 'plan');
  assert.ok(!ro.args.includes('--auto'));

  const full = driver.buildInvocation(
    { prompt: 'fix', promptFilePath: '/tmp/p.md', cwd: '/repo', permissionMode: 'full' },
    'opencode.cmd',
    {},
  );
  assert.ok(full.args.includes('--auto'));
  assert.ok(!full.args.includes('--dangerously-skip-permissions'));

  const parsed = driver.parseOutputLine(JSON.stringify({
    type: 'step_finish',
    sessionID: 'ses-1',
    part: { tokens: { total: 14641, input: 12845, output: 4, reasoning: 0, cache: { read: 1792, write: 0 } }, cost: 0.0025 },
  }));
  assert.equal(parsed.sessionId, 'ses-1');
  const norm = normalizeUsage(parsed.usage);
  assert.deepEqual(norm, {
    inputTokens: 12845,
    outputTokens: 4,
    cachedTokens: 1792,
    reasoningTokens: 0,
    totalTokens: 14641,
    costUsd: 0.0025,
  });
  const merged = mergeUsage(norm, { inputTokens: 10, outputTokens: 5, totalTokens: 15, costUsd: null });
  assert.equal(merged.totalTokens, 14656);
  assert.equal(merged.costUsd, 0.0025);
});
