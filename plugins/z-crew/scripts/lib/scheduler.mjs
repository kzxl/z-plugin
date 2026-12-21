import path from 'node:path';
import { normalizeAllowedFiles } from './git-worktree.mjs';

function canonicalRepoPath(repoPath) {
  const resolved = path.resolve(String(repoPath || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function pathsOverlap(scopeA, scopeB) {
  const normA = normalizeAllowedFiles(scopeA);
  const normB = normalizeAllowedFiles(scopeB);
  // Empty scope on an editable job means full-repo write lease.
  if (normA.length === 0 || normB.length === 0) return true;
  const ci = process.platform === 'win32';
  const aList = ci ? normA.map((p) => p.toLowerCase()) : normA;
  const bList = ci ? normB.map((p) => p.toLowerCase()) : normB;

  for (const a of aList) {
    for (const b of bList) {
      if (a === b) return true;
      if (a.endsWith('/') && b.startsWith(a)) return true;
      if (b.endsWith('/') && a.startsWith(b)) return true;
    }
  }
  return false;
}

export function findPathLeaseConflict(candidateJob, activeJobs) {
  if (!candidateJob || candidateJob.permissionMode === 'read_only' || candidateJob.dispatchOpts?.allowOverlap) {
    return null;
  }
  const candRepo = canonicalRepoPath(candidateJob.repoPath);
  for (const active of activeJobs) {
    if (!active || active.id === candidateJob.id) continue;
    if (active.permissionMode === 'read_only' || active.dispatchOpts?.allowOverlap) continue;
    if (canonicalRepoPath(active.repoPath) !== candRepo) continue;
    if (pathsOverlap(candidateJob.allowedFiles, active.allowedFiles)) {
      return active.id;
    }
  }
  return null;
}

export class CrewScheduler {
  constructor(engine) {
    this.engine = engine;
    this.draining = false;
    this.pendingKick = false;
    this.drainPromise = null;
    this.wakeTimer = null;
    this.highPriorityStreak = 0;
    this.MAX_HIGH_STREAK = 3;
  }

  kick() {
    if (this.engine.stopping) return;
    if (this.draining) {
      this.pendingKick = true;
      return;
    }
    void this.drain();
  }

  scheduleWakeup(targetMs) {
    if (this.engine.stopping) return;
    if (this.wakeTimer) {
      clearTimeout(this.wakeTimer);
      this.wakeTimer = null;
    }
    const waitMs = Math.min(Math.max(targetMs - Date.now() + 25, 50), 60_000);
    this.wakeTimer = setTimeout(() => {
      this.wakeTimer = null;
      this.kick();
    }, waitMs);
    this.wakeTimer.unref?.();
  }

  stop() {
    if (this.wakeTimer) {
      clearTimeout(this.wakeTimer);
      this.wakeTimer = null;
    }
    this.pendingKick = false;
  }

  orderWithFairness(queued) {
    if (this.highPriorityStreak < this.MAX_HIGH_STREAK) return queued;
    const normalIdx = queued.findIndex((j) => (j.queuePriority ?? 50) >= 50);
    if (normalIdx <= 0) return queued;
    const reordered = queued.slice();
    const [picked] = reordered.splice(normalIdx, 1);
    reordered.unshift(picked);
    return reordered;
  }

  async drain() {
    if (this.engine.stopping) return;
    if (this.draining) {
      this.pendingKick = true;
      return this.drainPromise;
    }
    this.draining = true;
    this.drainPromise = this._drainLoop().finally(() => {
      this.draining = false;
      this.drainPromise = null;
    });
    return this.drainPromise;
  }

  async _drainLoop() {
    do {
      this.pendingKick = false;
      if (this.engine.stopping) break;

      const queued = this.orderWithFairness(this.engine.db.listQueuedJobs());
      if (queued.length === 0) break;

      const activeJobs = this.engine.db.listJobsHoldingWorktreeLeases();
      const roster = await this.engine.listRoster(false);
      const rosterById = new Map(roster.map((m) => [m.id, m]));
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      let earliestWakeMs = null;

      const noteWake = (iso) => {
        const ms = Date.parse(iso || '');
        if (Number.isFinite(ms) && ms > nowMs) {
          earliestWakeMs = earliestWakeMs === null ? ms : Math.min(earliestWakeMs, ms);
        }
      };

      for (const job of queued) {
        if (this.engine.stopping) break;
        if (job.team?.kind === 'root' && !['editing', 'editor_response'].includes(job.team.stage)) {
          continue;
        }

        if (job.notBefore) {
          const nbMs = Date.parse(job.notBefore);
          if (Number.isFinite(nbMs) && nbMs > nowMs) {
            noteWake(job.notBefore);
            continue;
          }
        }

        const leaseConflict = findPathLeaseConflict(job, activeJobs);
        if (leaseConflict) {
          const reason = `path_lease_conflict: ${leaseConflict}`;
          if (job.blockedReason !== reason) {
            this.engine.updateAndEmitJob(job.id, { blockedReason: reason });
          }
          continue;
        }

        const resolution = this.engine.resolveCandidateForQueued(job, roster, rosterById);
        if (resolution.permanent) {
          this.engine.updateAndEmitJob(job.id, {
            status: 'failed',
            errorKind: resolution.errorKind || 'unavailable',
            errorMessage: resolution.reason,
            blockedReason: resolution.reason,
            ownerPid: null,
            finishedAt: new Date().toISOString(),
          });
          this.engine.emitAndStoreEvent(job.id, 'error', resolution.reason);
          continue;
        }

        if (!resolution.member) {
          if (job.blockedReason !== resolution.reason) {
            this.engine.updateAndEmitJob(job.id, { blockedReason: resolution.reason });
          }
          if (resolution.wakeAt) noteWake(resolution.wakeAt);
          continue;
        }

        const claimed = this.engine.db.claimQueuedJob(
          job.id,
          resolution.member.id,
          resolution.member.driver,
          process.pid,
          nowIso,
        );
        if (!claimed) {
          const reason = `busy (slot taken)`;
          if (job.blockedReason !== reason) this.engine.updateAndEmitJob(job.id, { blockedReason: reason });
          continue;
        }

        this.engine.emit('job_updated', claimed);
        resolution.member.activeJobs = (resolution.member.activeJobs ?? 0) + 1;
        activeJobs.push(claimed);
        this.highPriorityStreak = (claimed.queuePriority ?? 50) < 50 ? this.highPriorityStreak + 1 : 0;

        void this.engine.startClaimedJob(claimed, resolution);
      }

      if (earliestWakeMs !== null) {
        this.scheduleWakeup(earliestWakeMs);
      }
    } while (this.pendingKick && !this.engine.stopping);
  }

  async claimImmediatelyOrThrow(jobId) {
    await this.drain();
    const job = this.engine.getJob(jobId);
    if (!job) throw new Error(`Job not found: ${jobId}`);
    if (job.status === 'queued') {
      const reason = job.blockedReason || 'busy (slot taken)';
      this.engine.db.deleteUnstartedQueuedJob(jobId);
      throw new Error(`Crew member '${job.memberId}' unavailable: ${reason}.`);
    }
    return job;
  }
}
