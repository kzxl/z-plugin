import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { canonicalPath } from './inbox.mjs';

export const DEFAULT_ROSTER_SEED = Object.freeze([
  {
    id: 'claude-lead',
    displayName: 'Claude Lead',
    driver: 'claude-cli',
    binaryOverride: null,
    model: null,
    roles: ['architecture', 'refactor', 'backend', 'review'],
    systemPrompt: null,
    defaultPermission: 'auto_edit',
    maxConcurrency: 1,
    priority: 10,
    fallbackTo: 'codex-dev',
    customArgs: [],
    env: {},
    enabled: true,
  },
  {
    id: 'codex-dev',
    displayName: 'Codex Dev',
    driver: 'codex-cli',
    binaryOverride: null,
    model: null,
    roles: ['bugfix', 'test', 'crud', 'backend', 'frontend'],
    systemPrompt: null,
    defaultPermission: 'auto_edit',
    maxConcurrency: 2,
    priority: 20,
    fallbackTo: 'claude-lead',
    customArgs: [],
    env: {},
    enabled: true,
  },
  {
    id: 'codex-reviewer',
    displayName: 'Codex Reviewer',
    driver: 'codex-cli',
    binaryOverride: null,
    model: null,
    roles: ['review', 'audit'],
    systemPrompt: 'Focus strictly on finding real bugs, security risks, edge cases, and regressions. Do not edit files.',
    defaultPermission: 'read_only',
    maxConcurrency: 2,
    priority: 25,
    fallbackTo: 'claude-lead',
    customArgs: [],
    env: {},
    enabled: true,
  },
  {
    id: 'grok-scout',
    displayName: 'Grok Scout',
    driver: 'grok-cli',
    binaryOverride: null,
    model: null,
    roles: ['research', 'docs', 'review'],
    systemPrompt: null,
    defaultPermission: 'auto_edit',
    maxConcurrency: 2,
    priority: 30,
    fallbackTo: 'gemini-scout',
    customArgs: [],
    env: {},
    enabled: true,
  },
  {
    id: 'opencode-dev',
    displayName: 'OpenCode Dev',
    driver: 'opencode-cli',
    binaryOverride: null,
    model: null,
    roles: ['bugfix', 'crud', 'frontend', 'script'],
    systemPrompt: null,
    defaultPermission: 'auto_edit',
    maxConcurrency: 2,
    priority: 35,
    fallbackTo: 'codex-dev',
    customArgs: [],
    env: {},
    enabled: true,
  },
  {
    id: 'gemini-scout',
    displayName: 'Gemini Scout',
    driver: 'gemini-cli',
    binaryOverride: null,
    model: null,
    roles: ['research', 'docs', 'explore'],
    systemPrompt: null,
    defaultPermission: 'read_only',
    maxConcurrency: 2,
    priority: 40,
    fallbackTo: 'codex-dev',
    customArgs: [],
    env: {},
    enabled: true,
  },
]);

function safeParseJson(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(String(raw));
  } catch {
    return fallback;
  }
}

