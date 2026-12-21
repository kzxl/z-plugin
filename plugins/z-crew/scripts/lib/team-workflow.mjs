import { setTimeout as delay } from 'node:timers/promises';
import { snapshotWorktree } from './git-worktree.mjs';
import { runShellCommand } from './process-utils.mjs';

export function planTeam(input) {
  if (input.team === undefined) return null;
  if (!input.team || typeof input.team !== 'object' || Array.isArray(input.team)) {
    throw new Error('Invalid team settings. Expected an object.');
  }
  if (typeof input.verifyCommand !== 'string' || !input.verifyCommand.trim()) {
    throw new Error('A verification command is required for a team mission.');
  }
  if ((input.isolation && input.isolation !== 'worktree') || input.permissionMode === 'read_only') {
    throw new Error('A team mission requires an editable Git worktree.');
  }
  const reviewerId = input.team.reviewerId;
  if (reviewerId !== undefined && (typeof reviewerId !== 'string' || !reviewerId.trim())) {
    throw new Error('Invalid team reviewer ID.');
  }
  if (reviewerId && reviewerId.trim() === input.memberId) {
    throw new Error('A team mission requires a reviewer distinct from the editor.');
  }
  return { kind: 'root', stage: 'editing', round: 1, repairs: 0, reviewerId: reviewerId?.trim() ?? null, ownerPid: process.pid };
}

export function isTeamActive(team) {
  return team?.kind === 'root' && ['editing', 'reviewing', 'testing', 'merging'].includes(team.stage);
}

function blockTeam(engine, root, message, patch = {}) {
  const updated = engine.updateAndEmitJob(root.id, {
    status: root.status === 'cancelled' ? 'cancelled' : 'failed',
    errorKind: 'team_blocked',
    errorMessage: message,
    finishedAt: new Date().toISOString(),
    ...patch,
    team: { ...root.team, blockedAt: root.team.stage, stage: 'blocked', note: message },
  }, root.team);
  if (updated) engine.emitAndStoreEvent(root.id, 'team', message);
}

