import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine } from '../scripts/lib/crew-engine.mjs';
import { getDriver, VALID_DRIVER_IDS } from '../scripts/lib/drivers.mjs';
import { classifyFailure } from '../scripts/lib/error-classifier.mjs';
import { startHttpServer } from '../scripts/lib/http-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mcpServerPath = path.resolve(__dirname, '..', 'scripts', 'mcp-server.mjs');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zcrew-test-'));

let passed = 0;
function check(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}

async function waitForJobTerminal(engine, jobId, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const job = engine.getJob(jobId);
    if (job && !['queued', 'running', 'verifying'].includes(job.status)) {
      return job;
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

function initTempGitRepo(name) {
  const repoDir = path.join(tmpRoot, name);
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, windowsHide: true });
  execFileSync('git', ['config', 'user.email', 'test@zcrew.local'], { cwd: repoDir, windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'Z-Crew Test'], { cwd: repoDir, windowsHide: true });
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# Temp Repo\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: repoDir, windowsHide: true });
  execFileSync('git', ['commit', '-m', 'chore: initial commit'], { cwd: repoDir, windowsHide: true });
  return repoDir;
}

try {
  console.log('1. Drivers construction & parsing verification');
  {
    check(VALID_DRIVER_IDS.includes('grok-cli'), 'grok-cli driver registered');
    check(VALID_DRIVER_IDS.includes('codex-cli'), 'codex-cli driver registered');
    check(VALID_DRIVER_IDS.includes('generic-cli'), 'generic-cli driver registered');

    const codexNew = getDriver('codex-cli').buildInvocation(
      { prompt: 'hi', promptFilePath: '/tmp/p.md', cwd: '/tmp', permissionMode: 'auto_edit', model: 'gpt-6-luna' },
      'codex.exe',
      {},
    );
    check(codexNew.args.includes('-s') && codexNew.args.includes('workspace-write'), 'codex auto_edit uses -s workspace-write');
    check(!codexNew.args.includes('--full-auto'), 'codex does not use deprecated --full-auto');
    check(codexNew.args.includes('-m') && codexNew.args.includes('gpt-6-luna'), 'codex passes model');

    const codexRo = getDriver('codex-cli').buildInvocation(
      { prompt: 'hi', promptFilePath: '/tmp/p.md', cwd: '/tmp', permissionMode: 'read_only' },
      'codex.exe',
      {},
    );
    check(codexRo.args.includes('read-only'), 'codex read_only maps to read-only');

    const codexResume = getDriver('codex-cli').buildInvocation(
      { prompt: 'follow up', promptFilePath: '/tmp/p.md', cwd: '/tmp', permissionMode: 'auto_edit', sessionId: 'thread-123' },
      'codex.exe',
      {},
    );
    check(codexResume.args[0] === 'exec' && codexResume.args[1] === 'resume' && codexResume.args[2] === 'thread-123', 'codex native resume uses exec resume <sessionId>');

    const grokInv = getDriver('grok-cli').buildInvocation(
      { prompt: 'hi', promptFilePath: '/tmp/prompt.md', cwd: '/tmp', permissionMode: 'read_only', model: 'grok-code', sessionId: 'sess-9' },
      'grok.exe',
      {},
    );
    check(grokInv.args.includes('--prompt-file') && grokInv.args.includes('/tmp/prompt.md'), 'grok uses --prompt-file');
    check(grokInv.args.includes('--output-format') && grokInv.args.includes('stream-json'), 'grok requests stream-json');
    check(grokInv.args.includes('plan'), 'grok maps read_only to plan');
    check(grokInv.args.includes('-r') && grokInv.args.includes('sess-9'), 'grok resumes with -r');

    const genInv = getDriver('generic-cli').buildInvocation(
      { prompt: 'do work', promptFilePath: '/tmp/p.md', cwd: '/repo', permissionMode: 'auto_edit', model: 'm1' },
      'mycli.exe',
      { customArgs: ['run', '--file', '{promptFile}', '--model', '{model}', '--dir', '{cwd}'] },
    );
    check(genInv.args.join(' ') === 'run --file /tmp/p.md --model m1 --dir /repo', 'generic-cli expands template tokens');
    check(genInv.stdinText === undefined, 'generic-cli skips stdin when prompt token is used');

    const parsedCodex = getDriver('codex-cli').parseOutputLine(JSON.stringify({ type: 'thread.started', thread_id: 'tid-abc' }));
    check(parsedCodex.sessionId === 'tid-abc', 'codex parser extracts thread_id');

    const parsedGrok = getDriver('grok-cli').parseOutputLine(JSON.stringify({ type: 'result', session_id: 'g-1', result: 'GROK_OK' }));
    check(parsedGrok.sessionId === 'g-1' && parsedGrok.finalText === 'GROK_OK', 'grok parser extracts result & session');

    const opencodeInv = getDriver('opencode-cli').buildInvocation(
      { prompt: 'hi', promptFilePath: '/tmp/p.md', cwd: '/tmp', permissionMode: 'auto_edit' },
      'opencode.cmd',
      {},
    );
    const fIdx = opencodeInv.args.indexOf('-f');
    const sepIdx = opencodeInv.args.indexOf('--');
    check(fIdx >= 0 && sepIdx === fIdx + 2, 'opencode-cli separates variadic -f from message with --');
  }

  console.log('2. Error classifier verification');
  {
    const rl = classifyFailure({ exitCode: 1, stderrTail: 'HTTP 429 rate limit reached' });
    check(rl.kind === 'rate_limit' && rl.retryable && rl.cooldownSec > 0, 'rate_limit classified with cooldown');
    const bal = classifyFailure({ exitCode: 1, stderrTail: 'API error (status 402 Payment Required): Grok Build usage balance exhausted' });
    check(bal.kind === 'billing_exhausted' && bal.retryable && bal.cooldownSec === 21600, '402 balance exhausted classified with six-hour cooldown');
    const balText = classifyFailure({ stderrTail: 'balance exhausted' });
    check(balText.kind === 'billing_exhausted' && balText.cooldownSec === 21600, 'balance exhaustion gets six-hour cooldown');
    check(rl.cooldownSec === 120, '429 gets two-minute cooldown');
    const forbidden = classifyFailure({ stderrTail: 'HTTP 403 Forbidden' });
    const pricing = classifyFailure({ stderrTail: 'pricingUrl' });
    check(forbidden.kind === 'auth_error' && forbidden.cooldownSec >= 3600, '403 gets long auth cooldown');
    check(pricing.kind === 'billing_exhausted' && pricing.cooldownSec === 21600, 'pricingUrl classifies billing exhaustion');
    const auth = classifyFailure({ exitCode: 1, stderrTail: 'Error: Not signed in. run grok login' });
    check(auth.kind === 'auth_error' && auth.retryable && auth.cooldownSec > 0, 'auth_error classified with cooldown');
    const sb = classifyFailure({ exitCode: 1, stderrTail: 'helper_unknown_error: setup refresh had errors' });
    check(sb.kind === 'sandbox_error' && sb.retryable, 'sandbox_error classified');
    const bin = classifyFailure({ stderrTail: 'command not found' });
    check(bin.kind === 'binary_missing' && bin.cooldownSec === 600, 'binary_missing cooldown remains compatible');
    const vf = classifyFailure({ verificationFailed: true, errorMessage: 'exit 1' });
    check(vf.kind === 'verification_failed' && !vf.retryable, 'verification_failed is non-retryable');
    const bare402Count = classifyFailure({ exitCode: 1, stdoutTail: 'Tests: 1 failed, 402 passed' });
    const bare402Line = classifyFailure({ exitCode: 1, stderrTail: 'src/a.ts(402,5): error TS2304' });
    check(bare402Count.kind === 'runtime_error' && bare402Count.cooldownSec === 0, 'bare 402 test count does not trigger billing cooldown');
    check(bare402Line.kind === 'runtime_error' && bare402Line.cooldownSec === 0, 'bare 402 line number does not trigger billing cooldown');
    const bare403Line = classifyFailure({ exitCode: 1, stderrTail: 'line 403: expected true' });
    const bareCreds = classifyFailure({ exitCode: 1, stdoutTail: 'updated credentials parser' });
    check(bare403Line.kind === 'runtime_error' && bare403Line.cooldownSec === 0, 'bare 403 line number does not trigger auth cooldown');
    check(bareCreds.kind === 'runtime_error' && bareCreds.cooldownSec === 0, 'bare credentials mention does not trigger auth cooldown');
    const usageWin = classifyFailure({ exitCode: 1, stderrTail: '5-hour limit reached' });
    const usageLimit = classifyFailure({ exitCode: 1, stderrTail: 'usage limit reached' });
    check(usageWin.kind === 'rate_limit' && usageWin.cooldownSec >= 1800, `5-hour limit gets long cooldown (got ${usageWin.cooldownSec})`);
    check(usageLimit.kind === 'rate_limit' && usageLimit.cooldownSec >= 1800, `usage limit gets long cooldown (got ${usageLimit.cooldownSec})`);
    const usageReset = classifyFailure({ exitCode: 1, stderrTail: 'usage limit reached; resets in 2 hours 30 minutes' });
    check(usageReset.kind === 'rate_limit' && usageReset.cooldownSec === 9000, `parsed reset delay used (got ${usageReset.cooldownSec})`);
  }

  console.log('3. Roster CRUD, validation & fallback cleanup');
  {
    const db = new CrewDb(path.join(tmpRoot, 'db-roster'));
    const engine = new CrewEngine(db);
    const defaults = await engine.listRoster();
    check(defaults.length === 6, `seeded 6 default members (got ${defaults.length})`);
    check(defaults.some((m) => m.id === 'grok-scout'), 'default roster includes grok-scout');
    check(defaults.some((m) => m.id === 'opencode-dev'), 'default roster includes opencode-dev');

    await assert.rejects(() => engine.addMember({ id: 'Bad ID!', driver: 'mock' }), /Invalid member id/);
    await assert.rejects(() => engine.addMember({ id: 'custom-bad', driver: 'generic-cli' }), /requires binaryOverride/);

    const added = await engine.addMember({
      id: 'custom-tool',
      displayName: 'Custom Tool',
      driver: 'generic-cli',
      binaryOverride: process.execPath,
      roles: ['Script', 'docs'],
      customArgs: ['-v'],
      fallbackTo: 'codex-dev',
    });
    check(added.id === 'custom-tool' && added.available && added.roles.includes('script'), 'added generic-cli member with normalized roles');
    await assert.rejects(() => engine.addMember({ id: 'custom-tool', driver: 'mock' }), /already exists/);

    const holder = await engine.addMember({ id: 'holder', driver: 'mock', fallbackTo: 'custom-tool', roles: ['mockrole'] });
    check(holder.fallbackTo === 'custom-tool', 'holder points to custom-tool');

    // C1: dimensionStats aggregation + equal-priority empirical tie-break routing
    await engine.addMember({ id: 'tie-a-weak', driver: 'mock', roles: ['dimrole'], priority: 15, maxConcurrency: 2 });
    await engine.addMember({ id: 'tie-z-strong', driver: 'mock', roles: ['dimrole'], priority: 15, maxConcurrency: 2 });
    const nowIso = new Date().toISOString();
    for (let i = 0; i < 3; i++) {
      db.createJob({
        id: `dim-w-${i}`,
        title: `weak ${i}`,
        memberId: 'tie-a-weak',
        driver: 'mock',
        requestedRole: 'dimrole',
        repoPath: tmpRoot,
        workingDir: tmpRoot,
        isolation: 'direct',
        permissionMode: 'auto_edit',
        prompt: 'x',
        allowedFilesJson: JSON.stringify([`src/file${i}.mjs`]),
        status: 'queued',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      db.updateJob(`dim-w-${i}`, { status: 'failed', verifyExitCode: 1, startedAt: nowIso, finishedAt: nowIso });
      db.createJob({
        id: `dim-s-${i}`,
        title: `strong ${i}`,
        memberId: 'tie-z-strong',
        driver: 'mock',
        requestedRole: 'dimrole',
        repoPath: tmpRoot,
        workingDir: tmpRoot,
        isolation: 'direct',
        permissionMode: 'auto_edit',
        prompt: 'x',
        allowedFilesJson: JSON.stringify([`src/ok${i}.mjs`]),
        status: 'queued',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      db.updateJob(`dim-s-${i}`, { status: 'completed', verifyExitCode: 0, startedAt: nowIso, finishedAt: nowIso });
    }
    const dimStats = db.getMemberDimensionStats();
    const strongStat = dimStats.find((s) => s.memberId === 'tie-z-strong' && s.role === 'dimrole' && s.ext === '.mjs');
    const weakStat = dimStats.find((s) => s.memberId === 'tie-a-weak' && s.role === 'dimrole' && s.ext === '.mjs');
    check(strongStat?.totalJobs === 3 && strongStat?.verifyRate === 100, 'dimensionStats aggregates passing jobs by (member, role, ext)');
    check(weakStat?.totalJobs === 3 && weakStat?.verifyRate === 0, 'dimensionStats aggregates failing jobs by (member, role, ext)');
    const picked = await engine.selectCandidate({ role: 'dimrole', allowedFiles: ['src/new.mjs'] });
    check(picked.member?.id === 'tie-z-strong', `equal-priority routing picks empirically stronger member over alpha order (got ${picked.member?.id})`);
    const rosterWithDim = await engine.listRoster(false);
    const strongMember = rosterWithDim.find((m) => m.id === 'tie-z-strong');
    check(Array.isArray(strongMember?.dimensionStats) && strongMember.dimensionStats.length >= 1, 'listRoster surfaces dimensionStats');

    // Untested member (neutral score 50) outranks a member with 0% record via resolveCandidateForQueued
    await engine.addMember({ id: 'tie-b-new', driver: 'mock', roles: ['newrole'], priority: 15, maxConcurrency: 2 });
    await engine.addMember({ id: 'tie-a-fail', driver: 'mock', roles: ['newrole'], priority: 15, maxConcurrency: 2 });
    for (let i = 0; i < 3; i++) {
      db.createJob({
        id: `dim-fail-${i}`, title: `fail ${i}`, memberId: 'tie-a-fail', driver: 'mock',
        requestedRole: 'newrole', repoPath: tmpRoot, workingDir: tmpRoot, isolation: 'direct',
        permissionMode: 'auto_edit', prompt: 'x', allowedFilesJson: JSON.stringify([`src/f${i}.mjs`]),
        status: 'queued', createdAt: nowIso, updatedAt: nowIso,
      });
      db.updateJob(`dim-fail-${i}`, { status: 'failed', verifyExitCode: 1, startedAt: nowIso, finishedAt: nowIso });
    }
    const rosterForQueued = await engine.listRoster(false);
    const queuedPick = engine.resolveCandidateForQueued({
      requestedRole: 'newrole', allowedFiles: ['src/check.mjs'], allowFallback: true, attempts: [],
    }, rosterForQueued);
    check(queuedPick.member?.id === 'tie-b-new', `untested member outranks 0% failing member in resolveCandidateForQueued (got ${queuedPick.member?.id})`);

    // Pre-verify failures must lower verifyRate and win-based routing score
    await engine.addMember({ id: 'crashy', driver: 'mock', roles: ['preverifyrole'], priority: 15, maxConcurrency: 2 });
    await engine.addMember({ id: 'steady', driver: 'mock', roles: ['preverifyrole'], priority: 15, maxConcurrency: 2 });
    for (let i = 0; i < 10; i++) {
      db.createJob({
        id: `pv-crash-${i}`, title: `c ${i}`, memberId: 'crashy', driver: 'mock',
        requestedRole: 'preverifyrole', repoPath: tmpRoot, workingDir: tmpRoot, isolation: 'direct',
        permissionMode: 'auto_edit', prompt: 'x', allowedFilesJson: JSON.stringify([`src/c${i}.mjs`]),
        status: 'queued', createdAt: nowIso, updatedAt: nowIso,
      });
      if (i === 0) db.updateJob(`pv-crash-${i}`, { status: 'completed', verifyExitCode: 0, startedAt: nowIso, finishedAt: nowIso });
      else db.updateJob(`pv-crash-${i}`, { status: 'failed', verifyExitCode: null, startedAt: nowIso, finishedAt: nowIso });

      db.createJob({
        id: `pv-steady-${i}`, title: `s ${i}`, memberId: 'steady', driver: 'mock',
        requestedRole: 'preverifyrole', repoPath: tmpRoot, workingDir: tmpRoot, isolation: 'direct',
        permissionMode: 'auto_edit', prompt: 'x', allowedFilesJson: JSON.stringify([`src/s${i}.mjs`]),
        status: 'queued', createdAt: nowIso, updatedAt: nowIso,
      });
      if (i === 0) db.updateJob(`pv-steady-${i}`, { status: 'failed', verifyExitCode: 1, startedAt: nowIso, finishedAt: nowIso });
      else db.updateJob(`pv-steady-${i}`, { status: 'completed', verifyExitCode: 0, startedAt: nowIso, finishedAt: nowIso });
    }
    const pvStats = db.getMemberDimensionStats();
    const crashyStat = pvStats.find((s) => s.memberId === 'crashy' && s.role === 'preverifyrole' && s.ext === '.mjs');
    const steadyStat = pvStats.find((s) => s.memberId === 'steady' && s.role === 'preverifyrole' && s.ext === '.mjs');
    check(crashyStat?.verifyRate === 10 && steadyStat?.verifyRate === 90, `pre-verify failures count in verifyRate (crashy=${crashyStat?.verifyRate}, steady=${steadyStat?.verifyRate})`);
    const rosterPv = await engine.listRoster(false);
    const pvPick = engine.resolveCandidateForQueued({
      requestedRole: 'preverifyrole', allowedFiles: ['src/next.mjs'], allowFallback: true, attempts: [],
    }, rosterPv);
    check(pvPick.member?.id === 'steady', `steady member outranks crashy member in resolveCandidateForQueued (got ${pvPick.member?.id})`);

    await engine.removeMember('custom-tool');
    const holderAfter = (await engine.listRoster()).find((m) => m.id === 'holder');
    check(holderAfter.fallbackTo === null, 'removeMember clears dangling fallbackTo pointer');
    db.close();
  }

  console.log('4. Smart role routing, auto-fallback & cycle protection');
  {
    const db = new CrewDb(path.join(tmpRoot, 'db-route'), { seedDefaults: false });
    const engine = new CrewEngine(db);
    const workDir = path.join(tmpRoot, 'route-work');
    fs.mkdirSync(workDir, { recursive: true });

    await engine.addMember({ id: 'm-a', driver: 'mock', roles: ['fix'], priority: 10, maxConcurrency: 1, fallbackTo: 'm-b' });
    await engine.addMember({ id: 'm-b', driver: 'mock', roles: ['fix'], priority: 20, maxConcurrency: 2, fallbackTo: 'm-a' });

    // 4a. Auto-fallback on rate_limit -> m-a enters cooldown -> m-b completes with verifyCommand
    const fbJob = await engine.dispatch({
      role: 'fix',
      repoPath: workDir,
      isolation: 'direct',
      prompt: 'Run task [MOCK_FAIL:rate_limit]',
      verifyCommand: 'node -e "process.exit(0)"',
    });
    // m-b will also see [MOCK_FAIL:rate_limit], so test one-way fail by using a second pair below.
    const fbCycle = await waitForJobTerminal(engine, fbJob.id);
    check(fbCycle.status === 'failed', 'cycle A->B->A terminates cleanly without infinite loop');
    check(fbCycle.attempts.length === 2, `cycle tried each unique member once (got ${fbCycle.attempts.length})`);

    // Clear cooldowns and verify explicit pre-flight reroute when primary is disabled/in cooldown
    await engine.updateMember('m-a', { clearCooldown: true, enabled: false });
    await engine.updateMember('m-b', { clearCooldown: true });
    const okJob = await engine.dispatch({
      memberId: 'm-a',
      repoPath: workDir,
      isolation: 'direct',
      prompt: 'Hello from fallback [MOCK_WRITE:routed.txt=ok]',
      allowFallback: true,
    });
    const okDone = await waitForJobTerminal(engine, okJob.id);
    check(okDone.status === 'completed' && okDone.memberId === 'm-b', 'disabled primary reroutes to fallbackTo m-b');
    check(fs.existsSync(path.join(workDir, 'routed.txt')), 'fallback worker wrote file');

    // 4b. Verification failure does NOT trigger fallback
    const verifyFailJob = await engine.dispatch({
      memberId: 'm-b',
      repoPath: workDir,
      isolation: 'direct',
      prompt: 'Do work',
      verifyCommand: 'node -e "process.exit(1)"',
      allowFallback: true,
    });
    const vfDone = await waitForJobTerminal(engine, verifyFailJob.id);
    check(vfDone.status === 'failed' && vfDone.errorKind === 'verification_failed', 'verify failure reports verification_failed');
    check(vfDone.attempts.length === 1, 'verify failure does not blindly re-run on fallback member');

    // 4c. Unreachable role member throws cleanly when no sibling has the role
    await engine.addMember({ id: 'm-missing', driver: 'generic-cli', binaryOverride: 'definitely-nonexistent-cli-xyz', roles: ['backup-test'], fallbackTo: 'm-b', priority: 1 });
    await engine.updateMember('m-missing', { enabled: true });
    await assert.rejects(
      () =>
        engine.dispatch({
          role: 'backup-test',
          repoPath: workDir,
          isolation: 'direct',
          prompt: 'Should reject cleanly',
        }),
      /No healthy crew member available/,
    );
    check(true, 'unreachable role member throws cleanly when no sibling has the role');
    db.close();
  }

  // Test mid-run failover cleanly using a tiny Node script that fails with 429 on first member, mock succeeds on second
  console.log('4d. Mid-run failover (rate_limit -> cooldown -> backup succeeds)');
  {
    const failScript = path.join(tmpRoot, 'fail-429.mjs');
    fs.writeFileSync(failScript, 'process.stderr.write("HTTP 429 rate limit exceeded\\n"); process.exit(1);\n', 'utf8');
    const db = new CrewDb(path.join(tmpRoot, 'db-midfb'), { seedDefaults: false });
    const engine = new CrewEngine(db);
    const workDir = path.join(tmpRoot, 'midfb-work');
    fs.mkdirSync(workDir, { recursive: true });

    await engine.addMember({
      id: 'primary-429',
      driver: 'generic-cli',
      binaryOverride: process.execPath,
      customArgs: [failScript],
      roles: ['coder'],
      priority: 10,
      fallbackTo: 'backup-ok',
    });
    await engine.addMember({
      id: 'backup-ok',
      driver: 'mock',
      roles: ['coder'],
      priority: 20,
    });

    const job = await engine.dispatch({
      role: 'coder',
      repoPath: workDir,
      isolation: 'direct',
      prompt: 'Implement feature [MOCK_WRITE:saved.txt=recovered]',
      verifyCommand: 'node -e "process.exit(0)"',
    });
    const done = await waitForJobTerminal(engine, job.id);
    check(done.status === 'completed', `mid-run failover succeeded (got ${done.status}: ${done.errorMessage})`);
    check(done.memberId === 'backup-ok', 'final owner is backup-ok');
    check(done.dispatchOpts.timeoutSec === 900, `a job without timeoutSec may run for 900s (got ${done.dispatchOpts.timeoutSec})`);
    check(done.attempts.length === 2, 'attempts records both primary failure and backup success');
    check(done.attempts[0].errorKind === 'rate_limit', 'attempt 1 classified as rate_limit');
    check(fs.existsSync(path.join(workDir, 'saved.txt')), 'backup wrote saved.txt');
    const primaryAfter = (await engine.listRoster()).find((m) => m.id === 'primary-429');
    check(primaryAfter.cooldownActive === true, 'primary-429 placed on cooldown after rate_limit');
    const events = engine.getEvents(job.id, 0, 50);
    check(events.some((e) => e.kind === 'fallback'), 'fallback event logged in job stream');
    db.close();
  }

  console.log('5. Git worktree lifecycle (diff, resume, merge, discard)');
  {
    const repoDir = initTempGitRepo('wt-repo');
    const db = new CrewDb(path.join(tmpRoot, 'db-wt'), { seedDefaults: false });
    const engine = new CrewEngine(db);
    await engine.addMember({ id: 'wt-worker', driver: 'mock', roles: ['dev'] });

    const j1 = await engine.dispatch({
      memberId: 'wt-worker',
      repoPath: repoDir,
      isolation: 'worktree',
      prompt: 'Write greeting [MOCK_WRITE:hello.txt=from-z-crew] [MOCK_WRITE:nested/sub/item.txt=deep]',
    });
    const j1Done = await waitForJobTerminal(engine, j1.id);
    check(j1Done.status === 'completed' && j1Done.branchName.startsWith('crew/'), 'worktree job completed on crew/ branch');
    const wtMember = (await engine.listRoster()).find((m) => m.id === 'wt-worker');
    check(wtMember?.stats?.wins >= 1 && wtMember.stats.totalJobs >= 1 && wtMember.stats.xp > 0 && wtMember.stats.level >= 1, 'RPG member stats updated after completed job');
    const diff = await engine.getDiff(j1.id);
    check(diff.changedFiles.includes('hello.txt'), 'getDiff lists hello.txt');
    check(diff.changedFiles.includes('nested/sub/item.txt'), 'getDiff lists nested untracked file via -uall');
    check(diff.diffText.includes('+deep'), 'getDiff includes nested untracked file content');

    const j1Resumed = await engine.resume(j1.id, { feedback: 'Also write [MOCK_WRITE:extra.txt=round2]' });
    check(j1Resumed.status === 'queued', 'resume re-queues job');
    check(j1Resumed.dispatchOpts.timeoutSec === 900, `a resumed job without timeoutSec may run for 900s (got ${j1Resumed.dispatchOpts.timeoutSec})`);
    const j1AfterResume = await waitForJobTerminal(engine, j1.id);
    check(j1AfterResume.status === 'completed' && j1AfterResume.changedFilesCount === 3, 'resumed job wrote extra.txt');

    const merged = await engine.finalize(j1.id, { action: 'merge' });
    check(merged.status === 'merged' && Boolean(merged.mergedCommit), 'finalize merge succeeded');
    check(fs.existsSync(path.join(repoDir, 'hello.txt')), 'hello.txt merged into main repo');
    check(fs.existsSync(path.join(repoDir, 'extra.txt')), 'extra.txt merged into main repo');

    const j2 = await engine.dispatch({
      memberId: 'wt-worker',
      repoPath: repoDir,
      isolation: 'worktree',
      prompt: 'Temp [MOCK_WRITE:throwaway.txt=bye]',
    });
    await waitForJobTerminal(engine, j2.id);
    const discarded = await engine.finalize(j2.id, { action: 'discard' });
    check(discarded.status === 'discarded', 'finalize discard succeeded');
    check(!fs.existsSync(path.join(repoDir, 'throwaway.txt')), 'discarded file not in main repo');

    const untrackedPath = path.join(repoDir, 'local-untracked.tmp');
    fs.writeFileSync(untrackedPath, 'keep me\n', 'utf8');
    const j3 = await engine.dispatch({
      memberId: 'wt-worker',
      repoPath: repoDir,
      isolation: 'worktree',
      prompt: 'After untracked [MOCK_WRITE:after-untracked.txt=ok]',
    });
    await waitForJobTerminal(engine, j3.id);
    const mergedWithUntracked = await engine.finalize(j3.id, { action: 'merge' });
    check(mergedWithUntracked.status === 'merged', 'merge succeeds with unrelated untracked file');
    check(fs.existsSync(path.join(repoDir, 'after-untracked.txt')), 'after-untracked.txt merged into main repo');
    check(fs.existsSync(untrackedPath), 'unrelated untracked file preserved after merge');

    const readmePath = path.join(repoDir, 'README.md');
    const origReadme = fs.readFileSync(readmePath, 'utf8');
    fs.writeFileSync(readmePath, `${origReadme}dirty tracked edit\n`, 'utf8');
    const j4 = await engine.dispatch({
      memberId: 'wt-worker',
      repoPath: repoDir,
      isolation: 'worktree',
      prompt: 'Blocked [MOCK_WRITE:blocked.txt=no]',
    });
    await waitForJobTerminal(engine, j4.id);
    await assert.rejects(
      () => engine.finalize(j4.id, { action: 'merge' }),
      /uncommitted changes/,
    );
    check(true, 'merge rejects when tracked file has uncommitted changes');
    fs.writeFileSync(readmePath, origReadme, 'utf8');
    await engine.finalize(j4.id, { action: 'discard' });
    db.close();
  }

  console.log('6. HTTP REST API + MCP stdio JSON-RPC integration');
  {
    const dataDir = path.join(tmpRoot, 'db-http');
    const db = new CrewDb(dataDir, { seedDefaults: true });
    const engine = new CrewEngine(db);
    const srv = await startHttpServer(engine, { port: 0 });
    try {
      const health = await (await fetch(`${srv.url}/api/health`)).json();
      check(health.ok && health.service === 'z-crew', 'HTTP /api/health responds ok');

      const officeHtml = await (await fetch(`${srv.url}/`)).text();
      check(
        officeHtml.includes('id="stage"') && officeHtml.includes('id="palette"') && officeHtml.includes('src="/next/next.mjs"') && officeHtml.includes('href="/classic"'),
        'Web UI serves the office view at / with a link to the classic view',
      );
      const officeJs = await (await fetch(`${srv.url}/next/next.mjs`)).text();
      const sceneJs = await (await fetch(`${srv.url}/next/scene.mjs`)).text();
      check(
        officeJs.includes("from './scene.mjs'") && officeJs.includes('/decide') && officeJs.includes('/api/merge-queue') && officeJs.includes('/api/inbox') && sceneJs.includes('export function buildScene'),
        'Office view modules are served and wired to decide, merge queue and inbox APIs',
      );
      const { buildScene } = await import(pathToFileURL(path.resolve(__dirname, '..', 'public', 'next', 'scene.mjs')).href);
      const officeScene = buildScene({
        agents: [{ id: 'a', driver: 'claude-cli', color: 'red', key: 'ready', level: 3, wave: true }, { id: 'b', driver: 'codex-cli', color: 'blue', key: 'cooldown', level: 1 }],
        crates: [{ id: 'j1', color: 'red', files: 2, safety: 'safe' }], tickets: [{ color: 'red' }], running: 0, queued: 1,
        stats: { bars: Array.from({ length: 24 }, () => ({ good: 1, bad: 0 })), caption: '24h' }, merges: 12,
        team: { seats: [{ id: 'a', driver: 'claude-cli', color: 'red', key: 'ready', level: 1 }], id: 'root-1', waiting: true },
        conveyor: [{ jobId: 'q1', status: 'merging', color: 'red' }, { jobId: 'q2', status: 'conflict', color: 'blue' }],
        mail: 3, star: { name: 'a', color: 'red', caption: '3 wins' }, weather: 'rain',
      });
      check(
        !/NaN|undefined/.test(officeScene.svg) && officeScene.svg.includes('class="rain"') && officeScene.svg.includes('data-mail') &&
          officeScene.svg.includes('class="frame-t"') && officeScene.svg.includes('table waiting') && Object.keys(officeScene.world.beltAt).join() === 'q1,q2',
        'Office scene renders belt, mailbox, star frame, weather and decision table without invalid coordinates',
      );
      const uiHtml = await (await fetch(`${srv.url}/classic`)).text();
      check(uiHtml.includes('Z-Crew Tactical HQ'), 'Web UI serves the classic index.html at /classic');
      check(
        uiHtml.includes('commandFloor') &&
          uiHtml.includes('questTracker') &&
          uiHtml.includes('commandDock') &&
          uiHtml.includes('inspectorDrawer') &&
          uiHtml.includes('hqMergeBeacon') &&
          uiHtml.includes('roomFxLayer') &&
          uiHtml.includes('roomPacketsLayer') &&
          uiHtml.includes('roomLabelsLayer') &&
          uiHtml.includes('batchOverlapWarning') &&
          uiHtml.includes('confirmDetails') &&
          uiHtml.includes('type="module"'),
        'Web UI index.html exposes 100vh game shell, tracker, dock, drawer, FX & safety hooks',
      );
      const uiEntryJs = await (await fetch(`${srv.url}/app.js`)).text();
      check(uiEntryJs.includes('./js/main.js'), 'Web UI app.js loads ES module main.js');

      const [mainJs, floorJs, inspectorJs, spritesJs, trackerJs, dockJs, sseJs, viewsJs] = await Promise.all([
        (await fetch(`${srv.url}/js/main.js`)).text(),
        (await fetch(`${srv.url}/js/floor.js`)).text(),
        (await fetch(`${srv.url}/js/inspector.js`)).text(),
        (await fetch(`${srv.url}/js/sprites.js`)).text(),
        (await fetch(`${srv.url}/js/quest-tracker.js`)).text(),
        (await fetch(`${srv.url}/js/command-dock.js`)).text(),
        (await fetch(`${srv.url}/js/sse.js`)).text(),
        (await fetch(`${srv.url}/js/views.js`)).text(),
      ]);
      check(
        mainJs.includes('isImeComposing') &&
          floorJs.includes('fireDispatchPacket') &&
          floorJs.includes('spawnStationFx') &&
          floorJs.includes('scheduleCableRedraw') &&
          floorJs.includes('patchOperatorSpeechBubble') &&
          inspectorJs.includes('selectJobSeq') &&
          inspectorJs.includes('loadDiffSeq') &&
          inspectorJs.includes('diff-file-group') &&
          inspectorJs.includes('isFileInScope') &&
          inspectorJs.includes('renderProofStrip') &&
          spritesJs.includes('createWorkstationSprite') &&
          trackerJs.includes('Merge Verified') &&
          dockJs.includes('rememberRepo') &&
          sseJs.includes('evt.seq ?? evt.id') &&
          viewsJs.includes('tr.draggable = !job.team'),
        'Web UI ES modules expose RPG FX, IME guard, race guards, scope warnings, proof strip, seq dedupe & team drag guard',
      );
      const uiCss = await (await fetch(`${srv.url}/app.css`)).text();
      check(
        uiCss.includes('.command-floor') &&
          uiCss.includes('.quest-tracker') &&
          uiCss.includes('.command-dock') &&
          uiCss.includes('.inspector-drawer') &&
          uiCss.includes('.diff-file-group') &&
          uiCss.includes('.fx-float'),
        'Web UI app.css defines game floor, floating tracker, dock, drawer, diff & RPG FX styles',
      );
      const uiTokens = await (await fetch(`${srv.url}/tokens.css`)).text();
      check(
        uiTokens.includes('--cable-merge') &&
          uiTokens.includes('--packet-pulse') &&
          uiTokens.includes('--xp-gold-fg') &&
          uiTokens.includes('--hud-surface'),
        'Web UI tokens.css defines cable, packet, RPG gold & HUD surface tokens',
      );

      const addRes = await fetch(`${srv.url}/api/roster`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'api-mock', driver: 'mock', roles: ['smoke'], priority: 5 }),
      });
      check(addRes.status === 201, 'POST /api/roster creates member');

      // Talk to MCP server over stdio attached to srv.port
      const child = spawn(process.execPath, [mcpServerPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ZCREW_PORT: String(srv.port), ZCREW_DATA_DIR: dataDir },
      });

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

      const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
      check(init.result?.serverInfo?.name === 'z-crew', 'MCP initialize returns z-crew');
      const list = await rpc('tools/list', {});
      const toolNames = (list.result?.tools || []).map((t) => t.name);
      for (const name of ['zcrew_dispatch', 'zcrew_dispatch_wave']) {
        const timeout = list.result.tools.find((t) => t.name === name)?.inputSchema.properties.timeoutSec;
        check(/default: 900/.test(timeout?.description ?? ''), `${name} tells the caller the default job timeout`);
      }
      check(toolNames.length === 19, `MCP exposes 19 tools (got ${toolNames.length})`);
      check(
        toolNames.includes('zcrew_roster_add') &&
          toolNames.includes('zcrew_dispatch') &&
          toolNames.includes('zcrew_dispatch_wave') &&
          toolNames.includes('zcrew_wait') &&
          toolNames.includes('zcrew_gc') &&
          toolNames.includes('zcrew_wave_note') &&
          toolNames.includes('zcrew_team_decide') &&
          toolNames.includes('zcrew_merge_queue') &&
          toolNames.includes('zcrew_inbox'),
        'MCP exposes roster, dispatch, dispatch_wave, wait, gc, wave_note, team_decide, merge_queue, and inbox tools',
      );

      const rosterCall = await rpc('tools/call', { name: 'zcrew_roster_list', arguments: {} });
      const rosterPayload = JSON.parse(rosterCall.result.content[0].text);
      check(rosterPayload.some((m) => m.id === 'api-mock'), 'MCP zcrew_roster_list sees api-mock');

      const dispWork = path.join(tmpRoot, 'mcp-work');
      fs.mkdirSync(dispWork, { recursive: true });
      const dispCall = await rpc('tools/call', {
        name: 'zcrew_dispatch',
        arguments: {
          role: 'smoke',
          repoPath: dispWork,
          isolation: 'direct',
          waveId: 'wave-smoke-1',
          parentTitle: 'Smoke Wave Operation',
          allowedFiles: ['mcp.txt'],
          prompt: 'Hi [MOCK_WRITE:mcp.txt=done]',
        },
      });
      const dispPayload = JSON.parse(dispCall.result.content[0].text);
      check(dispPayload.memberId === 'api-mock', 'MCP zcrew_dispatch routed by role to api-mock');
      check(
        dispPayload.waveId === 'wave-smoke-1' && dispPayload.parentTitle === 'Smoke Wave Operation',
        'MCP zcrew_dispatch round-trips waveId and parentTitle',
      );
      const mcpWaitCall = await rpc('tools/call', {
        name: 'zcrew_wait',
        arguments: { waveId: 'wave-smoke-1', mode: 'all', timeoutSec: 10 },
      });
      const mcpWaitPayload = JSON.parse(mcpWaitCall.result.content[0].text);
      check(
        mcpWaitPayload.settled === true &&
          mcpWaitPayload.timedOut === false &&
          mcpWaitPayload.jobs?.length === 1 &&
          mcpWaitPayload.jobs[0].id === dispPayload.jobId,
        'MCP zcrew_wait settles immediately for completed wave',
      );
      const mcpDone = await waitForJobTerminal(engine, dispPayload.jobId);
      check(mcpDone.status === 'completed' && fs.existsSync(path.join(dispWork, 'mcp.txt')), 'MCP dispatched job completed');

      const waveOverlapCall = await rpc('tools/call', {
        name: 'zcrew_dispatch_wave',
        arguments: {
          repoPath: dispWork,
          isolation: 'direct',
          slices: [
            { role: 'smoke', allowedFiles: ['dup.txt'], prompt: 'Slice A [MOCK_WRITE:dup.txt=a]' },
            { role: 'smoke', allowedFiles: ['dup.txt'], prompt: 'Slice B [MOCK_WRITE:dup.txt=b]' },
          ],
        },
      });
      check(waveOverlapCall.result?.isError === true, 'MCP zcrew_dispatch_wave rejects overlapping allowedFiles');

      const waveCall = await rpc('tools/call', {
        name: 'zcrew_dispatch_wave',
        arguments: {
          repoPath: dispWork,
          waveId: 'wave-batch-mcp',
          parentTitle: 'Batch Wave Smoke',
          isolation: 'direct',
          slices: [
            { role: 'smoke', allowedFiles: ['wa.txt'], prompt: 'Slice A [MOCK_WRITE:wa.txt=a]' },
            { role: 'smoke', allowedFiles: ['wb.txt'], prompt: 'Slice B [MOCK_WRITE:wb.txt=b]' },
          ],
        },
      });
      const wavePayload = JSON.parse(waveCall.result.content[0].text);
      check(wavePayload.waveId === 'wave-batch-mcp' && wavePayload.count === 2 && wavePayload.jobs?.length === 2, 'MCP zcrew_dispatch_wave created 2 disjoint jobs');
      const waveWaitCall = await rpc('tools/call', {
        name: 'zcrew_wait',
        arguments: { waveId: 'wave-batch-mcp', mode: 'all', timeoutSec: 10 },
      });
      const waveWaitPayload = JSON.parse(waveWaitCall.result.content[0].text);
      check(
        waveWaitPayload.settled === true &&
          waveWaitPayload.jobs?.length === 2 &&
          fs.existsSync(path.join(dispWork, 'wa.txt')) &&
          fs.existsSync(path.join(dispWork, 'wb.txt')),
        'MCP zcrew_wait settled both wave slices',
      );

      const getCall = await rpc('tools/call', { name: 'zcrew_get_job', arguments: { jobId: dispPayload.jobId } });
      const getPayload = JSON.parse(getCall.result.content[0].text);
      check(
        getPayload.waveId === 'wave-smoke-1' &&
          getPayload.parentTitle === 'Smoke Wave Operation' &&
          Array.isArray(getPayload.allowedFiles) &&
          getPayload.allowedFiles[0] === 'mcp.txt' &&
          getPayload.proof &&
          getPayload.proof.verify?.status === 'skipped',
        'MCP zcrew_get_job returns waveId, parentTitle, allowedFiles, and proof packet',
      );

      // Legacy DB auto-migration test (missing wave_id & parent_title)
      const legacyDir = path.join(tmpRoot, 'db-legacy');
      fs.mkdirSync(legacyDir, { recursive: true });
      const legacyRaw = new DatabaseSync(path.join(legacyDir, 'z-crew.db'));
      legacyRaw.exec(`
        CREATE TABLE jobs (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          member_id TEXT NOT NULL,
          driver TEXT NOT NULL,
          requested_role TEXT,
          allow_fallback INTEGER NOT NULL DEFAULT 1,
          attempts_json TEXT NOT NULL DEFAULT '[]',
          error_kind TEXT,
          repo_path TEXT NOT NULL,
          working_dir TEXT NOT NULL,
          worktree_path TEXT,
          branch_name TEXT,
          base_branch TEXT,
          isolation TEXT NOT NULL,
          permission_mode TEXT NOT NULL,
          model TEXT,
          prompt TEXT NOT NULL,
          allowed_files_json TEXT,
          verify_command TEXT,
          status TEXT NOT NULL,
          session_id TEXT,
          summary TEXT,
          error_message TEXT,
          exit_code INTEGER,
          verify_exit_code INTEGER,
          verify_output TEXT,
          changed_files_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          started_at TEXT,
          finished_at TEXT,
          updated_at TEXT NOT NULL
        );
      `);
      legacyRaw.close();
      const migratedDb = new CrewDb(legacyDir, { seedDefaults: false });
      try {
        const cols = new Set(
          migratedDb.db
            .prepare('PRAGMA table_info(jobs)')
            .all()
            .map((c) => String(c.name)),
        );
        check(cols.has('wave_id') && cols.has('parent_title'), 'Legacy jobs table auto-migrates wave_id & parent_title');
      } finally {
        migratedDb.close();
      }

      const rmCall = await rpc('tools/call', { name: 'zcrew_roster_remove', arguments: { id: 'api-mock' } });
      check(!rmCall.result.isError, 'MCP zcrew_roster_remove removed api-mock');

      child.stdin.end();
      await new Promise((r) => child.once('close', r));
    } finally {
      await srv.close();
      db.close();
    }
  }

  console.log(`\nPASS: z-crew test suite (${passed} assertions)`);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
