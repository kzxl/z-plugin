import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { getDriver, isExplicitAccount, listDrivers, mergeUsage, normalizeUsage, resolveMemberBinaryName, VALID_DRIVER_IDS } from './drivers.mjs';
import { classifyFailure } from './error-classifier.mjs';
import { runArtifactGc } from './gc.mjs';
import { syncInboxHintFile } from './inbox.mjs';
import { isCommandTrusted, loadRepoConfig, loadTrustStore, revokeRepoTrust, trustRepoCommands } from './repo-config.mjs';
import { RefineryQueue } from './refinery.mjs';
import { buildEnrichedContext, recordSkillsOutcome, selectSkillsForTask } from './runtime-bridge.mjs';
import { CrewScheduler, findPathLeaseConflict, pathsOverlap } from './scheduler.mjs';
import { advanceTeam, decideTeam, isTeamActive, planTeam, startPreflight } from './team-workflow.mjs';
import { appendRawLog, writePromptFile } from './db.mjs';
import {
  assertGitRepo,
  createWorktree,
  discardWorktree,
  getWorktreeDiff,
  hydrateWorktree,
  inspectBranchIssue,
  isGitRepo,
  mergeWorktree,
  snapshotWorktree,
} from './git-worktree.mjs';
import {
  getFreshWindowsPath,
  killProcessTree,
  probeBinaryVersion,
  resolveBinary,
  runShellCommand,
  spawnCli,
} from './process-utils.mjs';

const MEMBER_ID_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const VALID_PERMISSIONS = new Set(['read_only', 'auto_edit', 'full']);
const VALID_ON_COMPLETE = new Set(['notify', 'enqueue_merge']);
const VALID_AUTO_MERGE_STRATEGIES = new Set(['merge', 'squash']);
const VALID_FINALIZE_ACTIONS = new Set(['merge', 'discard', 'mark_merged']);
const VALID_EARLY_EXIT_EVENTS = new Set(['awaiting_decision', 'failed']);
const MAX_FALLBACK_HOPS = 3;
const NEUTRAL_ROUTING_SCORE = 50;
const MIN_ROUTING_SAMPLES = 3;
/** Run time allowed for one worker attempt when the caller sets no timeoutSec. Hung workers are stopped earlier by idleTimeoutSec. */
export const DEFAULT_JOB_TIMEOUT_SEC = 900;

function primaryAllowedExt(allowedFiles) {
  if (!Array.isArray(allowedFiles)) return 'any';
  const first = allowedFiles.find((f) => typeof f === 'string' && !f.endsWith('/'));
  return path.extname(String(first || '')).toLowerCase() || 'any';
}

function memberRoutingScore(member, targetRole, ext) {
  const d = member.dimensionStats?.find(
    (s) => s.role === targetRole && s.ext === ext && s.totalJobs >= MIN_ROUTING_SAMPLES,
  );
  if (!d) return NEUTRAL_ROUTING_SCORE;
  return (d.wins / d.totalJobs) * 100;
}

function compareRoleCandidates(a, b, targetRole, ext) {
  return (
    a.priority - b.priority ||
    memberRoutingScore(b, targetRole, ext) - memberRoutingScore(a, targetRole, ext) ||
    a.activeJobs - b.activeJobs ||
    a.id.localeCompare(b.id)
  );
}

function describeBranchIssue(job, issue) {
  if (issue.state === 'landed') {
    return `Cannot merge job ${job.id}: its branch is no longer available, but the work is already in ${issue.landedIn} (${issue.commit.slice(0, 8)}). Finalize with action 'mark_merged' to close it.`;
  }
  const cause = !issue.branchExists
    ? `branch ${job.branchName} is gone`
    : !issue.baseExists
      ? `base branch ${job.baseBranch} is gone`
      : 'its worktree is no longer linked to git';
  const folder = issue.folder ? ` Uncommitted changes may exist only in ${issue.folder}; recover them before discarding.` : '';
  return `Cannot merge job ${job.id}: ${cause}.${folder}`;
}

function normalizeOnComplete(value) {
  if (value === undefined || value === null || value === '') return 'notify';
  const clean = String(value).trim();
  if (!VALID_ON_COMPLETE.has(clean)) {
    throw new Error(`Invalid onComplete '${clean}'. Expected 'notify' or 'enqueue_merge'.`);
  }
  return clean;
}

function normalizeAutoMergeStrategy(value) {
  if (value === undefined || value === null || value === '') return 'merge';
  const clean = String(value).trim();
  if (!VALID_AUTO_MERGE_STRATEGIES.has(clean)) {
    throw new Error(`Invalid mergeStrategy '${clean}'. Expected 'merge' or 'squash'.`);
  }
  return clean;
}

function isBossSettledJob(job) {
  return (
    Boolean(job) &&
    ['completed', 'failed', 'merged', 'kept', 'cancelled', 'discarded'].includes(job.status) &&
    !isTeamActive(job.team)
  );
}

