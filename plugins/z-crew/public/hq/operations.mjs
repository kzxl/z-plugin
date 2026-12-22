export function isUnitWorking(job) {
  return job.status === 'running' ||
    (job.status === 'verifying' && (!job.team || ['testing', 'verifying'].includes(job.team.stage)));
}

export function missionStatus(job) {
  if (['merged', 'discarded', 'cancelled'].includes(job.status)) return job.status;
  if (job.status === 'failed' && job.team?.stage !== 'blocked') return 'failed';
  return job.team?.stage || job.status;
}

const approvalPriority = new Map([['awaiting_decision', 0], ['blocked', 1], ['failed', 2], ['ready', 3]]);
const historyStatuses = new Set(['completed', 'merged', 'discarded', 'cancelled']);

export function groupMissions(missions) {
  const groups = [
    { id: 'attention', label: 'Needs attention', jobs: [] },
    { id: 'active', label: 'In progress', jobs: [] },
    { id: 'queued', label: 'Queued', jobs: [] },
    { id: 'history', label: 'History', jobs: [] },
  ];
  for (const job of missions) {
    const status = missionStatus(job);
    const group = approvalPriority.has(status) ? 0 : historyStatuses.has(status) ? 3 :
      status === 'queued' || (job.status === 'queued' && status !== 'preflight') ? 2 : 1;
    groups[group].jobs.push(job);
  }
  const newestFirst = (left, right) => String(right.updatedAt || right.createdAt || '')
    .localeCompare(String(left.updatedAt || left.createdAt || ''));
  for (const group of groups) group.jobs.sort(newestFirst);
  groups[0].jobs.sort((left, right) => {
    const rank = (job) => approvalPriority.get(missionStatus(job));
    return rank(left) - rank(right) || newestFirst(left, right);
  });
  return groups;
}

export function workflowTitle(node) {
  if (node.kind === 'preflight') return 'Preflight assessment';
  if (node.kind === 'review') {
    const round = node.id.match(/-review-(\d+)$/)?.[1];
    return round ? 'Review · Round ' + round : 'Review';
  }
  return node.title;
}

export function missionPhases(job, tree) {
  const { team } = job;
  const decision = team.pendingDecision?.kind;
  const stage = team.stage === 'blocked' ? team.blockedAt : team.stage;
  const stageGroup = {
    preflight: 'preflight', editing: 'edit', editor_response: 'edit',
    verifying: 'verify', testing: 'verify', reviewing: 'review',
    awaiting_decision: decision === 'preflight_challenge' ? 'preflight' : decision === 'review_dispute' ? 'review' : null,
  }[stage];
  const stopped = ['blocked', 'awaiting_decision'].includes(team.stage);
  const ready = ['ready', 'merging'].includes(team.stage);
  const reviewWaived = ready && (team.decisions || []).some((entry) =>
    entry.kind === 'review_dispute' && entry.action === 'override_challenge' && entry.decisionId === 'dec-review-' + team.round);
  const reviewCompleted = stageGroup === 'verify' &&
    tree?.children?.some((node) => node.id === team.reviewId && node.kind === 'review' && node.status === 'completed');
  const definitions = {
    preflight: { label: 'Preflight', done: Boolean(team.preflight) },
    edit: { label: 'Execution', done: ready || ['verify', 'review'].includes(stageGroup) },
    verify: { label: 'Verification', done: job.verifyExitCode === 0 && Boolean(job.verifiedTree) && stageGroup !== 'edit' },
    review: { label: 'Review', done: (ready && !reviewWaived) || reviewCompleted, waived: reviewWaived },
  };
  const order = team.verifyOrder === 'after_review' ? ['edit', 'review', 'verify'] : ['edit', 'verify', 'review'];
  if (team.mode === 'collaborative') order.unshift('preflight');
  return order.map((id) => {
    const { label, done, waived } = definitions[id];
    const status = stageGroup === id ? stopped ? 'stopped' : 'current' :
      done ? 'done' : waived ? 'waived' : 'waiting';
    return { label, status };
  });
}
