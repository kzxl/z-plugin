import fs from 'node:fs';
import path from 'node:path';
import { isTeamActive } from './team-workflow.mjs';

function pathSizeBytes(targetPath) {
  try {
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink()) return 0;
    if (!stat.isDirectory()) return stat.size;
    let total = 0;
    for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
      total += pathSizeBytes(path.join(targetPath, entry.name));
    }
    return total;
  } catch {
    return 0;
  }
}

function isProtectedJob(job, activeMergeJobIds) {
  if (!job) return false;
  if (['queued', 'running', 'verifying'].includes(job.status)) return true;
  if (isTeamActive(job.team) || job.team?.stage === 'awaiting_decision') return true;
  if (activeMergeJobIds?.has(job.id)) return true;
  return false;
}

function isTerminalFinalized(job, activeMergeJobIds) {
  return Boolean(job) && ['merged', 'kept', 'discarded', 'cancelled'].includes(job.status) && !isProtectedJob(job, activeMergeJobIds);
}

function jobTimestampMs(job) {
  const iso = job?.finishedAt || job?.updatedAt || null;
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : 0;
}

function extractJobIdFromLog(name) {
  return name.endsWith('.log') ? name.slice(0, -4) : null;
}

function extractJobIdFromPrompt(name) {
  const match = name.match(/^(.+)-turn-\d+\.md$/);
  return match ? match[1] : null;
}

export async function runArtifactGc(db, options = {}) {
  const maxAgeDays = options.maxAgeDays === undefined ? 7 : Math.max(0, Number(options.maxAgeDays) || 0);
  const dryRun = Boolean(options.dryRun);
  const cutoffMs = Date.now() - maxAgeDays * 86_400_000;
  const jobsById = new Map(db.listAllJobsForGc().map((j) => [j.id, j]));
  const activeMergeJobIds =
    typeof db.listActiveMergeQueueJobIds === 'function' ? db.listActiveMergeQueueJobIds() : new Set();

  const removedWorktrees = [];
  const removedLogs = [];
  const removedPrompts = [];
  let skippedActive = 0;
  let bytesReclaimed = 0;

  const worktreesDir = path.join(db.dataDir, 'worktrees');
  if (fs.existsSync(worktreesDir)) {
    for (const entry of fs.readdirSync(worktreesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.join(worktreesDir, entry.name);
      const job = jobsById.get(entry.name);
      if (job && !isTerminalFinalized(job, activeMergeJobIds)) {
        skippedActive++;
        continue;
      }
      let eligible = false;
      if (!job) {
        try {
          eligible = fs.statSync(fullPath).mtimeMs <= cutoffMs;
        } catch {
          eligible = false;
        }
      } else {
        eligible = jobTimestampMs(job) <= cutoffMs;
      }
      if (!eligible) continue;
      bytesReclaimed += pathSizeBytes(fullPath);
      if (!dryRun) {
        fs.rmSync(fullPath, { recursive: true, force: true });
      }
      removedWorktrees.push(entry.name);
    }
  }

  const logsDir = path.join(db.dataDir, 'logs');
  if (fs.existsSync(logsDir)) {
    for (const entry of fs.readdirSync(logsDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const jobId = extractJobIdFromLog(entry.name);
      if (!jobId) continue;
      const fullPath = path.join(logsDir, entry.name);
      const job = jobsById.get(jobId);
      if (job && isProtectedJob(job, activeMergeJobIds)) {
        skippedActive++;
        continue;
      }
      let eligible = false;
      if (!job) {
        try {
          eligible = fs.statSync(fullPath).mtimeMs <= cutoffMs;
        } catch {
          eligible = false;
        }
      } else {
        eligible = isTerminalFinalized(job, activeMergeJobIds) && jobTimestampMs(job) <= cutoffMs;
      }
      if (!eligible) continue;
      bytesReclaimed += pathSizeBytes(fullPath);
      if (!dryRun) fs.rmSync(fullPath, { force: true });
      removedLogs.push(entry.name);
    }
  }

  const promptsDir = path.join(db.dataDir, 'prompts');
  if (fs.existsSync(promptsDir)) {
    for (const entry of fs.readdirSync(promptsDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const jobId = extractJobIdFromPrompt(entry.name);
      if (!jobId) continue;
      const fullPath = path.join(promptsDir, entry.name);
      const job = jobsById.get(jobId);
      if (job && isProtectedJob(job, activeMergeJobIds)) {
        skippedActive++;
        continue;
      }
      let eligible = false;
      if (!job) {
        try {
          eligible = fs.statSync(fullPath).mtimeMs <= cutoffMs;
        } catch {
          eligible = false;
        }
      } else {
        eligible = isTerminalFinalized(job, activeMergeJobIds) && jobTimestampMs(job) <= cutoffMs;
      }
      if (!eligible) continue;
      bytesReclaimed += pathSizeBytes(fullPath);
      if (!dryRun) fs.rmSync(fullPath, { force: true });
      removedPrompts.push(entry.name);
    }
  }

  let prunedInbox = 0;
  if (!dryRun && typeof db.pruneAckedInbox === 'function') {
    prunedInbox = db.pruneAckedInbox(maxAgeDays);
  }

  return {
    dryRun,
    maxAgeDays,
    removedWorktrees,
    removedLogs,
    removedPrompts,
    prunedInbox,
    skippedActive,
    bytesReclaimed,
  };
}