async function waitForSlot(engine, start) {
  const retryUntil = Date.now() + 60_000;
  while (!engine.stopping) {
    try {
      return await start();
    } catch (error) {
      if (!/busy \(/i.test(error.message) || Date.now() >= retryUntil) throw error;
      await delay(2000);
    }
  }
}

async function startReview(engine, root) {
  if (root.status !== 'completed') {
    blockTeam(engine, root, root.errorMessage || 'The editor did not complete the mission.');
    return;
  }
  const tree = await snapshotWorktree(root.workingDir);
  const reviewId = `${root.id}-review-${root.team.round}`;
  const team = { ...root.team, stage: 'reviewing', reviewId, tree, note: null };
  if (!engine.updateAndEmitJob(root.id, { team }, root.team)) return;
  engine.emitAndStoreEvent(root.id, 'team', `Handing revision ${team.round} to a separate reviewer.`, { reviewId });

  const excludeIds = new Set([root.memberId, ...root.attempts.map((attempt) => attempt.memberId)]);
  const prompt = [
    'Review the editor’s changes against the task below. This is a read-only review. Do not edit or commit files.',
    `Inspect committed changes since the merge base with ${root.baseBranch || 'the target branch'}, staged and unstaged changes, and new files in this worktree.`,
    'Start your final response with exactly one decision line: REVIEW: PASS or REVIEW: CHANGES. If changes are needed, list actionable findings below it.',
    '',
    'Task under review:',
    root.prompt.slice(0, 8000),
  ].join('\n');

  await waitForSlot(engine, () => engine.dispatch({
    repoPath: root.workingDir,
    memberId: team.reviewerId || undefined,
    role: team.reviewerId ? undefined : 'review',
    title: `Review ${team.round} · ${root.title}`,
    isolation: 'direct',
    permissionMode: 'read_only',
    prompt,
    allowFallback: false,
    waveId: root.waveId,
    parentTitle: root.parentTitle,
  }, { id: reviewId, excludeIds, team: { kind: 'review', rootId: root.id } }));
}

async function finishReview(engine, root, review) {
  if (review.status !== 'completed') {
    blockTeam(engine, root, review.errorMessage || 'The reviewer did not complete the handoff.');
    return;
  }
  if (await snapshotWorktree(root.workingDir) !== root.team.tree) {
    blockTeam(engine, root, 'The worktree changed during review. Resume the team mission to review the new changes.');
    return;
  }

  const summary = review.summary || '';
  const decisions = [...summary.matchAll(/^REVIEW:[ \t]*(PASS|CHANGES)[ \t]*$/gim)];
  if (decisions.length !== 1) {
    blockTeam(engine, root, 'The reviewer did not return one clear PASS or CHANGES decision.');
    return;
  }
  if (decisions[0][1].toUpperCase() === 'CHANGES') {
    const findings = summary.replace(decisions[0][0], '').trim();
    if (root.team.repairs || !findings) {
      blockTeam(engine, root, findings ? `Review still requests changes. ${findings.slice(0, 1500)}` : 'Review requested changes without findings.');
      return;
    }
    await waitForSlot(engine, () => engine.resume(root.id, {
      feedback: `Address these findings from the independent review:\n${findings.slice(0, 8000)}`,
    }, root.team));
    return;
  }

  const testing = { ...root.team, stage: 'testing' };
  if (!engine.updateAndEmitJob(root.id, { team: testing, status: 'verifying' }, root.team)) return;
  engine.emitAndStoreEvent(root.id, 'verify', `Review passed. Running verification: ${root.verifyCommand}`);
  const controller = new AbortController();
  engine.teamTests.set(root.id, controller);
  let result;
  try {
    result = await runShellCommand(root.verifyCommand, root.workingDir, 180_000, controller.signal);
  } finally {
    engine.teamTests.delete(root.id);
  }
  if (engine.stopping) return;
  if (controller.signal.aborted) {
    blockTeam(engine, { ...root, team: testing }, 'Team verification was cancelled.', { status: 'cancelled', errorKind: 'cancelled' });
    return;
  }
  const evidence = { verifyExitCode: result.exitCode, verifyOutput: result.output.slice(0, 8000) };
  engine.emitAndStoreEvent(root.id, 'verify', `Verification exited with code ${result.exitCode}${result.timedOut ? ' (timed out)' : ''}.`, evidence);
  if (result.timedOut || result.exitCode !== 0) {
    blockTeam(engine, { ...root, team: testing }, 'Team verification failed. See the Verify tab for output.', evidence);
    return;
  }
  if (await snapshotWorktree(root.workingDir) !== testing.tree) {
    blockTeam(engine, { ...root, team: testing }, 'Verification changed the reviewed worktree. Resume the team mission before merging.', evidence);
    return;
  }
  if (engine.updateAndEmitJob(root.id, {
    ...evidence,
    verifiedTree: testing.tree,
    status: 'completed',
    finishedAt: new Date().toISOString(),
    team: { ...testing, stage: 'ready' },
  }, testing)) engine.emitAndStoreEvent(root.id, 'team', 'Review and verification passed. The worktree is ready to merge.');
}

export async function advanceTeam(engine, jobId) {
  if (engine.stopping) return;
  const job = engine.getJob(jobId);
  if (!job?.team) return;
  const root = job.team.kind === 'root' ? job : engine.getJob(job.team.rootId);
  if (!isTeamActive(root?.team)) return;
  try {
    if (job.id === root.id && root.team.stage === 'editing') await startReview(engine, root);
    if (job.id === root.team.reviewId && root.team.stage === 'reviewing') await finishReview(engine, root, job);
  } catch (error) {
    if (engine.stopping) return;
    const latest = engine.getJob(root.id);
    if (isTeamActive(latest?.team) && latest.team.round === root.team.round) {
      blockTeam(engine, latest, error.message);
    }
  }
}

export function recoverTeamMissions(engine) {
  for (const root of engine.db.listActiveTeamMissions()) {
    const owner = root.team.ownerPid;
    if (Number.isInteger(owner) && owner > 0) {
      try {
        process.kill(owner, 0);
        continue;
      } catch (error) {
        if (error.code !== 'ESRCH') continue;
      }
    }
    const team = { ...root.team, ownerPid: process.pid };
    const claimed = engine.updateAndEmitJob(root.id, { team }, root.team);
    if (!claimed) continue;

    const review = team.reviewId ? engine.getJob(team.reviewId) : null;
    if (team.stage === 'editing' && root.status === 'completed') {
      void advanceTeam(engine, root.id);
    } else if (team.stage === 'reviewing' && review?.status === 'completed') {
      void advanceTeam(engine, review.id);
    } else {
      if (team.stage === 'reviewing' && review && ['queued', 'running'].includes(review.status)) {
        engine.updateAndEmitJob(review.id, {
          status: 'failed', errorKind: 'team_interrupted', errorMessage: 'The review worker was interrupted.', finishedAt: new Date().toISOString(),
        });
      }
      blockTeam(engine, claimed, 'The crew host stopped during this handoff. Inspect the worktree and resume the mission.');
    }
  }
}
