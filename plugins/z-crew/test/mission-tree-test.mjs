import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMissionTree } from '../scripts/lib/mission-tree.mjs';

test('a reviewer discovery becomes a follow-up and waits for a verified passing review', () => {
  const root = {
    id: 'mission', title: 'Add delivery', memberId: 'editor', status: 'queued',
    team: { kind: 'root', mode: 'collaborative', stage: 'editor_response', round: 2, reviewId: 'mission-review-1' },
  };
  const finding = { id: 'newline', claim: 'Add the missing newline', evidence: [{ kind: 'file', ref: 'delivery.txt' }] };
  const reviews = new Map([
    ['mission-review-1', {
      id: 'mission-review-1', status: 'completed', memberId: 'reviewer',
      team: { kind: 'review', rootId: 'mission' },
      summary: JSON.stringify({ schemaVersion: 1, decision: 'changes', findings: [finding] }),
    }],
  ]);
  const tree = () => buildMissionTree(root, (id) => reviews.get(id));
  const followUp = () => tree().children[0].children[0];
  assert.deepEqual(followUp(), {
    id: 'mission-review-1:newline', kind: 'follow-up', title: finding.claim,
    status: 'assigned', memberId: 'editor', reportedBy: 'reviewer', evidence: finding.evidence,
  });
  root.status = 'running';
  assert.equal(followUp().status, 'working');
  root.status = 'verifying';
  root.team.stage = 'testing';
  assert.equal(followUp().status, 'checking');
  root.team.stage = 'reviewing';
  root.team.reviewId = 'mission-review-2';
  reviews.set('mission-review-2', {
    id: 'mission-review-2', status: 'completed', memberId: 'reviewer',
    team: { kind: 'review', rootId: 'mission' },
    summary: JSON.stringify({ schemaVersion: 1, decision: 'pass', findings: [] }),
  });
  assert.equal(followUp().status, 'checking');
  root.status = 'completed';
  root.team.stage = 'ready';
  root.verifyExitCode = 0;
  root.verifiedTree = root.team.tree = 'reviewed-tree';
  assert.equal(followUp().status, 'verified');
  root.status = 'merged';
  assert.equal(tree().status, 'merged');
  root.team.tree = 'changed-tree';
  assert.equal(followUp().status, 'checking');
});

test('review disputes stay visible and an operator override is recorded separately', () => {
  const root = {
    id: 'mission', memberId: 'editor', status: 'queued',
    team: {
      kind: 'root', stage: 'awaiting_decision', round: 2, tree: 'reviewed-tree',
      reviewId: 'mission-review-1', pendingDecision: {
        kind: 'review_dispute', disputed: [{ findingId: 'disputed' }],
      },
    },
  };
  const review = {
    id: 'mission-review-1', status: 'completed', memberId: 'reviewer',
    team: { kind: 'review', rootId: 'mission' },
    summary: JSON.stringify({ schemaVersion: 1, decision: 'changes', findings: [
      { id: 'accepted', claim: 'Fix A' }, { id: 'disputed', claim: 'Fix B' },
    ] }),
  };
  const statuses = () => buildMissionTree(root, (id) => id === review.id ? review : null)
    .children[0].children.map(({ status }) => status);
  assert.deepEqual(statuses(), ['checking', 'decision']);
  root.status = 'completed';
  root.team.stage = 'ready';
  root.team.pendingDecision = null;
  root.team.decisions = [{ kind: 'review_dispute', action: 'override_challenge' }];
  root.verifyExitCode = 0;
  root.verifiedTree = 'reviewed-tree';
  assert.deepEqual(statuses(), ['overridden', 'overridden']);
});
