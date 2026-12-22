#!/usr/bin/env node
/**
 * Z-Crew MCP Server (zero-dependency JSON-RPC 2.0 over stdio).
 * Auto-boots an embedded HTTP SSE dashboard on 127.0.0.1:4789 (or attaches to an existing daemon).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CrewDb, resolveDefaultDataDir } from './lib/db.mjs';
import { CrewEngine } from './lib/crew-engine.mjs';
import { VALID_DRIVER_IDS } from './lib/drivers.mjs';
import { startHttpServer } from './lib/http-server.mjs';
import { startMcpServer, textResult } from './lib/mcp-stdio.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let pluginMeta = { name: 'z-crew', version: '1.20.0' };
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

async function apiFetch(route, init) {
  const res = await fetch(`${baseUrl}${route}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(typeof body.error === 'string' ? body.error : `HTTP ${res.status}`);
  }
  return body;
}

const expectedDataDir = resolveDefaultDataDir();
const expectedVersion = pluginMeta.version || '1.20.0';
const existingHealth = await isDaemonHealthy(baseUrl);
if (!existingHealth) {
  ownedDb = new CrewDb(expectedDataDir);
  ownedEngine = new CrewEngine(ownedDb);
  try {
    ownedServer = await startHttpServer(ownedEngine, { port });
    process.stderr.write(`[z-crew] Embedded dashboard running at ${ownedServer.url}\n`);
  } catch (err) {
    if (err?.code !== 'EADDRINUSE') {
      throw err;
    }
    ownedDb.close();
    ownedDb = null;
    ownedEngine = null;
    process.stderr.write(`[z-crew] Attaching to existing daemon at ${baseUrl}\n`);
  }
} else {
  if (existingHealth.version && existingHealth.version !== expectedVersion) {
    process.stderr.write(
      `[z-crew] WARNING: daemon version mismatch (daemon=${existingHealth.version}, mcp=${expectedVersion}) at ${baseUrl}\n`,
    );
  }
  if (existingHealth.dataDir && path.resolve(existingHealth.dataDir) !== expectedDataDir) {
    process.stderr.write(
      `[z-crew] WARNING: daemon dataDir mismatch (daemon=${existingHealth.dataDir}, expected=${expectedDataDir}) at ${baseUrl}\n`,
    );
  }
  process.stderr.write(`[z-crew] Connected to running daemon at ${baseUrl}\n`);
}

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
        timeoutSec: { type: 'integer', minimum: 10, maximum: 3600 },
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
        timeoutSec: { type: 'integer', minimum: 10, maximum: 3600 },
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
    description: 'Inspect committed and uncommitted changes from merge-base inside a job worktree, including scope check and mergeability preflight.',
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
    description: 'Merge a completed worktree branch back into the base branch or discard the worktree.',
    inputSchema: {
      type: 'object',
      required: ['jobId', 'action'],
      properties: {
        jobId: { type: 'string' },
        action: { type: 'string', enum: ['merge', 'discard'] },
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
];

async function callTool(name, args = {}) {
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
      const job = await apiFetch('/api/jobs', { method: 'POST', body: JSON.stringify(args) });
      return {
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
        dashboardUrl: `${baseUrl}/?job=${job.id}`,
      };
    }
    case 'zcrew_dispatch_wave': {
      const wave = await apiFetch('/api/waves/dispatch', { method: 'POST', body: JSON.stringify(args) });
      return {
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
        })),
      };
    }
    case 'zcrew_list_jobs': {
      const qs = new URLSearchParams();
      if (args.status) qs.set('status', args.status);
      if (args.memberId) qs.set('memberId', args.memberId);
      if (args.limit) qs.set('limit', String(args.limit));
      return apiFetch(`/api/jobs${qs.toString() ? `?${qs}` : ''}`);
    }
    case 'zcrew_get_job': {
      const tail = args.tailLines ?? 40;
      const data = await apiFetch(`/api/jobs/${encodeURIComponent(args.jobId)}?tail=${tail}`);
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
    case 'zcrew_wait':
      return apiFetch('/api/wait', { method: 'POST', body: JSON.stringify(args) });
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
        return apiFetch('/api/merge-queue', { method: 'POST', body: JSON.stringify(rest) });
      }
      if (action === 'list') {
        const qs = new URLSearchParams();
        if (rest.repoPath) qs.set('repoPath', rest.repoPath);
        if (rest.status) qs.set('status', rest.status);
        if (rest.jobId) qs.set('jobId', rest.jobId);
        if (rest.limit) qs.set('limit', String(rest.limit));
        return apiFetch(`/api/merge-queue${qs.toString() ? `?${qs}` : ''}`);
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
        return apiFetch(`/api/waves/${waveId}/notes`);
      }
      return apiFetch(`/api/waves/${waveId}/notes`, {
        method: 'POST',
        body: JSON.stringify({
          content: args.content,
          kind: args.kind,
          jobId: args.jobId,
          memberId: args.memberId,
        }),
      });
    }
    default:
      return textResult(`Unknown z-crew tool: ${name}`, true);
  }
}

startMcpServer({
  name: pluginMeta.name || 'z-crew',
  version: pluginMeta.version || '1.20.0',
  tools: TOOLS,
  callTool,
  errorPrefix: 'z-crew error: ',
  onShutdown: async () => {
    if (ownedEngine) await ownedEngine.shutdown();
    if (ownedServer) await ownedServer.close();
    if (ownedDb) ownedDb.close();
  },
});
