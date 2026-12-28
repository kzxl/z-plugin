#!/usr/bin/env node
/**
 * Z-Crew CLI entrypoint:
 *   node scripts/cli.mjs serve [--port 4789]
 *   node scripts/cli.mjs roster [list|health] [--member <id>] [--standalone]
 *   node scripts/cli.mjs dispatch (--member <id> | --role <role>) --repo <path> --prompt <text> [--wait] [--no-queue] [--idle-timeout <sec>] [--failover-on-idle] [--allow-overlap] [--standalone]
 *   node scripts/cli.mjs wait (--job <id> | --wave <id>) [--mode all|any] [--timeout <sec>] [--standalone]
 *   node scripts/cli.mjs status <jobId> [--standalone]
 *   node scripts/cli.mjs merge-queue (list|enqueue|cancel|retry) [--job <id> | --wave <id>] [--item <id>] [--strategy merge|squash] [--no-reverify] [--standalone]
 */

import http from 'node:http';
import { CrewDb, resolveDefaultDataDir } from './lib/db.mjs';
import { CrewEngine, DEFAULT_JOB_TIMEOUT_SEC } from './lib/crew-engine.mjs';
import { startHttpServer } from './lib/http-server.mjs';

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = args[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positional.push(token);
    }
  }
  return { flags, positional };
}

async function probeDaemon(baseUrl) {
  try {
    const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(1000) });
    if (!res.ok) return null;
    const body = await res.json();
    return body?.service === 'z-crew' || body?.ok === true ? body : null;
  } catch {
    return null;
  }
}

