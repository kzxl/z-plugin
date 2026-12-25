import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine } from '../scripts/lib/crew-engine.mjs';
import { startHttpServer } from '../scripts/lib/http-server.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcrew-orphan-'));
const repo = path.join(root, 'repo');
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let passed = 0;
const check = (cond, msg) => { assert.ok(cond, msg); passed++; console.log(`  ok ${msg}`); };

fs.mkdirSync(repo);
git('init', '-q', '-b', 'main');
git('config', 'user.email', 'test@example.test');
git('config', 'user.name', 'test');
fs.writeFileSync(path.join(repo, 'README.md'), 'base\n');
git('add', 'README.md');
git('commit', '-qm', 'init');

const db = new CrewDb(path.join(root, 'data'), { seedDefaults: false });
const engine = new CrewEngine(db);

async function finished(file) {
  const job = await engine.dispatch({ memberId: 'worker', repoPath: repo, isolation: 'worktree', prompt: `Write [MOCK_WRITE:${file}=${file}]` });
  for (let i = 0; i < 200; i++) {
    const now = db.getJob(job.id);
    if (now.status === 'completed') return now;
    assert.notEqual(now.status, 'failed', now.errorMessage);
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Job ${job.id} did not finish`);
}
// Same damage as pruning the worktree registration by hand: the folder and its files stay, the git link is gone.
function unlink(job, { keepBranch = false } = {}) {
  fs.rmSync(path.join(job.worktreePath, '.git'));
  git('worktree', 'prune');
  if (!keepBranch) git('branch', '-D', job.branchName);
}
const commitWork = (job, message) => {
  execFileSync('git', ['add', '-A', '--', '.'], { cwd: job.worktreePath });
  execFileSync('git', ['commit', '-qm', message], { cwd: job.worktreePath, stdio: 'ignore' });
};

// An agent sees only the MCP tools, so the whole path is driven through a real server process.
function startMcp(port) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../scripts/mcp-server.mjs', import.meta.url))], {
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, ZCREW_PORT: String(port), ZCREW_DATA_DIR: path.join(root, 'data'), ZCREW_CHANNEL: '0' },
  });
  const pending = new Map();
  let nextId = 1;
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
  });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => reject(new Error(`MCP timeout: ${method}`)), 10_000);
    pending.set(id, (msg) => { clearTimeout(timer); resolve(msg.result); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const call = async (name, args) => {
    const res = await rpc('tools/call', { name, arguments: args });
    return { isError: Boolean(res.isError), text: res.content.map((c) => c.text).join('\n') };
  };
  return { child, rpc, call };
}

let srv;
let mcp;
try {
  await engine.addMember({ id: 'worker', driver: 'mock', roles: ['dev'], maxConcurrency: 1 });

  const healthy = await finished('healthy.txt');
  check((await engine.getDiff(healthy.id)).branchIssue === undefined, 'a healthy worktree reports no branch issue');
  await assert.rejects(() => engine.finalize(healthy.id, { action: 'mark_merged' }), /cannot be marked as merged/i);
  check(db.getJob(healthy.id).status === 'completed', 'a healthy job cannot be marked as merged');

  // Merged outside Z-Crew: base carries the job id, branch and worktree link are gone.
  const landed = await finished('landed.txt');
  commitWork(landed, `feat: landed (${landed.id})`);
  git('merge', '-q', '--squash', landed.branchName);
  git('commit', '-qm', `feat: landed (${landed.id})`);
  const landedHead = git('rev-parse', 'HEAD');
  unlink(landed);
  const landedIssue = (await engine.getDiff(landed.id)).branchIssue;
  check(landedIssue?.state === 'landed' && landedIssue.commit === landedHead && landedIssue.landedIn === 'main', 'finds the commit that carries the job id');
  const before = git('rev-parse', 'HEAD');
  const closed = await engine.finalize(landed.id, { action: 'mark_merged' });
  check(closed.status === 'merged' && closed.mergedCommit === landedHead, 'a landed job closes as merged with its commit');
  check(git('rev-parse', 'HEAD') === before && fs.existsSync(landed.worktreePath), 'marking as merged changes neither the repo nor the leftover folder');

  // Cherry-picked under another message after its base branch was deleted: only the patch matches.
  git('checkout', '-qb', 'feat/base');
  const picked = await finished('picked.txt');
  git('checkout', '-q', 'main');
  commitWork(picked, 'work in progress');
  git('commit', '--allow-empty', '-qm', 'move main');
  git('cherry-pick', picked.branchName);
  git('commit', '--amend', '-qm', 'feat: unrelated wording');
  git('branch', '-D', 'feat/base');
  unlink(picked, { keepBranch: true });
  const pickedIssue = (await engine.getDiff(picked.id)).branchIssue;
  check(pickedIssue?.state === 'landed' && pickedIssue.landedIn === 'main', 'recognizes a cherry-picked branch by patch');

  // Branch deleted and nothing landed: the folder may be the only copy.
  const lost = await finished('lost.txt');
  unlink(lost);
  const lostIssue = (await engine.getDiff(lost.id)).branchIssue;
  check(lostIssue?.state === 'lost' && lostIssue.branchExists === false && lostIssue.folder === lost.worktreePath, 'reports lost work with the leftover folder');
  await assert.rejects(() => engine.finalize(lost.id, { action: 'mark_merged' }), /cannot be marked as merged/i);
  check(db.getJob(lost.id).status === 'completed' && fs.existsSync(path.join(lost.worktreePath, 'lost.txt')), 'lost work stays open and its files stay on disk');

  // The branch never received a commit, so it matches main trivially; that is not proof of landing.
  const uncommitted = await finished('uncommitted.txt');
  unlink(uncommitted, { keepBranch: true });
  check((await engine.getDiff(uncommitted.id)).branchIssue?.state === 'lost', 'an empty branch does not count as landed');

  // Same story as seen by an agent.
  const viaMcp = await finished('via-mcp.txt');
  commitWork(viaMcp, `feat: via mcp (${viaMcp.id})`);
  git('cherry-pick', viaMcp.branchName);
  unlink(viaMcp);
  srv = await startHttpServer(engine, { port: 0 });
  mcp = startMcp(srv.port);
  await mcp.rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  const tool = (await mcp.rpc('tools/list', {})).tools.find((t) => t.name === 'zcrew_finalize_job');
  check(tool.inputSchema.properties.action.enum.includes('mark_merged'), 'the MCP tool offers mark_merged');
  check(JSON.parse((await mcp.call('zcrew_get_diff', { jobId: viaMcp.id })).text).branchIssue?.state === 'landed', 'the MCP diff reports the branch issue');
  const refused = await mcp.call('zcrew_finalize_job', { jobId: viaMcp.id, action: 'merge' });
  check(refused.isError && /already in main/.test(refused.text) && /mark_merged/.test(refused.text), 'merging landed work points to mark_merged');
  const refusedLost = await mcp.call('zcrew_finalize_job', { jobId: lost.id, action: 'merge' });
  check(refusedLost.isError && refusedLost.text.includes(path.basename(lost.worktreePath)) && !/mark_merged/.test(refusedLost.text), 'merging lost work names the leftover folder');
  check((await mcp.call('zcrew_finalize_job', { jobId: lost.id, action: 'mark_merged' })).isError && db.getJob(lost.id).status === 'completed', 'lost work cannot be marked as merged over MCP');
  const marked = await mcp.call('zcrew_finalize_job', { jobId: viaMcp.id, action: 'mark_merged' });
  check(!marked.isError && db.getJob(viaMcp.id).status === 'merged', 'an agent can close landed work as merged');

  console.log(`\nOrphaned branch tests: ${passed} passed`);
} finally {
  mcp?.child.kill();
  await srv?.close();
  await engine.shutdown();
  db.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
