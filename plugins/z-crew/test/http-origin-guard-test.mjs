// The daemon can start agents and trust shell commands, so a web page the user happens to visit must not reach it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { CrewDb } from '../scripts/lib/db.mjs';
import { CrewEngine } from '../scripts/lib/crew-engine.mjs';
import { startHttpServer } from '../scripts/lib/http-server.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zcrew-origin-'));
const repo = path.join(root, 'repo');
fs.mkdirSync(repo);
const db = new CrewDb(path.join(root, 'data'), { seedDefaults: false });
const engine = new CrewEngine(db);
let passed = 0;
const check = (cond, msg) => { assert.ok(cond, msg); passed++; console.log(`  ok ${msg}`); };

let srv;
try {
  await engine.addMember({ id: 'worker', driver: 'mock', roles: ['dev'] });
  srv = await startHttpServer(engine, { port: 0 });
  const own = `http://127.0.0.1:${srv.port}`;
  const JSON_TYPE = { 'Content-Type': 'application/json' };

  // node:http instead of fetch: fetch refuses to forge Host and Origin.
  const send = (method, route, headers = {}, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: srv.port, method, path: route, headers }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; if (route === '/api/events') { res.destroy(); resolve(res.statusCode); } });
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });

  const job = { memberId: 'worker', repoPath: repo, isolation: 'direct', prompt: 'hi' };
  const evil = { Origin: 'https://evil.example' };
  check(await send('POST', '/api/jobs', { ...evil, 'Content-Type': 'text/plain' }, job) === 403, 'a foreign origin cannot dispatch a job');
  check(await send('POST', '/api/jobs', { ...evil, ...JSON_TYPE }, job) === 403, 'a JSON body does not excuse a foreign origin');
  check(await send('POST', '/api/roster', { ...evil, 'Content-Type': 'text/plain' }, { id: 'intruder', driver: 'generic-cli', binaryOverride: 'cmd.exe', roles: ['dev'] }) === 403, 'a foreign origin cannot add a member');
  check(await send('POST', '/api/trust', { ...evil, 'Content-Type': 'text/plain' }, { repoPath: repo, setupCommand: 'echo hi' }) === 403, 'a foreign origin cannot trust a command');
  check(await send('POST', '/api/jobs/job-x/cancel', evil) === 403, 'a foreign origin is refused on routes without a body');
  check(await send('POST', '/api/jobs', { Origin: 'null', ...JSON_TYPE }, job) === 403, 'an opaque origin is refused');
  check(await send('POST', '/api/jobs', { Origin: `http://127.0.0.1:${srv.port + 1}`, ...JSON_TYPE }, job) === 403, 'another local port is a different origin');
  check(await send('GET', '/api/jobs', { Host: 'evil.example' }) === 403, 'a rebound host name cannot read jobs');
  check(await send('GET', '/api/jobs', { Host: `127.0.0.1.evil.example:${srv.port}` }) === 403, 'a host that only starts like loopback is refused');
  check(await send('POST', '/api/jobs', { 'Content-Type': 'text/plain' }, job) === 415, 'a body must be declared as JSON');
  check(db.listJobs({}).length === 0 && !db.getMember('intruder') && !JSON.stringify(engine.listTrustedRepos()).includes('setupHash'), 'refused requests leave no state behind');

  check(await send('GET', '/') === 200, 'the office page still loads');
  check(await send('GET', '/api/jobs', { Host: `localhost:${srv.port}` }) === 200, 'localhost works');
  check(await send('GET', '/api/jobs', { Host: `[::1]:${srv.port}` }) === 200, 'IPv6 loopback works');
  check(await send('GET', '/api/events', { Origin: own }) === 200, 'the event stream works from the office page');
  check(await send('POST', '/api/inbox/ack', { Origin: own, ...JSON_TYPE }, {}) === 200, 'the office page can write');
  check(await send('POST', '/api/inbox/ack', { Host: `localhost:${srv.port}`, Origin: `http://localhost:${srv.port}`, ...JSON_TYPE }, {}) === 200, 'the office page can write when opened as localhost');
  check(await send('POST', '/api/jobs', { 'Content-Type': 'application/json; charset=utf-8' }, job) === 201, 'CLI and MCP clients without an origin still dispatch');

  console.log(`\nHTTP origin guard tests: ${passed} passed`);
} finally {
  await srv?.close();
  await engine.shutdown();
  db.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
