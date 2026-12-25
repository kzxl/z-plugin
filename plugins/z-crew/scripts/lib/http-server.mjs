import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildProofOfWork } from './crew-engine.mjs';
import { buildMissionTree } from './mission-tree.mjs';
import { recoverTeamMissions } from './team-workflow.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '..', '..', 'public');
const PAGE_ROUTES = { '/': 'next/index.html', '/classic': 'index.html', '/classic/': 'index.html' };
const VALID_FINALIZE_STRATEGIES = new Set(['merge', 'squash', 'keep_branch']);

function loadPluginVersion() {
  try {
    const metaPath = path.resolve(__dirname, '..', '..', 'plugin.json');
    if (fs.existsSync(metaPath)) {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (typeof meta?.version === 'string' && meta.version.trim()) return meta.version.trim();
    }
  } catch {
    // use fallback version
  }
  return '1.23.0';
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

const LOOPBACK_HOST_RE = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;

/**
 * Listening on loopback does not keep web pages out: a browser will send a cross-site POST here, or resolve a
 * hostile name to 127.0.0.1. Browsers always attach Origin to such a POST and the hostile name to Host.
 * CLI and MCP clients send no Origin.
 */
function isTrustedRequest(req) {
  const host = req.headers.host ?? '';
  if (!LOOPBACK_HOST_RE.test(host)) return false;
  const origin = req.headers.origin;
  return origin === undefined || origin.toLowerCase() === `http://${host.toLowerCase()}`;
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  const MAX_BODY = 1024 * 1024;
  for await (const chunk of req) {
    const buf = Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY) {
      throw new Error('Request body exceeds 1MB limit.');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  if (!/^application\/json\s*(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
    const err = new Error('Request body must be sent as application/json.');
    err.code = 'UNSUPPORTED_MEDIA_TYPE';
    throw err;
  }
  return JSON.parse(raw);
}

function getContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.html':
      return 'text/html; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.js':
    case '.mjs':
      return 'application/javascript; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    default:
      return 'application/octet-stream';
  }
}

export async function startHttpServer(engine, options = {}) {
  const port = options.port ?? (Number(process.env.ZCREW_PORT) || 4789);
  const publicDir = path.resolve(options.publicDir ?? DEFAULT_PUBLIC_DIR);
  const sseClients = new Set();

  const broadcast = (eventName, data) => {
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(frame);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const onJobUpdated = (job) => broadcast('job_updated', job);
  const onJobEvent = (evt) => broadcast('job_event', evt);
  const onRosterUpdated = (roster) => broadcast('roster_updated', roster);
  const onMergeQueueUpdated = (item) => broadcast('merge_queue_updated', item);
  const onInboxUpdated = (entry) => broadcast('inbox_updated', entry);

  engine.on('job_updated', onJobUpdated);
  engine.on('job_event', onJobEvent);
  engine.on('roster_updated', onRosterUpdated);
  engine.on('merge_queue_updated', onMergeQueueUpdated);
  engine.on('inbox_updated', onInboxUpdated);

  const heartbeat = setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(': heartbeat\n\n');
      } catch {
        sseClients.delete(client);
      }
    }
  }, 25_000);
  heartbeat.unref?.();

  let actualPort = port;
  const version = loadPluginVersion();
  const startedAt = new Date().toISOString();

  const server = http.createServer(async (req, res) => {
    if (!isTrustedRequest(req)) {
      return sendJson(res, 403, { error: 'Refused: z-crew only accepts requests from its own page or local clients.' });
    }
    const method = req.method ?? 'GET';
    const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = parsedUrl.pathname;

    try {
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          service: 'z-crew',
          pid: process.pid,
          port: actualPort,
          version,
          dataDir: engine.db.dataDir,
          scriptPath: fileURLToPath(import.meta.url),
          startedAt,
        });
      }

      if (method === 'GET' && pathname === '/api/drivers') {
        return sendJson(res, 200, engine.listDrivers());
      }

      if (method === 'GET' && pathname === '/api/roster') {
        const refresh = parsedUrl.searchParams.get('refresh') === '1';
        return sendJson(res, 200, await engine.listRoster(refresh));
      }

      if (method === 'POST' && pathname === '/api/roster') {
        const body = await readJsonBody(req);
        const created = await engine.addMember(body);
        engine.scheduler.kick();
        return sendJson(res, 201, created);
      }

      if (method === 'POST' && pathname === '/api/roster/health') {
        return sendJson(res, 200, await engine.probeHealth());
      }

      const rosterMatch = pathname.match(/^\/api\/roster\/([^/]+?)(?:\/(health))?$/);
      if (rosterMatch) {
        const memberId = decodeURIComponent(rosterMatch[1]);
        const sub = rosterMatch[2];
        if (sub === 'health' && method === 'POST') {
          const results = await engine.probeHealth(memberId);
          return sendJson(res, 200, results[0]);
        }
        if (!sub && method === 'PATCH') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await engine.updateMember(memberId, body));
        }
        if (!sub && method === 'DELETE') {
          return sendJson(res, 200, await engine.removeMember(memberId));
        }
      }

      if (method === 'GET' && pathname === '/api/jobs') {
        return sendJson(
          res,
          200,
          engine.listJobs({
            status: parsedUrl.searchParams.get('status') ?? undefined,
            memberId: parsedUrl.searchParams.get('memberId') ?? parsedUrl.searchParams.get('agent') ?? undefined,
            search: parsedUrl.searchParams.get('search') ?? undefined,
            limit: parsedUrl.searchParams.has('limit') ? Number(parsedUrl.searchParams.get('limit')) : undefined,
          }),
        );
      }

      if (method === 'POST' && pathname === '/api/jobs') {
        const body = await readJsonBody(req);
        if (!body.repoPath || typeof body.repoPath !== 'string') {
          return sendJson(res, 400, { error: 'repoPath is required.' });
        }
        if (!body.prompt || typeof body.prompt !== 'string') {
          return sendJson(res, 400, { error: 'prompt is required.' });
        }
        const job = await engine.dispatch(body);
        return sendJson(res, 201, job);
      }

      if (method === 'POST' && pathname === '/api/wait') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await engine.waitForJobs(body));
      }

      if (method === 'POST' && pathname === '/api/gc') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await engine.runGc(body));
      }

      if (method === 'GET' && pathname === '/api/inbox') {
        const unackedParam = parsedUrl.searchParams.get('unacked');
        const items = engine.listInbox({
          repoPath: parsedUrl.searchParams.get('repoPath') ?? undefined,
          sessionKey: parsedUrl.searchParams.get('sessionKey') ?? undefined,
          waveId: parsedUrl.searchParams.get('waveId') ?? undefined,
          jobId: parsedUrl.searchParams.get('jobId') ?? undefined,
          afterId: parsedUrl.searchParams.has('afterId') ? Number(parsedUrl.searchParams.get('afterId')) : 0,
          unackedOnly: unackedParam === '0' || unackedParam === 'false' ? false : true,
          limit: parsedUrl.searchParams.has('limit') ? Number(parsedUrl.searchParams.get('limit')) : 50,
        });
        return sendJson(res, 200, { items, unackedCount: items.filter((it) => !it.ackedAt).length });
      }

      if (method === 'POST' && pathname === '/api/inbox/ack') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, engine.ackInbox(body));
      }

      if (pathname === '/api/merge-queue') {
        if (method === 'GET') {
          return sendJson(
            res,
            200,
            engine.listMergeQueue({
              repoPath: parsedUrl.searchParams.get('repoPath') ?? undefined,
              status: parsedUrl.searchParams.get('status') ?? undefined,
              jobId: parsedUrl.searchParams.get('jobId') ?? undefined,
              limit: parsedUrl.searchParams.has('limit') ? Number(parsedUrl.searchParams.get('limit')) : undefined,
            }),
          );
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 201, engine.enqueueMerge(body));
        }
      }

      if (method === 'POST' && pathname === '/api/merge-queue/wait') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await engine.waitForMergeQueue(body));
      }

      const mqMatch = pathname.match(/^\/api\/merge-queue\/([^/]+?)\/(cancel|retry)$/);
      if (mqMatch && method === 'POST') {
        const itemId = decodeURIComponent(mqMatch[1]);
        const action = mqMatch[2];
        if (action === 'cancel') return sendJson(res, 200, engine.cancelMergeQueueItem(itemId));
        return sendJson(res, 200, engine.retryMergeQueueItem(itemId));
      }

      if (pathname === '/api/trust') {
        if (method === 'GET') return sendJson(res, 200, engine.listTrustedRepos());
        if (method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, engine.trustRepo(body.repoPath, body));
        }
        if (method === 'DELETE') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, engine.revokeRepoTrust(body.repoPath));
        }
      }

      if (method === 'POST' && pathname === '/api/waves/dispatch') {
        const body = await readJsonBody(req);
        if (!body.repoPath || typeof body.repoPath !== 'string') {
          return sendJson(res, 400, { error: 'repoPath is required.' });
        }
        if (!Array.isArray(body.slices) || body.slices.length === 0) {
          return sendJson(res, 400, { error: 'slices must be a non-empty array.' });
        }
        const wave = await engine.dispatchWave(body);
        return sendJson(res, 201, wave);
      }

      const waveNotesMatch = pathname.match(/^\/api\/waves\/([^/]+?)\/notes$/);
      if (waveNotesMatch) {
        const waveId = decodeURIComponent(waveNotesMatch[1]);
        if (method === 'GET') {
          const limit = parsedUrl.searchParams.has('limit') ? Number(parsedUrl.searchParams.get('limit')) : 50;
          return sendJson(res, 200, engine.listWaveNotes(waveId, limit));
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 201, engine.addWaveNote({ waveId, ...body }));
        }
      }

      if (method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(': connected\n\n');
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+?)(?:\/(diff|resume|cancel|finalize|decide|mission-tree))?$/);
      if (jobMatch) {
        const jobId = decodeURIComponent(jobMatch[1]);
        const sub = jobMatch[2];

        if (method === 'GET' && sub === 'mission-tree') {
          const job = engine.getJob(jobId);
          if (!job) return sendJson(res, 404, { error: `Job not found: ${jobId}` });
          return sendJson(res, 200, buildMissionTree(job, (id) => engine.getJob(id)));
        }

        if (method === 'GET' && !sub) {
          const job = engine.getJob(jobId);
          if (!job) return sendJson(res, 404, { error: `Job not found: ${jobId}` });
          const tail = parsedUrl.searchParams.has('tail') ? Number(parsedUrl.searchParams.get('tail')) : 200;
          const after = parsedUrl.searchParams.has('after') ? Number(parsedUrl.searchParams.get('after')) : 0;
          return sendJson(res, 200, {
            job,
            proof: buildProofOfWork(job),
            mergeQueueItem: engine.db.getLatestMergeQueueItemByJob(jobId),
            events: engine.getEvents(jobId, after, tail),
          });
        }
        if (method === 'GET' && sub === 'diff') {
          const maxChars = parsedUrl.searchParams.has('maxChars') ? Number(parsedUrl.searchParams.get('maxChars')) : 40_000;
          return sendJson(res, 200, await engine.getDiff(jobId, maxChars));
        }
        if (method === 'POST' && sub === 'resume') {
          const body = await readJsonBody(req);
          if (!body.feedback || typeof body.feedback !== 'string') {
            return sendJson(res, 400, { error: 'feedback is required.' });
          }
          return sendJson(res, 200, await engine.resume(jobId, body));
        }
        if (method === 'POST' && sub === 'cancel') {
          return sendJson(res, 200, await engine.cancel(jobId));
        }
        if (method === 'POST' && sub === 'decide') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, await engine.decideTeam(jobId, body));
        }
        if (method === 'POST' && sub === 'finalize') {
          const body = await readJsonBody(req);
          if (body.action !== 'merge' && body.action !== 'discard' && body.action !== 'mark_merged') {
            return sendJson(res, 400, { error: "action must be 'merge', 'discard', or 'mark_merged'." });
          }
          if (body.strategy !== undefined && !VALID_FINALIZE_STRATEGIES.has(body.strategy)) {
            return sendJson(res, 400, { error: "strategy must be 'merge', 'squash', or 'keep_branch'." });
          }
          return sendJson(
            res,
            200,
            await engine.finalize(jobId, {
              action: body.action,
              commitMessage: body.commitMessage,
              strategy: body.strategy,
              allowBranchSwitch: body.allowBranchSwitch,
            }),
          );
        }
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'API route not found' });
      }

      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405);
        res.end();
        return;
      }

      const relPath = PAGE_ROUTES[pathname] ?? pathname.replace(/^\/+/, '');
      const candidate = path.resolve(publicDir, relPath);
      if (!candidate.startsWith(publicDir + path.sep) && candidate !== path.join(publicDir, 'index.html')) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      res.writeHead(200, { 'Content-Type': getContentType(candidate) });
      fs.createReadStream(candidate).pipe(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err?.code === 'UNSUPPORTED_MEDIA_TYPE') {
        return sendJson(res, 415, { error: msg });
      }
      if (err?.code === 'WORKTREE_SCOPE') {
        return sendJson(res, 409, { error: msg, outOfScopeFiles: err.outside });
      }
      if (err?.code === 'MERGE_CONFLICT') {
        return sendJson(res, 409, { error: msg, conflictFiles: err.conflictFiles });
      }
      if (err?.code === 'BRANCH_MISMATCH') {
        return sendJson(res, 409, { error: msg, code: 'BRANCH_MISMATCH' });
      }
      if (err?.code === 'MERGE_ALREADY_QUEUED' || err?.code === 'REPO_DIRTY') {
        return sendJson(res, 409, { error: msg, code: err.code });
      }
      if (err?.code === 'WAVE_OVERLAP') {
        return sendJson(res, 409, { error: msg, code: 'WAVE_OVERLAP', conflicts: err.conflicts });
      }
      const status = /not found|does not exist/i.test(msg)
        ? 404
        : /already exists|invalid|required|cannot|not awaiting|not valid|already changed/i.test(msg)
          ? 400
          : 500;
      sendJson(res, status, { error: msg });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      const addr = server.address();
      actualPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve();
    });
  });

  engine.recoverOrphanedJobs();
  recoverTeamMissions(engine);
  await engine.refinery.recoverInterrupted();
  engine.scheduler.kick();
  return {
    server,
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    async close() {
      clearInterval(heartbeat);
      engine.removeListener('job_updated', onJobUpdated);
      engine.removeListener('job_event', onJobEvent);
      engine.removeListener('roster_updated', onRosterUpdated);
      engine.removeListener('merge_queue_updated', onMergeQueueUpdated);
      engine.removeListener('inbox_updated', onInboxUpdated);
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