function mapMemberRow(row) {
  return {
    id: String(row.id),
    displayName: String(row.display_name),
    driver: String(row.driver),
    binaryOverride: row.binary_override ? String(row.binary_override) : null,
    model: row.model ? String(row.model) : null,
    roles: safeParseJson(row.roles_json, []),
    systemPrompt: row.system_prompt ? String(row.system_prompt) : null,
    defaultPermission: String(row.default_permission || 'auto_edit'),
    maxConcurrency: Number(row.max_concurrency ?? 1),
    priority: Number(row.priority ?? 50),
    fallbackTo: row.fallback_to ? String(row.fallback_to) : null,
    customArgs: safeParseJson(row.custom_args_json, []),
    env: safeParseJson(row.env_json, {}),
    enabled: Number(row.enabled) !== 0,
    cooldownUntil: row.cooldown_until ? String(row.cooldown_until) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapJobRow(row) {
  return {
    id: String(row.id),
    title: String(row.title),
    memberId: String(row.member_id),
    driver: String(row.driver),
    requestedRole: row.requested_role ? String(row.requested_role) : null,
    allowFallback: Number(row.allow_fallback ?? 1) !== 0,
    attempts: safeParseJson(row.attempts_json, []),
    errorKind: row.error_kind ? String(row.error_kind) : null,
    repoPath: String(row.repo_path),
    workingDir: String(row.working_dir),
    worktreePath: row.worktree_path ? String(row.worktree_path) : null,
    branchName: row.branch_name ? String(row.branch_name) : null,
    baseBranch: row.base_branch ? String(row.base_branch) : null,
    baseCommit: row.base_commit ? String(row.base_commit) : null,
    isolation: String(row.isolation),
    permissionMode: String(row.permission_mode),
    model: row.model ? String(row.model) : null,
    prompt: String(row.prompt),
    allowedFilesJson: row.allowed_files_json ? String(row.allowed_files_json) : null,
    allowedFiles: safeParseJson(row.allowed_files_json, []),
    waveId: row.wave_id ? String(row.wave_id) : null,
    parentTitle: row.parent_title ? String(row.parent_title) : null,
    team: safeParseJson(row.team_json, null),
    verifyCommand: row.verify_command ? String(row.verify_command) : null,
    status: String(row.status),
    sessionId: row.session_id ? String(row.session_id) : null,
    summary: row.summary ? String(row.summary) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    exitCode: row.exit_code === null || row.exit_code === undefined ? null : Number(row.exit_code),
    verifyExitCode:
      row.verify_exit_code === null || row.verify_exit_code === undefined ? null : Number(row.verify_exit_code),
    verifyOutput: row.verify_output ? String(row.verify_output) : null,
    verifiedTree: row.verified_tree ? String(row.verified_tree) : null,
    finalizeStrategy: row.finalize_strategy ? String(row.finalize_strategy) : null,
    mergedCommit: row.merged_commit ? String(row.merged_commit) : null,
    usage: safeParseJson(row.usage_json, null),
    queuePriority: Number(row.queue_priority ?? 50),
    queueSeq: Number(row.queue_seq ?? 0),
    notBefore: row.not_before ? String(row.not_before) : null,
    ownerPid: row.owner_pid === null || row.owner_pid === undefined ? null : Number(row.owner_pid),
    lastActivityAt: row.last_activity_at ? String(row.last_activity_at) : null,
    blockedReason: row.blocked_reason ? String(row.blocked_reason) : null,
    dispatchOpts: safeParseJson(row.dispatch_opts_json, null),
    changedFilesCount: Number(row.changed_files_count ?? 0),
    createdAt: String(row.created_at),
    startedAt: row.started_at ? String(row.started_at) : null,
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    updatedAt: String(row.updated_at),
  };
}

function mapMergeQueueRow(row) {
  return {
    id: String(row.id),
    jobId: String(row.job_id),
    repoPath: String(row.repo_path),
    targetBranch: String(row.target_branch),
    strategy: String(row.strategy || 'merge'),
    commitMessage: row.commit_message ? String(row.commit_message) : null,
    allowBranchSwitch: Number(row.allow_branch_switch ?? 0) !== 0,
    reverify: Number(row.reverify ?? 1) !== 0,
    priority: Number(row.priority ?? 50),
    queueSeq: Number(row.queue_seq ?? 0),
    status: String(row.status),
    rebased: Number(row.rebased ?? 0) !== 0,
    preRebaseBase: row.pre_rebase_base ? String(row.pre_rebase_base) : null,
    rebasedOnto: row.rebased_onto ? String(row.rebased_onto) : null,
    rebasedCommit: row.rebased_commit ? String(row.rebased_commit) : null,
    mergedCommit: row.merged_commit ? String(row.merged_commit) : null,
    verifyExitCode:
      row.verify_exit_code === null || row.verify_exit_code === undefined ? null : Number(row.verify_exit_code),
    verifyOutput: row.verify_output ? String(row.verify_output) : null,
    conflictFiles: safeParseJson(row.conflict_files_json, []),
    errorKind: row.error_kind ? String(row.error_kind) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    ownerPid: row.owner_pid === null || row.owner_pid === undefined ? null : Number(row.owner_pid),
    createdAt: String(row.created_at),
    startedAt: row.started_at ? String(row.started_at) : null,
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    updatedAt: String(row.updated_at),
  };
}

function mapInboxRow(row) {
  return {
    id: Number(row.id),
    repoPath: String(row.repo_path),
    sessionKey: row.session_key ? String(row.session_key) : null,
    waveId: row.wave_id ? String(row.wave_id) : null,
    jobId: row.job_id ? String(row.job_id) : null,
    mergeItemId: row.merge_item_id ? String(row.merge_item_id) : null,
    kind: String(row.kind),
    title: String(row.title),
    summary: String(row.summary),
    decisionId: row.decision_id ? String(row.decision_id) : null,
    data: safeParseJson(row.data_json, null),
    createdAt: String(row.created_at),
    ackedAt: row.acked_at ? String(row.acked_at) : null,
  };
}

export class CrewDb {
  constructor(dataDir, options = {}) {
    this.dataDir = path.resolve(dataDir);
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(path.join(this.dataDir, 'prompts'), { recursive: true });
    fs.mkdirSync(path.join(this.dataDir, 'logs'), { recursive: true });
    fs.mkdirSync(path.join(this.dataDir, 'worktrees'), { recursive: true });

    const dbPath = path.join(this.dataDir, 'z-crew.db');
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.initSchema();

    if (options.seedDefaults !== false) {
      this.seedDefaultRosterIfEmpty();
    }
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS crew_members (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        driver TEXT NOT NULL,
        binary_override TEXT,
        model TEXT,
        roles_json TEXT NOT NULL,
        system_prompt TEXT,
        default_permission TEXT NOT NULL DEFAULT 'auto_edit',
        max_concurrency INTEGER NOT NULL DEFAULT 1,
        priority INTEGER NOT NULL DEFAULT 50,
        fallback_to TEXT,
        custom_args_json TEXT,
        env_json TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        cooldown_until TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS jobs (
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
        base_commit TEXT,
        isolation TEXT NOT NULL,
        permission_mode TEXT NOT NULL,
        model TEXT,
        prompt TEXT NOT NULL,
        allowed_files_json TEXT,
        wave_id TEXT,
        parent_title TEXT,
        team_json TEXT,
        verify_command TEXT,
        status TEXT NOT NULL,
        session_id TEXT,
        summary TEXT,
        error_message TEXT,
        exit_code INTEGER,
        verify_exit_code INTEGER,
        verify_output TEXT,
        verified_tree TEXT,
        finalize_strategy TEXT,
        merged_commit TEXT,
        usage_json TEXT,
        queue_priority INTEGER NOT NULL DEFAULT 50,
        queue_seq INTEGER NOT NULL DEFAULT 0,
        not_before TEXT,
        owner_pid INTEGER,
        last_activity_at TEXT,
        blocked_reason TEXT,
        dispatch_opts_json TEXT,
        changed_files_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS job_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT NOT NULL,
        ts TEXT NOT NULL,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        data_json TEXT
      );

      CREATE TABLE IF NOT EXISTS wave_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        wave_id TEXT NOT NULL,
        job_id TEXT,
        member_id TEXT,
        kind TEXT NOT NULL DEFAULT 'note',
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_job_events_job_seq ON job_events(job_id, id);
      CREATE INDEX IF NOT EXISTS idx_jobs_updated ON jobs(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_jobs_member_status ON jobs(member_id, status);
      CREATE INDEX IF NOT EXISTS idx_wave_notes_wave ON wave_notes(wave_id, id);

      CREATE TABLE IF NOT EXISTS merge_queue (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        repo_path TEXT NOT NULL,
        target_branch TEXT NOT NULL,
        strategy TEXT NOT NULL DEFAULT 'merge',
        commit_message TEXT,
        allow_branch_switch INTEGER NOT NULL DEFAULT 0,
        reverify INTEGER NOT NULL DEFAULT 1,
        priority INTEGER NOT NULL DEFAULT 50,
        queue_seq INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        rebased INTEGER NOT NULL DEFAULT 0,
        pre_rebase_base TEXT,
        rebased_onto TEXT,
        rebased_commit TEXT,
        merged_commit TEXT,
        verify_exit_code INTEGER,
        verify_output TEXT,
        conflict_files_json TEXT,
        error_kind TEXT,
        error_message TEXT,
        owner_pid INTEGER,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_merge_queue_repo_status ON merge_queue(repo_path, status, priority, queue_seq);
      CREATE INDEX IF NOT EXISTS idx_merge_queue_job ON merge_queue(job_id, status);

      CREATE TABLE IF NOT EXISTS crew_inbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        repo_path TEXT NOT NULL,
        session_key TEXT,
        wave_id TEXT,
        job_id TEXT,
        merge_item_id TEXT,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        decision_id TEXT,
        data_json TEXT,
        created_at TEXT NOT NULL,
        acked_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_crew_inbox_unacked ON crew_inbox(acked_at, repo_path, id);
      CREATE INDEX IF NOT EXISTS idx_crew_inbox_job ON crew_inbox(job_id, acked_at);
    `);
    const jobCols = new Set(
      this.db
        .prepare('PRAGMA table_info(jobs)')
        .all()
        .map((c) => String(c.name)),
    );
    if (!jobCols.has('wave_id')) this.db.exec('ALTER TABLE jobs ADD COLUMN wave_id TEXT');
    if (!jobCols.has('parent_title')) this.db.exec('ALTER TABLE jobs ADD COLUMN parent_title TEXT');
    if (!jobCols.has('team_json')) this.db.exec('ALTER TABLE jobs ADD COLUMN team_json TEXT');
    if (!jobCols.has('base_commit')) this.db.exec('ALTER TABLE jobs ADD COLUMN base_commit TEXT');
    if (!jobCols.has('verified_tree')) this.db.exec('ALTER TABLE jobs ADD COLUMN verified_tree TEXT');
    if (!jobCols.has('finalize_strategy')) this.db.exec('ALTER TABLE jobs ADD COLUMN finalize_strategy TEXT');
    if (!jobCols.has('merged_commit')) this.db.exec('ALTER TABLE jobs ADD COLUMN merged_commit TEXT');
    if (!jobCols.has('usage_json')) this.db.exec('ALTER TABLE jobs ADD COLUMN usage_json TEXT');
    if (!jobCols.has('queue_priority')) this.db.exec('ALTER TABLE jobs ADD COLUMN queue_priority INTEGER NOT NULL DEFAULT 50');
    if (!jobCols.has('queue_seq')) this.db.exec('ALTER TABLE jobs ADD COLUMN queue_seq INTEGER NOT NULL DEFAULT 0');
    if (!jobCols.has('not_before')) this.db.exec('ALTER TABLE jobs ADD COLUMN not_before TEXT');
    if (!jobCols.has('owner_pid')) this.db.exec('ALTER TABLE jobs ADD COLUMN owner_pid INTEGER');
    if (!jobCols.has('last_activity_at')) this.db.exec('ALTER TABLE jobs ADD COLUMN last_activity_at TEXT');
    if (!jobCols.has('blocked_reason')) this.db.exec('ALTER TABLE jobs ADD COLUMN blocked_reason TEXT');
    if (!jobCols.has('dispatch_opts_json')) this.db.exec('ALTER TABLE jobs ADD COLUMN dispatch_opts_json TEXT');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_jobs_wave ON jobs(wave_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_jobs_queue ON jobs(status, queue_priority ASC, queue_seq ASC)');
  }

  seedDefaultRosterIfEmpty() {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM crew_members').get();
    if (Number(row?.cnt ?? 0) > 0) return;
    for (const member of DEFAULT_ROSTER_SEED) {
      this.createMember(member);
    }
  }

  createMember(member) {
    const now = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO crew_members (
          id, display_name, driver, binary_override, model, roles_json, system_prompt,
          default_permission, max_concurrency, priority, fallback_to, custom_args_json,
          env_json, enabled, cooldown_until, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        member.id,
        member.displayName,
        member.driver,
        member.binaryOverride ?? null,
        member.model ?? null,
        JSON.stringify(member.roles ?? []),
        member.systemPrompt ?? null,
        member.defaultPermission ?? 'auto_edit',
        Number(member.maxConcurrency ?? 1),
        Number(member.priority ?? 50),
        member.fallbackTo ?? null,
        JSON.stringify(member.customArgs ?? []),
        JSON.stringify(member.env ?? {}),
        member.enabled === false ? 0 : 1,
        member.cooldownUntil ?? null,
        member.lastError ?? null,
        now,
        now,
      );
    return this.getMember(member.id);
  }

  getMember(id) {
    const row = this.db.prepare('SELECT * FROM crew_members WHERE id = ?').get(id);
    return row ? mapMemberRow(row) : null;
  }

  listMembers() {
    const rows = this.db
      .prepare('SELECT * FROM crew_members ORDER BY priority ASC, id ASC')
      .all();
    return rows.map(mapMemberRow);
  }

  updateMember(id, patch) {
    const sets = [];
    const values = [];

    const setIf = (col, val) => {
      if (val === undefined) return;
      sets.push(`${col} = ?`);
      values.push(val);
    };

    setIf('display_name', patch.displayName);
    setIf('driver', patch.driver);
    if ('binaryOverride' in patch) setIf('binary_override', patch.binaryOverride ?? null);
    if ('model' in patch) setIf('model', patch.model ?? null);
    if (patch.roles !== undefined) setIf('roles_json', JSON.stringify(patch.roles));
    if ('systemPrompt' in patch) setIf('system_prompt', patch.systemPrompt ?? null);
    setIf('default_permission', patch.defaultPermission);
    if (patch.maxConcurrency !== undefined) setIf('max_concurrency', Number(patch.maxConcurrency));
    if (patch.priority !== undefined) setIf('priority', Number(patch.priority));
    if ('fallbackTo' in patch) setIf('fallback_to', patch.fallbackTo ?? null);
    if (patch.customArgs !== undefined) setIf('custom_args_json', JSON.stringify(patch.customArgs));
    if (patch.env !== undefined) setIf('env_json', JSON.stringify(patch.env));
    if (patch.enabled !== undefined) setIf('enabled', patch.enabled ? 1 : 0);
    if ('cooldownUntil' in patch) setIf('cooldown_until', patch.cooldownUntil ?? null);
    if ('lastError' in patch) setIf('last_error', patch.lastError ?? null);

    sets.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(id);

    this.db.prepare(`UPDATE crew_members SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getMember(id);
  }

  deleteMember(id) {
    this.db.prepare('UPDATE crew_members SET fallback_to = NULL, updated_at = ? WHERE fallback_to = ?').run(
      new Date().toISOString(),
      id,
    );
    const res = this.db.prepare('DELETE FROM crew_members WHERE id = ?').run(id);
    return Number(res.changes ?? 0) > 0;
  }

  countActiveJobsByMember(memberId) {
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM jobs WHERE member_id = ? AND status IN ('running', 'verifying')")
      .get(memberId);
    return Number(row?.cnt ?? 0);
  }

  getActiveJobCounts() {
    const rows = this.db
      .prepare(
        "SELECT member_id, COUNT(*) AS cnt FROM jobs WHERE status IN ('running', 'verifying') GROUP BY member_id",
      )
      .all();
    const counts = {};
    for (const row of rows) {
      counts[String(row.member_id)] = Number(row.cnt ?? 0);
    }
    return counts;
  }

  getMemberStats() {
    const rows = this.db
      .prepare(`
        SELECT
          member_id,
          COUNT(*) AS total_jobs,
          SUM(CASE WHEN status IN ('completed', 'merged', 'kept') THEN 1 ELSE 0 END) AS wins,
          SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS fails,
          SUM(CASE WHEN verify_exit_code = 0 THEN 1 ELSE 0 END) AS verify_pass,
          SUM(CASE WHEN verify_exit_code IS NOT NULL THEN 1 ELSE 0 END) AS verify_total,
          AVG(
            CASE
              WHEN started_at IS NOT NULL AND finished_at IS NOT NULL
              THEN (julianday(finished_at) - julianday(started_at)) * 86400.0
              ELSE NULL
            END
          ) AS avg_sec
        FROM jobs
        GROUP BY member_id
      `)
      .all();

    const stats = {};
    for (const row of rows) {
      const totalJobs = Number(row.total_jobs ?? 0);
      const wins = Number(row.wins ?? 0);
      const fails = Number(row.fails ?? 0);
      const verifyPass = Number(row.verify_pass ?? 0);
      const verifyTotal = Number(row.verify_total ?? 0);
      const avgSecRaw = row.avg_sec === null || row.avg_sec === undefined ? null : Number(row.avg_sec);
      const xp = wins * 25 + verifyPass * 10 + totalJobs * 5;
      stats[String(row.member_id)] = {
        totalJobs,
        wins,
        fails,
        verifyPass,
        verifyTotal,
        verifyRate: verifyTotal > 0 ? Math.round((verifyPass / verifyTotal) * 100) : null,
        avgSec: avgSecRaw !== null && Number.isFinite(avgSecRaw) ? Math.max(0, Math.round(avgSecRaw)) : null,
        xp,
        level: 1 + Math.floor(xp / 100),
        xpProgress: xp % 100,
      };
    }
    return stats;
  }

  getMemberDimensionStats() {
    const jobs = this.db.prepare("SELECT member_id, requested_role, allowed_files_json, status, verify_exit_code, started_at, finished_at FROM jobs WHERE status IN ('completed','merged','kept','failed')").all();
    const groups = new Map();
    for (const job of jobs) {
      let files = safeParseJson(job.allowed_files_json, []);
      const primaryExt = Array.isArray(files) ? (path.extname(String(files.find((f) => typeof f === 'string' && !String(f).endsWith('/')) || '')).toLowerCase() || 'any') : 'any';
      const role = String(job.requested_role || 'any').toLowerCase();
      const key = `${job.member_id}\0${role}\0${primaryExt}`;
      const group = groups.get(key) ?? { memberId: String(job.member_id), role, ext: primaryExt, totalJobs: 0, wins: 0, fails: 0, verifyPass: 0, verifyTotal: 0, preVerifyFails: 0, seconds: [] };
      group.totalJobs++;
      if (['completed','merged','kept'].includes(job.status) && (job.verify_exit_code === null || Number(job.verify_exit_code) === 0)) group.wins++;
      if (job.status === 'failed') group.fails++;
      if (job.verify_exit_code !== null) { group.verifyTotal++; if (Number(job.verify_exit_code) === 0) group.verifyPass++; }
      else if (job.status === 'failed') { group.preVerifyFails++; }
      if (job.started_at && job.finished_at) { const sec = (Date.parse(job.finished_at) - Date.parse(job.started_at)) / 1000; if (Number.isFinite(sec)) group.seconds.push(sec); }
      groups.set(key, group);
    }
    return [...groups.values()].map(({ seconds, preVerifyFails, ...g }) => {
      const effectiveVerifyTotal = g.verifyTotal + preVerifyFails;
      return {
        ...g,
        verifyRate: g.verifyTotal > 0 ? Math.round((g.verifyPass / effectiveVerifyTotal) * 100) : null,
        winRate: g.totalJobs > 0 ? Math.round((g.wins / g.totalJobs) * 100) : null,
        avgSec: seconds.length ? Math.max(0, Math.round(seconds.reduce((a,b)=>a+b,0)/seconds.length)) : null,
      };
    });
  }

  nextQueueSeq() {
    const row = this.db.prepare('SELECT COALESCE(MAX(queue_seq), 0) + 1 AS seq FROM jobs').get();
    return Number(row?.seq ?? 1);
  }

  createJob(job) {
    const baseArgs = [
      job.id,
      job.title,
      job.memberId,
      job.driver,
      job.requestedRole ?? null,
      job.allowFallback === false ? 0 : 1,
      JSON.stringify(job.attempts ?? []),
      job.errorKind ?? null,
      job.repoPath,
      job.workingDir,
      job.worktreePath ?? null,
      job.branchName ?? null,
      job.baseBranch ?? null,
      job.baseCommit ?? null,
      job.isolation,
      job.permissionMode,
      job.model ?? null,
      job.prompt,
      job.allowedFilesJson ?? null,
      job.waveId ?? null,
      job.parentTitle ?? null,
      job.team ? JSON.stringify(job.team) : null,
      job.verifyCommand ?? null,
      job.status,
      job.sessionId ?? null,
      job.summary ?? null,
      job.errorMessage ?? null,
      job.exitCode ?? null,
      job.verifyExitCode ?? null,
      job.verifyOutput ?? null,
      job.verifiedTree ?? null,
      job.finalizeStrategy ?? null,
      job.mergedCommit ?? null,
      job.usage ? JSON.stringify(job.usage) : null,
      Number(job.queuePriority ?? 50),
      Number(job.queueSeq ?? 0),
      job.notBefore ?? null,
      job.ownerPid ?? null,
      job.lastActivityAt ?? null,
      job.blockedReason ?? null,
      job.dispatchOpts ? JSON.stringify(job.dispatchOpts) : null,
      job.changedFilesCount ?? 0,
      job.createdAt,
      job.startedAt ?? null,
      job.finishedAt ?? null,
      job.updatedAt,
    ];
    const isQueued = job.status === 'queued';
    const sql = isQueued
      ? `
        INSERT INTO jobs (
          id, title, member_id, driver, requested_role, allow_fallback, attempts_json, error_kind,
          repo_path, working_dir, worktree_path, branch_name, base_branch, base_commit,
          isolation, permission_mode, model, prompt, allowed_files_json, wave_id, parent_title, team_json, verify_command,
          status, session_id, summary, error_message, exit_code, verify_exit_code, verify_output,
          verified_tree, finalize_strategy, merged_commit, usage_json,
          queue_priority, queue_seq, not_before, owner_pid, last_activity_at, blocked_reason, dispatch_opts_json,
          changed_files_count, created_at, started_at, finished_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?
        )
      `
      : `
        INSERT INTO jobs (
          id, title, member_id, driver, requested_role, allow_fallback, attempts_json, error_kind,
          repo_path, working_dir, worktree_path, branch_name, base_branch, base_commit,
          isolation, permission_mode, model, prompt, allowed_files_json, wave_id, parent_title, team_json, verify_command,
          status, session_id, summary, error_message, exit_code, verify_exit_code, verify_output,
          verified_tree, finalize_strategy, merged_commit, usage_json,
          queue_priority, queue_seq, not_before, owner_pid, last_activity_at, blocked_reason, dispatch_opts_json,
          changed_files_count, created_at, started_at, finished_at, updated_at
        ) SELECT
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM jobs WHERE member_id = ? AND status IN ('running', 'verifying'))
           < (SELECT max_concurrency FROM crew_members WHERE id = ? AND enabled = 1)
      `;
    const inserted = this.db.prepare(sql).run(...(isQueued ? baseArgs : [...baseArgs, job.memberId, job.memberId]));
    return inserted.changes ? this.getJob(job.id) : null;
  }

  claimQueuedJob(jobId, memberId, driver, ownerPid, nowIso) {
    const res = this.db
      .prepare(`
        UPDATE jobs
           SET status = 'running',
               member_id = ?,
               driver = ?,
               owner_pid = ?,
               started_at = COALESCE(started_at, ?),
               last_activity_at = ?,
               blocked_reason = NULL,
               not_before = NULL,
               updated_at = ?
         WHERE id = ? AND status = 'queued'
           AND (SELECT COUNT(*) FROM jobs WHERE member_id = ? AND status IN ('running', 'verifying'))
             < (SELECT max_concurrency FROM crew_members WHERE id = ? AND enabled = 1)
      `)
      .run(memberId, driver, ownerPid, nowIso, nowIso, nowIso, jobId, memberId, memberId);
    return Number(res.changes ?? 0) > 0 ? this.getJob(jobId) : null;
  }

  deleteUnstartedQueuedJob(jobId) {
    const res = this.db
      .prepare("DELETE FROM jobs WHERE id = ? AND status = 'queued' AND worktree_path IS NULL")
      .run(jobId);
    return Number(res.changes ?? 0) > 0;
  }

  listQueuedJobs() {
    return this.db
      .prepare("SELECT * FROM jobs WHERE status = 'queued' ORDER BY queue_priority ASC, queue_seq ASC, created_at ASC")
      .all()
      .map(mapJobRow);
  }

  listActiveExecutionJobs() {
    return this.db
      .prepare("SELECT * FROM jobs WHERE status IN ('running', 'verifying')")
      .all()
      .map(mapJobRow);
  }

  listJobsByWave(waveId) {
    return this.db
      .prepare('SELECT * FROM jobs WHERE wave_id = ? ORDER BY created_at ASC, id ASC')
      .all(waveId)
      .map(mapJobRow);
  }

  listJobsHoldingWorktreeLeases() {
    return this.db
      .prepare(
        `SELECT * FROM jobs
          WHERE status IN ('running', 'verifying')
             OR (worktree_path IS NOT NULL AND team_json IS NOT NULL AND json_extract(team_json, '$.stage') = 'awaiting_decision')`,
      )
      .all()
      .map(mapJobRow);
  }

  listAllJobsForGc() {
    return this.db
      .prepare('SELECT id, status, isolation, worktree_path, repo_path, branch_name, team_json, updated_at, finished_at FROM jobs')
      .all()
      .map((row) => ({
        id: String(row.id),
        status: String(row.status),
        isolation: String(row.isolation),
        worktreePath: row.worktree_path ? String(row.worktree_path) : null,
        repoPath: String(row.repo_path),
        branchName: row.branch_name ? String(row.branch_name) : null,
        team: safeParseJson(row.team_json, null),
        updatedAt: String(row.updated_at),
        finishedAt: row.finished_at ? String(row.finished_at) : null,
      }));
  }

  addWaveNote({ waveId, jobId = null, memberId = null, kind = 'note', content }) {
    const cleanWave = String(waveId || '').trim();
    const cleanContent = String(content || '').trim();
    if (!cleanWave) throw new Error('waveId is required.');
    if (!cleanContent) throw new Error('content is required.');
    const createdAt = new Date().toISOString();
    const res = this.db
      .prepare('INSERT INTO wave_notes (wave_id, job_id, member_id, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(cleanWave, jobId ?? null, memberId ?? null, String(kind || 'note').trim() || 'note', cleanContent.slice(0, 4000), createdAt);
    return {
      id: Number(res.lastInsertRowid),
      waveId: cleanWave,
      jobId: jobId ?? null,
      memberId: memberId ?? null,
      kind: String(kind || 'note').trim() || 'note',
      content: cleanContent.slice(0, 4000),
      createdAt,
    };
  }

  listWaveNotes(waveId, limit = 50) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const rows = this.db
      .prepare(
        `SELECT id, wave_id, job_id, member_id, kind, content, created_at
           FROM wave_notes
          WHERE wave_id = ?
          ORDER BY id DESC
          LIMIT ?`,
      )
      .all(String(waveId || '').trim(), safeLimit);
    return rows.reverse().map((row) => ({
      id: Number(row.id),
      waveId: String(row.wave_id),
      jobId: row.job_id ? String(row.job_id) : null,
      memberId: row.member_id ? String(row.member_id) : null,
      kind: String(row.kind),
      content: String(row.content),
      createdAt: String(row.created_at),
    }));
  }

  updateJob(id, patch, expectedTeam) {
    const columnMap = {
      title: 'title',
      memberId: 'member_id',
      driver: 'driver',
      requestedRole: 'requested_role',
      errorKind: 'error_kind',
      repoPath: 'repo_path',
      workingDir: 'working_dir',
      worktreePath: 'worktree_path',
      branchName: 'branch_name',
      baseBranch: 'base_branch',
      baseCommit: 'base_commit',
      isolation: 'isolation',
      permissionMode: 'permission_mode',
      model: 'model',
      prompt: 'prompt',
      allowedFilesJson: 'allowed_files_json',
      waveId: 'wave_id',
      parentTitle: 'parent_title',
      verifyCommand: 'verify_command',
      status: 'status',
      sessionId: 'session_id',
      summary: 'summary',
      errorMessage: 'error_message',
      exitCode: 'exit_code',
      verifyExitCode: 'verify_exit_code',
      verifyOutput: 'verify_output',
      verifiedTree: 'verified_tree',
      finalizeStrategy: 'finalize_strategy',
      mergedCommit: 'merged_commit',
      queuePriority: 'queue_priority',
      queueSeq: 'queue_seq',
      notBefore: 'not_before',
      ownerPid: 'owner_pid',
      lastActivityAt: 'last_activity_at',
      blockedReason: 'blocked_reason',
      changedFilesCount: 'changed_files_count',
      startedAt: 'started_at',
      finishedAt: 'finished_at',
      updatedAt: 'updated_at',
    };

    const sets = [];
    const values = [];

    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (key === 'allowFallback') {
        sets.push('allow_fallback = ?');
        values.push(value ? 1 : 0);
        continue;
      }
      if (key === 'attempts') {
        sets.push('attempts_json = ?');
        values.push(JSON.stringify(value));
        continue;
      }
      if (key === 'team') {
        sets.push('team_json = ?');
        values.push(value ? JSON.stringify(value) : null);
        continue;
      }
      if (key === 'usage') {
        sets.push('usage_json = ?');
        values.push(value ? JSON.stringify(value) : null);
        continue;
      }
      if (key === 'dispatchOpts') {
        sets.push('dispatch_opts_json = ?');
        values.push(value ? JSON.stringify(value) : null);
        continue;
      }
      const col = columnMap[key];
      if (!col) continue;
      sets.push(`${col} = ?`);
      values.push(value);
    }

    if (!('updatedAt' in patch)) {
      sets.push('updated_at = ?');
      values.push(new Date().toISOString());
    }

    if (sets.length > 0) {
      values.push(id);
      const compareTeam = expectedTeam !== undefined;
      if (compareTeam) values.push(JSON.stringify(expectedTeam));
      const result = this.db
        .prepare(`UPDATE jobs SET ${sets.join(', ')} WHERE id = ?${compareTeam ? ' AND team_json = ?' : ''}`)
        .run(...values);
      if (compareTeam && !result.changes) return null;
    }

    const updated = this.getJob(id);
    if (!updated) throw new Error(`Job not found: ${id}`);
    return updated;
  }

  getJob(id) {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    return row ? mapJobRow(row) : null;
  }

  listActiveTeamMissions() {
    return this.db.prepare(`SELECT * FROM jobs WHERE team_json IS NOT NULL
      AND json_extract(team_json, '$.kind') = 'root'
      AND json_extract(team_json, '$.stage') IN ('preflight', 'editing', 'verifying', 'reviewing', 'editor_response', 'testing', 'merging')`).all().map(mapJobRow);
  }

  listJobs(filter = {}) {
    const clauses = [];
    const params = [];

    if (filter.status && filter.status !== 'all') {
      if (filter.status === 'active') {
        clauses.push("status IN ('queued', 'running', 'verifying')");
      } else {
        clauses.push('status = ?');
        params.push(filter.status);
      }
    }

    const memberFilter = filter.memberId || filter.agent;
    if (memberFilter && memberFilter !== 'all') {
      clauses.push('member_id = ?');
      params.push(memberFilter);
    }

    if (filter.search && filter.search.trim().length > 0) {
      clauses.push('(LOWER(title) LIKE ? OR LOWER(id) LIKE ? OR LOWER(prompt) LIKE ?)');
      const term = `%${filter.search.trim().toLowerCase()}%`;
      params.push(term, term, term);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(Number(filter.limit) || 100, 1), 500);
    params.push(limit);

    const rows = this.db
      .prepare(`SELECT * FROM jobs ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params);
    return rows.map(mapJobRow);
  }

  appendEvent(event) {
    const res = this.db
      .prepare('INSERT INTO job_events (job_id, ts, kind, text, data_json) VALUES (?, ?, ?, ?, ?)')
      .run(
        event.jobId,
        event.ts,
        event.kind,
        event.text,
        event.data ? JSON.stringify(event.data) : null,
      );
    return {
      seq: Number(res.lastInsertRowid),
      ...event,
    };
  }

  getEvents(jobId, afterId = 0, limit = 200) {
    const safeLimit = Math.min(Math.max(Number(limit) || 200, 1), 1000);
    const rows = this.db
      .prepare(
        `SELECT id, job_id, ts, kind, text, data_json
         FROM job_events
         WHERE job_id = ? AND id > ?
         ORDER BY id DESC
         LIMIT ?`,
      )
      .all(jobId, Number(afterId) || 0, safeLimit);

    return rows.reverse().map((row) => ({
      seq: Number(row.id),
      jobId: String(row.job_id),
      ts: String(row.ts),
      kind: String(row.kind),
      text: String(row.text),
      data: row.data_json ? safeParseJson(row.data_json, undefined) : undefined,
    }));
  }

  nextMergeQueueSeq() {
    const row = this.db.prepare('SELECT COALESCE(MAX(queue_seq), 0) + 1 AS seq FROM merge_queue').get();
    return Number(row?.seq ?? 1);
  }

  createMergeQueueItem(item) {
    this.db
      .prepare(`
        INSERT INTO merge_queue (
          id, job_id, repo_path, target_branch, strategy, commit_message,
          allow_branch_switch, reverify, priority, queue_seq, status, rebased,
          pre_rebase_base, rebased_onto, rebased_commit, merged_commit,
          verify_exit_code, verify_output, conflict_files_json, error_kind,
          error_message, owner_pid, created_at, started_at, finished_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?
        )
      `)
      .run(
        item.id,
        item.jobId,
        item.repoPath,
        item.targetBranch,
        item.strategy ?? 'merge',
        item.commitMessage ?? null,
        item.allowBranchSwitch ? 1 : 0,
        item.reverify === false ? 0 : 1,
        Number(item.priority ?? 50),
        Number(item.queueSeq ?? 0),
        item.status ?? 'queued',
        item.rebased ? 1 : 0,
        item.preRebaseBase ?? null,
        item.rebasedOnto ?? null,
        item.rebasedCommit ?? null,
        item.mergedCommit ?? null,
        item.verifyExitCode ?? null,
        item.verifyOutput ?? null,
        JSON.stringify(item.conflictFiles ?? []),
        item.errorKind ?? null,
        item.errorMessage ?? null,
        item.ownerPid ?? null,
        item.createdAt,
        item.startedAt ?? null,
        item.finishedAt ?? null,
        item.updatedAt,
      );
    return this.getMergeQueueItem(item.id);
  }

  getMergeQueueItem(id) {
    const row = this.db.prepare('SELECT * FROM merge_queue WHERE id = ?').get(id);
    return row ? mapMergeQueueRow(row) : null;
  }

  getLatestMergeQueueItemByJob(jobId) {
    const row = this.db
      .prepare('SELECT * FROM merge_queue WHERE job_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(jobId);
    return row ? mapMergeQueueRow(row) : null;
  }

  listMergeQueue(filter = {}) {
    const clauses = [];
    const params = [];
    if (filter.repoPath) {
      clauses.push('repo_path = ?');
      params.push(filter.repoPath);
    }
    if (filter.status && filter.status !== 'all') {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    if (filter.jobId) {
      clauses.push('job_id = ?');
      params.push(filter.jobId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(Number(filter.limit) || 100, 1), 500);
    params.push(limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM merge_queue ${where}
          ORDER BY CASE status WHEN 'rebasing' THEN 0 WHEN 'verifying' THEN 0 WHEN 'merging' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END ASC,
                   priority ASC, queue_seq ASC, created_at DESC
          LIMIT ?`,
      )
      .all(...params);
    return rows.map(mapMergeQueueRow);
  }

  hasActiveMergeQueueItem(jobId) {
    const row = this.db
      .prepare("SELECT 1 AS found FROM merge_queue WHERE job_id = ? AND status IN ('queued', 'rebasing', 'verifying', 'merging') LIMIT 1")
      .get(jobId);
    return Boolean(row);
  }

  listActiveMergeQueueJobIds() {
    const rows = this.db
      .prepare("SELECT DISTINCT job_id FROM merge_queue WHERE status IN ('queued', 'rebasing', 'verifying', 'merging')")
      .all();
    return new Set(rows.map((r) => String(r.job_id)));
  }

  listQueuedMergeRepos() {
    const rows = this.db
      .prepare("SELECT DISTINCT repo_path FROM merge_queue WHERE status = 'queued'")
      .all();
    return rows.map((r) => String(r.repo_path));
  }

  claimNextMergeItem(repoPath, ownerPid) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const busy = this.db
        .prepare("SELECT id FROM merge_queue WHERE repo_path = ? AND status IN ('rebasing', 'verifying', 'merging') LIMIT 1")
        .get(repoPath);
      if (busy) {
        this.db.exec('COMMIT');
        return null;
      }
      const next = this.db
        .prepare(
          `SELECT id FROM merge_queue
            WHERE repo_path = ? AND status = 'queued'
            ORDER BY priority ASC, queue_seq ASC
            LIMIT 1`,
        )
        .get(repoPath);
      if (!next) {
        this.db.exec('COMMIT');
        return null;
      }
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE merge_queue
              SET status = 'rebasing', owner_pid = ?, started_at = ?, updated_at = ?
            WHERE id = ? AND status = 'queued'`,
        )
        .run(ownerPid, now, now, next.id);
      this.db.exec('COMMIT');
      return this.getMergeQueueItem(String(next.id));
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback error
      }
      throw err;
    }
  }

  updateMergeQueueItem(id, patch) {
    const columnMap = {
      status: 'status',
      strategy: 'strategy',
      commitMessage: 'commit_message',
      priority: 'priority',
      queueSeq: 'queue_seq',
      preRebaseBase: 'pre_rebase_base',
      rebasedOnto: 'rebased_onto',
      rebasedCommit: 'rebased_commit',
      mergedCommit: 'merged_commit',
      verifyExitCode: 'verify_exit_code',
      verifyOutput: 'verify_output',
      errorKind: 'error_kind',
      errorMessage: 'error_message',
      ownerPid: 'owner_pid',
      startedAt: 'started_at',
      finishedAt: 'finished_at',
      updatedAt: 'updated_at',
    };
    const sets = [];
    const values = [];
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (key === 'allowBranchSwitch') {
        sets.push('allow_branch_switch = ?');
        values.push(value ? 1 : 0);
        continue;
      }
      if (key === 'reverify') {
        sets.push('reverify = ?');
        values.push(value ? 1 : 0);
        continue;
      }
      if (key === 'rebased') {
        sets.push('rebased = ?');
        values.push(value ? 1 : 0);
        continue;
      }
      if (key === 'conflictFiles') {
        sets.push('conflict_files_json = ?');
        values.push(JSON.stringify(value ?? []));
        continue;
      }
      const col = columnMap[key];
      if (!col) continue;
      sets.push(`${col} = ?`);
      values.push(value);
    }
    if (!('updatedAt' in patch)) {
      sets.push('updated_at = ?');
      values.push(new Date().toISOString());
    }
    if (sets.length > 0) {
      values.push(id);
      this.db.prepare(`UPDATE merge_queue SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    }
    const updated = this.getMergeQueueItem(id);
    if (!updated) throw new Error(`Merge queue item not found: ${id}`);
    return updated;
  }

  listInterruptedMergeItems() {
    return this.db
      .prepare("SELECT * FROM merge_queue WHERE status IN ('rebasing', 'verifying', 'merging')")
      .all()
      .map(mapMergeQueueRow);
  }

  appendInboxEntry({
    repoPath,
    sessionKey = null,
    waveId = null,
    jobId = null,
    mergeItemId = null,
    kind,
    title,
    summary,
    decisionId = null,
    data = null,
    createdAt = new Date().toISOString(),
  }) {
    const cleanRepo = canonicalPath(repoPath);
    const cleanTitle = String(title || kind || 'update').slice(0, 160);
    const cleanSummary = String(summary || '').slice(0, 300);
    const info = this.db
      .prepare(
        `INSERT INTO crew_inbox (
          repo_path, session_key, wave_id, job_id, merge_item_id,
          kind, title, summary, decision_id, data_json, created_at, acked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        cleanRepo,
        sessionKey ? String(sessionKey) : null,
        waveId ? String(waveId) : null,
        jobId ? String(jobId) : null,
        mergeItemId ? String(mergeItemId) : null,
        String(kind),
        cleanTitle,
        cleanSummary,
        decisionId ? String(decisionId) : null,
        data === null || data === undefined ? null : JSON.stringify(data),
        createdAt,
      );
    const row = this.db.prepare('SELECT * FROM crew_inbox WHERE id = ?').get(Number(info.lastInsertRowid));
    return row ? mapInboxRow(row) : null;
  }

  listInbox({ repoPath, sessionKey, waveId, jobId, unackedOnly = true, afterId = 0, limit = 50 } = {}) {
    const clauses = [];
    const params = [];
    if (unackedOnly) clauses.push('acked_at IS NULL');
    if (repoPath) {
      clauses.push('repo_path = ?');
      params.push(canonicalPath(repoPath));
    }
    if (sessionKey) {
      clauses.push('session_key = ?');
      params.push(String(sessionKey));
    }
    if (waveId) {
      clauses.push('wave_id = ?');
      params.push(String(waveId));
    }
    if (jobId) {
      clauses.push('job_id = ?');
      params.push(String(jobId));
    }
    if (Number.isInteger(Number(afterId)) && Number(afterId) > 0) {
      clauses.push('id > ?');
      params.push(Number(afterId));
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const cap = Math.min(Math.max(Number(limit) || 50, 1), 200);
    params.push(cap);
    return this.db
      .prepare(`SELECT * FROM crew_inbox ${where} ORDER BY id DESC LIMIT ?`)
      .all(...params)
      .map(mapInboxRow)
      .reverse();
  }

  ackInbox({ ids, jobId, waveId, repoPath, sessionKey, upToId } = {}) {
    const clauses = ['acked_at IS NULL'];
    const params = [];
    const cleanIds = Array.isArray(ids)
      ? ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
      : [];
    if (cleanIds.length > 0) {
      clauses.push(`id IN (${cleanIds.map(() => '?').join(', ')})`);
      params.push(...cleanIds);
    }
    if (jobId) {
      clauses.push('job_id = ?');
      params.push(String(jobId));
    }
    if (waveId) {
      clauses.push('wave_id = ?');
      params.push(String(waveId));
    }
    if (repoPath) {
      clauses.push('repo_path = ?');
      params.push(canonicalPath(repoPath));
    }
    if (sessionKey) {
      clauses.push('session_key = ?');
      params.push(String(sessionKey));
    }
    if (Number.isInteger(Number(upToId)) && Number(upToId) > 0) {
      clauses.push('id <= ?');
      params.push(Number(upToId));
    }
    if (clauses.length === 1) {
      return { acked: 0 };
    }
    const now = new Date().toISOString();
    const res = this.db
      .prepare(`UPDATE crew_inbox SET acked_at = ? WHERE ${clauses.join(' AND ')}`)
      .run(now, ...params);
    return { acked: Number(res.changes ?? 0) };
  }

  hasInboxKindForWave(waveId, kind, sinceIso = null) {
    if (!waveId || !kind) return false;
    if (sinceIso) {
      const row = this.db
        .prepare('SELECT 1 FROM crew_inbox WHERE wave_id = ? AND kind = ? AND created_at >= ? LIMIT 1')
        .get(String(waveId), String(kind), String(sinceIso));
      return Boolean(row);
    }
    const row = this.db
      .prepare('SELECT 1 FROM crew_inbox WHERE wave_id = ? AND kind = ? LIMIT 1')
      .get(String(waveId), String(kind));
    return Boolean(row);
  }

  pruneAckedInbox(maxAgeDays = 7) {
    const days = Math.max(0, Number(maxAgeDays) || 0);
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    const res = this.db
      .prepare('DELETE FROM crew_inbox WHERE acked_at IS NOT NULL AND acked_at <= ?')
      .run(cutoff);
    return Number(res.changes ?? 0);
  }

  close() {
    this.db.close();
  }
}

export function resolveDefaultDataDir() {
  return process.env.ZCREW_DATA_DIR
    ? path.resolve(process.env.ZCREW_DATA_DIR)
    : path.join(os.homedir(), '.z-crew');
}

export function writePromptFile(dataDir, jobId, turn, content) {
  const dir = path.join(dataDir, 'prompts');
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${jobId}-turn-${turn}.md`);
  fs.writeFileSync(filePath, content, 'utf8');
  return filePath;
}

export function appendRawLog(dataDir, jobId, chunk) {
  const dir = path.join(dataDir, 'logs');
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${jobId}.log`);
  fs.appendFileSync(filePath, chunk, 'utf8');
}
