#!/usr/bin/env node
/**
 * Z-Crew MCP Server (zero-dependency JSON-RPC 2.0 over stdio).
 * Auto-boots an embedded HTTP SSE dashboard on 127.0.0.1:4789 (or attaches to an existing daemon).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CrewDb, resolveDefaultDataDir } from './lib/db.mjs';
import { CrewEngine, DEFAULT_JOB_TIMEOUT_SEC } from './lib/crew-engine.mjs';
import { VALID_DRIVER_IDS } from './lib/drivers.mjs';
import { startHttpServer } from './lib/http-server.mjs';
import { formatInboxBanner, readInboxHintFile } from './lib/inbox.mjs';
import { rpcError, startMcpServer, textResult } from './lib/mcp-stdio.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let pluginMeta = { name: 'z-crew', version: '1.23.0' };
try {
  const metaPath = path.resolve(__dirname, '..', 'plugin.json');
  if (fs.existsSync(metaPath)) {
    pluginMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  }
} catch {
  // use fallback metadata
}

const port = Number(process.env.ZCREW_PORT) || 4789;
const baseUrl = `http://127.0.0.1:${port}`;
let ownedDb = null;
let ownedEngine = null;
let ownedServer = null;

async function isDaemonHealthy(url) {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1200) });
    if (!res.ok) return null;
    const body = await res.json();
    return body?.service === 'z-crew' || body?.ok === true ? body : null;
  } catch {
    return null;
  }
}

function isConnectionRefused(err) {
  const code = err?.cause?.code ?? err?.code;
  return code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'UND_ERR_SOCKET';
}

async function apiFetch(route, init) {
  const send = () =>
    fetch(`${baseUrl}${route}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
  let res;
  try {
    res = await send();
  } catch (err) {
    // The host window that owned the daemon closed: take it over (or attach to
    // whoever did first) and retry once. A refused connection never reached a server.
    if (shuttingDown || !isConnectionRefused(err)) throw err;
    await ensureDaemon();
    res = await send();
  }
  const body = await res.json();
  if (!res.ok) {
    throw new Error(typeof body.error === 'string' ? body.error : `HTTP ${res.status}`);
  }
  return body;
}

const expectedDataDir = resolveDefaultDataDir();
const expectedVersion = pluginMeta.version || '1.23.0';
// Set when the daemon this process attached to differs from this plugin copy;
// returned with tool results so the agent and user see it (stderr is usually hidden).
let daemonWarning = null;
let ensuring = null;
let shuttingDown = false;

// Becomes the daemon owner when none answers on the port, otherwise attaches.
// Concurrent callers share one attempt; losing the port race means attaching.
function ensureDaemon() {
  ensuring ??= (async () => {
    try {
      const health = await isDaemonHealthy(baseUrl);
      if (health) {
        attachTo(health);
        return;
      }
      if (ownedEngine) return;
      const db = new CrewDb(expectedDataDir);
      const engine = new CrewEngine(db);
      try {
        ownedServer = await startHttpServer(engine, { port });
        ownedDb = db;
        ownedEngine = engine;
        daemonWarning = null;
        process.stderr.write(`[z-crew] Embedded dashboard running at ${ownedServer.url}\n`);
      } catch (err) {
        await engine.shutdown?.().catch(() => {});
        db.close();
        if (err?.code !== 'EADDRINUSE') throw err;
        process.stderr.write(`[z-crew] Attaching to existing daemon at ${baseUrl}\n`);
        const winner = await isDaemonHealthy(baseUrl);
        if (winner) attachTo(winner);
      }
    } finally {
      ensuring = null;
    }
  })();
  return ensuring;
}

function attachTo(health) {
  const warnings = [];
  if (health.version && health.version !== expectedVersion) {
    warnings.push(
      `The z-crew daemon on port ${port} runs version ${health.version} but this plugin is ${expectedVersion}; ` +
        'features of this version may be missing. Restart the host that started the daemon (or stop it when no jobs run) so a current copy takes over.',
    );
  }
  if (health.dataDir && path.resolve(health.dataDir) !== expectedDataDir) {
    warnings.push(`The z-crew daemon uses data dir ${health.dataDir}, not ${expectedDataDir}.`);
  }
  daemonWarning = warnings.length ? warnings.join(' ') : null;
  for (const w of warnings) process.stderr.write(`[z-crew] WARNING: ${w}\n`);
  process.stderr.write(`[z-crew] Connected to running daemon at ${baseUrl}\n`);
}

await ensureDaemon();

const TOOLS = [
  {
    name: 'zcrew_roster_list',
    description: 'List all crew members with driver, roles, availability, active job counts, cooldown state, and fallback targets.',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: 'Re-probe PATH binaries instead of using cached paths.' },
      },
    },
  },
  {
    name: 'zcrew_roster_add',
    description: 'Dynamically add a new crew member backed by a protocol driver (no code edits required).',
    inputSchema: {
      type: 'object',
      required: ['id', 'driver'],
      properties: {
        id: { type: 'string', description: 'Unique slug matching ^[a-z0-9][a-z0-9_-]{1,39}$.' },
        displayName: { type: 'string' },
        driver: { type: 'string', enum: [...VALID_DRIVER_IDS] },
        binaryOverride: { type: 'string', description: 'Custom CLI binary name or path (required for generic-cli).' },
        model: { type: 'string' },
        roles: { type: 'array', items: { type: 'string' }, description: 'Capability roles for auto-routing (e.g. ["bugfix", "test"]).' },
        systemPrompt: { type: 'string' },
        defaultPermission: { type: 'string', enum: ['read_only', 'auto_edit', 'full'] },
        maxConcurrency: { type: 'integer', minimum: 1, maximum: 16 },
        priority: { type: 'integer', minimum: 1, maximum: 1000, description: 'Lower value means higher routing priority.' },
        fallbackTo: { type: 'string', description: 'Member ID to fail over to on quota/auth/sandbox/runtime failure.' },
        customArgs: { type: 'array', items: { type: 'string' }, description: 'Arg template for generic-cli ({prompt}, {promptFile}, {model}, {cwd}, {permission}).' },
        enabled: { type: 'boolean' },
      },
    },
  },
  {
    name: 'zcrew_roster_update',
    description: 'Update an existing crew member profile, toggle enabled state, tune priority/fallback, or clear cooldown.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        displayName: { type: 'string' },
        driver: { type: 'string', enum: [...VALID_DRIVER_IDS] },
        binaryOverride: { type: ['string', 'null'] },
        model: { type: ['string', 'null'] },
        roles: { type: 'array', items: { type: 'string' } },
        systemPrompt: { type: ['string', 'null'] },
        defaultPermission: { type: 'string', enum: ['read_only', 'auto_edit', 'full'] },
        maxConcurrency: { type: 'integer', minimum: 1, maximum: 16 },
        priority: { type: 'integer', minimum: 1, maximum: 1000 },
        fallbackTo: { type: ['string', 'null'] },
        customArgs: { type: 'array', items: { type: 'string' } },
        enabled: { type: 'boolean' },
        clearCooldown: { type: 'boolean', description: 'Clear active error/rate-limit cooldown immediately.' },
      },
    },
  },
  {
    name: 'zcrew_roster_remove',
    description: 'Remove an idle crew member and clear dangling fallbackTo references.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
      },
    },
  },
  {
    name: 'zcrew_roster_health',
    description: 'Probe CLI binary resolution and versions for all crew members (or a single member).',
    inputSchema: {
      type: 'object',
      properties: {
        memberId: { type: 'string' },
      },
    },
  },
  {
    name: 'zcrew_dispatch',
    description: 'Dispatch a task asynchronously. Pass team: {} and a verifyCommand for automatic edit, independent review, and test handoffs.',
    inputSchema: {
      type: 'object',
      required: ['repoPath', 'prompt'],
      properties: {
        memberId: { type: 'string', description: 'Specific crew member ID. Omit when routing by role.' },
        role: { type: 'string', description: 'Auto-route to the highest-priority healthy member with this role.' },
        repoPath: { type: 'string', description: 'Absolute path to target repository or directory.' },
        prompt: { type: 'string', description: 'Task specification for the worker.' },
        title: { type: 'string' },
        baseBranch: { type: 'string' },
        model: { type: 'string' },
        permissionMode: { type: 'string', enum: ['read_only', 'auto_edit', 'full'] },
        isolation: { type: 'string', enum: ['worktree', 'direct'] },
        allowedFiles: { type: 'array', items: { type: 'string' } },
        waveId: { type: 'string', description: 'Optional wave/operation ID grouping parallel delegated slices into one Mission Tree.' },
        parentTitle: { type: 'string', description: 'Optional parent operation title displayed at HQ when splitting a task across parallel workers.' },
        verifyCommand: { type: 'string' },
        team: {
          type: 'object',
          description: 'Run a team mission. Use mode "collaborative" for pre-flight challenge/supplements, verify-before-review, and bounded rebuttal.',
          properties: {
            mode: { type: 'string', enum: ['fast', 'collaborative'], description: 'Team deliberation mode (default: fast).' },
            reviewerId: { type: 'string', description: 'Reviewer ID. Omit to select an available agent with the review role.' },
            challengerId: { type: 'string', description: 'Optional read-only pre-flight challenger ID (collaborative mode).' },
            verifyOrder: { type: 'string', enum: ['before_review', 'after_review'] },
            maxVerifyRepairs: { type: 'integer', minimum: 0, maximum: 5 },
            maxReviewRepairs: { type: 'integer', minimum: 0, maximum: 5 },
            reviewerFallback: { type: 'boolean' },
            gates: {
              type: 'array',
              items: { type: 'string', enum: ['z-gate', 'z-craft', 'z-probe'] },
              description: 'Optional fixed allowlist of deterministic pre-review gates run before calling the reviewer LLM (z-probe is advisory-only, max 3 anchors).',
            },
          },
        },
        allowFallback: { type: 'boolean', description: 'Automatically fail over on quota/auth/sandbox/runtime errors (default: true).' },
        queueIfBusy: { type: 'boolean', description: 'Enqueue into durable backlog when slots or path leases are busy (default: true). Set false to fail fast.' },
        idleTimeoutSec: { type: 'integer', minimum: 0, maximum: 3600, description: 'Tier-0 watchdog idle stdout timeout in seconds (default: 180; 0 disables).' },
        failoverOnIdle: { type: 'boolean', description: 'Fail over to backup operator when a worker stalls past idleTimeoutSec (default: false).' },
        allowOverlap: { type: 'boolean', description: 'Bypass automatic path-lease serialization for this job (default: false).' },
        enrichBrief: { type: 'boolean', description: 'Opt-in: enrich the initial worker brief via z-runtime orchestrateTask() (<=600 tokens, graceful no-op if unavailable).' },
        skills: { description: "Skill injection mode: 'auto' (default, L1 capped), false to disable, or array of explicit skill IDs from z-skill." },
        onComplete: { type: 'string', enum: ['notify', 'enqueue_merge'], description: 'Post-completion policy: notify (default) or automatically enqueue verified worktree jobs into Refinery.' },
        mergeStrategy: { type: 'string', enum: ['merge', 'squash'], description: 'Merge strategy used when onComplete is enqueue_merge (default: merge).' },
        sessionKey: { type: 'string', description: 'Optional caller session key used to scope proactive inbox/channel notifications.' },
        timeoutSec: { type: 'integer', minimum: 10, maximum: 3600, description: `Job run time limit in seconds (default: ${DEFAULT_JOB_TIMEOUT_SEC}). Omit it, or raise it for large tasks; a lower value kills workers mid-task.` },
      },
    },
  },
  {
    name: 'zcrew_dispatch_wave',
    description: 'Dispatch a flat batch of parallel slices under one waveId with upfront disjoint allowedFiles validation (rejects overlaps before creating any job).',
    inputSchema: {
      type: 'object',
      required: ['repoPath', 'slices'],
      properties: {
        repoPath: { type: 'string', description: 'Absolute path to target repository or directory.' },
        waveId: { type: 'string', description: 'Optional shared wave ID (auto-generated when omitted).' },
        parentTitle: { type: 'string', description: 'Optional parent wave operation title displayed at HQ.' },
        memberId: { type: 'string', description: 'Optional default member ID inherited by slices.' },
        role: { type: 'string', description: 'Optional default role inherited by slices.' },
        baseBranch: { type: 'string' },
        isolation: { type: 'string', enum: ['worktree', 'direct'] },
        permissionMode: { type: 'string', enum: ['read_only', 'auto_edit', 'full'] },
        verifyCommand: { type: 'string' },
        allowFallback: { type: 'boolean' },
        queueIfBusy: { type: 'boolean' },
        allowOverlap: { type: 'boolean', description: 'Bypass upfront pairwise allowedFiles overlap validation (default: false).' },
        enrichBrief: { type: 'boolean' },
        onComplete: { type: 'string', enum: ['notify', 'enqueue_merge'], description: 'Default post-completion policy for slices in this wave.' },
        mergeStrategy: { type: 'string', enum: ['merge', 'squash'], description: 'Default merge strategy when onComplete is enqueue_merge.' },
        sessionKey: { type: 'string', description: 'Optional caller session key used to scope proactive inbox/channel notifications.' },
        timeoutSec: { type: 'integer', minimum: 10, maximum: 3600, description: `Job run time limit in seconds (default: ${DEFAULT_JOB_TIMEOUT_SEC}). Omit it, or raise it for large tasks; a lower value kills workers mid-task.` },
        idleTimeoutSec: { type: 'integer', minimum: 0, maximum: 3600 },
        failoverOnIdle: { type: 'boolean' },
        slices: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            required: ['prompt'],
            properties: {
              memberId: { type: 'string' },
              role: { type: 'string' },
              title: { type: 'string' },
              prompt: { type: 'string' },
              model: { type: 'string' },
              permissionMode: { type: 'string', enum: ['read_only', 'auto_edit', 'full'] },
              isolation: { type: 'string', enum: ['worktree', 'direct'] },
              allowedFiles: { type: 'array', items: { type: 'string' } },
              verifyCommand: { type: 'string' },
              allowOverlap: { type: 'boolean' },
              enrichBrief: { type: 'boolean' },
              onComplete: { type: 'string', enum: ['notify', 'enqueue_merge'] },
              mergeStrategy: { type: 'string', enum: ['merge', 'squash'] },
              team: { type: 'object' },
              queuePriority: { type: 'integer', minimum: 1, maximum: 1000 },
            },
          },
        },
      },
    },
  },
  {
    name: 'zcrew_wait',
    description: 'Event-driven wait for one or more jobs or a wave to settle (zero polling).',
    inputSchema: {
      type: 'object',
      properties: {
        jobIds: { type: 'array', items: { type: 'string' }, description: 'List of job IDs to wait for.' },
        waveId: { type: 'string', description: 'Wait for all jobs belonging to this waveId.' },
        mode: { type: 'string', enum: ['all', 'any'], description: 'Wait until all jobs settle or the first job settles (default: all).' },
        earlyExitOn: {
          type: 'array',
          items: { type: 'string', enum: ['awaiting_decision', 'failed'] },
          description: 'Exit mode="all" early when any job hits these states (default: ["awaiting_decision"]). Pass [] to disable.',
        },
        timeoutSec: { type: 'integer', minimum: 1, maximum: 3600, description: 'Maximum seconds to wait (default: 120).' },
      },
    },
  },
  {
    name: 'zcrew_list_jobs',
    description: 'List orchestration jobs filtered by status or memberId.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        memberId: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
    },
  },
  {
    name: 'zcrew_get_job',
    description: 'Inspect compact job status, attempts/failover history, verification output, and recent events.',
    inputSchema: {
      type: 'object',
      required: ['jobId'],
      properties: {
        jobId: { type: 'string' },
        tailLines: { type: 'integer', minimum: 1, maximum: 200 },
      },
    },
  },
  {
    name: 'zcrew_get_diff',
    description: 'Inspect committed and uncommitted changes from merge-base inside a job worktree, including scope check and mergeability preflight. branchIssue appears when the branch can no longer be merged: landed (already in history) or lost.',
    inputSchema: {
      type: 'object',
      required: ['jobId'],
      properties: {
        jobId: { type: 'string' },
        maxChars: { type: 'integer', minimum: 500, maximum: 200000 },
      },
    },
  },
  {
    name: 'zcrew_resume_job',
    description: 'Send review feedback to continue an existing job session/worktree.',
    inputSchema: {
      type: 'object',
      required: ['jobId', 'feedback'],
      properties: {
        jobId: { type: 'string' },
        feedback: { type: 'string' },
        verifyCommand: { type: 'string' },
      },
    },
  },
  {
    name: 'zcrew_cancel_job',
    description: 'Terminate an active worker process tree cleanly.',
    inputSchema: {
      type: 'object',
      required: ['jobId'],
      properties: {
        jobId: { type: 'string' },
      },
    },
  },
  {
    name: 'zcrew_finalize_job',
    description: 'Merge a completed worktree branch back into the base branch, discard the worktree, or close a job whose work already landed outside Z-Crew.',
    inputSchema: {
      type: 'object',
      required: ['jobId', 'action'],
      properties: {
        jobId: { type: 'string' },
        action: { type: 'string', enum: ['merge', 'discard', 'mark_merged'], description: "mark_merged only updates the job and needs branchIssue.state 'landed' from zcrew_get_diff." },
        commitMessage: { type: 'string' },
        strategy: { type: 'string', enum: ['merge', 'squash', 'keep_branch'], description: 'Finalize strategy when action is merge (default: merge).' },
        allowBranchSwitch: { type: 'boolean', description: 'Explicitly allow switching the main repository branch to targetBranch before merging (default: false).' },
      },
    },
  },
  {
    name: 'zcrew_gc',
    description: 'Preview or prune stale finalized worktrees, logs, and prompt files without touching active or retained worktrees.',
    inputSchema: {
      type: 'object',
      properties: {
        maxAgeDays: { type: 'number', minimum: 0, maximum: 3650, description: 'Minimum age in days before pruning finalized artifacts (default: 7).' },
        dryRun: { type: 'boolean', description: 'Preview eligible artifacts without deleting (default: false).' },
      },
    },
  },
  {
    name: 'zcrew_team_decide',
    description: 'Resolve a team mission paused in awaiting_decision (preflight challenge or review dispute).',
    inputSchema: {
      type: 'object',
      required: ['jobId', 'decisionId', 'action'],
      properties: {
        jobId: { type: 'string' },
        decisionId: { type: 'string' },
        action: { type: 'string', enum: ['approve_spec', 'override_challenge', 'pick_option', 'request_fix', 'cancel'] },
        optionId: { type: 'string' },
        allowedFiles: { type: 'array', items: { type: 'string' }, description: 'Optional explicit scope widening approved by the decision.' },
        note: { type: 'string' },
      },
    },
  },
  {
    name: 'zcrew_merge_queue',
    description: 'Manage the Refinery serial merge queue (enqueue job or wave, list, cancel, retry, or wait) with auto-rebase and post-rebase re-verification.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['enqueue', 'list', 'cancel', 'retry', 'wait'] },
        jobId: { type: 'string' },
        waveId: { type: 'string' },
        itemId: { type: 'string' },
        itemIds: { type: 'array', items: { type: 'string' } },
        repoPath: { type: 'string' },
        status: { type: 'string' },
        strategy: { type: 'string', enum: ['merge', 'squash'], description: 'Merge strategy when enqueuing (default: merge).' },
        commitMessage: { type: 'string' },
        allowBranchSwitch: { type: 'boolean' },
        reverify: { type: 'boolean', description: 'Re-run verifyCommand after rebasing onto an advanced target branch (default: true).' },
        priority: { type: 'integer', minimum: 1, maximum: 1000 },
        timeoutSec: { type: 'integer', minimum: 1, maximum: 3600 },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
    },
  },
  {
    name: 'zcrew_wave_note',
    description: 'Add or list compact structured handoff notes shared across jobs in the same waveId.',
    inputSchema: {
      type: 'object',
      required: ['action', 'waveId'],
      properties: {
        action: { type: 'string', enum: ['add', 'list'] },
        waveId: { type: 'string' },
        content: { type: 'string', description: 'Required when action is add.' },
        kind: { type: 'string', description: 'Optional note kind (e.g. note, interface, constraint).' },
        jobId: { type: 'string' },
        memberId: { type: 'string' },
      },
    },
  },
  {
    name: 'zcrew_inbox',
    description: 'List or acknowledge durable z-crew completion inbox events (job_completed, job_failed, awaiting_decision, wave_settled, merge_*).',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['list', 'ack'] },
        repoPath: { type: 'string' },
        waveId: { type: 'string' },
        jobId: { type: 'string' },
        sessionKey: { type: 'string' },
        unackedOnly: { type: 'boolean', description: 'When listing, return only unacked entries (default: true).' },
        ids: { type: 'array', items: { type: 'integer' }, description: 'Specific inbox entry IDs to ack.' },
        upToId: { type: 'integer', description: 'Ack matching entries with id <= upToId.' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
    },
  },
];

// Session-scoped proactive push state (prevents cross-window noise on shared port 4789).
const mcpSessionId =
  process.env.ZCREW_SESSION_KEY ||
  process.env.CLAUDE_SESSION_ID ||
  process.env.ANTIGRAVITY_CONVERSATION_ID ||
  `mcp-${crypto.randomBytes(4).toString('hex')}`;
const watchedJobIds = new Set();
const watchedWaveIds = new Set();
const subscribedUris = new Set();
const deliveredInboxIds = new Set();
const sseJobListeners = new Set();
let lastInboxId = 0;
let channelEnabled = process.env.ZCREW_CHANNEL === '1';
let sseReq = null;
let sseReconnectTimer = null;
let sseBackoffMs = 500;
let mcpHandle = null;

function isSessionMatch(entry) {
  if (!entry) return false;
  if (entry.sessionKey && entry.sessionKey === mcpSessionId) return true;
  if (entry.jobId && watchedJobIds.has(entry.jobId)) return true;
  if (entry.waveId && watchedWaveIds.has(entry.waveId)) return true;
  return false;
}

function deliverInboxEntry(entry) {
  if (!entry || typeof entry !== 'object') return;
  if (typeof entry.id === 'number' && entry.id > lastInboxId) {
    lastInboxId = entry.id;
  }
  if (!isSessionMatch(entry)) return;
  if (entry.id !== undefined && entry.id !== null) {
    if (deliveredInboxIds.has(entry.id)) return;
    deliveredInboxIds.add(entry.id);
    if (deliveredInboxIds.size > 500) {
      const first = deliveredInboxIds.values().next().value;
      deliveredInboxIds.delete(first);
    }
  }
  if (!mcpHandle) return;
  if (channelEnabled) {
    mcpHandle.sendNotification('notifications/claude/channel', {
      content: formatInboxBanner([entry]),
      meta: {
        source: 'z-crew',
        kind: String(entry.kind || ''),
        job_id: String(entry.jobId || ''),
        wave_id: String(entry.waveId || ''),
        decision_id: String(entry.decisionId || ''),
      },
    });
  }
  const candidateUris = ['zcrew://inbox'];
  if (entry.jobId) candidateUris.push(`zcrew://jobs/${entry.jobId}`);
  if (entry.waveId) candidateUris.push(`zcrew://waves/${entry.waveId}`);
  for (const uri of candidateUris) {
    if (subscribedUris.has(uri)) {
      mcpHandle.sendNotification('notifications/resources/updated', { uri });
    }
  }
}

async function catchUpInboxAfterReconnect() {
  if (shuttingDown) return;
  try {
    const qs = new URLSearchParams({ sessionKey: mcpSessionId, unacked: '1', limit: '50' });
    if (lastInboxId > 0) qs.set('afterId', String(lastInboxId));
    const data = await apiFetch(`/api/inbox?${qs}`);
    for (const item of data?.items || []) {
      deliverInboxEntry(item);
    }
  } catch {
    // ignore transient reconnect catch-up error
  }
}

function handleSseFrame(rawFrame) {
  let eventName = 'message';
  const dataLines = [];
  for (const line of rawFrame.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }
  if (dataLines.length === 0) return;
  let payload;
  try {
    payload = JSON.parse(dataLines.join('\n'));
  } catch {
    return;
  }
  if (eventName === 'inbox_updated') {
    deliverInboxEntry(payload);
  } else if (eventName === 'job_updated') {
    for (const listener of sseJobListeners) {
      try {
        listener(payload);
      } catch {
        // ignore listener error
      }
    }
  }
}

function scheduleSseReconnect() {
  if (shuttingDown || sseReconnectTimer) return;
  const delay = sseBackoffMs;
  sseBackoffMs = Math.min(sseBackoffMs * 2, 3000);
  sseReconnectTimer = setTimeout(async () => {
    sseReconnectTimer = null;
    await ensureDaemon().catch(() => {});
    connectSseBridge(true);
  }, delay);
  sseReconnectTimer.unref?.();
}

function connectSseBridge(isReconnect = false) {
  if (shuttingDown || sseReq) return;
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
        sseReq = null;
        scheduleSseReconnect();
        return;
      }
      sseBackoffMs = 500;
      if (isReconnect) {
        void catchUpInboxAfterReconnect();
      }
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          handleSseFrame(frame);
        }
      });
      res.on('end', () => {
        sseReq = null;
        scheduleSseReconnect();
      });
      res.on('error', () => {
        sseReq = null;
        scheduleSseReconnect();
      });
    },
  );
  req.on('socket', (socket) => socket.unref?.());
  req.on('error', () => {
    sseReq = null;
    scheduleSseReconnect();
  });
  req.end();
  sseReq = req;
}

function ensureSseBridge() {
  if (shuttingDown || sseReq) return;
  connectSseBridge(false);
}

function closeSseBridge() {
  if (sseReconnectTimer) {
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }
  if (sseReq) {
    try {
      sseReq.destroy();
    } catch {
      // ignore
    }
    sseReq = null;
  }
}

function attachPendingInbox(result) {
  if (!result || typeof result !== 'object') return result;
  const items = readInboxHintFile(expectedDataDir, { sessionKey: mcpSessionId });
  if (items.length === 0) return result;
  if (Array.isArray(result)) {
    return {
      content: [
        { type: 'text', text: JSON.stringify(result, null, 2) },
        { type: 'text', text: formatInboxBanner(items) },
      ],
    };
  }
  return { ...result, _pendingInbox: items.slice(0, 5) };
}

function attachDaemonWarning(result) {
  if (!daemonWarning || !result || typeof result !== 'object') return result;
  if (Array.isArray(result.content)) {
    return { ...result, content: [...result.content, { type: 'text', text: `WARNING: ${daemonWarning}` }] };
  }
  if (Array.isArray(result)) {
    return {
      content: [
        { type: 'text', text: JSON.stringify(result, null, 2) },
        { type: 'text', text: `WARNING: ${daemonWarning}` },
      ],
    };
  }
  return { ...result, _daemonWarning: daemonWarning };
}

async function ackBestEffort(payload) {
  try {
    await apiFetch('/api/inbox/ack', { method: 'POST', body: JSON.stringify(payload) });
  } catch {
    // non-fatal best-effort ack
  }
}

async function callTool(name, args = {}, ctx = null) {
  switch (name) {
    case 'zcrew_roster_list':
      return apiFetch(`/api/roster${args.refresh ? '?refresh=1' : ''}`);
    case 'zcrew_roster_add':
      return apiFetch('/api/roster', { method: 'POST', body: JSON.stringify(args) });
    case 'zcrew_roster_update': {
      const { id, ...patch } = args;
      return apiFetch(`/api/roster/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
    }
    case 'zcrew_roster_remove':
      return apiFetch(`/api/roster/${encodeURIComponent(args.id)}`, { method: 'DELETE' });
    case 'zcrew_roster_health':
      if (args.memberId) {
        return apiFetch(`/api/roster/${encodeURIComponent(args.memberId)}/health`, { method: 'POST', body: '{}' });
      }
      return apiFetch('/api/roster/health', { method: 'POST', body: '{}' });
    case 'zcrew_dispatch': {
      const effectiveSessionKey = args.sessionKey || mcpSessionId;
      const job = await apiFetch('/api/jobs', {
        method: 'POST',
        body: JSON.stringify({ ...args, sessionKey: effectiveSessionKey }),
      });
      watchedJobIds.add(job.id);
      if (job.waveId) watchedWaveIds.add(job.waveId);
      ensureSseBridge();
      return attachPendingInbox({
        jobId: job.id,
        status: job.status,
        memberId: job.memberId,
        driver: job.driver,
        requestedRole: job.requestedRole,
        isolation: job.isolation,
        branchName: job.branchName,
        workingDir: job.workingDir,
        waveId: job.waveId,
        parentTitle: job.parentTitle,
        team: job.team,
        onComplete: job.dispatchOpts?.onComplete ?? 'notify',
        dashboardUrl: `${baseUrl}/?job=${job.id}`,
      });
    }
    case 'zcrew_dispatch_wave': {
      const effectiveSessionKey = args.sessionKey || mcpSessionId;
      const wave = await apiFetch('/api/waves/dispatch', {
        method: 'POST',
        body: JSON.stringify({ ...args, sessionKey: effectiveSessionKey }),
      });
      watchedWaveIds.add(wave.waveId);
      for (const job of wave.jobs || []) {
        watchedJobIds.add(job.id);
      }
      ensureSseBridge();
      return attachPendingInbox({
        waveId: wave.waveId,
        parentTitle: wave.parentTitle,
        count: wave.count,
        dashboardUrl: `${baseUrl}/?wave=${encodeURIComponent(wave.waveId)}`,
        jobs: (wave.jobs || []).map((job) => ({
          jobId: job.id,
          title: job.title,
          status: job.status,
          memberId: job.memberId,
          driver: job.driver,
          requestedRole: job.requestedRole,
          isolation: job.isolation,
          branchName: job.branchName,
          allowedFiles: job.allowedFiles,
          onComplete: job.dispatchOpts?.onComplete ?? 'notify',
        })),
      });
    }
    case 'zcrew_list_jobs': {
      const qs = new URLSearchParams();
      if (args.status) qs.set('status', args.status);
      if (args.memberId) qs.set('memberId', args.memberId);
      if (args.limit) qs.set('limit', String(args.limit));
      return attachPendingInbox(await apiFetch(`/api/jobs${qs.toString() ? `?${qs}` : ''}`));
    }
    case 'zcrew_get_job': {
      const tail = args.tailLines ?? 40;
      const data = await apiFetch(`/api/jobs/${encodeURIComponent(args.jobId)}?tail=${tail}`);
      await ackBestEffort({ jobId: args.jobId });
      return {
        id: data.job.id,
        title: data.job.title,
        memberId: data.job.memberId,
        driver: data.job.driver,
        requestedRole: data.job.requestedRole,
        waveId: data.job.waveId,
        parentTitle: data.job.parentTitle,
        team: data.job.team,
        allowedFiles: data.job.allowedFiles,
        status: data.job.status,
        branchName: data.job.branchName,
        baseBranch: data.job.baseBranch,
        baseCommit: data.job.baseCommit,
        verifiedTree: data.job.verifiedTree,
        finalizeStrategy: data.job.finalizeStrategy,
        mergedCommit: data.job.mergedCommit,
        usage: data.job.usage,
        proof: data.proof,
        mergeQueueItem: data.mergeQueueItem ?? null,
        workingDir: data.job.workingDir,
        sessionId: data.job.sessionId,
        changedFilesCount: data.job.changedFilesCount,
        exitCode: data.job.exitCode,
        errorKind: data.job.errorKind,
        errorMessage: data.job.errorMessage,
        verifyExitCode: data.job.verifyExitCode,
        verifyOutput: data.job.verifyOutput,
        attempts: data.job.attempts,
        summary: data.job.summary,
        blockedReason: data.job.blockedReason,
        queuePriority: data.job.queuePriority,
        queueSeq: data.job.queueSeq,
        notBefore: data.job.notBefore,
        dashboardUrl: `${baseUrl}/?job=${args.jobId}`,
        recentEvents: data.events,
      };
    }
    case 'zcrew_wait': {
      const hasProgress = ctx?.progressToken !== null && ctx?.progressToken !== undefined;
      let progressTimer = null;
      let progressCount = 0;
      const targetJobSet = new Set(Array.isArray(args.jobIds) ? args.jobIds : []);
      const targetWave = args.waveId || null;
      const onJobProg = (updated) => {
        if (!hasProgress || !updated) return;
        const match =
          (targetJobSet.size > 0 && targetJobSet.has(updated.id)) ||
          (targetWave && updated.waveId === targetWave);
        if (!match) return;
        progressCount += 1;
        const stageTag = updated.team?.stage ? `/${updated.team.stage}` : '';
        ctx.sendProgress(progressCount, undefined, `${updated.id}: ${updated.status}${stageTag}`);
      };
      if (hasProgress) {
        ensureSseBridge();
        sseJobListeners.add(onJobProg);
        ctx.sendProgress(0, targetJobSet.size || undefined, 'Waiting for z-crew jobs...');
        progressTimer = setInterval(() => {
          ctx.sendProgress(progressCount, targetJobSet.size || undefined, 'Still waiting for z-crew jobs...');
        }, 15_000);
        progressTimer.unref?.();
      }
      try {
        const result = await apiFetch('/api/wait', { method: 'POST', body: JSON.stringify(args) });
        if (result?.settled) {
          if (args.waveId) {
            await ackBestEffort({ waveId: args.waveId });
          } else if (Array.isArray(args.jobIds)) {
            for (const jid of result.jobs || []) {
              if (jid?.id) await ackBestEffort({ jobId: jid.id });
            }
          }
        }
        if (hasProgress) {
          const total = Array.isArray(result?.jobs) ? result.jobs.length : progressCount;
          ctx.sendProgress(total, total, result?.timedOut ? 'Wait timed out' : 'Wait settled');
        }
        return result;
      } finally {
        if (progressTimer) clearInterval(progressTimer);
        if (hasProgress) sseJobListeners.delete(onJobProg);
      }
    }
    case 'zcrew_get_diff': {
      const qs = args.maxChars ? `?maxChars=${args.maxChars}` : '';
      return apiFetch(`/api/jobs/${encodeURIComponent(args.jobId)}/diff${qs}`);
    }
    case 'zcrew_resume_job': {
      const { jobId, ...body } = args;
      return apiFetch(`/api/jobs/${encodeURIComponent(jobId)}/resume`, { method: 'POST', body: JSON.stringify(body) });
    }
    case 'zcrew_cancel_job':
      return apiFetch(`/api/jobs/${encodeURIComponent(args.jobId)}/cancel`, { method: 'POST', body: '{}' });
    case 'zcrew_finalize_job': {
      const { jobId, ...body } = args;
      return apiFetch(`/api/jobs/${encodeURIComponent(jobId)}/finalize`, { method: 'POST', body: JSON.stringify(body) });
    }
    case 'zcrew_team_decide': {
      const { jobId, ...body } = args;
      return apiFetch(`/api/jobs/${encodeURIComponent(jobId)}/decide`, { method: 'POST', body: JSON.stringify(body) });
    }
    case 'zcrew_gc':
      return apiFetch('/api/gc', { method: 'POST', body: JSON.stringify(args) });
    case 'zcrew_merge_queue': {
      const { action, itemId, ...rest } = args;
      if (action === 'enqueue') {
        return attachPendingInbox(await apiFetch('/api/merge-queue', { method: 'POST', body: JSON.stringify(rest) }));
      }
      if (action === 'list') {
        const qs = new URLSearchParams();
        if (rest.repoPath) qs.set('repoPath', rest.repoPath);
        if (rest.status) qs.set('status', rest.status);
        if (rest.jobId) qs.set('jobId', rest.jobId);
        if (rest.limit) qs.set('limit', String(rest.limit));
        return attachPendingInbox(await apiFetch(`/api/merge-queue${qs.toString() ? `?${qs}` : ''}`));
      }
      if (action === 'wait') {
        return apiFetch('/api/merge-queue/wait', { method: 'POST', body: JSON.stringify(rest) });
      }
      if (action === 'cancel') {
        if (!itemId) throw new Error('itemId is required for cancel.');
        return apiFetch(`/api/merge-queue/${encodeURIComponent(itemId)}/cancel`, { method: 'POST', body: '{}' });
      }
      if (action === 'retry') {
        if (!itemId) throw new Error('itemId is required for retry.');
        return apiFetch(`/api/merge-queue/${encodeURIComponent(itemId)}/retry`, { method: 'POST', body: '{}' });
      }
      throw new Error(`Invalid merge queue action: ${action}`);
    }
    case 'zcrew_wave_note': {
      const waveId = encodeURIComponent(args.waveId);
      if (args.action === 'list') {
        return attachPendingInbox(await apiFetch(`/api/waves/${waveId}/notes`));
      }
      return attachPendingInbox(
        await apiFetch(`/api/waves/${waveId}/notes`, {
          method: 'POST',
          body: JSON.stringify({
            content: args.content,
            kind: args.kind,
            jobId: args.jobId,
            memberId: args.memberId,
          }),
        }),
      );
    }
    case 'zcrew_inbox': {
      if (args.action === 'list') {
        const qs = new URLSearchParams();
        if (args.repoPath) qs.set('repoPath', args.repoPath);
        if (args.waveId) qs.set('waveId', args.waveId);
        if (args.jobId) qs.set('jobId', args.jobId);
        if (args.sessionKey) qs.set('sessionKey', args.sessionKey);
        if (args.unackedOnly === false) qs.set('unacked', '0');
        if (args.limit) qs.set('limit', String(args.limit));
        return apiFetch(`/api/inbox${qs.toString() ? `?${qs}` : ''}`);
      }
      if (args.action === 'ack') {
        return apiFetch('/api/inbox/ack', {
          method: 'POST',
          body: JSON.stringify({
            ids: args.ids,
            jobId: args.jobId,
            waveId: args.waveId,
            repoPath: args.repoPath,
            sessionKey: args.sessionKey,
            upToId: args.upToId,
          }),
        });
      }
      throw new Error(`Invalid inbox action: ${args.action}`);
    }
    default:
      return textResult(`Unknown z-crew tool: ${name}`, true);
  }
}

const resources = {
  list: () => [
    {
      uri: 'zcrew://inbox',
      name: 'Z-Crew Completion Inbox',
      mimeType: 'application/json',
      description: 'Unacked job, wave, decision, and merge completion events.',
    },
  ],
  templates: () => [
    { uriTemplate: 'zcrew://jobs/{jobId}', name: 'Z-Crew Job Status', mimeType: 'application/json' },
    { uriTemplate: 'zcrew://waves/{waveId}', name: 'Z-Crew Wave Status', mimeType: 'application/json' },
  ],
  async read(uri) {
    const cleanUri = String(uri || '').trim();
    if (cleanUri === 'zcrew://inbox') {
      const data = await apiFetch(`/api/inbox?unacked=1&limit=50`);
      return { contents: [{ uri: cleanUri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] };
    }
    const jobMatch = cleanUri.match(/^zcrew:\/\/jobs\/([^/]+)$/);
    if (jobMatch) {
      const jobId = decodeURIComponent(jobMatch[1]);
      const data = await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}?tail=20`);
      return { contents: [{ uri: cleanUri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] };
    }
    const waveMatch = cleanUri.match(/^zcrew:\/\/waves\/([^/]+)$/);
    if (waveMatch) {
      const waveId = decodeURIComponent(waveMatch[1]);
      const jobs = await apiFetch(`/api/jobs?limit=200`);
      const waveJobs = (Array.isArray(jobs) ? jobs : []).filter((j) => j.waveId === waveId);
      return {
        contents: [
          {
            uri: cleanUri,
            mimeType: 'application/json',
            text: JSON.stringify({ waveId, count: waveJobs.length, jobs: waveJobs }, null, 2),
          },
        ],
      };
    }
    throw rpcError(-32602, `Unknown z-crew resource URI: ${cleanUri}`);
  },
  subscribe(uri) {
    const cleanUri = String(uri || '').trim();
    subscribedUris.add(cleanUri);
    const jobMatch = cleanUri.match(/^zcrew:\/\/jobs\/([^/]+)$/);
    if (jobMatch) watchedJobIds.add(decodeURIComponent(jobMatch[1]));
    const waveMatch = cleanUri.match(/^zcrew:\/\/waves\/([^/]+)$/);
    if (waveMatch) watchedWaveIds.add(decodeURIComponent(waveMatch[1]));
    ensureSseBridge();
  },
  unsubscribe(uri) {
    subscribedUris.delete(String(uri || '').trim());
  },
};

mcpHandle = startMcpServer({
  name: pluginMeta.name || 'z-crew',
  version: pluginMeta.version || '1.23.0',
  tools: TOOLS,
  callTool: async (name, args, ctx) => attachDaemonWarning(await callTool(name, args, ctx)),
  resources,
  experimental: (clientInfo) => {
    const forcedOff = process.env.ZCREW_CHANNEL === '0';
    const forcedOn = process.env.ZCREW_CHANNEL === '1';
    const isClaudeClient = /claude/i.test(String(clientInfo?.name || ''));
    channelEnabled = forcedOn || (!forcedOff && isClaudeClient);
    return channelEnabled ? { 'claude/channel': {} } : null;
  },
  onInitialize: () => {
    if (process.env.ZCREW_CHANNEL === '1') {
      ensureSseBridge();
    }
  },
  errorPrefix: 'z-crew error: ',
  onShutdown: async () => {
    shuttingDown = true;
    closeSseBridge();
    if (ownedEngine) await ownedEngine.shutdown();
    if (ownedServer) await ownedServer.close();
    if (ownedDb) ownedDb.close();
  },
});