function makeJobId() {
  return `job-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function makeWaveId() {
  return `wave-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function normalizeRoles(roles) {
  if (!Array.isArray(roles)) return [];
  const seen = new Set();
  const out = [];
  for (const r of roles) {
    const clean = String(r || '').trim().toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function isCooldownActive(cooldownUntil, nowMs = Date.now()) {
  if (!cooldownUntil) return false;
  const until = Date.parse(cooldownUntil);
  return Number.isFinite(until) && until > nowMs;
}

export function buildTaskBrief({
  prompt,
  workingDir,
  allowedFiles,
  isResume,
  priorSummary,
  systemPrompt,
  failoverNote,
  workflowMarkdown,
  promptAppend,
  waveNotes,
  teamSuggestions,
  teamDirective,
  enrichedBrief,
  skillBrief,
}) {
  const lines = [];

  if (systemPrompt && systemPrompt.trim()) {
    lines.push('Role instructions:');
    lines.push(systemPrompt.trim());
    lines.push('');
  }

  if (workflowMarkdown || promptAppend) {
    lines.push('Repository workflow directives:');
    if (workflowMarkdown) lines.push(workflowMarkdown.trim());
    if (promptAppend) lines.push(promptAppend.trim());
    lines.push('');
  }

  if (enrichedBrief && !isResume) {
    lines.push('Repository intelligence brief (auto-enriched, capped):');
    lines.push(enrichedBrief.trim());
    lines.push('');
  }

  if (skillBrief && !isResume) {
    lines.push('Selected tactical skills (auto-routed, L1 capped):');
    lines.push(skillBrief.trim());
    lines.push('');
  }

  if (Array.isArray(waveNotes) && waveNotes.length > 0) {
    lines.push('Wave handoff notes:');
    let used = 0;
    for (const note of waveNotes.slice(-5)) {
      const entry = `- [${note.kind}${note.memberId ? `/${note.memberId}` : ''}] ${note.content}`;
      if (used + entry.length > 2000) break;
      lines.push(entry);
      used += entry.length;
    }
    lines.push('');
  }

  if (teamDirective || (Array.isArray(teamSuggestions) && teamSuggestions.length > 0)) {
    lines.push('Pre-flight team considerations (original prompt remains authoritative):');
    if (teamDirective) lines.push(`- Decision directive: ${teamDirective}`);
    if (Array.isArray(teamSuggestions)) {
      for (const s of teamSuggestions) {
        lines.push(`- [${s.id}] ${s.claim}`);
      }
    }
    lines.push('');
  }

  if (failoverNote) {
    lines.push(`Failover context: ${failoverNote}`);
    lines.push('');
  }

  if (allowedFiles?.length) {
    lines.push(`Edit only these repository paths: ${allowedFiles.join(', ')}. Directory prefixes end with '/'.`);
    lines.push('');
  }

  if (isResume) {
    lines.push('Continue the existing task in this workspace.');
    if (priorSummary) {
      lines.push(`Prior summary: ${priorSummary}`);
    }
    lines.push('');
    lines.push('Follow-up feedback from orchestrator:');
    lines.push(prompt.trim());
  } else {
    lines.push('Execution constraints:');
    lines.push(`- Working directory: ${workingDir}`);
    lines.push("- Never run 'git stash' (Git stash is shared globally across all worktrees).");
    lines.push('- End your response with a concise summary of changes and checks run.');
    lines.push('');
    lines.push('Task:');
    lines.push(prompt.trim());
  }

  return `${lines.join('\n')}\n`;
}

export function buildProofOfWork(job, diffInfo = null) {
  const allowedFiles = Array.isArray(job?.allowedFiles) ? job.allowedFiles : [];
  const outOfScopeFiles = diffInfo?.outOfScopeFiles ?? [];
  const treeHash = diffInfo?.treeHash ?? null;
  const verifiedTree = job?.verifiedTree ?? null;
  const verifiedTreeMatches = verifiedTree && treeHash ? verifiedTree === treeHash : null;
  const verifyConfigured = Boolean(job?.verifyCommand);
  const verifyExitCode = job?.verifyExitCode ?? null;
  const verifyStatus = !verifyConfigured
    ? 'skipped'
    : verifyExitCode === 0
      ? 'pass'
      : verifyExitCode === null
        ? 'pending'
        : 'fail';
  const team = job?.team?.kind === 'root' ? job.team : null;
  const review = team
    ? {
        mode: team.mode ?? 'fast',
        stage: team.stage,
        verifyOrder: team.verifyOrder ?? 'after_review',
        round: team.round ?? 1,
        repairs: team.repairs ?? 0,
        reviewerId: team.reviewerId ?? null,
        reviewId: team.reviewId ?? null,
        note: team.note ?? null,
      }
    : null;
  const deliberation = team
    ? {
        mode: team.mode ?? 'fast',
        stage: team.stage,
        pendingDecision: team.pendingDecision ?? null,
        suggestionsCount: Array.isArray(team.suggestions) ? team.suggestions.length : 0,
        decisions: Array.isArray(team.decisions) ? team.decisions : [],
        dissent: Array.isArray(team.dissent) ? team.dissent : [],
        repairHistory: Array.isArray(team.repairHistory) ? team.repairHistory : [],
      }
    : null;

  return {
    baseBranch: job?.baseBranch ?? null,
    baseCommit: job?.baseCommit ?? null,
    headCommit: diffInfo?.headCommit ?? null,
    mergeBase: diffInfo?.mergeBase ?? null,
    treeHash,
    verifiedTree,
    verifiedTreeMatches,
    changedFilesCount: diffInfo?.changedFiles?.length ?? job?.changedFilesCount ?? 0,
    allowedFiles,
    outOfScopeFiles,
    scopeOk: outOfScopeFiles.length === 0,
    mergeability: diffInfo?.mergeability ?? null,
    verify: {
      configured: verifyConfigured,
      exitCode: verifyExitCode,
      status: verifyStatus,
    },
    review,
    deliberation,
    gates: team?.preReviewGates ?? null,
    attemptsCount: Array.isArray(job?.attempts) ? job.attempts.length : 0,
    usage: job?.usage ?? null,
    finalizeStrategy: job?.finalizeStrategy ?? null,
    mergedCommit: job?.mergedCommit ?? null,
  };
}

export class CrewEngine extends EventEmitter {
  constructor(db) {
    super();
    this.db = db;
    this.active = new Map();
    this.activeSlots = new Map();
    this.activeStarts = new Set();
    this.turnCounters = new Map();
    this.resolvedPathCache = new Map();
    this.teamTests = new Map();
    this.equippedSkillsByJob = new Map();
    this.scheduler = new CrewScheduler(this);
    this.refinery = new RefineryQueue(this);
    this.emittedMergeTerminal = new Set();
    this.waveSettledFingerprints = new Set();
    this.stopping = false;
    this.on('merge_queue_updated', (item) => this._handleMergeQueueTransition(item));
  }

  allocateWorktreeSlot(jobId) {
    if (this.activeSlots.has(jobId)) return this.activeSlots.get(jobId);
    const used = new Set(this.activeSlots.values());
    let slot = 1;
    while (used.has(slot)) slot++;
    this.activeSlots.set(jobId, slot);
    return slot;
  }

  releaseWorktreeSlot(jobId) {
    this.activeSlots.delete(jobId);
  }

  buildRuntimeEnv(job, member, slot) {
    return {
      ZCREW_JOB_ID: job?.id ?? '',
      ZCREW_MEMBER_ID: member?.id ?? job?.memberId ?? '',
      ZCREW_WAVE_ID: job?.waveId ?? '',
      ZCREW_WORKTREE_SLOT: String(slot),
      ZCREW_PORT_BASE: String(10000 + slot * 100),
    };
  }

  listDrivers() {
    return listDrivers();
  }

  getLiveActiveCount(memberId, dbCounts) {
    return dbCounts[memberId] ?? 0;
  }

  async resolveMemberCommand(member, refresh = false, freshWinPath) {
    const driver = getDriver(member.driver);
    if (driver.kind === 'builtin') {
      return driver.defaultBinary;
    }
    const binaryName = resolveMemberBinaryName(member);
    if (!binaryName) return null;

    if (!refresh && this.resolvedPathCache.has(binaryName)) {
      return this.resolvedPathCache.get(binaryName);
    }
    const resolved = await resolveBinary(binaryName, freshWinPath);
    this.resolvedPathCache.set(binaryName, resolved);
    return resolved;
  }

  async listRoster(refresh = false) {
    if (refresh) this.resolvedPathCache.clear();
    const members = this.db.listMembers();
    const dbCounts = this.db.getActiveJobCounts();
    const memberStats = this.db.getMemberStats();
    const dimensionStats = this.db.getMemberDimensionStats();
    const freshWinPath = process.platform === 'win32' ? await getFreshWindowsPath() : undefined;
    const nowMs = Date.now();
    const defaultStats = {
      totalJobs: 0,
      wins: 0,
      fails: 0,
      verifyPass: 0,
      verifyTotal: 0,
      verifyRate: null,
      avgSec: null,
      xp: 0,
      level: 1,
      xpProgress: 0,
    };

    return Promise.all(
      members.map(async (member) => {
        const driver = getDriver(member.driver);
        const binary = resolveMemberBinaryName(member);
        const resolvedPath = await this.resolveMemberCommand(member, false, freshWinPath);
        const activeJobs = this.getLiveActiveCount(member.id, dbCounts);
        return {
          ...member,
          binary,
          resolvedPath,
          available: Boolean(resolvedPath),
          activeJobs,
          cooldownActive: isCooldownActive(member.cooldownUntil, nowMs),
          capabilities: driver.capabilities,
          stats: memberStats[member.id] ?? { ...defaultStats },
          dimensionStats: dimensionStats.filter((s) => s.memberId === member.id),
        };
      }),
    );
  }

  validateMemberInput(input, isUpdate = false) {
    if (!isUpdate) {
      if (!input.id || !MEMBER_ID_RE.test(input.id)) {
        throw new Error(
          `Invalid member id '${input.id}'. Must match ^[a-z0-9][a-z0-9_-]{1,39}$.`,
        );
      }
      if (!input.driver || !VALID_DRIVER_IDS.includes(input.driver)) {
        throw new Error(`Invalid driver '${input.driver}'. Valid: ${VALID_DRIVER_IDS.join(', ')}`);
      }
      if (input.driver === 'generic-cli' && (!input.binaryOverride || !String(input.binaryOverride).trim())) {
        throw new Error("Driver 'generic-cli' requires binaryOverride.");
      }
      if (input.driver === 'aip-cli') {
        if (!Array.isArray(input.customArgs) || !/^[a-z0-9][a-z0-9_-]*\/\S+$/.test(String(input.customArgs[0] ?? ''))) {
          throw new Error("Driver 'aip-cli' requires customArgs [\"<tool>/<profile>\"], for example [\"codex/work\"].");
        }
        if (input.defaultPermission === 'full') {
          throw new Error("Driver 'aip-cli' never runs with full access; use read_only or auto_edit.");
        }
        if (input.fallbackTo) {
          throw new Error("Driver 'aip-cli' members are bound to one account and cannot have fallbackTo.");
        }
      }
    } else if (input.driver !== undefined && !VALID_DRIVER_IDS.includes(input.driver)) {
      throw new Error(`Invalid driver '${input.driver}'. Valid: ${VALID_DRIVER_IDS.join(', ')}`);
    }

    if (input.defaultPermission !== undefined && !VALID_PERMISSIONS.has(input.defaultPermission)) {
      throw new Error(`Invalid defaultPermission '${input.defaultPermission}'.`);
    }

    if (input.maxConcurrency !== undefined) {
      const mc = Number(input.maxConcurrency);
      if (!Number.isInteger(mc) || mc < 1 || mc > 16) {
        throw new Error('maxConcurrency must be an integer between 1 and 16.');
      }
    }

    if (input.priority !== undefined) {
      const pr = Number(input.priority);
      if (!Number.isInteger(pr) || pr < 1 || pr > 1000) {
        throw new Error('priority must be an integer between 1 and 1000.');
      }
    }

    if (input.customArgs !== undefined && !Array.isArray(input.customArgs)) {
      throw new Error('customArgs must be an array of strings.');
    }
  }

  async addMember(input) {
    this.validateMemberInput(input, false);
    if (this.db.getMember(input.id)) {
      throw new Error(`Crew member '${input.id}' already exists.`);
    }
    const created = this.db.createMember({
      id: input.id,
      displayName: input.displayName?.trim() || input.id,
      driver: input.driver,
      binaryOverride: input.binaryOverride?.trim() || null,
      model: input.model?.trim() || null,
      roles: normalizeRoles(input.roles),
      systemPrompt: input.systemPrompt?.trim() || null,
      defaultPermission: input.defaultPermission || 'auto_edit',
      maxConcurrency: input.maxConcurrency ?? 1,
      priority: input.priority ?? 50,
      fallbackTo: input.fallbackTo?.trim() || null,
      customArgs: Array.isArray(input.customArgs) ? input.customArgs.map(String) : [],
      env: input.env && typeof input.env === 'object' ? input.env : {},
      enabled: input.enabled !== false,
    });
    const roster = await this.listRoster(false);
    this.emit('roster_updated', roster);
    return roster.find((m) => m.id === created.id) ?? created;
  }

  async updateMember(id, patch) {
    const existing = this.db.getMember(id);
    if (!existing) {
      throw new Error(`Crew member not found: ${id}`);
    }
    this.validateMemberInput(patch, true);
    const nextDriver = patch.driver ?? existing.driver;
    const nextBinary =
      'binaryOverride' in patch ? (patch.binaryOverride?.trim() || null) : existing.binaryOverride;
    if (nextDriver === 'generic-cli' && !nextBinary) {
      throw new Error("Driver 'generic-cli' requires binaryOverride.");
    }

    const dbPatch = {};
    if (patch.displayName !== undefined) dbPatch.displayName = patch.displayName.trim() || id;
    if (patch.driver !== undefined) dbPatch.driver = patch.driver;
    if ('binaryOverride' in patch) dbPatch.binaryOverride = nextBinary;
    if ('model' in patch) dbPatch.model = patch.model?.trim() || null;
    if (patch.roles !== undefined) dbPatch.roles = normalizeRoles(patch.roles);
    if ('systemPrompt' in patch) dbPatch.systemPrompt = patch.systemPrompt?.trim() || null;
    if (patch.defaultPermission !== undefined) dbPatch.defaultPermission = patch.defaultPermission;
    if (patch.maxConcurrency !== undefined) dbPatch.maxConcurrency = Number(patch.maxConcurrency);
    if (patch.priority !== undefined) dbPatch.priority = Number(patch.priority);
    if ('fallbackTo' in patch) dbPatch.fallbackTo = patch.fallbackTo?.trim() || null;
    if (patch.customArgs !== undefined) dbPatch.customArgs = patch.customArgs.map(String);
    if (patch.env !== undefined && typeof patch.env === 'object') dbPatch.env = patch.env;
    if (patch.enabled !== undefined) dbPatch.enabled = Boolean(patch.enabled);
    if (patch.clearCooldown) {
      dbPatch.cooldownUntil = null;
      dbPatch.lastError = null;
    }

    this.db.updateMember(id, dbPatch);
    const roster = await this.listRoster(Boolean(patch.driver || 'binaryOverride' in patch));
    this.emit('roster_updated', roster);
    this.scheduler.kick();
    return roster.find((m) => m.id === id);
  }

  async removeMember(id) {
    const existing = this.db.getMember(id);
    if (!existing) {
      throw new Error(`Crew member not found: ${id}`);
    }
    const activeCount = this.db.countActiveJobsByMember(id);
    if (activeCount > 0) {
      throw new Error(`Cannot remove '${id}' while it has ${activeCount} active job(s).`);
    }
    this.db.deleteMember(id);
    const roster = await this.listRoster(false);
    this.emit('roster_updated', roster);
    return { removed: id };
  }

  async probeHealth(memberId) {
    const roster = await this.listRoster(true);
    const targets = memberId ? roster.filter((m) => m.id === memberId) : roster;
    if (memberId && targets.length === 0) {
      throw new Error(`Crew member not found: ${memberId}`);
    }

    return Promise.all(
      targets.map(async (m) => {
        const version =
          m.driver === 'mock'
            ? 'builtin-mock'
            : m.available
              ? await probeBinaryVersion(m.resolvedPath)
              : null;
        return {
          id: m.id,
          displayName: m.displayName,
          driver: m.driver,
          binary: m.binary,
          resolvedPath: m.resolvedPath,
          available: m.available,
          version,
          enabled: m.enabled,
          cooldownActive: m.cooldownActive,
          cooldownUntil: m.cooldownUntil,
          lastError: m.lastError,
          activeJobs: m.activeJobs,
          maxConcurrency: m.maxConcurrency,
        };
      }),
    );
  }

  async selectCandidate({ memberId, role, allowFallback = true, excludeIds = new Set(), allowedFiles = [] }) {
    const roster = await this.listRoster(false);
    const byId = new Map(roster.map((m) => [m.id, m]));

    const isEligible = (m) => {
      if (!m) return { ok: false, reason: 'not found' };
      if (excludeIds.has(m.id)) return { ok: false, reason: 'already attempted' };
      if (!m.enabled) return { ok: false, reason: 'disabled' };
      if (!m.available) return { ok: false, reason: `binary '${m.binary}' missing` };
      if (m.cooldownActive) return { ok: false, reason: `cooldown until ${m.cooldownUntil}` };
      if (m.activeJobs >= m.maxConcurrency) {
        return { ok: false, reason: `busy (${m.activeJobs}/${m.maxConcurrency})` };
      }
      return { ok: true };
    };

    if (memberId) {
      const primary = byId.get(memberId);
      if (!primary) {
        throw new Error(`Crew member '${memberId}' does not exist.`);
      }
      const check = isEligible(primary);
      if (check.ok) {
        return { member: primary, reroutedFrom: null, rerouteReason: null };
      }
      if (!allowFallback || isExplicitAccount(primary)) {
        throw new Error(`Crew member '${memberId}' unavailable: ${check.reason}.`);
      }

      // Walk fallbackTo chain
      const seen = new Set([primary.id, ...excludeIds]);
      let cursor = primary;
      while (cursor.fallbackTo && !seen.has(cursor.fallbackTo)) {
        seen.add(cursor.fallbackTo);
        const next = byId.get(cursor.fallbackTo);
        if (!next) break;
        if (!isExplicitAccount(next) && isEligible(next).ok) {
          return {
            member: next,
            reroutedFrom: primary.id,
            rerouteReason: `${primary.id} unavailable (${check.reason})`,
          };
        }
        cursor = next;
      }

      throw new Error(
        `Crew member '${memberId}' unavailable (${check.reason}) and no healthy fallback candidate found.`,
      );
    }

    if (role) {
      const targetRole = String(role).trim().toLowerCase();
      const matching = roster.filter((m) =>
        !isExplicitAccount(m) && Array.isArray(m.roles) && m.roles.some((r) => String(r).toLowerCase() === targetRole),
      );
      if (matching.length === 0) {
        throw new Error(`No crew member has role '${targetRole}' (account-bound members such as aip profiles need an explicit memberId).`);
      }

      const skipped = [];
      const eligible = [];
      for (const m of matching) {
        const check = isEligible(m);
        if (check.ok) eligible.push(m);
        else skipped.push(`${m.id}: ${check.reason}`);
      }

      if (eligible.length > 0) {
        const ext = primaryAllowedExt(allowedFiles);
        eligible.sort((a, b) => compareRoleCandidates(a, b, targetRole, ext));
        return { member: eligible[0], reroutedFrom: null, rerouteReason: null };
      }

      throw new Error(`No healthy crew member available for role '${targetRole}' (${skipped.join('; ')}).`);
    }

    throw new Error('Either memberId or role is required to dispatch a job.');
  }

  async findNextFallbackMember(currentMember, requestedRole, excludeIds, allowedFiles = []) {
    const roster = await this.listRoster(false);
    const byId = new Map(roster.map((m) => [m.id, m]));

    if (isExplicitAccount(currentMember)) return null;
    const isReady = (m) =>
      m &&
      !isExplicitAccount(m) &&
      !excludeIds.has(m.id) &&
      m.enabled &&
      m.available &&
      !m.cooldownActive &&
      m.activeJobs < m.maxConcurrency;

    // 1. Walk explicit fallbackTo chain from currentMember
    const seen = new Set(excludeIds);
    let cursor = byId.get(currentMember.id) ?? currentMember;
    while (cursor?.fallbackTo && !seen.has(cursor.fallbackTo)) {
      seen.add(cursor.fallbackTo);
      const next = byId.get(cursor.fallbackTo);
      if (isReady(next)) return next;
      cursor = next;
    }

    // 2. Otherwise pick next healthy sibling sharing requestedRole
    if (requestedRole) {
      const targetRole = requestedRole.toLowerCase();
      const ext = primaryAllowedExt(allowedFiles);
      const siblings = roster
        .filter(
          (m) =>
            isReady(m) &&
            Array.isArray(m.roles) &&
            m.roles.some((r) => String(r).toLowerCase() === targetRole),
        )
        .sort((a, b) => compareRoleCandidates(a, b, targetRole, ext));
      if (siblings.length > 0) return siblings[0];
    }

    return null;
  }

  listJobs(filter) {
    return this.db.listJobs(filter);
  }

  getJob(jobId) {
    return this.db.getJob(jobId);
  }

  getEvents(jobId, afterId = 0, limit = 200) {
    return this.db.getEvents(jobId, afterId, limit);
  }

  emitAndStoreEvent(jobId, kind, text, data) {
    const stored = this.db.appendEvent({
      jobId,
      ts: new Date().toISOString(),
      kind,
      text,
      data,
    });
    this.emit('job_event', stored);
    return stored;
  }

  updateAndEmitJob(jobId, patch, expectedTeam) {
    const prev = this.db.getJob(jobId);
    const updated = this.db.updateJob(jobId, patch, expectedTeam);
    if (!updated) return null;
    this._handleJobTransition(prev, updated);
    this.emit('job_updated', updated);
    if (
      patch.status &&
      ['completed', 'failed', 'merged', 'kept', 'cancelled', 'discarded'].includes(patch.status)
    ) {
      void this.listRoster(false).then((roster) => this.emit('roster_updated', roster));
    }
    return updated;
  }

  _flushInboxUpdate(entry) {
    if (!entry) return null;
    try {
      syncInboxHintFile(this.db);
    } catch {
      // fail-open hint sync
    }
    this.emit('inbox_updated', entry);
    return entry;
  }

  _handleMergeQueueTransition(item) {
    if (!item || !['merged', 'conflict', 'failed'].includes(item.status)) return;
    const dedupeKey = `${item.id}:${item.status}`;
    if (this.emittedMergeTerminal.has(dedupeKey)) return;
    this.emittedMergeTerminal.add(dedupeKey);
    if (this.emittedMergeTerminal.size > 500) {
      const first = this.emittedMergeTerminal.values().next().value;
      this.emittedMergeTerminal.delete(first);
    }
    const job = this.db.getJob(item.jobId);
    const kind =
      item.status === 'merged'
        ? 'merge_completed'
        : item.status === 'conflict'
          ? 'merge_conflict'
          : 'merge_failed';
    const commitShort = item.mergedCommit ? item.mergedCommit.slice(0, 8) : '';
    const conflictText =
      Array.isArray(item.conflictFiles) && item.conflictFiles.length > 0
        ? `conflicts: ${item.conflictFiles.slice(0, 5).join(', ')}`
        : '';
    const summary =
      kind === 'merge_completed'
        ? `Merged into ${item.targetBranch}${commitShort ? ` (${commitShort})` : ''}${item.rebased ? ' after rebase' : ''}.`
        : conflictText || item.errorMessage || `Merge ${item.status}.`;
    try {
      const entry = this.db.appendInboxEntry({
        repoPath: job?.repoPath || item.repoPath,
        sessionKey: job?.dispatchOpts?.sessionKey ?? null,
        waveId: job?.waveId ?? null,
        jobId: item.jobId,
        mergeItemId: item.id,
        kind,
        title: job?.title || item.jobId,
        summary,
        data: {
          status: item.status,
          targetBranch: item.targetBranch,
          mergedCommit: item.mergedCommit ?? null,
          conflictFiles: item.conflictFiles ?? [],
        },
      });
      this._flushInboxUpdate(entry);
      if (job?.waveId && job.team?.kind !== 'root') {
        this._maybeEmitWaveSettled(job);
      }
    } catch {
      // fail-open inbox write
    }
  }

  _handleJobTransition(prev, updated) {
    if (!updated) return;
    if (updated.team?.kind === 'review' || updated.team?.kind === 'preflight') return;

    // 1. Decision requested (team awaiting_decision)
    if (updated.team?.stage === 'awaiting_decision' && prev?.team?.stage !== 'awaiting_decision') {
      const decision = updated.team.pendingDecision;
      const entry = this.db.appendInboxEntry({
        repoPath: updated.repoPath,
        sessionKey: updated.dispatchOpts?.sessionKey ?? null,
        waveId: updated.waveId ?? null,
        jobId: updated.id,
        kind: 'awaiting_decision',
        title: updated.title,
        summary: decision?.summary || updated.blockedReason || 'Decision required to continue team mission.',
        decisionId: decision?.id ?? null,
        data: {
          stage: updated.team.stage,
          decisionKind: decision?.kind ?? null,
        },
      });
      this._flushInboxUpdate(entry);
      return;
    }

    const isTeamRoot = updated.team?.kind === 'root';
    const justBecameTeamReady =
      isTeamRoot && updated.team.stage === 'ready' && updated.status === 'completed' && prev?.team?.stage !== 'ready';
    const justSettled = isBossSettledJob(updated) && !isBossSettledJob(prev);

    if (!justBecameTeamReady && !justSettled) return;
    // Do not emit intermediate inbox entry for finalized/merged transitions (handled by Refinery or operator).
    if (['merged', 'kept', 'discarded', 'cancelled'].includes(updated.status)) {
      if (updated.waveId && !isTeamRoot) {
        this._maybeEmitWaveSettled(updated);
      }
      return;
    }

    // 2. Auto-enqueue into Refinery when onComplete === 'enqueue_merge'
    const wantsAutoMerge =
      updated.dispatchOpts?.onComplete === 'enqueue_merge' &&
      updated.isolation === 'worktree' &&
      Boolean(updated.worktreePath) &&
      Boolean(updated.branchName) &&
      updated.status === 'completed' &&
      (isTeamRoot ? updated.team.stage === 'ready' : !updated.verifyCommand || updated.verifyExitCode === 0);

    if (wantsAutoMerge && !this.db.hasActiveMergeQueueItem(updated.id)) {
      const strategy = normalizeAutoMergeStrategy(updated.dispatchOpts?.mergeStrategy);
      const targetJobId = updated.id;
      queueMicrotask(() => {
        if (this.stopping) return;
        try {
          this.refinery.enqueue({ jobId: targetJobId, strategy });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          try {
            const failEntry = this.db.appendInboxEntry({
              repoPath: updated.repoPath,
              sessionKey: updated.dispatchOpts?.sessionKey ?? null,
              waveId: updated.waveId ?? null,
              jobId: targetJobId,
              kind: 'auto_merge_failed',
              title: updated.title,
              summary: `Auto-merge enqueue failed: ${msg}`,
            });
            this._flushInboxUpdate(failEntry);
          } catch {
            // ignore
          }
        }
      });
      return;
    }

    if ((updated.status === 'completed' || updated.status === 'failed') && updated.driver !== 'mock') {
      const equipped = this.equippedSkillsByJob.get(updated.id);
      if (equipped?.skillIds?.length) {
        this.equippedSkillsByJob.delete(updated.id);
        const passed = updated.status === 'completed' && (!updated.verifyCommand || updated.verifyExitCode === 0);
        void recordSkillsOutcome({
          skillIds: equipped.skillIds,
          skillVersions: equipped.skillVersions || null,
          jobId: updated.id,
          repoPath: updated.repoPath || '',
          role: updated.requestedRole || '',
          allowedFiles: updated.allowedFiles || [],
          passed,
          verifyExitCode: updated.verifyExitCode ?? null,
          tokensUsed: equipped.totalTokens ?? null,
          selectionMode: equipped.selectionMode || 'auto',
          errorKind: updated.errorKind || null,
        });
      }
    }

    // 3. Emit durable completion / failure inbox entry
    if (updated.status === 'completed') {
      const verifyTag = updated.verifyCommand
        ? updated.verifyExitCode === 0
          ? 'verify=pass'
          : `verify=${updated.verifyExitCode ?? 'pending'}`
        : 'verify=skip';
      const detail = updated.summary ? String(updated.summary).replace(/\s+/g, ' ').trim().slice(0, 160) : '';
      const entry = this.db.appendInboxEntry({
        repoPath: updated.repoPath,
        sessionKey: updated.dispatchOpts?.sessionKey ?? null,
        waveId: updated.waveId ?? null,
        jobId: updated.id,
        kind: 'job_completed',
        title: updated.title,
        summary: `${verifyTag}, files=${updated.changedFilesCount ?? 0}${detail ? ` — ${detail}` : ''}`,
        data: {
          status: updated.status,
          verifyExitCode: updated.verifyExitCode,
          changedFilesCount: updated.changedFilesCount ?? 0,
        },
      });
      this._flushInboxUpdate(entry);
    } else if (updated.status === 'failed') {
      const reason = [updated.errorKind, updated.errorMessage].filter(Boolean).join(': ') || 'Job failed.';
      const entry = this.db.appendInboxEntry({
        repoPath: updated.repoPath,
        sessionKey: updated.dispatchOpts?.sessionKey ?? null,
        waveId: updated.waveId ?? null,
        jobId: updated.id,
        kind: 'job_failed',
        title: updated.title,
        summary: reason.slice(0, 260),
        data: {
          status: updated.status,
          errorKind: updated.errorKind ?? null,
          verifyExitCode: updated.verifyExitCode ?? null,
        },
      });
      this._flushInboxUpdate(entry);
    }

    if (updated.waveId && !isTeamRoot) {
      this._maybeEmitWaveSettled(updated);
    }
  }

  _maybeEmitWaveSettled(triggerJob) {
    const waveId = triggerJob?.waveId;
    if (!waveId) return;
    const waveJobs = this.db
      .listJobsByWave(waveId)
      .filter((j) => j.team?.kind !== 'review' && j.team?.kind !== 'preflight');
    if (waveJobs.length < 2) return;
    const isPendingAutoMerge = (j) =>
      j.dispatchOpts?.onComplete === 'enqueue_merge' &&
      j.isolation === 'worktree' &&
      Boolean(j.worktreePath && j.branchName) &&
      j.status === 'completed' &&
      (j.team?.kind === 'root' ? j.team.stage === 'ready' : !j.verifyCommand || j.verifyExitCode === 0);
    const allSettled = waveJobs.every(
      (j) => isBossSettledJob(j) && !this.db.hasActiveMergeQueueItem(j.id) && !isPendingAutoMerge(j),
    );
    if (!allSettled) return;
    const fp = `${waveId}:${waveJobs.map((j) => `${j.id}:${j.status}:${j.finishedAt ?? ''}:${j.mergedCommit ?? ''}`).sort().join('|')}`;
    if (this.waveSettledFingerprints.has(fp)) return;
    this.waveSettledFingerprints.add(fp);
    if (this.waveSettledFingerprints.size > 200) {
      const first = this.waveSettledFingerprints.values().next().value;
      this.waveSettledFingerprints.delete(first);
    }
    const counts = {};
    for (const j of waveJobs) {
      counts[j.status] = (counts[j.status] ?? 0) + 1;
    }
    const summary = Object.entries(counts)
      .map(([k, v]) => `${v} ${k}`)
      .join(', ');
    const entry = this.db.appendInboxEntry({
      repoPath: triggerJob.repoPath,
      sessionKey: triggerJob.dispatchOpts?.sessionKey ?? null,
      waveId,
      jobId: null,
      kind: 'wave_settled',
      title: triggerJob.parentTitle || `Wave ${waveId}`,
      summary: `${waveJobs.length} slices settled (${summary}).`,
      data: { counts, total: waveJobs.length },
    });
    this._flushInboxUpdate(entry);
  }

  listInbox(filter = {}) {
    return this.db.listInbox(filter);
  }

  ackInbox(filter = {}) {
    const result = this.db.ackInbox(filter);
    if (result.acked > 0) {
      try {
        syncInboxHintFile(this.db);
      } catch {
        // ignore hint write error
      }
    }
    return result;
  }

  async applyMemberCooldown(memberId, cooldownSec, reason) {
    if (!cooldownSec || cooldownSec <= 0) return;
    const until = new Date(Date.now() + cooldownSec * 1000).toISOString();
    this.db.updateMember(memberId, {
      cooldownUntil: until,
      lastError: reason ? String(reason).slice(0, 300) : null,
    });
    this.emit('roster_updated', await this.listRoster(false));
  }

  resolveCandidateForQueued(job, roster, rosterById = new Map(roster.map((m) => [m.id, m]))) {
    const isResume = Boolean(job.dispatchOpts?.isResume);
    const excludeIds = new Set(job.dispatchOpts?.excludeIds ?? []);

    const classify = (m) => {
      if (!m) return { state: 'permanent', errorKind: 'binary_missing', reason: 'not found' };
      if (excludeIds.has(m.id)) return { state: 'permanent', errorKind: 'unavailable', reason: 'already attempted' };
      if (!m.enabled) return { state: 'permanent', errorKind: 'unavailable', reason: 'disabled' };
      if (!m.available) return { state: 'permanent', errorKind: 'binary_missing', reason: `binary '${m.binary}' missing` };
      if (m.cooldownActive) return { state: 'transient', reason: `cooldown until ${m.cooldownUntil}`, wakeAt: m.cooldownUntil };
      if (m.activeJobs >= m.maxConcurrency) return { state: 'transient', reason: `busy (${m.activeJobs}/${m.maxConcurrency})` };
      return { state: 'ok' };
    };

    if (isResume) {
      const target = rosterById.get(job.memberId);
      const check = classify(target);
      if (check.state === 'ok') return { permanent: false, member: target, reroutedFrom: null, rerouteReason: null };
      if (check.state === 'transient') return { permanent: false, member: null, reason: check.reason, wakeAt: check.wakeAt };
      return {
        permanent: true,
        errorKind: check.errorKind,
        reason: `Editor '${job.memberId}' unavailable: ${check.reason}.`,
      };
    }

    const memberId = job.dispatchOpts?.memberId || undefined;
    const role = job.dispatchOpts?.role || job.requestedRole || undefined;
    const allowFallback = job.allowFallback !== false;

    const earliestWake = (items) => {
      let best = null;
      let bestMs = Infinity;
      for (const item of items) {
        if (!item.wakeAt) continue;
        const ms = Date.parse(item.wakeAt);
        if (Number.isFinite(ms) && ms < bestMs) {
          bestMs = ms;
          best = item.wakeAt;
        }
      }
      return best;
    };

    if (memberId) {
      const primary = rosterById.get(memberId);
      if (!primary) return { permanent: true, errorKind: 'unavailable', reason: `Crew member '${memberId}' does not exist.` };
      const primaryCheck = classify(primary);
      if (primaryCheck.state === 'ok') {
        return { permanent: false, member: primary, reroutedFrom: null, rerouteReason: null };
      }

      const transients = primaryCheck.state === 'transient' ? [primaryCheck] : [];
      if (allowFallback && !isExplicitAccount(primary)) {
        const seen = new Set([primary.id, ...excludeIds]);
        let cursor = primary;
        while (cursor.fallbackTo && !seen.has(cursor.fallbackTo)) {
          seen.add(cursor.fallbackTo);
          const next = rosterById.get(cursor.fallbackTo);
          if (!next) break;
          if (isExplicitAccount(next)) {
            cursor = next;
            continue;
          }
          const nextCheck = classify(next);
          if (nextCheck.state === 'ok') {
            return {
              permanent: false,
              member: next,
              reroutedFrom: primary.id,
              rerouteReason: `${primary.id} unavailable (${primaryCheck.reason})`,
            };
          }
          if (nextCheck.state === 'transient') transients.push(nextCheck);
          cursor = next;
        }
      }

      if (transients.length > 0) {
        return {
          permanent: false,
          member: null,
          reason: transients[0].reason,
          wakeAt: earliestWake(transients),
        };
      }
      return {
        permanent: true,
        errorKind: primaryCheck.errorKind || 'unavailable',
        reason: `Crew member '${memberId}' unavailable (${primaryCheck.reason}) and no healthy fallback candidate found.`,
      };
    }

    if (role) {
      const targetRole = String(role).trim().toLowerCase();
      const ext = primaryAllowedExt(job.allowedFiles);
      // Account-bound members run only when dispatched by memberId.
      const matching = roster
        .filter((m) => !isExplicitAccount(m) && Array.isArray(m.roles) && m.roles.some((r) => String(r).toLowerCase() === targetRole))
        .sort((a, b) => compareRoleCandidates(a, b, targetRole, ext));
      if (matching.length === 0) {
        return {
          permanent: true,
          errorKind: 'unavailable',
          reason: `No crew member has role '${targetRole}' (account-bound members such as aip profiles need an explicit memberId).`,
        };
      }
      const transients = [];
      const skipped = [];
      for (const m of matching) {
        const check = classify(m);
        if (check.state === 'ok') return { permanent: false, member: m, reroutedFrom: null, rerouteReason: null };
        if (check.state === 'transient') transients.push(check);
        skipped.push(`${m.id}: ${check.reason}`);
      }
      if (transients.length > 0) {
        return {
          permanent: false,
          member: null,
          reason: transients[0].reason,
          wakeAt: earliestWake(transients),
        };
      }
      return {
        permanent: true,
        errorKind: 'unavailable',
        reason: `No healthy crew member available for role '${targetRole}' (${skipped.join('; ')}).`,
      };
    }

    return { permanent: true, errorKind: 'unavailable', reason: 'Either memberId or role is required to dispatch a job.' };
  }

  async dispatch(input, internal = {}) {
    const repoPath = path.resolve(input.repoPath);
    if (!fs.existsSync(repoPath) || !fs.statSync(repoPath).isDirectory()) {
      throw new Error(`Repository path does not exist or is not a directory: ${repoPath}`);
    }
    const repoCfg = loadRepoConfig(repoPath);
    const effectiveVerifyCommand =
      input.verifyCommand !== undefined
        ? input.verifyCommand
        : repoCfg.config?.verifyCommand ?? undefined;
    const team = internal.team ?? planTeam({ ...input, verifyCommand: effectiveVerifyCommand });
    if (input.allowedFiles != null && (!Array.isArray(input.allowedFiles) || input.allowedFiles.some((file) => typeof file !== 'string'))) {
      throw new Error('Invalid allowedFiles. Expected a list of repository paths.');
    }
    if (this.stopping) throw new Error('Cannot dispatch while the crew server is stopping.');

    const allowFallback = input.allowFallback !== false;
    const queueIfBusy = input.queueIfBusy !== false;
    const memberIdInput = input.memberId || input.agent || undefined;
    const role = input.role ?? (team?.kind === 'root' && !memberIdInput ? 'bugfix' : undefined);
    const excludeIds = Array.from(internal.excludeIds ?? new Set(team?.reviewerId ? [team.reviewerId] : []));
    const queuePriority = Number.isInteger(internal.queuePriority)
      ? internal.queuePriority
      : Number.isInteger(input.queuePriority)
        ? input.queuePriority
        : team?.kind === 'review'
          ? 10
          : 50;
    const timeoutSec = Math.min(Math.max(Number(input.timeoutSec) || DEFAULT_JOB_TIMEOUT_SEC, 10), 3600);
    const idleTimeoutSec =
      input.idleTimeoutSec === undefined || input.idleTimeoutSec === null
        ? 180
        : Math.min(Math.max(Number(input.idleTimeoutSec) || 0, 0), 3600);
    const idleTimeoutMs =
      typeof input.idleTimeoutMs === 'number' && Number.isFinite(input.idleTimeoutMs) && input.idleTimeoutMs > 0
        ? input.idleTimeoutMs
        : null;
    const failoverOnIdle = Boolean(input.failoverOnIdle);
    const allowOverlap = Boolean(input.allowOverlap);
    const enrichBrief = Boolean(input.enrichBrief ?? repoCfg.config?.enrichBrief ?? false);
    const rawSkills = input.skills ?? repoCfg.config?.skills ?? 'auto';
    const skills =
      rawSkills === false || rawSkills === 'off'
        ? false
        : Array.isArray(rawSkills)
          ? rawSkills.map((s) => String(s || '').trim()).filter(Boolean)
          : 'auto';
    const onComplete = normalizeOnComplete(input.onComplete);
    const mergeStrategy = normalizeAutoMergeStrategy(input.mergeStrategy);
    const sessionKey =
      typeof input.sessionKey === 'string' && input.sessionKey.trim()
        ? input.sessionKey.trim().slice(0, 120)
        : null;

    const roster = await this.listRoster(false);
    const rosterById = new Map(roster.map((m) => [m.id, m]));
    const dispatchOpts = {
      memberId: memberIdInput ?? null,
      role: role ? String(role).trim().toLowerCase() : null,
      timeoutSec,
      idleTimeoutSec,
      idleTimeoutMs,
      failoverOnIdle,
      allowOverlap,
      enrichBrief,
      skills,
      onComplete,
      mergeStrategy,
      sessionKey,
      modelOverride: input.model?.trim() || null,
      baseBranch: input.baseBranch ?? null,
      excludeIds,
    };

    const probeJob = {
      memberId: memberIdInput ?? null,
      requestedRole: dispatchOpts.role,
      allowFallback,
      dispatchOpts,
    };
    const preflight = this.resolveCandidateForQueued(probeJob, roster, rosterById);
    if (preflight.permanent) {
      throw new Error(preflight.reason);
    }

    const gitAvailable = await isGitRepo(repoPath);
    const requestedIsolation = team?.kind === 'root' ? 'worktree' : input.isolation ?? (gitAvailable ? 'worktree' : 'direct');
    if (requestedIsolation === 'worktree' && !gitAvailable) {
      throw new Error(`Worktree isolation requested, but '${repoPath}' is not a git repository with a HEAD commit.`);
    }

    if (!queueIfBusy) {
      if (!preflight.member) {
        const label = memberIdInput || `role '${dispatchOpts.role}'`;
        throw new Error(`Crew member '${label}' unavailable: ${preflight.reason}.`);
      }
      const permissionModeCheck = input.permissionMode ?? (team?.kind === 'root' ? 'auto_edit' : preflight.member.defaultPermission ?? 'auto_edit');
      const conflictId = findPathLeaseConflict(
        { id: '__probe__', repoPath, permissionMode: permissionModeCheck, allowedFiles: input.allowedFiles ?? [], dispatchOpts },
        this.db.listActiveExecutionJobs(),
      );
      if (conflictId) {
        throw new Error(`Dispatch blocked by path_lease_conflict: ${conflictId}.`);
      }
    }

    const initialMember =
      preflight.member ??
      (memberIdInput ? rosterById.get(memberIdInput) : roster.find((m) => m.roles?.includes(dispatchOpts.role))) ??
      roster[0];

    const jobId = internal.id ?? makeJobId();
    const now = new Date().toISOString();
    const title =
      input.title?.trim() ||
      input.prompt.trim().split(/\r?\n/)[0].slice(0, 72) ||
      `${initialMember.displayName} task`;
    const permissionMode = input.permissionMode ?? (team?.kind === 'root' ? 'auto_edit' : initialMember.defaultPermission ?? 'auto_edit');

    const job = this.db.createJob({
      id: jobId,
      title,
      memberId: initialMember.id,
      driver: initialMember.driver,
      requestedRole: dispatchOpts.role,
      allowFallback,
      attempts: [],
      errorKind: null,
      repoPath,
      workingDir: repoPath,
      worktreePath: null,
      branchName: null,
      baseBranch: input.baseBranch ?? null,
      baseCommit: null,
      isolation: requestedIsolation,
      permissionMode,
      model: input.model?.trim() || initialMember.model || null,
      prompt: input.prompt,
      allowedFilesJson: input.allowedFiles ? JSON.stringify(input.allowedFiles) : null,
      waveId: team?.kind === 'root' ? jobId : input.waveId?.trim() || null,
      parentTitle: team?.kind === 'root' ? title : input.parentTitle?.trim() || null,
      team,
      verifyCommand: effectiveVerifyCommand?.trim() || null,
      status: 'queued',
      sessionId: null,
      summary: null,
      errorMessage: null,
      exitCode: null,
      verifyExitCode: null,
      verifyOutput: null,
      verifiedTree: null,
      finalizeStrategy: null,
      mergedCommit: null,
      usage: null,
      queuePriority,
      queueSeq: this.db.nextQueueSeq(),
      notBefore: input.notBefore ?? null,
      ownerPid: null,
      lastActivityAt: now,
      blockedReason: preflight.member ? null : preflight.reason,
      dispatchOpts,
      changedFilesCount: 0,
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      updatedAt: now,
    });

    this.emit('job_updated', job);
    this.emitAndStoreEvent(jobId, 'status', `Queued ${initialMember.displayName} [${initialMember.driver}] (${requestedIsolation})`, {
      memberId: initialMember.id,
      role: job.requestedRole,
      queuePriority,
      queueSeq: job.queueSeq,
    });

    if (team?.kind === 'root' && team.stage === 'preflight') {
      void startPreflight(this, job);
      return job;
    }
    if (!queueIfBusy) {
      return this.scheduler.claimImmediatelyOrThrow(jobId);
    }
    this.scheduler.kick();
    return job;
  }

  async dispatchWave(input = {}) {
    if (this.stopping) {
      throw new Error('Cannot dispatch while the crew server is stopping.');
    }
    if (!input.repoPath || typeof input.repoPath !== 'string') {
      throw new Error('repoPath is required.');
    }
    const repoPath = path.resolve(input.repoPath);
    if (!fs.existsSync(repoPath) || !fs.statSync(repoPath).isDirectory()) {
      throw new Error(`Repository path does not exist or is not a directory: ${repoPath}`);
    }
    if (!Array.isArray(input.slices) || input.slices.length === 0) {
      throw new Error('slices must be a non-empty array.');
    }
    if (input.slices.length > 20) {
      throw new Error('slices cannot exceed 20 items per wave.');
    }

    const roster = await this.listRoster(false);
    const rosterById = new Map(roster.map((m) => [m.id, m]));
    const gitAvailable = await isGitRepo(repoPath);

    const prepared = input.slices.map((slice, idx) => {
      if (!slice || typeof slice !== 'object') {
        throw new Error(`Invalid slice at index ${idx}: expected an object.`);
      }
      if (typeof slice.prompt !== 'string' || !slice.prompt.trim()) {
        throw new Error(`Invalid slice at index ${idx}: prompt is required.`);
      }
      if (slice.allowedFiles != null && (!Array.isArray(slice.allowedFiles) || slice.allowedFiles.some((f) => typeof f !== 'string'))) {
        throw new Error(`Invalid allowedFiles at slice ${idx}. Expected a list of repository paths.`);
      }
      const memberIdInput = slice.memberId || slice.agent || input.memberId || input.agent || undefined;
      const effectiveTeam = slice.team ?? input.team;
      const role = slice.role ?? input.role ?? (effectiveTeam && !memberIdInput ? 'bugfix' : undefined);
      if (!memberIdInput && !role && !effectiveTeam) {
        throw new Error(`Slice ${idx}: either memberId, role, or team is required.`);
      }
      const requestedIsolation = effectiveTeam
        ? 'worktree'
        : slice.isolation ?? input.isolation ?? (gitAvailable ? 'worktree' : 'direct');
      if (requestedIsolation === 'worktree' && !gitAvailable) {
        throw new Error(`Worktree isolation requested for slice ${idx}, but '${repoPath}' is not a git repository with a HEAD commit.`);
      }
      const member = memberIdInput
        ? rosterById.get(memberIdInput)
        : role
          ? roster.find((m) => Array.isArray(m.roles) && m.roles.some((r) => String(r).toLowerCase() === String(role).trim().toLowerCase()))
          : undefined;
      const permissionMode =
        slice.permissionMode ?? input.permissionMode ?? (effectiveTeam ? 'auto_edit' : member?.defaultPermission ?? 'auto_edit');
      const title =
        slice.title?.trim() ||
        slice.prompt.trim().split(/\r?\n/)[0].slice(0, 72) ||
        `Slice ${idx + 1}`;
      return {
        idx,
        slice,
        memberIdInput,
        role,
        effectiveTeam,
        requestedIsolation,
        permissionMode,
        allowedFiles: slice.allowedFiles ?? [],
        allowOverlap: Boolean(slice.allowOverlap),
        title,
      };
    });

    if (!input.allowOverlap) {
      const conflicts = [];
      for (let i = 0; i < prepared.length; i++) {
        const a = prepared[i];
        if (a.permissionMode === 'read_only' || a.allowOverlap) continue;
        for (let j = i + 1; j < prepared.length; j++) {
          const b = prepared[j];
          if (b.permissionMode === 'read_only' || b.allowOverlap) continue;
          if (pathsOverlap(a.allowedFiles, b.allowedFiles)) {
            conflicts.push({
              sliceA: a.idx,
              sliceB: b.idx,
              titleA: a.title,
              titleB: b.title,
              allowedFilesA: a.allowedFiles,
              allowedFilesB: b.allowedFiles,
            });
          }
        }
      }
      if (conflicts.length > 0) {
        const summary = conflicts
          .map((c) => `slice ${c.sliceA} (${c.titleA}) vs slice ${c.sliceB} (${c.titleB})`)
          .join('; ');
        const err = new Error(
          `Wave dispatch rejected due to overlapping allowedFiles: ${summary}. Assign disjoint allowedFiles or pass allowOverlap: true.`,
        );
        err.code = 'WAVE_OVERLAP';
        err.conflicts = conflicts;
        throw err;
      }
    }

    const waveId = input.waveId?.trim() || makeWaveId();
    const parentTitle = input.parentTitle?.trim() || `Wave (${prepared.length} slices)`;
    const jobs = [];
    for (const item of prepared) {
      const { slice } = item;
      const payload = {
        repoPath,
        waveId,
        parentTitle,
        memberId: item.memberIdInput,
        role: item.role,
        title: slice.title,
        prompt: slice.prompt,
        baseBranch: slice.baseBranch ?? input.baseBranch,
        model: slice.model ?? input.model,
        permissionMode: item.permissionMode,
        isolation: item.requestedIsolation,
        allowedFiles: slice.allowedFiles,
        verifyCommand: slice.verifyCommand !== undefined ? slice.verifyCommand : input.verifyCommand,
        team: item.effectiveTeam,
        allowFallback: slice.allowFallback !== undefined ? slice.allowFallback : input.allowFallback,
        queueIfBusy: slice.queueIfBusy !== undefined ? slice.queueIfBusy : input.queueIfBusy,
        queuePriority: slice.queuePriority,
        allowOverlap: input.allowOverlap !== undefined ? Boolean(input.allowOverlap) || item.allowOverlap : item.allowOverlap,
        enrichBrief: slice.enrichBrief !== undefined ? slice.enrichBrief : input.enrichBrief,
        skills: slice.skills !== undefined ? slice.skills : input.skills,
        onComplete: slice.onComplete !== undefined ? slice.onComplete : input.onComplete,
        mergeStrategy: slice.mergeStrategy !== undefined ? slice.mergeStrategy : input.mergeStrategy,
        sessionKey: slice.sessionKey !== undefined ? slice.sessionKey : input.sessionKey,
        timeoutSec: slice.timeoutSec ?? input.timeoutSec,
        idleTimeoutSec: slice.idleTimeoutSec ?? input.idleTimeoutSec,
        idleTimeoutMs: slice.idleTimeoutMs ?? input.idleTimeoutMs,
        failoverOnIdle: slice.failoverOnIdle !== undefined ? slice.failoverOnIdle : input.failoverOnIdle,
      };
      jobs.push(await this.dispatch(payload));
    }

    return {
      waveId,
      parentTitle,
      count: jobs.length,
      jobs,
    };
  }

  startClaimedJob(claimedJob, selection) {
    const task = this._runClaimedJob(claimedJob, selection).finally(() => {
      this.activeStarts.delete(task);
    });
    this.activeStarts.add(task);
    return task;
  }

  async _runClaimedJob(claimedJob, selection) {
    const jobId = claimedJob.id;
    const opts = claimedJob.dispatchOpts ?? {};
    const slot = this.allocateWorktreeSlot(jobId);

    try {
      let workingDir = claimedJob.workingDir;
      let worktreePath = claimedJob.worktreePath;
      let branchName = claimedJob.branchName;
      let baseBranch = claimedJob.baseBranch;
      let baseCommit = claimedJob.baseCommit;

      if (claimedJob.isolation === 'worktree' && !worktreePath) {
        try {
          const wt = await createWorktree(claimedJob.repoPath, this.db.dataDir, jobId, opts.baseBranch ?? baseBranch ?? undefined);
          if (this.stopping) return;
          workingDir = wt.worktreePath;
          worktreePath = wt.worktreePath;
          branchName = wt.branchName;
          baseBranch = wt.baseBranch;
          baseCommit = wt.baseCommit;
          this.updateAndEmitJob(jobId, { workingDir, worktreePath, branchName, baseBranch, baseCommit });
        } catch (err) {
          if (this.stopping) return;
          const msg = err instanceof Error ? err.message : String(err);
          this.updateAndEmitJob(jobId, {
            status: 'failed',
            errorKind: 'worktree_error',
            errorMessage: msg,
            ownerPid: null,
            finishedAt: new Date().toISOString(),
          });
          this.emitAndStoreEvent(jobId, 'error', `Worktree creation failed: ${msg}`);
          return;
        }

        // Hydrate worktree and optionally run explicitly trusted setupCommand
        let repoCfg = null;
        try {
          repoCfg = loadRepoConfig(claimedJob.repoPath);
          if (repoCfg.config) {
            const hydrated = await hydrateWorktree(claimedJob.repoPath, worktreePath, repoCfg.config, {
              dataDir: this.db.dataDir,
            });
            if (hydrated.hydratedPaths.length > 0) {
              this.emitAndStoreEvent(
                jobId,
                'status',
                `Hydrated worktree: ${hydrated.hydratedPaths.join(', ')}`,
                hydrated,
              );
            }
          }
        } catch (err) {
          if (this.stopping) return;
          const msg = err instanceof Error ? err.message : String(err);
          this.updateAndEmitJob(jobId, {
            status: 'failed',
            errorKind: 'hydration_error',
            errorMessage: msg,
            ownerPid: null,
            finishedAt: new Date().toISOString(),
          });
          this.emitAndStoreEvent(jobId, 'error', msg);
          return;
        }

        const setupCmd = repoCfg?.config?.setupCommand;
        if (setupCmd && !this.stopping) {
          if (isCommandTrusted(this.db.dataDir, claimedJob.repoPath, 'setupCommand', setupCmd)) {
            this.emitAndStoreEvent(jobId, 'status', `Running trusted setupCommand: ${setupCmd}`);
            const setupEnv = this.buildRuntimeEnv(claimedJob, { id: claimedJob.memberId }, slot);
            const setupRes = await runShellCommand(setupCmd, worktreePath, 120_000, undefined, setupEnv);
            if (this.stopping) return;
            if (setupRes.timedOut || setupRes.exitCode !== 0) {
              const msg = `setupCommand failed with exit code ${setupRes.exitCode}${setupRes.timedOut ? ' (timed out)' : ''}.`;
              this.updateAndEmitJob(jobId, {
                status: 'failed',
                errorKind: 'setup_failed',
                errorMessage: msg,
                verifyOutput: setupRes.output.slice(0, 8000),
                ownerPid: null,
                finishedAt: new Date().toISOString(),
              });
              this.emitAndStoreEvent(jobId, 'error', msg, { output: setupRes.output.slice(0, 2000) });
              return;
            }
          } else {
            this.emitAndStoreEvent(
              jobId,
              'status',
              'Skipped untrusted setupCommand from .zcrew.json (explicit trust required via /api/trust).',
            );
          }
        }
      } else if (!baseCommit && (await isGitRepo(claimedJob.repoPath))) {
        if (this.stopping) return;
        const info = await assertGitRepo(claimedJob.repoPath);
        if (this.stopping) return;
        baseBranch = info.currentBranch;
        baseCommit = info.headCommit;
        this.updateAndEmitJob(jobId, { baseBranch, baseCommit });
      }
      if (this.stopping) return;

      if (selection?.reroutedFrom) {
        this.emitAndStoreEvent(
          jobId,
          'fallback',
          `Pre-flight reroute: ${selection.rerouteReason} -> ${claimedJob.memberId} (${claimedJob.driver})`,
        );
      }

      const isResume = Boolean(opts.isResume);
      const rawPrompt = isResume ? String(opts.feedback ?? '') : claimedJob.prompt;
      const timeoutSec = Math.min(Math.max(Number(opts.timeoutSec) || DEFAULT_JOB_TIMEOUT_SEC, 10), 3600);
      const modelOverride = isResume ? null : opts.modelOverride ?? null;
      await this.launchTurn(jobId, rawPrompt, isResume, timeoutSec, modelOverride, {
        idleTimeoutSec: opts.idleTimeoutSec ?? 180,
        idleTimeoutMs: opts.idleTimeoutMs ?? null,
        failoverOnIdle: Boolean(opts.failoverOnIdle),
        slot,
      });
    } finally {
      this.releaseWorktreeSlot(jobId);
      if (!this.stopping) {
        const latest = this.db.getJob(jobId);
        if (latest && latest.ownerPid !== null && !['running', 'verifying'].includes(latest.status)) {
          this.updateAndEmitJob(jobId, { ownerPid: null });
        }
        this.scheduler.kick();
      }
    }
  }

  async resume(jobId, input, teamHandoff, handoffOpts = {}) {
    const job = this.db.getJob(jobId);
    if (!job) throw new Error(`Job not found: ${jobId}`);
    const isTeamVerifyingHandoff = Boolean(teamHandoff && job.status === 'verifying' && teamHandoff.stage === 'verifying');
    const isTeamDecisionHandoff = Boolean(teamHandoff && job.status === 'queued' && teamHandoff.stage === 'awaiting_decision');
    if (
      (job.status === 'queued' && !isTeamDecisionHandoff) ||
      job.status === 'running' ||
      (job.status === 'verifying' && !isTeamVerifyingHandoff)
    ) {
      throw new Error(`Cannot resume job ${jobId} while status is '${job.status}'.`);
    }
    if (job.status === 'merged' || job.status === 'kept' || job.status === 'discarded') {
      throw new Error(`Cannot resume finalized job ${jobId} (status '${job.status}').`);
    }
    if (this.db.hasActiveMergeQueueItem(jobId)) {
      throw new Error(`Cannot resume job ${jobId} while it has an active merge queue item.`);
    }
    if (job.team?.kind === 'review' || job.team?.kind === 'preflight' || (isTeamActive(job.team) && !teamHandoff)) {
      throw new Error('Cannot resume this step while the team controls its handoff.');
    }
    if (!fs.existsSync(job.workingDir)) {
      throw new Error(`Working directory no longer exists: ${job.workingDir}`);
    }

    const timeoutSec = Math.min(Math.max(Number(input.timeoutSec) || DEFAULT_JOB_TIMEOUT_SEC, 10), 3600);
    const prevOpts = job.dispatchOpts ?? {};
    const patch = {
      ...(handoffOpts.extraPatch ?? {}),
      status: 'queued',
      errorMessage: null,
      errorKind: null,
      exitCode: null,
      verifiedTree: null,
      blockedReason: null,
      notBefore: null,
      ownerPid: null,
      queuePriority: teamHandoff ? 10 : 30,
      queueSeq: this.db.nextQueueSeq(),
      dispatchOpts: {
        ...prevOpts,
        isResume: true,
        feedback: input.feedback,
        timeoutSec,
        idleTimeoutSec: input.idleTimeoutSec ?? prevOpts.idleTimeoutSec ?? 180,
        idleTimeoutMs: input.idleTimeoutMs ?? prevOpts.idleTimeoutMs ?? null,
        failoverOnIdle: input.failoverOnIdle ?? prevOpts.failoverOnIdle ?? false,
      },
      finishedAt: null,
    };
    if (input.verifyCommand !== undefined) {
      patch.verifyCommand = input.verifyCommand.trim() || null;
    }
    if (job.team?.kind === 'root') {
      if (!(patch.verifyCommand ?? job.verifyCommand) || patch.verifyCommand === null) {
        throw new Error('A verification command is required for a team mission.');
      }
      patch.team = handoffOpts.nextTeam ?? {
        ...job.team,
        stage: 'editing',
        round: job.team.round + 1,
        repairs: teamHandoff ? (job.team.repairs ?? 0) + 1 : 0,
        verifyRepairs: teamHandoff ? (job.team.verifyRepairs ?? 0) : 0,
        reviewRepairs: teamHandoff ? (job.team.reviewRepairs ?? 0) : 0,
        preReviewGates: null,
        pendingDecision: null,
        ownerPid: process.pid,
      };
      patch.verifyExitCode = null;
      patch.verifyOutput = null;
    }

    const expectedTeam = teamHandoff ?? job.team ?? undefined;
    const updated = this.updateAndEmitJob(jobId, patch, expectedTeam);
    if (!updated) {
      if (JSON.stringify(this.db.getJob(jobId)?.team) !== JSON.stringify(expectedTeam)) {
        throw new Error('Cannot resume because the team stage has already changed.');
      }
      throw new Error(`Cannot resume job ${jobId}.`);
    }
    this.emitAndStoreEvent(jobId, 'status', teamHandoff ? 'Review findings handed back to the editor.' : 'Resuming job with follow-up feedback');
    if (!teamHandoff) {
      this.ackInbox({ jobId });
    }
    this.scheduler.kick();

    return updated;
  }

  async launchTurn(jobId, prompt, resumed, timeoutSec, model, runtimeOpts = {}) {
    try {
      await this.runTurnWithFallback(jobId, prompt, resumed, timeoutSec, model, runtimeOpts);
    } catch (error) {
      if (this.stopping) return;
      this.updateAndEmitJob(jobId, {
        status: 'failed',
        errorKind: 'runtime',
        errorMessage: error.message,
        ownerPid: null,
        finishedAt: new Date().toISOString(),
      });
    }
    await advanceTeam(this, jobId);
  }

  async executeSingleAttempt(jobId, member, rawPrompt, isResume, timeoutSec, modelOverride, failoverNote, runtimeOpts = {}) {
    const job = this.db.getJob(jobId);
    if (!job) return { cancelled: true };

    const driver = getDriver(member.driver);
    const resolvedCmd = await this.resolveMemberCommand(member, false);
    if (!resolvedCmd) {
      return {
        exitCode: 127,
        timedOut: false,
        stalled: false,
        cancelled: false,
        stderrTail: `Binary '${resolveMemberBinaryName(member)}' is not available on PATH.`,
        stdoutTail: '',
        errorMessage: `Binary '${resolveMemberBinaryName(member)}' is not available on PATH.`,
        summary: null,
        usage: null,
        durationMs: 0,
      };
    }

    const turn = (this.turnCounters.get(jobId) ?? 0) + 1;
    this.turnCounters.set(jobId, turn);

    const allowedFiles = job.allowedFilesJson ? JSON.parse(job.allowedFilesJson) : undefined;
    let repoCfg = { config: null, workflowMarkdown: null };
    try {
      repoCfg = loadRepoConfig(job.repoPath);
    } catch {
      // Ignore malformed config during attempt build; dispatch/hydration already surfaced it.
    }
    const waveNotes = job.waveId ? this.db.listWaveNotes(job.waveId, 5) : [];
    const enrichedBrief =
      job.dispatchOpts?.enrichBrief && !isResume
        ? await buildEnrichedContext({ repoPath: job.repoPath, prompt: rawPrompt, allowedFiles })
        : null;
    const skillOpt = job.dispatchOpts?.skills ?? 'auto';
    const isMockDriver = member.driver === 'mock' || driver?.id === 'mock';
    const shouldSelectSkills = skillOpt !== false && !isResume && (!isMockDriver || Array.isArray(skillOpt));
    const skillResult = shouldSelectSkills
      ? await selectSkillsForTask({
          repoPath: job.repoPath,
          prompt: rawPrompt,
          title: job.title || '',
          role: job.requestedRole || member.roles?.[0] || '',
          allowedFiles,
          skills: skillOpt,
        })
      : null;
    if (skillResult?.selected?.length) {
      const skillIds = skillResult.selected.map((s) => s.id);
      const skillVersions = Object.fromEntries(skillResult.selected.map((s) => [s.id, s.version || null]));
      const selectionMode = Array.isArray(skillOpt) ? 'explicit' : 'auto';
      this.equippedSkillsByJob.set(jobId, {
        skillIds,
        skillVersions,
        selectionMode,
        totalTokens: skillResult.totalTokens,
      });
      this.emitAndStoreEvent(
        jobId,
        'status',
        `Skills equipped: ${skillIds.join(', ')} (~${skillResult.totalTokens} tok, ${skillResult.latencyMs}ms)`,
        { skills: skillIds, totalTokens: skillResult.totalTokens, composition: skillResult.compositionSummary },
      );
    }
    const useNativeResume = Boolean(isResume && driver.capabilities.resume && job.sessionId && !failoverNote);
    const team = job.team?.kind === 'root' ? job.team : null;
    const wrappedPrompt = buildTaskBrief({
      prompt: rawPrompt,
      workingDir: job.workingDir,
      allowedFiles,
      isResume,
      priorSummary: useNativeResume ? null : job.summary,
      systemPrompt: member.systemPrompt,
      failoverNote,
      workflowMarkdown: repoCfg.workflowMarkdown,
      promptAppend: repoCfg.config?.promptAppend,
      waveNotes,
      teamSuggestions: team?.directive ? team.acceptedSuggestions ?? team.suggestions : team?.suggestions,
      teamDirective: team?.directive,
      enrichedBrief,
      skillBrief: skillResult?.briefMarkdown || null,
    });

    const promptFilePath = writePromptFile(this.db.dataDir, jobId, turn, wrappedPrompt);
    const effectiveModel = modelOverride || member.model || job.model || undefined;

    let invocation;
    try {
      invocation = driver.buildInvocation(
        {
          prompt: wrappedPrompt,
          promptFilePath,
          cwd: job.workingDir,
          permissionMode: job.permissionMode,
          model: effectiveModel,
          sessionId: useNativeResume ? job.sessionId : undefined,
        },
        resolvedCmd,
        member,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        exitCode: 1,
        timedOut: false,
        stalled: false,
        cancelled: false,
        stderrTail: msg,
        stdoutTail: '',
        errorMessage: msg,
        summary: null,
        usage: null,
        durationMs: 0,
      };
    }

    const nowIso = new Date().toISOString();
    this.updateAndEmitJob(jobId, {
      memberId: member.id,
      driver: member.driver,
      model: effectiveModel ?? null,
      status: 'running',
      startedAt: job.startedAt ?? nowIso,
      lastActivityAt: nowIso,
      ownerPid: process.pid,
      errorMessage: null,
      errorKind: null,
      ...(failoverNote ? { sessionId: null } : {}),
    });
    this.emitAndStoreEvent(jobId, 'status', `Running turn ${turn} on ${member.id} (${member.driver})`);

    const slot = runtimeOpts.slot ?? this.allocateWorktreeSlot(jobId);
    const runtimeEnv = this.buildRuntimeEnv(job, member, slot);
    const startMs = Date.now();
    const child = spawnCli(invocation.command, invocation.args, {
      cwd: job.workingDir,
      env: { ...member.env, ...runtimeEnv, ...invocation.env },
      stdinText: invocation.stdinText,
    });

    const execState = { child, cancelled: false, timedOut: false, stalled: false, timer: null, idleTimer: null };
    this.active.set(jobId, execState);

    execState.timer = setTimeout(() => {
      execState.timedOut = true;
      this.emitAndStoreEvent(jobId, 'error', `Timed out after ${timeoutSec}s; terminating worker process.`);
      void killProcessTree(child);
    }, timeoutSec * 1000);

    let lastOutputMs = Date.now();
    let lastDbActivityMs = Date.now();
    const idleTimeoutMs =
      typeof runtimeOpts.idleTimeoutMs === 'number' && runtimeOpts.idleTimeoutMs > 0
        ? runtimeOpts.idleTimeoutMs
        : Number(runtimeOpts.idleTimeoutSec) > 0
          ? Number(runtimeOpts.idleTimeoutSec) * 1000
          : 0;
    if (idleTimeoutMs > 0) {
      const pollMs = Math.min(1000, Math.max(50, Math.floor(idleTimeoutMs / 4)));
      execState.idleTimer = setInterval(() => {
        if (execState.cancelled || execState.timedOut || execState.stalled) return;
        const idleMs = Date.now() - lastOutputMs;
        if (idleMs >= idleTimeoutMs) {
          execState.stalled = true;
          clearInterval(execState.idleTimer);
          execState.idleTimer = null;
          this.emitAndStoreEvent(
            jobId,
            'error',
            `Worker stalled (no output for ${Math.round(idleMs / 1000)}s); terminating worker process.`,
            { event: 'worker_stalled', idleMs },
          );
          void killProcessTree(child);
        }
      }, pollMs);
      execState.idleTimer.unref?.();
    }

    let latestSessionId = failoverNote ? null : job.sessionId;
    let lastMessageText = '';
    let finalResultText = '';
    let spawnErrorMsg = '';
    let workerError = null;
    let attemptUsage = null;
    const stderrLines = [];
    const stdoutLines = [];

    const pushTail = (arr, line) => {
      arr.push(line);
      if (arr.length > 40) arr.shift();
    };

    const handleLine = (line, isStderr) => {
      const now = Date.now();
      lastOutputMs = now;
      if (now - lastDbActivityMs >= 5000) {
        lastDbActivityMs = now;
        try {
          this.db.updateJob(jobId, { lastActivityAt: new Date(now).toISOString() });
        } catch {
          // Ignore activity timestamp update failure during shutdown
        }
      }
      appendRawLog(this.db.dataDir, jobId, `${isStderr ? '[stderr] ' : ''}${line}\n`);
      if (isStderr) {
        const trimmed = line.trim();
        if (trimmed) {
          pushTail(stderrLines, trimmed);
          this.emitAndStoreEvent(jobId, 'stderr', trimmed);
        }
        return;
      }

      const trimmed = line.trim();
      if (trimmed) pushTail(stdoutLines, trimmed);

      const parsed = driver.parseOutputLine(line);
      if (parsed.sessionId && parsed.sessionId !== latestSessionId) {
        latestSessionId = parsed.sessionId;
        this.updateAndEmitJob(jobId, { sessionId: latestSessionId });
      }
      if (parsed.usage) {
        attemptUsage = mergeUsage(attemptUsage, normalizeUsage(parsed.usage));
      }
      if (parsed.finalText) {
        finalResultText = parsed.finalText;
      }
      if (parsed.workerError) {
        workerError = parsed.workerError;
      }
      for (const evt of parsed.events) {
        if (evt.kind === 'message' && evt.text) {
          lastMessageText = evt.text;
        }
        this.emitAndStoreEvent(jobId, evt.kind, evt.text, evt.data);
      }
    };

    const stdoutDone = new Promise((resolve) => {
      if (!child.stdout) return resolve();
      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on('line', (line) => handleLine(line, false));
      rl.on('close', () => resolve());
    });

    const stderrDone = new Promise((resolve) => {
      if (!child.stderr) return resolve();
      const rl = readline.createInterface({ input: child.stderr, crlfDelay: Infinity });
      rl.on('line', (line) => handleLine(line, true));
      rl.on('close', () => resolve());
    });

    const exitCode = await new Promise((resolve) => {
      child.on('error', (err) => {
        spawnErrorMsg = err.message;
        this.emitAndStoreEvent(jobId, 'error', `Spawn error: ${err.message}`);
        resolve(1);
      });
      child.on('close', (code) => {
        resolve(code ?? 1);
      });
    });

    await Promise.all([stdoutDone, stderrDone]);
    if (execState.timer) clearTimeout(execState.timer);
    if (execState.idleTimer) clearInterval(execState.idleTimer);
    this.active.delete(jobId);

    const rawSummary = (finalResultText || lastMessageText || '').trim();
    return {
      exitCode,
      timedOut: execState.timedOut,
      stalled: execState.stalled,
      cancelled: execState.cancelled,
      stderrTail: stderrLines.join('\n'),
      stdoutTail: stdoutLines.join('\n'),
      workerError,
      errorMessage:
        spawnErrorMsg ||
        (workerError && exitCode !== 0 ? workerError.message : '') ||
        (execState.stalled
          ? `Worker stalled (no output for ${Math.round(idleTimeoutMs / 1000)}s).`
          : execState.timedOut
            ? `Worker exceeded timeout (${timeoutSec}s).`
            : exitCode !== 0
              ? `Worker exited with code ${exitCode}.`
              : ''),
      summary: rawSummary ? rawSummary.slice(0, 2000) : null,
      usage: attemptUsage,
      durationMs: Date.now() - startMs,
    };
  }

  async runTurnWithFallback(jobId, rawPrompt, isResume, timeoutSec, modelOverride, runtimeOpts = {}) {
    const job = this.db.getJob(jobId);
    if (!job) return;

    let currentMember = this.db.getMember(job.memberId);
    if (!currentMember) {
      this.updateAndEmitJob(jobId, {
        status: 'failed',
        errorKind: 'binary_missing',
        errorMessage: `Crew member '${job.memberId}' no longer exists.`,
        ownerPid: null,
        finishedAt: new Date().toISOString(),
      });
      return;
    }

    const visited = new Set([currentMember.id, ...(job.dispatchOpts?.excludeIds ?? [])]);
    if (job.team?.reviewerId) visited.add(job.team.reviewerId);
    const attempts = Array.isArray(job.attempts) ? [...job.attempts] : [];
    let jobUsage = job.usage ?? null;
    let failoverNote = null;
    let effectiveModelOverride = modelOverride;
    const slot = runtimeOpts.slot ?? this.allocateWorktreeSlot(jobId);

    for (let hop = 0; hop <= MAX_FALLBACK_HOPS; hop++) {
      const attemptNum = attempts.length + 1;
      const result = await this.executeSingleAttempt(
        jobId,
        currentMember,
        rawPrompt,
        isResume && hop === 0,
        timeoutSec,
        effectiveModelOverride,
        failoverNote,
        { ...runtimeOpts, slot },
      );
      if (result.usage) {
        jobUsage = mergeUsage(jobUsage, result.usage);
      }

      if (result.cancelled) {
        await this.refreshChangedFilesCount(jobId, job.workingDir);
        this.updateAndEmitJob(jobId, {
          status: 'cancelled',
          exitCode: result.exitCode ?? null,
          errorKind: 'cancelled',
          summary: result.summary ?? null,
          attempts,
          usage: jobUsage,
          ownerPid: null,
          finishedAt: new Date().toISOString(),
        });
        return;
      }

      if (result.exitCode === 0 && !result.timedOut && !result.stalled) {
        attempts.push({
          attempt: attemptNum,
          memberId: currentMember.id,
          driver: currentMember.driver,
          model: effectiveModelOverride || currentMember.model || null,
          exitCode: 0,
          errorKind: null,
          usage: result.usage ?? null,
          durationMs: result.durationMs,
        });

        const latestJob = this.db.getJob(jobId);
        if (latestJob && latestJob.team?.kind !== 'root' && latestJob.permissionMode !== 'read_only') {
          await this.runTrustedCleanupHook(latestJob, slot);
        }
        if (latestJob?.verifyCommand && latestJob.team?.kind !== 'root') {
          this.updateAndEmitJob(jobId, {
            status: 'verifying',
            exitCode: 0,
            summary: result.summary,
            attempts,
            usage: jobUsage,
          });
          this.emitAndStoreEvent(jobId, 'verify', `Running verification: ${latestJob.verifyCommand}`);

          const verifyEnv = this.buildRuntimeEnv(latestJob, currentMember, slot);
          const verifyRes = await runShellCommand(latestJob.verifyCommand, latestJob.workingDir, 180_000, undefined, verifyEnv);
          this.emitAndStoreEvent(
            jobId,
            'verify',
            `Verification exited with code ${verifyRes.exitCode}${verifyRes.timedOut ? ' (timed out)' : ''}`,
            { exitCode: verifyRes.exitCode, output: verifyRes.output },
          );

          await this.refreshChangedFilesCount(jobId, latestJob.workingDir);
          const passed = verifyRes.exitCode === 0 && !verifyRes.timedOut;
          let verifiedTree = null;
          if (passed && (await isGitRepo(latestJob.workingDir))) {
            try {
              verifiedTree = await snapshotWorktree(latestJob.workingDir);
            } catch {
              verifiedTree = null;
            }
          }
          this.updateAndEmitJob(jobId, {
            status: passed ? 'completed' : 'failed',
            verifyExitCode: verifyRes.exitCode,
            verifyOutput: verifyRes.output.slice(0, 8000),
            verifiedTree,
            errorKind: passed ? null : 'verification_failed',
            errorMessage: passed ? null : `Verification command failed with exit code ${verifyRes.exitCode}.`,
            attempts,
            usage: jobUsage,
            ownerPid: null,
            finishedAt: new Date().toISOString(),
          });
          return;
        }

        await this.refreshChangedFilesCount(jobId, job.workingDir);
        this.updateAndEmitJob(jobId, {
          status: 'completed',
          exitCode: 0,
          summary: result.summary,
          attempts,
          usage: jobUsage,
          ownerPid: null,
          finishedAt: new Date().toISOString(),
        });
        return;
      }

      // Failure classification & optional fallback
      let classification = classifyFailure({
        exitCode: result.exitCode,
        stderrTail: result.stderrTail,
        stdoutTail: result.stdoutTail,
        errorMessage: result.errorMessage,
        timedOut: result.timedOut,
        stalled: result.stalled,
        failoverOnIdle: Boolean(runtimeOpts.failoverOnIdle),
      });
      // An account-bound member reports its own failure kind and keeps its own cooldown
      // (e.g. aip refuses a profile that hit a limit); the job fails instead of moving on.
      if (isExplicitAccount(currentMember)) {
        classification = {
          kind: result.timedOut || result.stalled ? classification.kind : result.workerError?.kind ?? 'runtime_error',
          retryable: false,
          cooldownSec: 0,
          reason: result.workerError?.message || classification.reason,
        };
      }

      attempts.push({
        attempt: attemptNum,
        memberId: currentMember.id,
        driver: currentMember.driver,
        model: effectiveModelOverride || currentMember.model || null,
        exitCode: result.exitCode,
        errorKind: classification.kind,
        errorMessage: result.errorMessage || classification.reason,
        usage: result.usage ?? null,
        durationMs: result.durationMs,
      });

      if (classification.cooldownSec > 0) {
        await this.applyMemberCooldown(
          currentMember.id,
          classification.cooldownSec,
          `${classification.kind}: ${result.errorMessage || classification.reason}`,
        );
      }

      const freshJob = this.db.getJob(jobId);
      const canFallback =
        freshJob?.allowFallback !== false &&
        classification.retryable &&
        hop < MAX_FALLBACK_HOPS;

      if (canFallback) {
        const nextMember = await this.findNextFallbackMember(
          currentMember,
          freshJob?.requestedRole,
          visited,
          freshJob?.allowedFiles,
        );
        if (nextMember) {
          this.emitAndStoreEvent(
            jobId,
            'fallback',
            `Switching from ${currentMember.id} (${classification.kind}) -> ${nextMember.id} (${nextMember.driver})`,
            {
              from: currentMember.id,
              to: nextMember.id,
              errorKind: classification.kind,
              reason: classification.reason,
            },
          );
          visited.add(nextMember.id);
          failoverNote = `Previous worker '${currentMember.id}' failed (${classification.kind}: ${classification.reason}). Take over and complete the task cleanly in this workspace.`;
          currentMember = nextMember;
          effectiveModelOverride = null; // use fallback member's own model
          this.updateAndEmitJob(jobId, { attempts, usage: jobUsage });
          continue;
        }
      }

      await this.refreshChangedFilesCount(jobId, job.workingDir);
      this.updateAndEmitJob(jobId, {
        status: 'failed',
        exitCode: result.exitCode,
        errorKind: classification.kind,
        errorMessage: result.errorMessage || classification.reason,
        summary: result.summary,
        attempts,
        usage: jobUsage,
        ownerPid: null,
        finishedAt: new Date().toISOString(),
      });
      return;
    }
  }

  async refreshChangedFilesCount(jobId, workingDir) {
    try {
      const git = await isGitRepo(workingDir);
      if (!git) return;
      const job = this.db.getJob(jobId);
      const diff = await getWorktreeDiff(workingDir, 4096, {
        baseRef: job?.baseCommit || job?.baseBranch,
      });
      this.updateAndEmitJob(jobId, { changedFilesCount: diff.changedFiles.length });
    } catch {
      // Ignore diff count error during cleanup
    }
  }

  async cancel(jobId) {
    const job = this.db.getJob(jobId);
    if (!job) throw new Error(`Job not found: ${jobId}`);

    const teamTest = this.teamTests.get(jobId);
    if (teamTest) {
      teamTest.abort();
      this.emitAndStoreEvent(jobId, 'status', 'Team verification cancellation requested');
      return job;
    }

    const execState = this.active.get(jobId);
    if (!execState) {
      if (job.status === 'queued' || job.status === 'running') {
        const updated = this.updateAndEmitJob(jobId, {
          status: 'cancelled',
          errorKind: 'cancelled',
          blockedReason: null,
          ownerPid: null,
          finishedAt: new Date().toISOString(),
        });
        this.emitAndStoreEvent(jobId, 'status', job.status === 'queued' ? 'Cancelled queued job before launch' : 'Marked job cancelled');
        this.scheduler.kick();
        return updated;
      }
      throw new Error(`Job ${jobId} is not actively running (status: '${job.status}').`);
    }

    execState.cancelled = true;
    this.emitAndStoreEvent(jobId, 'status', 'Cancellation requested by operator');
    await killProcessTree(execState.child);
    return this.db.getJob(jobId) ?? job;
  }

  async getDiff(jobId, maxChars = 40_000) {
    const job = this.db.getJob(jobId);
    if (!job) throw new Error(`Job not found: ${jobId}`);
    const diff = await this.readDiff(job, maxChars);
    const settled = job.status === 'completed' || job.status === 'failed';
    const branchIssue = settled && job.isolation === 'worktree' && job.worktreePath && job.branchName ? await inspectBranchIssue(job) : null;
    return branchIssue ? { ...diff, branchIssue } : diff;
  }

  async readDiff(job, maxChars) {
    if (!fs.existsSync(job.workingDir)) {
      return {
        changedFiles: [],
        outOfScopeFiles: [],
        statusText: '',
        diffText: `[Working directory removed after status '${job.status}']`,
        truncated: false,
        baseCommit: job.baseCommit ?? null,
        mergeBase: null,
        headCommit: null,
        treeHash: null,
        mergeability: null,
      };
    }
    const git = await isGitRepo(job.workingDir);
    if (!git) {
      return {
        changedFiles: [],
        outOfScopeFiles: [],
        statusText: '',
        diffText: '[Working directory is not a git repository]',
        truncated: false,
        baseCommit: job.baseCommit ?? null,
        mergeBase: null,
        headCommit: null,
        treeHash: null,
        mergeability: null,
      };
    }
    return getWorktreeDiff(job.workingDir, maxChars, {
      baseRef: job.baseCommit || job.baseBranch,
      repoRoot: job.isolation === 'worktree' ? job.repoPath : undefined,
      targetBranch: job.isolation === 'worktree' ? job.baseBranch || 'HEAD' : undefined,
      allowedFiles: job.allowedFiles,
    });
  }

  async finalize(jobId, input) {
    if (!VALID_FINALIZE_ACTIONS.has(input.action)) {
      throw new Error(`Invalid finalize action '${input.action}'. Expected 'merge', 'discard', or 'mark_merged'.`);
    }
    const initial = this.db.getJob(jobId);
    if (!initial) throw new Error(`Job not found: ${jobId}`);
    if (initial.isolation !== 'worktree' || !initial.worktreePath || !initial.branchName) {
      throw new Error(`Job ${jobId} was not run in worktree isolation; nothing to merge or discard.`);
    }

    return this.refinery.withRepoLock(initial.repoPath, async () => {
      const job = this.db.getJob(jobId);
      if (!job) throw new Error(`Job not found: ${jobId}`);
      if (this.db.hasActiveMergeQueueItem(jobId)) {
        throw new Error(`Cannot finalize job ${jobId} while it has an active merge queue item.`);
      }
      if (job.status === 'queued' || job.status === 'running' || job.status === 'verifying') {
        throw new Error(`Cannot finalize active job ${jobId} (status: '${job.status}').`);
      }
      if (job.isolation !== 'worktree' || !job.worktreePath || !job.branchName) {
        throw new Error(`Job ${jobId} was not run in worktree isolation; nothing to merge or discard.`);
      }
      if (job.status === 'merged' || job.status === 'kept' || job.status === 'discarded') {
        throw new Error(`Job ${jobId} is already finalized ('${job.status}').`);
      }
      if (isTeamActive(job.team) || (job.team?.kind === 'root' && input.action === 'merge' && job.team.stage !== 'ready')) {
        throw new Error('Cannot finalize this team mission before its handoffs finish. Merge requires a passing review and verification.');
      }

      if (input.action === 'discard') {
        await discardWorktree(job.repoPath, job.worktreePath, job.branchName, true);
        this.emitAndStoreEvent(jobId, 'status', `Discarded worktree and branch ${job.branchName}`);
        this.ackInbox({ jobId });
        return this.updateAndEmitJob(jobId, {
          status: 'discarded',
          finishedAt: job.finishedAt ?? new Date().toISOString(),
        });
      }

      if (input.action === 'mark_merged') {
        // Bookkeeping only: records work that reached the base branch outside Z-Crew. No git state changes.
        const issue = await inspectBranchIssue(job);
        if (issue?.state !== 'landed') {
          throw new Error(`Job ${jobId} cannot be marked as merged: its work was not found in the repository history.`);
        }
        this.emitAndStoreEvent(jobId, 'status', `Marked as merged: already in ${issue.landedIn} (${issue.commit.slice(0, 8)})`);
        this.ackInbox({ jobId });
        return this.updateAndEmitJob(jobId, {
          status: 'merged',
          mergedCommit: issue.commit,
          finishedAt: job.finishedAt ?? new Date().toISOString(),
        });
      }

      const strategy = input.strategy ?? 'merge';
      const allowBranchSwitch = Boolean(input.allowBranchSwitch);
      const targetBranch = job.baseBranch || 'HEAD';
      const commitMessage = input.commitMessage?.trim() || `feat(z-crew): ${job.title} (${job.id})`;
      const merging = job.team?.kind === 'root' ? { ...job.team, stage: 'merging', ownerPid: process.pid } : null;
      if (merging && !this.updateAndEmitJob(jobId, { team: merging }, job.team)) {
        throw new Error('Cannot merge because the team stage has already changed.');
      }
      const expectedTree = job.team?.kind === 'root' ? merging.tree : (job.verifiedTree ?? undefined);
      if (
        input.action === 'merge' &&
        job.team?.kind === 'root' &&
        job.team.preReviewGates &&
        (!job.team.preReviewGates.passed || (expectedTree && job.team.preReviewGates.treeHash !== expectedTree))
      ) {
        if (merging) this.updateAndEmitJob(jobId, { team: job.team }, merging);
        throw new Error('Cannot merge. Pre-review gate proof failed or is stale for the current worktree tree.');
      }
      let mergeRes;
      try {
        mergeRes = await mergeWorktree(
          job.repoPath,
          job.worktreePath,
          job.branchName,
          targetBranch,
          commitMessage,
          job.allowedFiles,
          expectedTree,
          { strategy, allowBranchSwitch, baseCommit: job.baseCommit },
        );
      } catch (error) {
        if (merging) this.updateAndEmitJob(jobId, { team: job.team }, merging);
        const issue = await inspectBranchIssue(job);
        if (issue) throw new Error(describeBranchIssue(job, issue), { cause: error });
        throw error;
      }

      if (strategy === 'keep_branch') {
        this.emitAndStoreEvent(
          jobId,
          'status',
          `Kept branch ${job.branchName} (${mergeRes.mergedCommit.slice(0, 8)}) and removed worktree`,
        );
        const updated = this.updateAndEmitJob(
          jobId,
          {
            status: 'kept',
            finalizeStrategy: 'keep_branch',
            mergedCommit: mergeRes.mergedCommit,
            worktreePath: null,
            finishedAt: job.finishedAt ?? new Date().toISOString(),
            team: merging ? { ...merging, stage: 'ready' } : undefined,
          },
          merging ?? undefined,
        );
        return { ...updated, mergedCommit: mergeRes.mergedCommit, strategy: 'keep_branch' };
      }

      this.emitAndStoreEvent(
        jobId,
        'status',
        `${strategy === 'squash' ? 'Squashed' : 'Merged'} ${job.branchName} into ${targetBranch} (${mergeRes.mergedCommit.slice(0, 8)})`,
      );
      this.ackInbox({ jobId });
      const updated = this.updateAndEmitJob(
        jobId,
        {
          status: 'merged',
          finalizeStrategy: strategy,
          mergedCommit: mergeRes.mergedCommit,
          finishedAt: job.finishedAt ?? new Date().toISOString(),
          team: merging ? { ...merging, stage: 'ready' } : undefined,
        },
        merging ?? undefined,
      );
      return { ...updated, mergedCommit: mergeRes.mergedCommit, strategy };
    });
  }

  async runTrustedCleanupHook(job, slot) {
    let cleanupCmd = null;
    try {
      cleanupCmd = loadRepoConfig(job.repoPath).config?.cleanupCommand ?? null;
    } catch {
      return { ok: true, skipped: true };
    }
    if (!cleanupCmd) return { ok: true, skipped: true };
    if (!isCommandTrusted(this.db.dataDir, job.repoPath, 'cleanupCommand', cleanupCmd)) {
      this.emitAndStoreEvent(
        job.id,
        'status',
        'Skipped untrusted cleanupCommand from .zcrew.json (explicit trust required via /api/trust).',
      );
      return { ok: true, skipped: true };
    }
    this.emitAndStoreEvent(job.id, 'status', `Running trusted cleanupCommand: ${cleanupCmd}`);
    const env = this.buildRuntimeEnv(job, { id: job.memberId }, slot ?? this.allocateWorktreeSlot(job.id));
    const res = await runShellCommand(cleanupCmd, job.workingDir, 120_000, undefined, env);
    this.emitAndStoreEvent(
      job.id,
      'status',
      `cleanupCommand exited with code ${res.exitCode}${res.timedOut ? ' (timed out)' : ''}.`,
    );
    return { ok: !res.timedOut && res.exitCode === 0, exitCode: res.exitCode, output: res.output };
  }

  addWaveNote(input) {
    return this.db.addWaveNote(input);
  }

  listWaveNotes(waveId, limit = 50) {
    return this.db.listWaveNotes(waveId, limit);
  }

  runGc(options = {}) {
    return runArtifactGc(this.db, options);
  }

  trustRepo(repoPath, payload = {}) {
    if (!repoPath || typeof repoPath !== 'string') throw new Error('repoPath is required.');
    return trustRepoCommands(this.db.dataDir, path.resolve(repoPath), payload);
  }

  listTrustedRepos() {
    return loadTrustStore(this.db.dataDir);
  }

  revokeRepoTrust(repoPath) {
    if (!repoPath || typeof repoPath !== 'string') throw new Error('repoPath is required.');
    return revokeRepoTrust(this.db.dataDir, path.resolve(repoPath));
  }

  decideTeam(jobId, input) {
    this.ackInbox({ jobId });
    return decideTeam(this, jobId, input);
  }

  enqueueMerge(input) {
    return this.refinery.enqueue(input);
  }

  listMergeQueue(filter) {
    return this.refinery.list(filter);
  }

  getMergeQueueItem(itemId) {
    return this.refinery.get(itemId);
  }

  cancelMergeQueueItem(itemId) {
    return this.refinery.cancel(itemId);
  }

  retryMergeQueueItem(itemId) {
    return this.refinery.retry(itemId);
  }

  waitForMergeQueue(input) {
    return this.refinery.waitForItems(input);
  }

  recoverOrphanedJobs() {
    const recovered = [];
    for (const job of this.db.listActiveExecutionJobs()) {
      if (job.team?.kind === 'root') continue;
      const owner = job.ownerPid;
      if (Number.isInteger(owner) && owner > 0 && owner !== process.pid) {
        try {
          process.kill(owner, 0);
          continue;
        } catch (err) {
          if (err?.code !== 'ESRCH') continue;
        }
      }
      const msg = 'The crew host stopped while this job was active. Inspect the workspace and resume or retry.';
      const updated = this.updateAndEmitJob(job.id, {
        status: 'failed',
        errorKind: 'host_interrupted',
        errorMessage: msg,
        blockedReason: 'host_interrupted',
        ownerPid: null,
        finishedAt: new Date().toISOString(),
      });
      if (updated) {
        this.emitAndStoreEvent(job.id, 'error', msg);
        recovered.push(updated);
      }
    }
    try {
      syncInboxHintFile(this.db);
    } catch {
      // fail-open hint sync
    }
    return recovered;
  }

  async waitForJobs({ jobIds, waveId, mode = 'all', timeoutSec = 120, timeoutMs, earlyExitOn } = {}) {
    if (mode !== 'all' && mode !== 'any') {
      throw new Error("mode must be 'all' or 'any'.");
    }
    let earlyExitEvents = ['awaiting_decision'];
    if (earlyExitOn !== undefined) {
      if (!Array.isArray(earlyExitOn)) {
        throw new Error("earlyExitOn must be an array containing 'awaiting_decision' and/or 'failed'.");
      }
      earlyExitEvents = [];
      for (const raw of earlyExitOn) {
        const clean = String(raw || '').trim();
        if (!VALID_EARLY_EXIT_EVENTS.has(clean)) {
          throw new Error(`Invalid earlyExitOn event '${clean}'. Allowed: awaiting_decision, failed.`);
        }
        if (!earlyExitEvents.includes(clean)) earlyExitEvents.push(clean);
      }
    }
    let ids = Array.isArray(jobIds)
      ? Array.from(new Set(jobIds.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim())))
      : [];
    if (ids.length === 0 && typeof waveId === 'string' && waveId.trim()) {
      ids = this.db.listJobsByWave(waveId.trim()).map((j) => j.id);
    }
    if (ids.length === 0) {
      throw new Error('Either jobIds or an existing waveId is required.');
    }

    const isSettled = (job) =>
      Boolean(job) &&
      (job.team?.stage === 'awaiting_decision' ||
        (['completed', 'failed', 'merged', 'kept', 'cancelled', 'discarded'].includes(job.status) &&
          !isTeamActive(job.team)));

    const earlySet = new Set(earlyExitEvents);
    const getEarlyExitMatch = (job) => {
      if (!job) return null;
      if (earlySet.has('awaiting_decision') && job.team?.stage === 'awaiting_decision') return 'awaiting_decision';
      if (earlySet.has('failed') && job.status === 'failed' && !isTeamActive(job.team)) return 'failed';
      return null;
    };

    const snapshot = () => ids.map((id) => this.db.getJob(id)).filter(Boolean);
    const evaluateDone = (list) => {
      if (list.length === 0) return { done: true, earlyExit: false, earlyExitJobIds: [], earlyExitReason: null };
      if (mode === 'any') {
        return { done: list.some(isSettled), earlyExit: false, earlyExitJobIds: [], earlyExitReason: null };
      }
      if (list.length === ids.length && list.every(isSettled)) {
        return { done: true, earlyExit: false, earlyExitJobIds: [], earlyExitReason: null };
      }
      if (earlySet.size > 0) {
        const hits = [];
        let reason = null;
        for (const job of list) {
          const match = getEarlyExitMatch(job);
          if (match) {
            hits.push(job.id);
            if (!reason) reason = match;
          }
        }
        if (hits.length > 0) {
          return { done: true, earlyExit: true, earlyExitJobIds: hits, earlyExitReason: reason };
        }
      }
      return { done: false, earlyExit: false, earlyExitJobIds: [], earlyExitReason: null };
    };

    const formatResult = (list, timedOut, exitInfo = { earlyExit: false, earlyExitJobIds: [], earlyExitReason: null }) => ({
      settled: !timedOut,
      timedOut,
      earlyExit: Boolean(exitInfo.earlyExit),
      ...(exitInfo.earlyExit
        ? { earlyExitJobIds: exitInfo.earlyExitJobIds, earlyExitReason: exitInfo.earlyExitReason }
        : {}),
      mode,
      waveId: waveId ?? null,
      jobs: list.map((job) => ({
        id: job.id,
        title: job.title,
        memberId: job.memberId,
        status: job.status,
        errorKind: job.errorKind,
        errorMessage: job.errorMessage,
        blockedReason: job.blockedReason,
        branchName: job.branchName,
        verifyExitCode: job.verifyExitCode,
        team: job.team,
        proof: buildProofOfWork(job),
      })),
    });

    const initial = snapshot();
    const initialState = evaluateDone(initial);
    if (initialState.done) return formatResult(initial, false, initialState);

    const waitMs =
      typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
        ? Math.min(timeoutMs, 3_600_000)
        : Math.min(Math.max((Number(timeoutSec) || 120) * 1000, 100), 3_600_000);
    const targetSet = new Set(ids);

    return new Promise((resolve) => {
      let finished = false;
      const done = (timedOut, exitInfo) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        this.removeListener('job_updated', onUpdate);
        resolve(formatResult(snapshot(), timedOut, exitInfo));
      };
      const onUpdate = (updatedJob) => {
        if (!updatedJob || !targetSet.has(updatedJob.id)) return;
        const st = evaluateDone(snapshot());
        if (st.done) done(false, st);
      };
      // Kept ref'd: a caller awaiting only this result must not let the process exit before it settles.
      const timer = setTimeout(() => done(true, { earlyExit: false }), waitMs);
      this.on('job_updated', onUpdate);
      const recheck = evaluateDone(snapshot());
      if (recheck.done) done(false, recheck);
    });
  }

  async shutdown() {
    this.stopping = true;
    this.scheduler.stop();
    await this.refinery.shutdown();
    for (const test of this.teamTests.values()) test.abort();
    const ids = Array.from(this.active.keys());
    await Promise.all(
      ids.map(async (id) => {
        const execState = this.active.get(id);
        if (!execState) return;
        execState.cancelled = true;
        if (execState.timer) clearTimeout(execState.timer);
        if (execState.idleTimer) clearInterval(execState.idleTimer);
        await killProcessTree(execState.child);
      }),
    );
    this.active.clear();
    if (this.activeStarts.size > 0) {
      await Promise.allSettled(Array.from(this.activeStarts));
    }
  }
}
