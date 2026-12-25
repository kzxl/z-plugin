import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine } from '../scripts/lib/crew-engine.mjs';
import { getDriver, isExplicitAccount } from '../scripts/lib/drivers.mjs';

const execFileAsync = promisify(execFile);

// Stands in for `aip exec|resume ... --stream`: profile "limited" is refused like a cooldown.
const FAKE_AIP = `
const args = process.argv.slice(2);
const out = (o) => console.log(JSON.stringify(o));
let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  const resume = args[0] === 'resume';
  const profile = resume ? 'work' : args[2];
  if (profile === 'limited') {
    out({ type: 'aip.result', status: 'refused', error: 'profile codex/limited is in cooldown (rate_limited): usage limit, quota exceeded', errorKind: 'rate_limited', retryAfterSec: 3600 });
    process.exit(1);
  }
  const id = resume ? 'task-2' : 'task-1';
  out({ type: 'aip.task', task: { id, tool: 'codex', profile, sandbox: args[args.indexOf('--sandbox') + 1] } });
  out({ type: 'thread.started', thread_id: 'codex-thread' });
  out({ type: 'aip.heartbeat', status: 'running' });
  out({ type: 'item.completed', item: { type: 'agent_message', text: 'working' } });
  out({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } });
  out({ type: 'aip.result', status: 'succeeded', task: { id, lastMessage: (resume ? 'resumed: ' : 'done: ') + args.join(' ') } });
});
`;

async function createEnv(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-aip-'));
  const repo = path.join(root, 'repo');
  await fs.mkdir(repo);
  const git = (...args) => execFileAsync('git', args, { cwd: repo, windowsHide: true });
  await git('init', '-b', 'main');
  await git('config', 'user.name', 'Crew Test');
  await git('config', 'user.email', 'test@zcrew.local');
  await fs.writeFile(path.join(repo, 'README.md'), '# test\n', 'utf8');
  await git('add', 'README.md');
  await git('commit', '-m', 'init');

  const script = path.join(root, 'fake-aip.mjs');
  await fs.writeFile(script, FAKE_AIP, 'utf8');
  let bin = script;
  if (process.platform === 'win32') {
    bin = path.join(root, 'aip.cmd');
    await fs.writeFile(bin, `@"${process.execPath}" "${script}" %*\r\n`, 'utf8');
  } else {
    bin = path.join(root, 'aip');
    await fs.writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  }
  const db = new CrewDb(path.join(root, 'data'), { seedDefaults: false });
  const engine = new CrewEngine(db);
  t.after(async () => {
    await engine.shutdown();
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  return { repo, engine, bin };
}

test('aip driver builds exec/resume invocations and never grants full access', () => {
  const d = getDriver('aip-cli');
  const member = { id: 'codex-work', driver: 'aip-cli', customArgs: ['codex/work'] };
  assert.equal(isExplicitAccount(member), true);
  assert.equal(isExplicitAccount({ driver: 'codex-cli' }), false);
  const inv = d.buildInvocation({ prompt: 'p', cwd: 'E:/repo x', permissionMode: 'read_only', model: 'gpt-5' }, 'aip', member);
  assert.deepEqual(inv.args, ['exec', 'codex', 'work', '--stream', '--cwd', 'E:/repo x', '--sandbox', 'read-only', '--model', 'gpt-5', '-']);
  assert.equal(inv.stdinText, 'p');
  const res = d.buildInvocation({ prompt: 'more', cwd: '.', permissionMode: 'auto_edit', sessionId: 'task-1' }, 'aip', member);
  assert.deepEqual(res.args, ['resume', 'task-1', '--stream', '-']);
  assert.throws(() => d.buildInvocation({ prompt: 'p', cwd: '.', permissionMode: 'full' }, 'aip', member), /full access/);
  assert.throws(() => d.buildInvocation({ prompt: 'p', cwd: '.', permissionMode: 'auto_edit' }, 'aip', { id: 'x', customArgs: [] }), /customArgs/);

  const started = d.parseOutputLine(JSON.stringify({ type: 'aip.task', task: { id: 'task-1', tool: 'codex', profile: 'work' } }));
  assert.equal(started.sessionId, 'task-1');
  assert.equal(d.parseOutputLine(JSON.stringify({ type: 'thread.started', thread_id: 'x' })).sessionId, undefined);
  const refused = d.parseOutputLine(JSON.stringify({ type: 'aip.result', status: 'refused', error: 'cooldown', errorKind: 'rate_limited' }));
  assert.deepEqual(refused.workerError, { kind: 'rate_limit', message: 'cooldown' });
});

test('aip member runs, resumes through the aip task id, and fails on its own limit without rerouting', async (t) => {
  const { repo, engine, bin } = await createEnv(t);
  await assert.rejects(engine.addMember({ id: 'bad', driver: 'aip-cli', binaryOverride: bin }), /customArgs/);
  await assert.rejects(
    engine.addMember({ id: 'bad', driver: 'aip-cli', binaryOverride: bin, customArgs: ['codex/work'], fallbackTo: 'spare' }),
    /fallbackTo/,
  );
  await engine.addMember({ id: 'codex-work', driver: 'aip-cli', binaryOverride: bin, customArgs: ['codex/work'], roles: ['dev'] });
  await engine.addMember({ id: 'codex-limited', driver: 'aip-cli', binaryOverride: bin, customArgs: ['codex/limited'], roles: ['dev'] });
  await engine.addMember({ id: 'spare', driver: 'mock', roles: ['dev'], fallbackTo: 'codex-work' });

  const ok = await engine.dispatch({ memberId: 'codex-work', repoPath: repo, isolation: 'direct', prompt: 'hello' });
  const settle = async (id) => {
    await engine.waitForJobs({ jobIds: [id], timeoutMs: 20_000 });
    return engine.getJob(id);
  };
  let done = await settle(ok.id);
  assert.equal(done.status, 'completed');
  assert.match(done.summary, /^done: exec codex work --stream --cwd .+ --sandbox workspace-write -$/);
  assert.equal(done.sessionId, 'task-1');
  assert.equal(done.usage?.inputTokens, 10);

  await engine.resume(ok.id, { feedback: 'and tests' });
  done = await settle(ok.id);
  assert.equal(done.status, 'completed');
  assert.match(done.summary, /^resumed: resume task-1 --stream -$/);

  const limited = await engine.dispatch({ memberId: 'codex-limited', repoPath: repo, isolation: 'direct', allowFallback: true, prompt: 'x' });
  const failed = await settle(limited.id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.errorKind, 'rate_limit');
  assert.match(failed.errorMessage, /cooldown/);
  assert.equal(failed.memberId, 'codex-limited');
  assert.equal(failed.attempts.length, 1);
  assert.ok(!engine.getEvents(limited.id, 0, 100).some((e) => e.kind === 'fallback'));
  const roster = await engine.listRoster(false);
  assert.equal(roster.find((m) => m.id === 'codex-limited').cooldownActive, false);

  // Role routing skips account-bound members; a failing normal member never falls back into one.
  const byRole = await engine.dispatch({ role: 'dev', repoPath: repo, isolation: 'direct', allowFallback: true, prompt: '[MOCK_FAIL:rate_limit] x' });
  const roleJob = await settle(byRole.id);
  assert.equal(roleJob.memberId, 'spare');
  assert.equal(roleJob.status, 'failed');
  assert.ok(roleJob.attempts.every((a) => a.memberId === 'spare'));
});
