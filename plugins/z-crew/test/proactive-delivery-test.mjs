import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine } from '../scripts/lib/crew-engine.mjs';
import { startHttpServer } from '../scripts/lib/http-server.mjs';
import { INBOX_HINT_FILENAME, readInboxHintFile } from '../scripts/lib/inbox.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mcpServerPath = path.resolve(__dirname, '..', 'scripts', 'mcp-server.mjs');
const cliPath = path.resolve(__dirname, '..', 'scripts', 'cli.mjs');
const hookPath = path.resolve(__dirname, '..', 'scripts', 'crew-hook.mjs');

function initGitRepo(repoDir) {
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'test@zcrew.local'], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'Z-Crew Test'], { cwd: repoDir, stdio: 'pipe' });
  fs.writeFileSync(path.join(repoDir, 'README.md'), 'init\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['commit', '-m', 'chore: init'], { cwd: repoDir, stdio: 'pipe' });
}

async function createRig({ withGit = false } = {}) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zcrew-proactive-'));
  const repoDir = path.join(tmpRoot, 'repo');
  const dataDir = path.join(tmpRoot, 'data');
  if (withGit) initGitRepo(repoDir);
  else fs.mkdirSync(repoDir, { recursive: true });

  const db = new CrewDb(dataDir, { seedDefaults: false });
  const engine = new CrewEngine(db);
  await engine.addMember({
    id: 'mock-dev',
    displayName: 'Mock Dev',
    driver: 'mock',
    roles: ['bugfix', 'edit'],
    maxConcurrency: 4,
    priority: 10,
  });
  const srv = await startHttpServer(engine, { port: 0 });
  return {
    tmpRoot,
    repoDir,
    dataDir,
    db,
    engine,
    srv,
    async close() {
      await engine.shutdown();
      await srv.close();
      db.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

function runHook(phase, payload, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [hookPath, phase], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d.toString('utf8')));
    child.stderr.on('data', (d) => (stderr += d.toString('utf8')));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(JSON.stringify(payload));
  });
}

