import { parseReviewOutcome } from './team-workflow.mjs';

function reviewOutcome(job, collaborative) {
  if (job.status !== 'completed') return null;
  const outcome = parseReviewOutcome(job.summary || '', collaborative);
  return outcome.ok ? outcome : null;
}

function followUpStatus(root, reviewId, findingId, checkedPass) {
  const { team, status } = root;
  if (checkedPass) return 'verified';
  if (status === 'cancelled' || status === 'discarded') return 'cancelled';
  if (team.stage === 'blocked') return 'blocked';
  if (team.stage === 'ready' && team.decisions?.some(
    (decision) => decision.kind === 'review_dispute' && decision.action === 'override_challenge',
  )) return 'overridden';
  if (team.stage === 'awaiting_decision') {
    const decision = team.pendingDecision;
    if (reviewId === team.reviewId && decision?.kind === 'review_dispute') {
      return decision.disputed?.some((item) => item.findingId === findingId) ? 'decision' : 'checking';
    }
    return 'decision';
  }
  if (reviewId === team.reviewId && ['editing', 'editor_response'].includes(team.stage)) {
    return status === 'running' ? 'working' : status === 'queued' ? 'assigned' : 'checking';
  }
  if (reviewId === team.reviewId && team.stage === 'reviewing') return 'reported';
  return 'checking';
}

export function buildMissionTree(root, getJob) {
  if (root.team?.kind !== 'root') return null;
  const { team } = root;
  const children = [];
  const preflight = team.preflightId && getJob(team.preflightId);
  if (preflight?.team?.rootId === root.id) {
    children.push({
      id: preflight.id, kind: 'preflight', title: 'Preflight assessment',
      status: preflight.status, memberId: preflight.memberId,
      children: (team.preflight?.items || []).map((item) => ({
        id: preflight.id + ':' + item.id, kind: 'observation', title: item.claim,
        status: item.severity === 'blocker' && team.pendingDecision?.kind === 'preflight_challenge' ? 'decision' : 'reported',
        reportedBy: preflight.memberId, evidence: item.evidence ?? [],
      })),
    });
  }

  const currentReview = team.reviewId && getJob(team.reviewId);
  const collaborative = team.mode === 'collaborative';
  const passed = currentReview?.team?.rootId === root.id && reviewOutcome(currentReview, collaborative)?.decision === 'pass';
  const checkedPass = passed && ['ready', 'merging'].includes(team.stage) &&
    root.verifyExitCode === 0 && Boolean(root.verifiedTree) && root.verifiedTree === team.tree;

  for (let round = 1; round <= team.round; round++) {
    const review = getJob(root.id + '-review-' + round);
    if (review?.team?.kind !== 'review' || review.team.rootId !== root.id) continue;
    const outcome = reviewOutcome(review, collaborative);
    children.push({
      id: review.id, kind: 'review', title: 'Review · Round ' + round,
      status: outcome?.decision === 'changes' ? 'changes' : review.status, memberId: review.memberId,
      children: (outcome?.decision === 'changes' ? outcome.findings : []).map((finding) => ({
        id: review.id + ':' + finding.id, kind: 'follow-up', title: finding.claim,
        status: followUpStatus(root, review.id, finding.id, checkedPass),
        memberId: root.memberId, reportedBy: review.memberId, evidence: finding.evidence ?? [],
      })),
    });
  }

  const status = ['merged', 'discarded', 'cancelled'].includes(root.status) ? root.status : team.stage;
  return { id: root.id, kind: 'mission', title: root.title, status, memberId: root.memberId, children };
}
