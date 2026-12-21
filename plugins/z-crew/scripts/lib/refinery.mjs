import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  abortRebaseIfNeeded,
  getBranchHead,
  getWorktreeDiff,
  mergeWorktree,
  rebaseWorktreeOnto,
  snapshotWorktree,
} from './git-worktree.mjs';
import { runShellCommand } from './process-utils.mjs';
import { canonicalRepoPath } from './repo-config.mjs';
import { runPreReviewGates } from './runtime-bridge.mjs';
import { isTeamActive } from './team-workflow.mjs';

const VALID_QUEUE_STRATEGIES = new Set(['merge', 'squash']);
const TERMINAL_ITEM_STATUSES = new Set(['merged', 'conflict', 'failed', 'cancelled']);
const MAX_TARGET_DRIFT_RETRIES = 1;

function makeQueueItemId() {
  return `mq-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code !== 'ESRCH';
  }
}

export class RefineryQueue {
  constructor(engine) {
    this.engine = engine;
    this.repoLocks = new Map();
    this.activeDrains = new Set();
    this.activeVerifyControllers = new Map();
    this.stopping = false;
  }

  emitItem(item) {
    this.engine.emit('merge_queue_updated', item);
    return item;
  }

  withRepoLock(repoPath, fn) {
    const key = canonicalRepoPath(repoPath);
    const prev = this.repoLocks.get(key) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(() => fn());
    const tail = run.catch(() => {}).finally(() => {
      if (this.repoLocks.get(key) === tail) {
        this.repoLocks.delete(key);
      }
    });
    this.repoLocks.set(key, tail);
    return run;
  }

  validateJobForQueue(job) {
    if (!job) throw new Error('Job not found.');
    if (job.isolation !== 'worktree' || !job.worktreePath || !job.branchName) {
      throw new Error(`Job ${job.id} does not have an isolated Git worktree to enqueue.`);
    }
    if (!fs.existsSync(job.worktreePath)) {
      throw new Error(`Worktree directory no longer exists for job ${job.id}: ${job.worktreePath}`);
    }
    if (['queued', 'running', 'verifying'].includes(job.status)) {
      throw new Error(`Cannot enqueue active job ${job.id} (status: '${job.status}').`);
    }
    if (['merged', 'kept', 'discarded'].includes(job.status)) {
      throw new Error(`Job ${job.id} is already finalized ('${job.status}').`);
    }
    if (isTeamActive(job.team) || (job.team?.kind === 'root' && job.team.stage !== 'ready')) {
      throw new Error(`Cannot enqueue team mission ${job.id} until stage is 'ready' (current: '${job.team?.stage}').`);
    }
  }

  enqueue(input = {}) {
    const strategy = input.strategy ?? 'merge';
    if (!VALID_QUEUE_STRATEGIES.has(strategy)) {
      throw new Error("Invalid merge queue strategy. Expected 'merge' or 'squash'.");
    }
    const reverify = input.reverify !== false;
    const allowBranchSwitch = Boolean(input.allowBranchSwitch);
    const priority = Number.isInteger(input.priority) ? input.priority : 50;
    const commitMessage = typeof input.commitMessage === 'string' && input.commitMessage.trim()
      ? input.commitMessage.trim()
      : null;

    if (input.jobId) {
      const job = this.engine.db.getJob(String(input.jobId).trim());
      if (!job) throw new Error(`Job not found: ${input.jobId}`);
      this.validateJobForQueue(job);
      if (this.engine.db.hasActiveMergeQueueItem(job.id)) {
        throw Object.assign(new Error(`Job ${job.id} already has an active merge queue item.`), {
          code: 'MERGE_ALREADY_QUEUED',
        });
      }
      const now = new Date().toISOString();
      const item = this.engine.db.createMergeQueueItem({
        id: makeQueueItemId(),
        jobId: job.id,
        repoPath: canonicalRepoPath(job.repoPath),
        targetBranch: job.baseBranch || 'HEAD',
        strategy,
        commitMessage,
        allowBranchSwitch,
        reverify,
        priority,
        queueSeq: this.engine.db.nextMergeQueueSeq(),
        status: 'queued',
        createdAt: now,
        updatedAt: now,
      });
      this.engine.emitAndStoreEvent(job.id, 'status', `Queued in Refinery (${item.id}, strategy: ${strategy})`, {
        mergeQueueItemId: item.id,
      });
      this.emitItem(item);
      this.kick(item.repoPath);
      return { item, items: [item] };
    }

    if (input.waveId) {
      const cleanWave = String(input.waveId).trim();
      const waveJobs = this.engine.db
        .listJobsByWave(cleanWave)
        .slice()
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.queueSeq - b.queueSeq);
      if (waveJobs.length === 0) {
        throw new Error(`No jobs found for waveId '${cleanWave}'.`);
      }
      const items = [];
      const skipped = [];
      for (const job of waveJobs) {
        if (this.engine.db.hasActiveMergeQueueItem(job.id)) {
          skipped.push({ jobId: job.id, reason: 'already_queued' });
          continue;
        }
        try {
          this.validateJobForQueue(job);
        } catch (err) {
          skipped.push({ jobId: job.id, reason: err instanceof Error ? err.message : String(err) });
          continue;
        }
        const now = new Date().toISOString();
        const item = this.engine.db.createMergeQueueItem({
          id: makeQueueItemId(),
          jobId: job.id,
          repoPath: canonicalRepoPath(job.repoPath),
          targetBranch: job.baseBranch || 'HEAD',
          strategy,
          commitMessage,
          allowBranchSwitch,
          reverify,
          priority,
          queueSeq: this.engine.db.nextMergeQueueSeq(),
          status: 'queued',
          createdAt: now,
          updatedAt: now,
        });
        this.engine.emitAndStoreEvent(job.id, 'status', `Queued in Refinery (${item.id}, strategy: ${strategy})`, {
          mergeQueueItemId: item.id,
          waveId: cleanWave,
        });
        this.emitItem(item);
        items.push(item);
      }
      if (items.length === 0) {
        throw new Error(`No eligible worktree jobs found in wave '${cleanWave}' to enqueue.`);
      }
      const repos = new Set(items.map((it) => it.repoPath));
      for (const repoPath of repos) this.kick(repoPath);
      return { items, skipped };
    }

    throw new Error('Either jobId or waveId is required to enqueue a merge.');
  }

  list(filter = {}) {
    const normalized = { ...filter };
    if (normalized.repoPath) {
      normalized.repoPath = canonicalRepoPath(normalized.repoPath);
    }
    return this.engine.db.listMergeQueue(normalized);
  }

  get(itemId) {
    return this.engine.db.getMergeQueueItem(itemId);
  }

  cancel(itemId) {
    const item = this.engine.db.getMergeQueueItem(itemId);
    if (!item) throw new Error(`Merge queue item not found: ${itemId}`);
    if (item.status === 'queued') {
      const updated = this.engine.db.updateMergeQueueItem(itemId, {
        status: 'cancelled',
        ownerPid: null,
        errorKind: 'cancelled',
        errorMessage: 'Cancelled by operator.',
        finishedAt: new Date().toISOString(),
      });
      this.engine.emitAndStoreEvent(item.jobId, 'status', `Cancelled Refinery item ${itemId}`);
      return this.emitItem(updated);
    }
    if (item.status === 'verifying') {
      const controller = this.activeVerifyControllers.get(itemId);
      const updated = this.engine.db.updateMergeQueueItem(itemId, {
        status: 'cancelled',
        ownerPid: null,
        errorKind: 'cancelled',
        errorMessage: 'Cancelled during post-rebase verification.',
        finishedAt: new Date().toISOString(),
      });
      controller?.abort();
      this.engine.emitAndStoreEvent(item.jobId, 'status', `Cancelled Refinery item ${itemId} during verification`);
      return this.emitItem(updated);
    }
    throw new Error(`Cannot cancel merge queue item ${itemId} while status is '${item.status}'.`);
  }

  retry(itemId) {
    const item = this.engine.db.getMergeQueueItem(itemId);
    if (!item) throw new Error(`Merge queue item not found: ${itemId}`);
    if (!['failed', 'conflict', 'cancelled'].includes(item.status)) {
      throw new Error(`Cannot retry merge queue item ${itemId} while status is '${item.status}'.`);
    }
    const job = this.engine.db.getJob(item.jobId);
    if (!job) throw new Error(`Job not found: ${item.jobId}`);
    this.validateJobForQueue(job);
    if (this.engine.db.hasActiveMergeQueueItem(job.id)) {
      throw Object.assign(new Error(`Job ${job.id} already has an active merge queue item.`), {
        code: 'MERGE_ALREADY_QUEUED',
      });
    }
    const updated = this.engine.db.updateMergeQueueItem(itemId, {
      status: 'queued',
      queueSeq: this.engine.db.nextMergeQueueSeq(),
      rebased: false,
      preRebaseBase: null,
      rebasedOnto: null,
      rebasedCommit: null,
      mergedCommit: null,
      verifyExitCode: null,
      verifyOutput: null,
      conflictFiles: [],
      errorKind: null,
      errorMessage: null,
      ownerPid: null,
      startedAt: null,
      finishedAt: null,
    });
    this.engine.emitAndStoreEvent(item.jobId, 'status', `Re-queued Refinery item ${itemId}`);
    this.emitItem(updated);
    this.kick(updated.repoPath);
    return updated;
  }

  kick(repoPath) {
    if (this.stopping) return;
    if (repoPath) {
      const canonical = canonicalRepoPath(repoPath);
      this._scheduleDrain(canonical);
      return;
    }
    for (const repo of this.engine.db.listQueuedMergeRepos()) {
      this._scheduleDrain(repo);
    }
  }

  _scheduleDrain(canonicalRepo) {
    const task = this.drainRepo(canonicalRepo).finally(() => {
      this.activeDrains.delete(task);
    });
    this.activeDrains.add(task);
  }

  async drainRepo(canonicalRepo) {
    return this.withRepoLock(canonicalRepo, async () => {
      while (!this.stopping) {
        const claimed = this.engine.db.claimNextMergeItem(canonicalRepo, process.pid);
        if (!claimed) break;
        this.emitItem(claimed);
        try {
          await this.processItem(claimed);
        } catch (err) {
          const latest = this.engine.db.getMergeQueueItem(claimed.id);
          if (latest && !TERMINAL_ITEM_STATUSES.has(latest.status)) {
            const msg = err instanceof Error ? err.message : String(err);
            const failed = this.engine.db.updateMergeQueueItem(claimed.id, {
              status: 'failed',
              errorKind: err?.code ? String(err.code).toLowerCase() : 'runtime',
              errorMessage: msg,
              ownerPid: null,
              finishedAt: new Date().toISOString(),
            });
            this.engine.emitAndStoreEvent(claimed.jobId, 'error', `Refinery failed (${claimed.id}): ${msg}`);
            this.emitItem(failed);
          }
        }
      }
    });
  }

  async processItem(initialItem) {
    let item = initialItem;
    for (let attempt = 0; attempt <= MAX_TARGET_DRIFT_RETRIES; attempt++) {
      if (this.stopping) return;
      const latestCheck = this.engine.db.getMergeQueueItem(item.id);
      if (!latestCheck || latestCheck.status === 'cancelled') return;

      let job = this.engine.db.getJob(item.jobId);
      if (!job) {
        const failed = this.engine.db.updateMergeQueueItem(item.id, {
          status: 'failed',
          errorKind: 'not_found',
          errorMessage: `Job not found: ${item.jobId}`,
          ownerPid: null,
          finishedAt: new Date().toISOString(),
        });
        this.emitItem(failed);
        return;
      }

      try {
        this.validateJobForQueue(job);
      } catch (err) {
        const failed = this.engine.db.updateMergeQueueItem(item.id, {
          status: 'failed',
          errorKind: 'ineligible',
          errorMessage: err instanceof Error ? err.message : String(err),
          ownerPid: null,
          finishedAt: new Date().toISOString(),
        });
        this.engine.emitAndStoreEvent(job.id, 'error', failed.errorMessage);
        this.emitItem(failed);
        return;
      }

      const commitMessage = item.commitMessage || `feat(z-crew): ${job.title} (${job.id})`;
      const expectedTree = job.team?.kind === 'root' ? job.team.tree : (job.verifiedTree ?? undefined);

      let rebaseRes;
      try {
        rebaseRes = await rebaseWorktreeOnto(
          job.repoPath,
          job.worktreePath,
          job.branchName,
          item.targetBranch,
          commitMessage,
          job.allowedFiles,
          expectedTree,
          { allowBranchSwitch: item.allowBranchSwitch, baseCommit: job.baseCommit },
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (err?.code === 'MERGE_CONFLICT') {
          const conflictFiles = Array.isArray(err.conflictFiles) ? err.conflictFiles : [];
          const conflictItem = this.engine.db.updateMergeQueueItem(item.id, {
            status: 'conflict',
            conflictFiles,
            errorKind: 'merge_conflict',
            errorMessage: msg,
            ownerPid: null,
            finishedAt: new Date().toISOString(),
          });
          this.engine.emitAndStoreEvent(job.id, 'error', msg, { conflictFiles, mergeQueueItemId: item.id });
          this.emitItem(conflictItem);
          return;
        }
        const errorKind =
          err?.code === 'BRANCH_MISMATCH'
            ? 'branch_mismatch'
            : err?.code === 'REPO_DIRTY'
              ? 'repo_dirty'
              : err?.code === 'WORKTREE_SCOPE'
                ? 'worktree_scope'
                : 'rebase_failed';
        const failed = this.engine.db.updateMergeQueueItem(item.id, {
          status: 'failed',
          errorKind,
          errorMessage: msg,
          ownerPid: null,
          finishedAt: new Date().toISOString(),
        });
        this.engine.emitAndStoreEvent(job.id, 'error', msg, { mergeQueueItemId: item.id });
        this.emitItem(failed);
        return;
      }

      item = this.engine.db.updateMergeQueueItem(item.id, {
        rebased: rebaseRes.rebased,
        preRebaseBase: rebaseRes.preRebaseBase,
        rebasedOnto: rebaseRes.targetHead,
        rebasedCommit: rebaseRes.headCommit,
      });
      this.emitItem(item);

      const shouldReverify =
        Boolean(job.verifyCommand) &&
        item.reverify &&
        (rebaseRes.rebased || job.verifiedTree !== rebaseRes.treeHash);

      if (shouldReverify) {
        item = this.engine.db.updateMergeQueueItem(item.id, { status: 'verifying' });
        this.emitItem(item);
        this.engine.updateAndEmitJob(job.id, { status: 'verifying', baseCommit: rebaseRes.targetHead });
        this.engine.emitAndStoreEvent(
          job.id,
          'verify',
          `Refinery ${rebaseRes.rebased ? 'post-rebase ' : ''}verification: ${job.verifyCommand}`,
          { mergeQueueItemId: item.id, rebasedOnto: rebaseRes.targetHead },
        );

        const controller = new AbortController();
        this.activeVerifyControllers.set(item.id, controller);
        const slot = this.engine.allocateWorktreeSlot(job.id);
        const verifyEnv = this.engine.buildRuntimeEnv(job, { id: job.memberId }, slot);
        let verifyRes;
        try {
          verifyRes = await runShellCommand(job.verifyCommand, job.workingDir, 180_000, controller.signal, verifyEnv);
        } finally {
          this.activeVerifyControllers.delete(item.id);
          this.engine.releaseWorktreeSlot(job.id);
        }

        if (controller.signal.aborted || this.stopping) {
          this.engine.updateAndEmitJob(job.id, {
            status: 'completed',
            baseCommit: rebaseRes.targetHead,
            verifiedTree: null,
          });
          if (!this.stopping) {
            const cur = this.engine.db.getMergeQueueItem(item.id);
            if (cur && cur.status !== 'cancelled') {
              this.emitItem(
                this.engine.db.updateMergeQueueItem(item.id, {
                  status: 'cancelled',
                  ownerPid: null,
                  errorKind: 'cancelled',
                  errorMessage: 'Cancelled during post-rebase verification.',
                  finishedAt: new Date().toISOString(),
                }),
              );
            }
          }
          return;
        }

        const trimmedOutput = verifyRes.output.slice(0, 8000);
        this.engine.emitAndStoreEvent(
          job.id,
          'verify',
          `Refinery verification exited with code ${verifyRes.exitCode}${verifyRes.timedOut ? ' (timed out)' : ''}.`,
          { exitCode: verifyRes.exitCode, output: trimmedOutput, mergeQueueItemId: item.id },
        );

        if (verifyRes.timedOut || verifyRes.exitCode !== 0) {
          const msg = `Refinery post-rebase verification failed (exit ${verifyRes.exitCode}). Worktree preserved for resume.`;
          const jobPatch = {
            status: 'failed',
            baseCommit: rebaseRes.targetHead,
            verifiedTree: null,
            verifyExitCode: verifyRes.exitCode,
            verifyOutput: trimmedOutput,
            errorKind: 'verification_failed',
            errorMessage: msg,
            ownerPid: null,
            finishedAt: new Date().toISOString(),
          };
          if (job.team?.kind === 'root') {
            jobPatch.team = { ...job.team, stage: 'blocked', blockedAt: 'testing', note: msg };
          }
          this.engine.updateAndEmitJob(job.id, jobPatch);
          const failed = this.engine.db.updateMergeQueueItem(item.id, {
            status: 'failed',
            verifyExitCode: verifyRes.exitCode,
            verifyOutput: trimmedOutput,
            errorKind: 'verification_failed',
            errorMessage: msg,
            ownerPid: null,
            finishedAt: new Date().toISOString(),
          });
          this.emitItem(failed);
          return;
        }

        const postVerifyTree = await snapshotWorktree(job.workingDir);
        if (postVerifyTree !== rebaseRes.treeHash) {
          const msg = 'Refinery verification modified the worktree. Worktree preserved; re-verify before merging.';
          const jobPatch = {
            status: 'failed',
            baseCommit: rebaseRes.targetHead,
            verifiedTree: null,
            verifyExitCode: verifyRes.exitCode,
            verifyOutput: trimmedOutput,
            errorKind: 'verification_mutated',
            errorMessage: msg,
            ownerPid: null,
            finishedAt: new Date().toISOString(),
          };
          if (job.team?.kind === 'root') {
            jobPatch.team = { ...job.team, stage: 'blocked', blockedAt: 'testing', note: msg };
          }
          this.engine.updateAndEmitJob(job.id, jobPatch);
          const failed = this.engine.db.updateMergeQueueItem(item.id, {
            status: 'failed',
            verifyExitCode: verifyRes.exitCode,
            verifyOutput: trimmedOutput,
            errorKind: 'verification_mutated',
            errorMessage: msg,
            ownerPid: null,
            finishedAt: new Date().toISOString(),
          });
          this.emitItem(failed);
          return;
        }

        const verifiedPatch = {
          status: 'completed',
          baseCommit: rebaseRes.targetHead,
          verifiedTree: rebaseRes.treeHash,
          verifyExitCode: 0,
          verifyOutput: trimmedOutput,
        };
        if (job.team?.kind === 'root') {
          verifiedPatch.team = { ...job.team, tree: rebaseRes.treeHash, note: null };
        }
        job = this.engine.updateAndEmitJob(job.id, verifiedPatch);
        item = this.engine.db.updateMergeQueueItem(item.id, {
          verifyExitCode: 0,
          verifyOutput: trimmedOutput,
        });
      } else if (rebaseRes.rebased) {
        const rebasedPatch = {
          baseCommit: rebaseRes.targetHead,
          verifiedTree: null,
        };
        if (job.team?.kind === 'root') {
          rebasedPatch.team = { ...job.team, tree: rebaseRes.treeHash };
        }
        job = this.engine.updateAndEmitJob(job.id, rebasedPatch);
      }

      if (job.team?.kind === 'root' && job.team.preReviewGates) {
        const prevGates = job.team.preReviewGates;
        const gateNames = Array.isArray(prevGates.results) ? prevGates.results.map((r) => r.gate) : [];
        if (gateNames.length > 0 && (rebaseRes.rebased || prevGates.treeHash !== rebaseRes.treeHash)) {
          const diff = await getWorktreeDiff(job.workingDir, 200_000, { baseRef: rebaseRes.targetHead });
          const gateRes = await runPreReviewGates({
            worktreePath: job.workingDir,
            baseRef: diff.mergeBase || rebaseRes.targetHead,
            diffText: diff.diffText,
            changedFiles: diff.changedFiles,
            treeHash: rebaseRes.treeHash,
            gates: gateNames,
            commitMessage,
          });
          job = this.engine.updateAndEmitJob(job.id, {
            team: { ...job.team, preReviewGates: gateRes, tree: rebaseRes.treeHash },
          });
          if (!gateRes.passed) {
            const msg = 'Refinery post-rebase pre-review gate failed. Worktree preserved for resume.';
            this.engine.updateAndEmitJob(job.id, {
              status: 'failed',
              errorKind: 'gate_failed',
              errorMessage: msg,
              team: { ...job.team, stage: 'blocked', blockedAt: 'reviewing', note: msg },
              finishedAt: new Date().toISOString(),
            });
            const failed = this.engine.db.updateMergeQueueItem(item.id, {
              status: 'failed',
              errorKind: 'gate_failed',
              errorMessage: msg,
              ownerPid: null,
              finishedAt: new Date().toISOString(),
            });
            this.engine.emitAndStoreEvent(job.id, 'error', msg, { preReviewGates: gateRes, mergeQueueItemId: item.id });
            this.emitItem(failed);
            return;
          }
        } else if (!prevGates.passed) {
          const msg = 'Cannot merge. Pre-review gate proof did not pass.';
          const failed = this.engine.db.updateMergeQueueItem(item.id, {
            status: 'failed',
            errorKind: 'gate_failed',
            errorMessage: msg,
            ownerPid: null,
            finishedAt: new Date().toISOString(),
          });
          this.engine.emitAndStoreEvent(job.id, 'error', msg, { mergeQueueItemId: item.id });
          this.emitItem(failed);
          return;
        }
      }

      const currentTargetHead = await getBranchHead(job.repoPath, item.targetBranch);
      if (currentTargetHead !== rebaseRes.targetHead) {
        if (attempt < MAX_TARGET_DRIFT_RETRIES) {
          this.engine.emitAndStoreEvent(
            job.id,
            'status',
            `Target branch '${item.targetBranch}' advanced during Refinery pass; retrying rebase.`,
            { mergeQueueItemId: item.id },
          );
          item = this.engine.db.updateMergeQueueItem(item.id, { status: 'rebasing' });
          this.emitItem(item);
          continue;
        }
        const msg = `Target branch '${item.targetBranch}' moved repeatedly during merge queue pass.`;
        const failed = this.engine.db.updateMergeQueueItem(item.id, {
          status: 'failed',
          errorKind: 'target_moved',
          errorMessage: msg,
          ownerPid: null,
          finishedAt: new Date().toISOString(),
        });
        this.engine.emitAndStoreEvent(job.id, 'error', msg, { mergeQueueItemId: item.id });
        this.emitItem(failed);
        return;
      }

      item = this.engine.db.updateMergeQueueItem(item.id, { status: 'merging' });
      this.emitItem(item);

      job = this.engine.db.getJob(job.id);
      const mergingTeam = job.team?.kind === 'root' ? { ...job.team, stage: 'merging', ownerPid: process.pid } : null;
      if (mergingTeam && !this.engine.updateAndEmitJob(job.id, { team: mergingTeam }, job.team)) {
        const failed = this.engine.db.updateMergeQueueItem(item.id, {
          status: 'failed',
          errorKind: 'stage_changed',
          errorMessage: 'Cannot merge because the team stage already changed.',
          ownerPid: null,
          finishedAt: new Date().toISOString(),
        });
        this.emitItem(failed);
        return;
      }

      let mergeRes;
      try {
        mergeRes = await mergeWorktree(
          job.repoPath,
          job.worktreePath,
          job.branchName,
          item.targetBranch,
          commitMessage,
          job.allowedFiles,
          rebaseRes.treeHash,
          { strategy: item.strategy, allowBranchSwitch: item.allowBranchSwitch, baseCommit: rebaseRes.targetHead },
        );
      } catch (err) {
        if (mergingTeam) this.engine.updateAndEmitJob(job.id, { team: job.team }, mergingTeam);
        const msg = err instanceof Error ? err.message : String(err);
        const isConflict = err?.code === 'MERGE_CONFLICT';
        const failed = this.engine.db.updateMergeQueueItem(item.id, {
          status: isConflict ? 'conflict' : 'failed',
          conflictFiles: isConflict ? (err.conflictFiles ?? []) : [],
          errorKind: isConflict ? 'merge_conflict' : err?.code ? String(err.code).toLowerCase() : 'merge_failed',
          errorMessage: msg,
          ownerPid: null,
          finishedAt: new Date().toISOString(),
        });
        this.engine.emitAndStoreEvent(job.id, 'error', msg, { mergeQueueItemId: item.id });
        this.emitItem(failed);
        return;
      }

      const now = new Date().toISOString();
      this.engine.emitAndStoreEvent(
        job.id,
        'status',
        `Refinery ${item.strategy === 'squash' ? 'squashed' : 'merged'} ${job.branchName} into ${item.targetBranch} (${mergeRes.mergedCommit.slice(0, 8)})${rebaseRes.rebased ? ' after rebase' : ''}`,
        { mergeQueueItemId: item.id, rebased: rebaseRes.rebased },
      );
      this.engine.updateAndEmitJob(
        job.id,
        {
          status: 'merged',
          finalizeStrategy: item.strategy,
          mergedCommit: mergeRes.mergedCommit,
          finishedAt: job.finishedAt ?? now,
          team: mergingTeam ? { ...mergingTeam, stage: 'ready', note: null } : undefined,
        },
        mergingTeam ?? undefined,
      );
      const mergedItem = this.engine.db.updateMergeQueueItem(item.id, {
        status: 'merged',
        mergedCommit: mergeRes.mergedCommit,
        ownerPid: null,
        finishedAt: now,
      });
      this.emitItem(mergedItem);
      return;
    }
  }

  async waitForItems({ itemIds, repoPath, timeoutSec = 120, timeoutMs } = {}) {
    const cleanIds = Array.isArray(itemIds)
      ? Array.from(new Set(itemIds.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim())))
      : [];
    const canonicalRepo = repoPath ? canonicalRepoPath(repoPath) : null;
    if (cleanIds.length === 0 && !canonicalRepo) {
      throw new Error('Either itemIds or repoPath is required to wait for merge queue items.');
    }

    const snapshot = () => {
      if (cleanIds.length > 0) {
        return cleanIds.map((id) => this.engine.db.getMergeQueueItem(id)).filter(Boolean);
      }
      return this.engine.db.listMergeQueue({ repoPath: canonicalRepo, limit: 200 });
    };
    const isSettled = (items) => {
      if (items.length === 0) return true;
      if (cleanIds.length > 0 && items.length < cleanIds.length) return false;
      return items.every((it) => TERMINAL_ITEM_STATUSES.has(it.status));
    };

    const initial = snapshot();
    if (isSettled(initial)) {
      return { settled: true, timedOut: false, items: initial };
    }

    const waitMs =
      typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
        ? Math.min(timeoutMs, 3_600_000)
        : Math.min(Math.max((Number(timeoutSec) || 120) * 1000, 100), 3_600_000);
    const idSet = cleanIds.length > 0 ? new Set(cleanIds) : null;

    return new Promise((resolve) => {
      let finished = false;
      const done = (timedOut) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        this.engine.removeListener('merge_queue_updated', onUpdate);
        resolve({ settled: !timedOut, timedOut, items: snapshot() });
      };
      const onUpdate = (updated) => {
        if (!updated) return;
        if (idSet && !idSet.has(updated.id)) return;
        if (canonicalRepo && !idSet && updated.repoPath !== canonicalRepo) return;
        if (isSettled(snapshot())) done(false);
      };
      const timer = setTimeout(() => done(true), waitMs);
      timer.unref?.();
      this.engine.on('merge_queue_updated', onUpdate);
      if (isSettled(snapshot())) done(false);
    });
  }

  async recoverInterrupted() {
    const recovered = [];
    for (const item of this.engine.db.listInterruptedMergeItems()) {
      if (isProcessAlive(item.ownerPid)) continue;
      const job = this.engine.db.getJob(item.jobId);
      if (job?.workingDir && fs.existsSync(job.workingDir)) {
        await abortRebaseIfNeeded(job.workingDir);
      }
      if (job) {
        const jobPatch = {};
        if (job.status === 'verifying') jobPatch.status = 'completed';
        if (job.team?.kind === 'root' && job.team.stage === 'merging') {
          jobPatch.team = { ...job.team, stage: 'ready', note: null };
        }
        if (Object.keys(jobPatch).length > 0) {
          this.engine.updateAndEmitJob(job.id, jobPatch);
        }
      }
      const failed = this.engine.db.updateMergeQueueItem(item.id, {
        status: 'failed',
        errorKind: 'host_interrupted',
        errorMessage: 'The crew host stopped while processing this merge queue item. Retry to continue.',
        ownerPid: null,
        finishedAt: new Date().toISOString(),
      });
      this.engine.emitAndStoreEvent(item.jobId, 'error', failed.errorMessage, { mergeQueueItemId: item.id });
      this.emitItem(failed);
      recovered.push(failed);
    }
    this.kick();
    return recovered;
  }

  async shutdown() {
    this.stopping = true;
    for (const controller of this.activeVerifyControllers.values()) {
      controller.abort();
    }
    if (this.activeDrains.size > 0) {
      await Promise.allSettled(Array.from(this.activeDrains));
    }
  }
}