async function daemonFetch(baseUrl, route, init) {
  const res = await fetch(`${baseUrl}${route}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(typeof body?.error === 'string' ? body.error : `HTTP ${res.status}`);
  }
  return body;
}

async function watchDaemon({ baseUrl, jobIds, waveId, repoPath, mode, earlyExitOn, timeoutSec, ack }) {
  const timeoutMs = Math.min(Math.max((Number(timeoutSec) || 1800) * 1000, 200), 3_600_000);
  const targetJobSet = new Set(jobIds || []);
  const checkSnapshot = async () => {
    if (repoPath && !jobIds?.length && !waveId) {
      const qs = new URLSearchParams({ repoPath, unacked: '1', limit: '50' });
      const data = await daemonFetch(baseUrl, `/api/inbox?${qs}`);
      const items = Array.isArray(data?.items) ? data.items : [];
      if (items.length > 0) {
        return { settled: true, timedOut: false, earlyExit: false, repoPath, items };
      }
      return null;
    }
    const body = { jobIds, waveId, mode, earlyExitOn, timeoutMs: 100 };
    const res = await daemonFetch(baseUrl, '/api/wait', { method: 'POST', body: JSON.stringify(body) });
    if (res?.settled) {
      const inboxQs = new URLSearchParams({ unacked: '1', limit: '20' });
      if (waveId) inboxQs.set('waveId', waveId);
      else if (jobIds?.length === 1) inboxQs.set('jobId', jobIds[0]);
      let items = [];
      try {
        const inboxRes = await daemonFetch(baseUrl, `/api/inbox?${inboxQs}`);
        items = Array.isArray(inboxRes?.items) ? inboxRes.items : [];
      } catch {
        // non-fatal
      }
      return { ...res, inboxItems: items };
    }
    return null;
  };

  const immediate = await checkSnapshot();
  if (immediate) {
    if (ack) {
      if (waveId) await daemonFetch(baseUrl, '/api/inbox/ack', { method: 'POST', body: JSON.stringify({ waveId }) }).catch(() => {});
      else if (jobIds?.length) {
        for (const jid of jobIds) {
          await daemonFetch(baseUrl, '/api/inbox/ack', { method: 'POST', body: JSON.stringify({ jobId: jid }) }).catch(() => {});
        }
      } else if (repoPath) {
        const ids = (immediate.items || []).map((it) => it.id).filter(Boolean);
        if (ids.length) {
          await daemonFetch(baseUrl, '/api/inbox/ack', { method: 'POST', body: JSON.stringify({ ids }) }).catch(() => {});
        }
      }
    }
    return immediate;
  }

  return new Promise((resolve, reject) => {
    let finished = false;
    let currentReq = null;
    let reconnectTimer = null;
    let checking = false;
    let recheckQueued = false;
    let backoffMs = 300;

    const cleanup = () => {
      clearTimeout(deadline);
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (currentReq) {
        try {
          currentReq.destroy();
        } catch {
          // ignore
        }
        currentReq = null;
      }
    };

    const finish = (result) => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve(result);
    };

    const fail = (err) => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(err);
    };

    const triggerCheck = async () => {
      if (finished) return;
      if (checking) {
        recheckQueued = true;
        return;
      }
      checking = true;
      try {
        do {
          recheckQueued = false;
          const snap = await checkSnapshot();
          if (snap) {
            if (ack) {
              if (waveId) await daemonFetch(baseUrl, '/api/inbox/ack', { method: 'POST', body: JSON.stringify({ waveId }) }).catch(() => {});
              else if (jobIds?.length) {
                for (const jid of jobIds) {
                  await daemonFetch(baseUrl, '/api/inbox/ack', { method: 'POST', body: JSON.stringify({ jobId: jid }) }).catch(() => {});
                }
              } else if (repoPath) {
                const ids = (snap.items || []).map((it) => it.id).filter(Boolean);
                if (ids.length) {
                  await daemonFetch(baseUrl, '/api/inbox/ack', { method: 'POST', body: JSON.stringify({ ids }) }).catch(() => {});
                }
              }
            }
            finish(snap);
            return;
          }
        } while (recheckQueued && !finished);
      } catch (err) {
        // Transient error during daemon restart — wait for reconnect
        if (String(err?.message || '').includes('Either jobIds')) fail(err);
      } finally {
        checking = false;
      }
    };

    const shouldReact = (eventName, payload) => {
      if (eventName === 'inbox_updated') {
        if (repoPath && !jobIds?.length && !waveId) return true;
        if (waveId && payload?.waveId === waveId) return true;
        if (targetJobSet.size > 0 && targetJobSet.has(payload?.jobId)) return true;
        return false;
      }
      if (eventName === 'job_updated') {
        if (waveId && payload?.waveId === waveId) return true;
        if (targetJobSet.size > 0 && targetJobSet.has(payload?.id)) return true;
        return false;
      }
      return false;
    };

    const scheduleReconnect = () => {
      if (finished || reconnectTimer) return;
      const delay = backoffMs;
      backoffMs = Math.min(backoffMs * 2, 2000);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect(true);
      }, delay);
    };

    const connect = (isReconnect) => {
      if (finished || currentReq) return;
      const url = new URL(`${baseUrl}/api/events`);
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port || 80,
          path: url.pathname,
          method: 'GET',
          headers: { Accept: 'text/event-stream', 'Cache-Control': 'no-cache' },
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            currentReq = null;
            scheduleReconnect();
            return;
          }
          backoffMs = 300;
          if (isReconnect) void triggerCheck();
          let buf = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            buf += chunk;
            let idx;
            while ((idx = buf.indexOf('\n\n')) !== -1) {
              const frame = buf.slice(0, idx);
              buf = buf.slice(idx + 2);
              let eventName = 'message';
              const dataLines = [];
              for (const line of frame.split(/\r?\n/)) {
                if (!line || line.startsWith(':')) continue;
                if (line.startsWith('event:')) eventName = line.slice(6).trim();
                else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
              }
              if (dataLines.length === 0) continue;
              let payload;
              try {
                payload = JSON.parse(dataLines.join('\n'));
              } catch {
                continue;
              }
              if (shouldReact(eventName, payload)) void triggerCheck();
            }
          });
          res.on('end', () => {
            currentReq = null;
            scheduleReconnect();
          });
          res.on('error', () => {
            currentReq = null;
            scheduleReconnect();
          });
        },
      );
      req.on('error', () => {
        currentReq = null;
        scheduleReconnect();
      });
      req.end();
      currentReq = req;
    };

    const deadline = setTimeout(() => {
      finish({ settled: false, timedOut: true, earlyExit: false, mode, waveId: waveId ?? null, repoPath: repoPath ?? null, jobs: [] });
    }, timeoutMs);

    connect(false);
  });
}

const [, , cmd = 'help', ...rest] = process.argv;
const { flags, positional } = parseFlags(rest);
const port = Number(flags.port || process.env.ZCREW_PORT || 4789);
const baseUrl = `http://127.0.0.1:${port}`;
let db = null;
let engine = null;

function ensureLocalEngine() {
  if (!db) {
    db = new CrewDb(resolveDefaultDataDir());
    engine = new CrewEngine(db);
  }
  return engine;
}

function closeLocal() {
  if (engine) engine.scheduler.stop();
  if (db) {
    db.close();
    db = null;
  }
}

try {
  if (cmd === 'serve') {
    const localEngine = ensureLocalEngine();
    const srv = await startHttpServer(localEngine, { port });
    console.log(`[z-crew] Dashboard running at ${srv.url}`);
    const stop = async () => {
      await localEngine.shutdown();
      await srv.close();
      closeLocal();
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    await new Promise(() => {});
  } else if (cmd === 'roster' || cmd === 'dispatch' || cmd === 'status' || cmd === 'wait' || cmd === 'watch' || cmd === 'decide' || cmd === 'merge-queue') {
    const useDaemon = !flags.standalone && Boolean(await probeDaemon(baseUrl));

    if (cmd === 'roster') {
      const sub = positional[0] || 'list';
      if (useDaemon) {
        const data =
          sub === 'health'
            ? flags.member
              ? await daemonFetch(baseUrl, `/api/roster/${encodeURIComponent(String(flags.member))}/health`, { method: 'POST', body: '{}' })
              : await daemonFetch(baseUrl, '/api/roster/health', { method: 'POST', body: '{}' })
            : await daemonFetch(baseUrl, `/api/roster${flags.refresh ? '?refresh=1' : ''}`);
        console.log(JSON.stringify(data, null, 2));
      } else {
        const localEngine = ensureLocalEngine();
        const data = sub === 'health' ? await localEngine.probeHealth(flags.member) : await localEngine.listRoster(Boolean(flags.refresh));
        console.log(JSON.stringify(data, null, 2));
      }
      closeLocal();
    } else if (cmd === 'dispatch') {
      if (!flags.repo || !flags.prompt) {
        throw new Error('Usage: dispatch (--member <id> | --role <role>) --repo <path> --prompt <text> [--wait]');
      }
      const payload = {
        memberId: typeof flags.member === 'string' ? flags.member : undefined,
        role: typeof flags.role === 'string' ? flags.role : undefined,
        repoPath: String(flags.repo),
        prompt: String(flags.prompt),
        title: typeof flags.title === 'string' ? flags.title : undefined,
        isolation: typeof flags.isolation === 'string' ? flags.isolation : undefined,
        permissionMode: typeof flags.permission === 'string' ? flags.permission : undefined,
        verifyCommand: typeof flags.verify === 'string' ? flags.verify : undefined,
        waveId: typeof flags.wave === 'string' ? flags.wave : undefined,
        team: flags.team
          ? {
              mode: typeof flags['team-mode'] === 'string' ? flags['team-mode'] : undefined,
              reviewerId: typeof flags.reviewer === 'string' ? flags.reviewer : undefined,
              challengerId: typeof flags.challenger === 'string' ? flags.challenger : undefined,
            }
          : undefined,
        allowFallback: flags['no-fallback'] ? false : true,
        queueIfBusy: flags['no-queue'] || flags['queue-if-busy'] === 'false' ? false : true,
        idleTimeoutSec: flags['idle-timeout'] !== undefined ? Number(flags['idle-timeout']) : undefined,
        failoverOnIdle: Boolean(flags['failover-on-idle']),
        allowOverlap: Boolean(flags['allow-overlap']),
        enrichBrief: Boolean(flags['enrich-brief']),
        timeoutSec: flags.timeout ? Number(flags.timeout) : undefined,
      };

      if (useDaemon) {
        const job = await daemonFetch(baseUrl, '/api/jobs', { method: 'POST', body: JSON.stringify(payload) });
        if (flags.wait || flags.team) {
          const waited = await daemonFetch(baseUrl, '/api/wait', {
            method: 'POST',
            body: JSON.stringify({ jobIds: [job.id], timeoutSec: payload.timeoutSec ?? DEFAULT_JOB_TIMEOUT_SEC }),
          });
          const current = waited.jobs?.[0] ?? job;
          console.log(JSON.stringify(current, null, 2));
          process.exit(current?.status === 'completed' ? 0 : 1);
        }
        console.log(JSON.stringify(job, null, 2));
      } else {
        const localEngine = ensureLocalEngine();
        localEngine.recoverOrphanedJobs();
        const job = await localEngine.dispatch(payload);
        if (flags.wait || flags.team) {
          await localEngine.waitForJobs({ jobIds: [job.id], timeoutSec: payload.timeoutSec ?? DEFAULT_JOB_TIMEOUT_SEC });
          const current = localEngine.getJob(job.id);
          console.log(JSON.stringify(current, null, 2));
          const exitCode = current?.status === 'completed' ? 0 : 1;
          closeLocal();
          process.exit(exitCode);
        }
        console.log(JSON.stringify(job, null, 2));
        closeLocal();
      }
    } else if (cmd === 'wait') {
      const jobIds = typeof flags.job === 'string' ? flags.job.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      const waveId = typeof flags.wave === 'string' ? flags.wave : undefined;
      const mode = typeof flags.mode === 'string' ? flags.mode : 'all';
      const timeoutSec = flags.timeout ? Number(flags.timeout) : 120;
      const result = useDaemon
        ? await daemonFetch(baseUrl, '/api/wait', {
            method: 'POST',
            body: JSON.stringify({ jobIds, waveId, mode, timeoutSec }),
          })
        : await ensureLocalEngine().waitForJobs({ jobIds, waveId, mode, timeoutSec });
      console.log(JSON.stringify(result, null, 2));
      closeLocal();
      process.exit(result.timedOut ? 124 : 0);
    } else if (cmd === 'watch') {
      if (!useDaemon) {
        throw new Error(`watch requires a running z-crew daemon at ${baseUrl}.`);
      }
      const jobIds = typeof flags.job === 'string' ? flags.job.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      const waveId = typeof flags.wave === 'string' ? flags.wave : undefined;
      const repoPath = typeof flags.repo === 'string' ? flags.repo : undefined;
      if (!jobIds?.length && !waveId && !repoPath) {
        throw new Error('Usage: watch (--job <id[,id2]> | --wave <id> | --repo <path>) [--mode all|any] [--no-early-exit] [--timeout <sec>] [--ack]');
      }
      const mode = typeof flags.mode === 'string' ? flags.mode : repoPath && !jobIds?.length && !waveId ? 'any' : 'all';
      const earlyExitOn = flags['no-early-exit'] ? [] : ['awaiting_decision', 'failed'];
      const timeoutSec = flags.timeout ? Number(flags.timeout) : 1800;
      const ack = Boolean(flags.ack);
      const result = await watchDaemon({ baseUrl, jobIds, waveId, repoPath, mode, earlyExitOn, timeoutSec, ack });
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.timedOut ? 124 : 0);
    } else if (cmd === 'decide') {
      const jobId = positional[0];
      if (!jobId || !flags.decision || !flags.action) {
        throw new Error('Usage: decide <jobId> --decision <id> --action <approve_spec|override_challenge|pick_option|request_fix|cancel> [--option <id>] [--note <text>]');
      }
      const payload = {
        decisionId: String(flags.decision),
        action: String(flags.action),
        optionId: typeof flags.option === 'string' ? flags.option : undefined,
        note: typeof flags.note === 'string' ? flags.note : undefined,
      };
      const data = useDaemon
        ? await daemonFetch(baseUrl, `/api/jobs/${encodeURIComponent(jobId)}/decide`, { method: 'POST', body: JSON.stringify(payload) })
        : await ensureLocalEngine().decideTeam(jobId, payload);
      console.log(JSON.stringify(data, null, 2));
      closeLocal();
    } else if (cmd === 'merge-queue') {
      const sub = positional[0] || 'list';
      let data;
      if (sub === 'list') {
        const qs = new URLSearchParams();
        if (typeof flags.repo === 'string') qs.set('repoPath', flags.repo);
        if (typeof flags.status === 'string') qs.set('status', flags.status);
        if (typeof flags.job === 'string') qs.set('jobId', flags.job);
        data = useDaemon
          ? await daemonFetch(baseUrl, `/api/merge-queue${qs.toString() ? `?${qs}` : ''}`)
          : ensureLocalEngine().listMergeQueue({
              repoPath: typeof flags.repo === 'string' ? flags.repo : undefined,
              status: typeof flags.status === 'string' ? flags.status : undefined,
              jobId: typeof flags.job === 'string' ? flags.job : undefined,
            });
      } else if (sub === 'enqueue') {
        const payload = {
          jobId: typeof flags.job === 'string' ? flags.job : undefined,
          waveId: typeof flags.wave === 'string' ? flags.wave : undefined,
          strategy: typeof flags.strategy === 'string' ? flags.strategy : undefined,
          commitMessage: typeof flags.message === 'string' ? flags.message : undefined,
          allowBranchSwitch: Boolean(flags['allow-branch-switch']),
          reverify: flags['no-reverify'] ? false : true,
        };
        data = useDaemon
          ? await daemonFetch(baseUrl, '/api/merge-queue', { method: 'POST', body: JSON.stringify(payload) })
          : ensureLocalEngine().enqueueMerge(payload);
      } else if (sub === 'cancel' || sub === 'retry') {
        const itemId = positional[1] || (typeof flags.item === 'string' ? flags.item : '');
        if (!itemId) throw new Error(`Usage: merge-queue ${sub} <itemId>`);
        data = useDaemon
          ? await daemonFetch(baseUrl, `/api/merge-queue/${encodeURIComponent(itemId)}/${sub}`, { method: 'POST', body: '{}' })
          : sub === 'cancel'
            ? ensureLocalEngine().cancelMergeQueueItem(itemId)
            : ensureLocalEngine().retryMergeQueueItem(itemId);
      } else {
        throw new Error(`Unknown merge-queue action '${sub}'. Expected list, enqueue, cancel, or retry.`);
      }
      console.log(JSON.stringify(data, null, 2));
      closeLocal();
    } else if (cmd === 'status') {
      const jobId = positional[0];
      if (!jobId) throw new Error('Usage: status <jobId>');
      const data = useDaemon
        ? await daemonFetch(baseUrl, `/api/jobs/${encodeURIComponent(jobId)}?tail=50`)
        : (() => {
            const localEngine = ensureLocalEngine();
            const job = localEngine.getJob(jobId);
            if (!job) throw new Error(`Job not found: ${jobId}`);
            return { job, events: localEngine.getEvents(jobId, 0, 50) };
          })();
      console.log(JSON.stringify(data, null, 2));
      closeLocal();
    }
  } else {
    console.log(
      [
        'Z-Crew CLI',
        '  serve [--port 4789]',
        '  roster [list|health] [--member <id>] [--standalone]',
        '  dispatch (--member <id> | --role <role>) --repo <path> --prompt <text> [--isolation direct|worktree] [--permission read_only|auto_edit|full] [--wait] [--no-queue] [--idle-timeout <sec>] [--failover-on-idle] [--allow-overlap] [--enrich-brief] [--standalone]',
        '    --team --verify <command> [--reviewer <id>]  Run the edit, review, and test handoffs and wait for the result.',
        '  wait (--job <id[,id2]> | --wave <id>) [--mode all|any] [--timeout <sec>] [--standalone]',
        '  watch (--job <id[,id2]> | --wave <id> | --repo <path>) [--mode all|any] [--no-early-exit] [--timeout <sec>] [--ack] [--port 4789]',
        '  status <jobId> [--standalone]',
        '  merge-queue (list|enqueue|cancel|retry) [--job <id> | --wave <id>] [--item <id>] [--strategy merge|squash] [--no-reverify] [--standalone]',
      ].join('\n'),
    );
  }
} catch (err) {
  console.error(`[z-crew] ${err instanceof Error ? err.message : String(err)}`);
  closeLocal();
  process.exit(1);
}