test('crew_inbox persists job_completed, job_failed, wave_settled, syncs hint file, and acks via API', async () => {
  const rig = await createRig();
  try {
    const wave = await rig.engine.dispatchWave({
      repoPath: rig.repoDir,
      waveId: 'wave-inbox-1',
      isolation: 'direct',
      sessionKey: 'sess-alpha',
      slices: [
        { memberId: 'mock-dev', title: 'OK slice', allowedFiles: ['a.txt'], prompt: 'Done ok' },
        { memberId: 'mock-dev', title: 'Fail slice', allowedFiles: ['b.txt'], prompt: '[MOCK_FAIL:runtime] boom' },
      ],
    });
    assert.equal(wave.count, 2);

    const waited = await rig.engine.waitForJobs({ waveId: 'wave-inbox-1', mode: 'all', timeoutMs: 10_000 });
    assert.equal(waited.settled, true);

    const res = await fetch(`${rig.srv.url}/api/inbox?unacked=1&sessionKey=sess-alpha`);
    assert.equal(res.status, 200);
    const body = await res.json();
    const kinds = body.items.map((it) => it.kind);
    assert.ok(kinds.includes('job_completed'), `expected job_completed in ${kinds}`);
    assert.ok(kinds.includes('job_failed'), `expected job_failed in ${kinds}`);
    assert.ok(kinds.includes('wave_settled'), `expected wave_settled in ${kinds}`);
    assert.equal(body.items.filter((it) => it.kind === 'wave_settled').length, 1);

    const hintPath = path.join(rig.dataDir, INBOX_HINT_FILENAME);
    assert.equal(fs.existsSync(hintPath), true);
    const hints = readInboxHintFile(rig.dataDir, { repoPath: rig.repoDir, sessionKey: 'sess-alpha' });
    assert.equal(hints.length, body.items.length);

    const ackRes = await fetch(`${rig.srv.url}/api/inbox/ack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ waveId: 'wave-inbox-1' }),
    });
    assert.equal(ackRes.status, 200);
    const ackBody = await ackRes.json();
    assert.equal(ackBody.acked, body.items.length);

    const afterHints = readInboxHintFile(rig.dataDir, { repoPath: rig.repoDir, sessionKey: 'sess-alpha' });
    assert.equal(afterHints.length, 0);
  } finally {
    await rig.close();
  }
});

test('onComplete enqueue_merge automatically merges verified worktree job and records merge_completed', async () => {
  const rig = await createRig({ withGit: true });
  try {
    const job = await rig.engine.dispatch({
      memberId: 'mock-dev',
      repoPath: rig.repoDir,
      isolation: 'worktree',
      allowedFiles: ['hello.txt'],
      verifyCommand: 'node -e "process.exit(0)"',
      onComplete: 'enqueue_merge',
      mergeStrategy: 'squash',
      sessionKey: 'sess-merge',
      prompt: 'Create file [MOCK_WRITE:hello.txt=hi-there]',
    });

    const mergeRes = await (async () => {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const items = rig.engine.listMergeQueue({ jobId: job.id });
        if (items.length > 0 && items[0].status === 'merged') return items[0];
        await new Promise((r) => setTimeout(r, 80));
      }
      throw new Error('Timed out waiting for auto-merge to complete');
    })();

    assert.equal(mergeRes.status, 'merged');
    assert.ok(mergeRes.mergedCommit);
    assert.equal(fs.readFileSync(path.join(rig.repoDir, 'hello.txt'), 'utf8').trim(), 'hi-there');

    const inbox = rig.engine.listInbox({ jobId: job.id, unackedOnly: true });
    assert.equal(inbox.length, 1, `expected only merge_completed, got ${JSON.stringify(inbox.map((i) => i.kind))}`);
    assert.equal(inbox[0].kind, 'merge_completed');
  } finally {
    await rig.close();
  }
});

test('waitForJobs earlyExitOn exits mode=all immediately when a sibling fails', async () => {
  const rig = await createRig();
  try {
    const wave = await rig.engine.dispatchWave({
      repoPath: rig.repoDir,
      waveId: 'wave-early-1',
      isolation: 'direct',
      slices: [
        { memberId: 'mock-dev', title: 'Slow', allowedFiles: ['slow.txt'], prompt: '[MOCK_SLEEP:2500] slow' },
        { memberId: 'mock-dev', title: 'Fast fail', allowedFiles: ['fast.txt'], prompt: '[MOCK_FAIL:runtime] fail fast' },
      ],
    });
    assert.equal(wave.count, 2);

    const started = Date.now();
    const res = await rig.engine.waitForJobs({
      waveId: 'wave-early-1',
      mode: 'all',
      earlyExitOn: ['awaiting_decision', 'failed'],
      timeoutMs: 8000,
    });
    const elapsedMs = Date.now() - started;
    assert.equal(res.settled, true);
    assert.equal(res.earlyExit, true);
    assert.equal(res.earlyExitReason, 'failed');
    assert.equal(res.earlyExitJobIds.length, 1);
    assert.ok(elapsedMs < 2000, `expected early exit before slow job finished (elapsed=${elapsedMs}ms)`);

    // Clean up slow job
    await rig.engine.cancel(wave.jobs[0].id).catch(() => {});
  } finally {
    await rig.close();
  }
});

test('MCP server supports claude/channel push, resources/subscribe, progress, piggyback, and session isolation', async () => {
  const rig = await createRig();
  const child = spawn(process.execPath, [mcpServerPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ZCREW_PORT: String(rig.srv.port),
      ZCREW_DATA_DIR: rig.dataDir,
      ZCREW_CHANNEL: '1',
      ZCREW_SESSION_KEY: 'boss-session-A',
      CLAUDE_SESSION_ID: 'boss-session-A',
      ANTIGRAVITY_CONVERSATION_ID: '',
    },
  });

  const pending = new Map();
  const notifications = [];
  let nextId = 1;
  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.id !== undefined && msg.id !== null && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    } else if (msg.method) {
      notifications.push(msg);
    }
  });

  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`MCP timeout for ${method}`)), 10_000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  try {
    const init = await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'claude-code', version: '1.0.0' },
    });
    assert.ok(init.result.capabilities.experimental?.['claude/channel']);
    assert.equal(init.result.capabilities.resources?.subscribe, true);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

    const sub = await rpc('resources/subscribe', { uri: 'zcrew://inbox' });
    assert.ok(sub.result !== undefined);

    // Foreign job dispatched directly to daemon with a different sessionKey must NOT push here.
    const foreign = await rig.engine.dispatch({
      memberId: 'mock-dev',
      repoPath: rig.repoDir,
      isolation: 'direct',
      sessionKey: 'boss-session-B',
      prompt: 'foreign task',
    });
    await rig.engine.waitForJobs({ jobIds: [foreign.id], timeoutMs: 8000 });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(
      notifications.filter((n) => n.method === 'notifications/claude/channel' && n.params?.meta?.job_id === foreign.id).length,
      0,
      'cross-session push must not leak to boss-session-A',
    );

    // Own job dispatched through MCP must push channel + resource updated.
    const dispatchRes = await rpc('tools/call', {
      name: 'zcrew_dispatch',
      arguments: {
        memberId: 'mock-dev',
        repoPath: rig.repoDir,
        isolation: 'direct',
        prompt: '[MOCK_SLEEP:250] own task',
      },
    });
    const dispatched = JSON.parse(dispatchRes.result.content[0].text);
    assert.ok(dispatched.jobId);

    const waitRes = await rpc('tools/call', {
      name: 'zcrew_wait',
      arguments: { jobIds: [dispatched.jobId], timeoutSec: 10 },
      _meta: { progressToken: 'wait-tok-1' },
    });
    const waited = JSON.parse(waitRes.result.content[0].text);
    assert.equal(waited.settled, true);

    await new Promise((r) => setTimeout(r, 150));
    const channelPush = notifications.find(
      (n) => n.method === 'notifications/claude/channel' && n.params?.meta?.job_id === dispatched.jobId,
    );
    assert.ok(channelPush, 'expected proactive notifications/claude/channel push for own job');
    assert.ok(
      notifications.some((n) => n.method === 'notifications/resources/updated' && n.params?.uri === 'zcrew://inbox'),
      'expected notifications/resources/updated for zcrew://inbox',
    );
    assert.ok(
      notifications.some(
        (n) => n.method === 'notifications/progress' && n.params?.progressToken === 'wait-tok-1',
      ),
      'expected notifications/progress during zcrew_wait',
    );

    // Verify zcrew_inbox tool + resources/read
    const inboxTool = await rpc('tools/call', { name: 'zcrew_inbox', arguments: { action: 'list', unackedOnly: false } });
    const inboxData = JSON.parse(inboxTool.result.content[0].text);
    assert.ok(inboxData.items.some((it) => it.jobId === dispatched.jobId));

    const resRead = await rpc('resources/read', { uri: 'zcrew://inbox' });
    assert.ok(resRead.result.contents[0].text.includes('"items"'));

    // Piggyback check: dispatch second job, wait directly via engine, then call zcrew_list_jobs (array) & zcrew_dispatch (object).
    const own2 = await rig.engine.dispatch({
      memberId: 'mock-dev',
      repoPath: rig.repoDir,
      isolation: 'direct',
      sessionKey: 'boss-session-A',
      prompt: 'piggyback test',
    });
    await rig.engine.waitForJobs({ jobIds: [own2.id], timeoutMs: 8000 });
    const listRes = await rpc('tools/call', { name: 'zcrew_list_jobs', arguments: { limit: 10 } });
    assert.ok(Array.isArray(JSON.parse(listRes.result.content[0].text)), 'zcrew_list_jobs keeps primary JSON array contract');
    assert.ok(listRes.result.content[1]?.text?.includes(own2.id), 'zcrew_list_jobs piggybacks inbox banner in content[1]');
    const piggybackDispatch = await rpc('tools/call', {
      name: 'zcrew_dispatch',
      arguments: { memberId: 'mock-dev', repoPath: rig.repoDir, isolation: 'direct', prompt: 'piggyback obj' },
    });
    const piggyParsed = JSON.parse(piggybackDispatch.result.content[0].text);
    assert.ok(Array.isArray(piggyParsed._pendingInbox) && piggyParsed._pendingInbox.some((it) => it.jobId === own2.id));
    await rig.engine.waitForJobs({ jobIds: [piggyParsed.jobId], timeoutMs: 8000 });

    // Close stdin and assert clean prompt exit (no hanging SSE handle).
    const exitCode = await new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        child.kill();
        reject(new Error('MCP server did not exit cleanly on stdin EOF'));
      }, 3000);
      child.once('close', (code) => {
        clearTimeout(t);
        resolve(code);
      });
      child.stdin.end();
    });
    assert.equal(exitCode, 0);
  } finally {
    rl.close();
    try {
      child.kill();
    } catch {
      // already exited
    }
    await rig.close();
  }
});

test('cli.mjs watch waits via SSE, exits 0 on completion, and acks inbox', async () => {
  const rig = await createRig();
  try {
    const wave = await rig.engine.dispatchWave({
      repoPath: rig.repoDir,
      waveId: 'wave-watch-1',
      isolation: 'direct',
      slices: [{ memberId: 'mock-dev', title: 'Watch me', allowedFiles: ['w.txt'], prompt: '[MOCK_SLEEP:300] done' }],
    });
    assert.equal(wave.count, 1);

    const out = await new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [cliPath, 'watch', '--wave', 'wave-watch-1', '--ack', '--timeout', '15', '--port', String(rig.srv.port)],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d.toString('utf8')));
      child.stderr.on('data', (d) => (stderr += d.toString('utf8')));
      child.on('close', (code) => {
        if (code !== 0) reject(new Error(`cli watch exited ${code}: ${stderr}`));
        else resolve(stdout);
      });
    });

    const parsed = JSON.parse(out);
    assert.equal(parsed.settled, true);
    assert.equal(parsed.timedOut, false);
    assert.equal(parsed.jobs[0].status, 'completed');
    assert.equal(rig.engine.listInbox({ waveId: 'wave-watch-1', unackedOnly: true }).length, 0);
  } finally {
    await rig.close();
  }
});

test('crew-hook.mjs handles empty fast-path, host formats, dedupe, and stop loop guards', async () => {
  const rig = await createRig();
  const env = { ZCREW_DATA_DIR: rig.dataDir };
  try {
    // 1. Empty fast-path
    const emptyAgy = await runHook('stop', { workspacePaths: [rig.repoDir], conversationId: 'c1' }, env);
    assert.equal(emptyAgy.code, 0);
    assert.deepEqual(JSON.parse(emptyAgy.stdout), { decision: 'allow' });

    const emptyClaude = await runHook('post', { cwd: rig.repoDir, tool_name: 'Bash' }, env);
    assert.equal(emptyClaude.code, 0);
    assert.equal(emptyClaude.stdout.trim(), '');

    // 2. Populate inbox item for repoDir
    const job = await rig.engine.dispatch({
      memberId: 'mock-dev',
      repoPath: rig.repoDir,
      isolation: 'direct',
      prompt: 'hook check',
    });
    await rig.engine.waitForJobs({ jobIds: [job.id], timeoutMs: 8000 });

    // SessionStart formats
    const agyStart = JSON.parse(
      (await runHook('session-start', { workspacePaths: [rig.repoDir], conversationId: 'c1' }, env)).stdout,
    );
    assert.ok(agyStart.injectSteps?.[0]?.systemMessage?.systemMessage?.includes('[z-crew inbox]'));

    const claudeStart = JSON.parse(
      (await runHook('session-start', { cwd: rig.repoDir, session_id: 's1' }, env)).stdout,
    );
    assert.ok(claudeStart.hookSpecificOutput?.additionalContext?.includes('[z-crew inbox]'));

    const cursorStart = JSON.parse(
      (await runHook('session-start', { hook_event_name: 'sessionStart', workspace_roots: [rig.repoDir] }, env)).stdout,
    );
    assert.ok(cursorStart.additionalContext?.includes('[z-crew inbox]'));

    // PostToolUse skips zcrew_* tools
    const skipZcrew = await runHook('post', { cwd: rig.repoDir, session_id: 's1', tool_name: 'mcp__z-crew__zcrew_list_jobs' }, env);
    assert.equal(skipZcrew.stdout.trim(), '');

    // PostToolUse fires once for non-zcrew tool, then dedupes
    const claudePost1 = JSON.parse(
      (await runHook('post', { cwd: rig.repoDir, session_id: 's1', tool_name: 'Bash' }, env)).stdout,
    );
    assert.ok(claudePost1.hookSpecificOutput?.additionalContext?.includes('[z-crew inbox]'));
    const claudePost2 = await runHook('post', { cwd: rig.repoDir, session_id: 's1', tool_name: 'Bash' }, env);
    assert.equal(claudePost2.stdout.trim(), '');

    // Stop respects continuationActive & fires once per batch
    const agyCont = JSON.parse(
      (await runHook('stop', { workspacePaths: [rig.repoDir], conversationId: 'c1', continuationActive: true }, env)).stdout,
    );
    assert.deepEqual(agyCont, { decision: 'allow' });

    const agyStop1 = JSON.parse(
      (await runHook('stop', { workspacePaths: [rig.repoDir], conversationId: 'c1' }, env)).stdout,
    );
    assert.equal(agyStop1.decision, 'continue');
    assert.ok(agyStop1.reason.includes('[z-crew inbox]'));

    const agyStop2 = JSON.parse(
      (await runHook('stop', { workspacePaths: [rig.repoDir], conversationId: 'c1' }, env)).stdout,
    );
    assert.deepEqual(agyStop2, { decision: 'allow' });

    const cursorStop = JSON.parse(
      (await runHook('stop', { hook_event_name: 'stop', workspace_roots: [rig.repoDir], conversation_id: 'cur1' }, env)).stdout,
    );
    assert.ok(cursorStop.followup_message?.includes('[z-crew inbox]'));
  } finally {
    await rig.close();
  }
});
