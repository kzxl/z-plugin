import crypto from 'node:crypto';
import { discardWorktree, getWorktreeDiff, snapshotWorktree } from './git-worktree.mjs';
import { runShellCommand } from './process-utils.mjs';
import { loadRepoConfig } from './repo-config.mjs';
import { runPreReviewGates, validateGatesList } from './runtime-bridge.mjs';

const VALID_TEAM_MODES = new Set(['fast', 'collaborative']);
const VALID_VERIFY_ORDERS = new Set(['before_review', 'after_review']);
const VALID_EVIDENCE_KINDS = new Set(['file', 'symbol', 'test', 'config', 'invariant']);
const VALID_PREFLIGHT_DECISIONS = new Set(['proceed', 'augment', 'challenge']);
const VALID_SEVERITIES = new Set(['blocker', 'suggestion', 'note']);
const VALID_DECISION_ACTIONS = new Set(['approve_spec', 'override_challenge', 'pick_option', 'request_fix', 'cancel']);
const ACTIVE_TEAM_STAGES = new Set([
  'preflight',
  'editing',
  'verifying',
  'testing',
  'reviewing',
  'editor_response',
  'merging',
]);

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

  const mode = input.team.mode ?? 'fast';
  if (!VALID_TEAM_MODES.has(mode)) {
    throw new Error("Invalid team.mode. Expected 'fast' or 'collaborative'.");
  }
  const verifyOrder = input.team.verifyOrder ?? (mode === 'collaborative' ? 'before_review' : 'after_review');
  if (!VALID_VERIFY_ORDERS.has(verifyOrder)) {
    throw new Error("Invalid team.verifyOrder. Expected 'before_review' or 'after_review'.");
  }

  const reviewerId = input.team.reviewerId;
  if (reviewerId !== undefined && (typeof reviewerId !== 'string' || !reviewerId.trim())) {
    throw new Error('Invalid team reviewer ID.');
  }
  if (reviewerId && reviewerId.trim() === input.memberId) {
    throw new Error('A team mission requires a reviewer distinct from the editor.');
  }

  const challengerId = input.team.challengerId;
  if (challengerId !== undefined && (typeof challengerId !== 'string' || !challengerId.trim())) {
    throw new Error('Invalid team challenger ID.');
  }
  if (challengerId && challengerId.trim() === input.memberId) {
    throw new Error('A team mission requires a challenger distinct from the editor.');
  }

  const maxVerifyRepairs =
    Number.isInteger(input.team.maxVerifyRepairs) && input.team.maxVerifyRepairs >= 0
      ? input.team.maxVerifyRepairs
      : mode === 'collaborative'
        ? 1
        : 0;
  const maxReviewRepairs =
    Number.isInteger(input.team.maxReviewRepairs) && input.team.maxReviewRepairs >= 0
      ? input.team.maxReviewRepairs
      : 1;
  const reviewerFallback = input.team.reviewerFallback ?? (mode === 'collaborative');
  const gates = input.team.gates !== undefined ? validateGatesList(input.team.gates, 'team.gates') : null;

  return {
    kind: 'root',
    mode,
    stage: mode === 'collaborative' ? 'preflight' : 'editing',
    verifyOrder,
    round: 1,
    repairs: 0,
    verifyRepairs: 0,
    reviewRepairs: 0,
    maxVerifyRepairs,
    maxReviewRepairs,
    reviewerId: reviewerId?.trim() ?? null,
    challengerId: challengerId?.trim() ?? null,
    reviewerFallback: Boolean(reviewerFallback),
    gates,
    preReviewGates: null,
    originalPrompt: input.prompt,
    preflightId: null,
    preflight: null,
    suggestions: [],
    preflightNotes: [],
    acceptedSuggestions: [],
    directive: null,
    reviewFindings: [],
    dissent: [],
    pendingDecision: null,
    decisions: [],
    repairHistory: [],
    lastRepairBaseTree: null,
    ownerPid: process.pid,
  };
}

const MAX_REPAIR_HISTORY = 6;

export function normalizeFailureText(raw) {
  let text = String(raw || '').replace(/\x1b\[[0-9;]*m/g, '');
  text = text.replace(/\d{4}-\d{2}-\d{2}T[\d:.Z+-]+/g, '<ts>');
  text = text.replace(/file:\/\/\/[^\s:'")]+/gi, (m) => {
    const clean = m.split(/[?#]/)[0];
    return clean.slice(clean.lastIndexOf('/') + 1);
  });
  text = text.replace(/[A-Za-z]:\\[^\s:'")]+/g, (m) => m.slice(m.lastIndexOf('\\') + 1));
  text = text.replace(/\/(?:tmp|var|Users|home)\/[^\s:'")]+/g, (m) => m.slice(m.lastIndexOf('/') + 1));
  text = text.replace(/:\d+(?::\d+)?/g, ':N');
  text = text.replace(/\b\d+(?:\.\d+)?\s*(?:ms|s)\b/g, '<dur>');
  text = text.replace(/0x[0-9a-f]+/gi, '<hex>');
  return text.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 1200);
}

export function computeFailureDigest(stage, rawText) {
  return crypto
    .createHash('sha256')
    .update(`${String(stage || 'unknown')}\n${normalizeFailureText(rawText)}`, 'utf8')
    .digest('hex')
    .slice(0, 16);
}

function summarizeErrorSample(rawText) {
  const lines = String(rawText || '')
    .replace(/\x1b\[[0-9;]*m/g, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';
  const hits = lines.filter((l) => /error|fail|assert|exception|cannot|invalid|expected|violation/i.test(l));
  const picked = (hits.length > 0 ? hits : lines.slice(-3)).slice(0, 3);
  return picked.join(' | ').slice(0, 240);
}

function appendRepairRecord(history, record) {
  const list = Array.isArray(history) ? history : [];
  const entry = {
    round: record.round,
    stage: record.stage,
    errorDigest: record.errorDigest ?? null,
    errorSample: String(record.errorSample || '').slice(0, 240),
    treeHash: record.treeHash ?? null,
    changedFiles: Array.isArray(record.changedFiles) ? record.changedFiles.slice(0, 8) : [],
  };
  return [...list, entry].slice(-MAX_REPAIR_HISTORY);
}

export function detectRepairThrashing(history = [], current = {}) {
  const prev = Array.isArray(history) && history.length > 0 ? history[history.length - 1] : null;
  if (!prev || prev.stage === 'human_decision') {
    return { thrashing: false };
  }
  if (current.treeHash && prev.treeHash && current.treeHash === prev.treeHash) {
    return {
      thrashing: true,
      reason: 'noop_repair',
      message: `Repair thrashing detected (no-op edit): worktree tree ${current.treeHash.slice(0, 12)} did not change between repair attempts.`,
    };
  }
  if (current.stage && current.stage === prev.stage && current.errorDigest && current.errorDigest === prev.errorDigest) {
    return {
      thrashing: true,
      reason: 'repeated_failure',
      message: `Repair thrashing detected (repeated failure): consecutive ${current.stage} failures produced the same normalized error digest (${current.errorDigest}).`,
    };
  }
  return { thrashing: false };
}

function formatRepairContext(history = []) {
  const recent = (Array.isArray(history) ? history : [])
    .filter((entry) => entry && entry.stage !== 'human_decision')
    .slice(-3);
  if (recent.length === 0) return '';
  const lines = [
    '',
    'Previous failed attempts (deterministic facts — diagnose a different root cause instead of repeating the same edit):',
  ];
  for (const r of recent) {
    const treeTag = r.treeHash ? r.treeHash.slice(0, 10) : 'none';
    const digestTag = r.errorDigest || 'none';
    lines.push(`- Round ${r.round} [${r.stage}] tree=${treeTag} digest=${digestTag}: ${r.errorSample}`);
  }
  return lines.join('\n');
}

function haltForRepairThrashing(engine, root, teamWithHistory, thrash, extraPatch = {}) {
  const cleanTeam = { ...teamWithHistory, lastRepairBaseTree: null };
  if (cleanTeam.mode === 'collaborative') {
    const decision = {
      id: `dec-thrash-${cleanTeam.round}`,
      kind: 'repair_thrashing',
      reason: thrash.reason,
      createdAt: new Date().toISOString(),
      summary: thrash.message,
      repairHistory: cleanTeam.repairHistory || [],
    };
    const nextTeam = {
      ...cleanTeam,
      stage: 'awaiting_decision',
      pendingDecision: decision,
      ownerPid: null,
      note: thrash.message,
    };
    if (
      engine.updateAndEmitJob(
        root.id,
        {
          ...extraPatch,
          status: 'queued',
          blockedReason: `awaiting_decision: repair_thrashing (${thrash.reason})`,
          ownerPid: null,
          team: nextTeam,
        },
        root.team,
      )
    ) {
      engine.emitAndStoreEvent(root.id, 'team', thrash.message, {
        decisionId: decision.id,
        reason: thrash.reason,
      });
      engine.scheduler.kick();
    }
    return;
  }
  blockTeam(engine, { ...root, team: cleanTeam }, thrash.message, {
    errorKind: 'repair_thrashing',
    ...extraPatch,
  }, root.team);
}

export function isTeamActive(team) {
  return team?.kind === 'root' && ACTIVE_TEAM_STAGES.has(team.stage);
}

export function parseStructuredJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  const fences = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (let i = fences.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(fences[i][1].trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // continue scanning earlier fences
    }
  }
  const firstBrace = raw.indexOf('{');
  const lastBrace = raw.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(raw.slice(firstBrace, lastBrace + 1));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function validateEvidenceList(evidence, ctx) {
  if (!Array.isArray(evidence)) return `${ctx}: evidence must be an array.`;
  for (let i = 0; i < evidence.length; i++) {
    const entry = evidence[i];
    if (!entry || typeof entry !== 'object') return `${ctx}.evidence[${i}] must be an object.`;
    if (!VALID_EVIDENCE_KINDS.has(entry.kind)) {
      return `${ctx}.evidence[${i}].kind must be one of file|symbol|test|config|invariant.`;
    }
    if (typeof entry.ref !== 'string' || !entry.ref.trim()) {
      return `${ctx}.evidence[${i}].ref must be a non-empty string.`;
    }
  }
  return null;
}

export function validatePreflightPayload(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: 'Preflight output must be a JSON object.' };
  }
  if (obj.schemaVersion !== 1) {
    return { ok: false, error: 'Preflight schemaVersion must equal 1.' };
  }
  if (!VALID_PREFLIGHT_DECISIONS.has(obj.decision)) {
    return { ok: false, error: 'Preflight decision must be proceed, augment, or challenge.' };
  }
  if (!Array.isArray(obj.items)) {
    return { ok: false, error: 'Preflight items must be an array.' };
  }
  for (let i = 0; i < obj.items.length; i++) {
    const item = obj.items[i];
    if (!item || typeof item !== 'object') return { ok: false, error: `items[${i}] must be an object.` };
    if (typeof item.id !== 'string' || !item.id.trim()) return { ok: false, error: `items[${i}].id is required.` };
    if (!VALID_SEVERITIES.has(item.severity)) {
      return { ok: false, error: `items[${i}].severity must be blocker, suggestion, or note.` };
    }
    if (typeof item.claim !== 'string' || !item.claim.trim()) return { ok: false, error: `items[${i}].claim is required.` };
    const evErr = validateEvidenceList(item.evidence ?? [], `items[${i}]`);
    if (evErr) return { ok: false, error: evErr };
  }
  return { ok: true, data: obj };
}

export function validateReviewPayload(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: 'Review output must be a JSON object.' };
  }
  if (obj.schemaVersion !== 1) {
    return { ok: false, error: 'Review schemaVersion must equal 1.' };
  }
  if (obj.decision !== 'pass' && obj.decision !== 'changes') {
    return { ok: false, error: "Review decision must be 'pass' or 'changes'." };
  }
  if (!Array.isArray(obj.findings)) {
    return { ok: false, error: 'Review findings must be an array.' };
  }
  const findingIds = new Set();
  for (let i = 0; i < obj.findings.length; i++) {
    const f = obj.findings[i];
    if (!f || typeof f !== 'object') return { ok: false, error: `findings[${i}] must be an object.` };
    if (typeof f.id !== 'string' || !f.id.trim()) return { ok: false, error: `findings[${i}].id is required.` };
    if (typeof f.claim !== 'string' || !f.claim.trim()) return { ok: false, error: `findings[${i}].claim is required.` };
    if (findingIds.has(f.id)) {
      return { ok: false, error: `Review finding ID '${f.id}' is duplicated.` };
    }
    findingIds.add(f.id);
    const evErr = validateEvidenceList(f.evidence ?? [], `findings[${i}]`);
    if (evErr) return { ok: false, error: evErr };
  }
  return { ok: true, data: obj };
}

export function validateEditorResponsePayload(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: 'Editor response output must be a JSON object.' };
  }
  if (obj.schemaVersion !== 1) {
    return { ok: false, error: 'Editor response schemaVersion must equal 1.' };
  }
  if (!Array.isArray(obj.responses)) {
    return { ok: false, error: 'Editor response responses must be an array.' };
  }
  for (let i = 0; i < obj.responses.length; i++) {
    const r = obj.responses[i];
    if (!r || typeof r !== 'object') return { ok: false, error: `responses[${i}] must be an object.` };
    if (typeof r.findingId !== 'string' || !r.findingId.trim()) {
      return { ok: false, error: `responses[${i}].findingId is required.` };
    }
    if (r.action !== 'accept' && r.action !== 'counter') {
      return { ok: false, error: `responses[${i}].action must be 'accept' or 'counter'.` };
    }
    if (typeof r.rationale !== 'string' || !r.rationale.trim()) {
      return { ok: false, error: `responses[${i}].rationale is required.` };
    }
    const evErr = validateEvidenceList(r.evidence ?? [], `responses[${i}]`);
    if (evErr) return { ok: false, error: evErr };
  }
  return { ok: true, data: obj };
}

function blockTeam(engine, root, message, patch = {}, expectedTeam = root.team) {
  const updated = engine.updateAndEmitJob(
    root.id,
    {
      status: root.status === 'cancelled' ? 'cancelled' : 'failed',
      errorKind: 'team_blocked',
      errorMessage: message,
      ownerPid: null,
      finishedAt: new Date().toISOString(),
      ...patch,
      team: { ...root.team, blockedAt: root.team.stage, stage: 'blocked', pendingDecision: null, note: message },
    },
    expectedTeam,
  );
  if (updated) {
    engine.emitAndStoreEvent(root.id, 'team', message);
    engine.scheduler.kick();
  }
}

export async function startPreflight(engine, root) {
  if (engine.stopping) return;
  const latest = engine.getJob(root.id);
  if (!latest || latest.team?.kind !== 'root' || latest.team.stage !== 'preflight') return;

  const preflightId = `${root.id}-preflight`;
  const team = { ...latest.team, preflightId, note: null };
  if (!engine.updateAndEmitJob(root.id, { team }, latest.team)) return;
  engine.emitAndStoreEvent(root.id, 'team', 'Running read-only pre-flight challenge and supplement pass.', { preflightId });

  const originalPrompt = team.originalPrompt || latest.prompt;
  const prompt = [
    'Perform a read-only pre-flight engineering critique of the task below BEFORE any code is written.',
    'Do NOT edit files. Challenge assumptions only when grounded in real repository evidence.',
    'Anti-theater rules:',
    '- Use severity "blocker" ONLY for direct contradiction with repo code/invariants, breaking API/security/data-loss risk, or material requirement ambiguity requiring human choice.',
    '- Use severity "suggestion" for concrete reuse opportunities or edge cases (non-binding for editor).',
    '- Use severity "note" for minor observations. Never expand allowedFiles silently.',
    'Return ONLY a single JSON object matching schemaVersion 1:',
    '{"schemaVersion":1,"decision":"proceed|augment|challenge","items":[{"id":"pf-1","severity":"blocker|suggestion|note","claim":"...","evidence":[{"kind":"file|symbol|test|config|invariant","ref":"..."}],"failureMode":"...","options":[{"id":"opt-1","summary":"..."}]}]}',
    '',
    'Immutable task prompt:',
    originalPrompt.slice(0, 8000),
    latest.allowedFiles?.length ? `\nAssigned allowedFiles boundary: ${latest.allowedFiles.join(', ')}` : '',
  ].join('\n');

  const explicitTarget = team.challengerId || team.reviewerId || undefined;
  const excludeIds = new Set([latest.memberId]);
  try {
    await engine.dispatch(
      {
        repoPath: latest.repoPath,
        memberId: explicitTarget,
        role: explicitTarget ? undefined : 'review',
        title: `Preflight · ${latest.title}`,
        isolation: 'direct',
        permissionMode: 'read_only',
        prompt,
        allowFallback: true,
        waveId: latest.waveId,
        parentTitle: latest.parentTitle,
      },
      { id: preflightId, excludeIds, queuePriority: 10, team: { kind: 'preflight', rootId: latest.id } },
    );
  } catch (err) {
    blockTeam(engine, engine.getJob(root.id) ?? latest, `Pre-flight challenger unavailable: ${err.message}`);
  }
}

async function finishPreflight(engine, root, preflightJob) {
  if (preflightJob.status !== 'completed') {
    blockTeam(engine, root, preflightJob.errorMessage || 'Pre-flight challenger did not complete.');
    return;
  }
  const validation = validatePreflightPayload(parseStructuredJson(preflightJob.summary));
  if (!validation.ok) {
    blockTeam(engine, root, `Pre-flight output invalid (must be schemaVersion 1 JSON): ${validation.error}`);
    return;
  }

  const data = validation.data;
  const blockers = data.items.filter((it) => it.severity === 'blocker');
  const suggestions = data.items.filter((it) => it.severity === 'suggestion');
  const notes = data.items.filter((it) => it.severity === 'note');
  const shouldPause = data.decision === 'challenge' || blockers.length > 0;

  if (shouldPause) {
    const decision = {
      id: `dec-preflight-${root.team.round}`,
      kind: 'preflight_challenge',
      createdAt: new Date().toISOString(),
      summary: blockers[0]?.claim || 'Pre-flight challenger raised a blocking concern.',
      items: data.items,
    };
    const nextTeam = {
      ...root.team,
      stage: 'awaiting_decision',
      preflight: data,
      suggestions,
      preflightNotes: notes,
      pendingDecision: decision,
      ownerPid: null,
      note: decision.summary,
    };
    if (
      engine.updateAndEmitJob(
        root.id,
        {
          status: 'queued',
          blockedReason: 'awaiting_decision: preflight_challenge',
          ownerPid: null,
          team: nextTeam,
        },
        root.team,
      )
    ) {
      engine.emitAndStoreEvent(root.id, 'team', `Awaiting decision on pre-flight challenge: ${decision.summary}`, {
        decisionId: decision.id,
      });
    }
    return;
  }

  const nextTeam = {
    ...root.team,
    stage: 'editing',
    preflight: data,
    suggestions,
    preflightNotes: notes,
    pendingDecision: null,
    note: suggestions.length ? `Pre-flight passed with ${suggestions.length} suggestion(s).` : null,
  };
  if (
    engine.updateAndEmitJob(
      root.id,
      {
        status: 'queued',
        blockedReason: null,
        ownerPid: null,
        team: nextTeam,
      },
      root.team,
    )
  ) {
    engine.emitAndStoreEvent(
      root.id,
      'team',
      suggestions.length
        ? `Pre-flight complete (${data.decision}): passing ${suggestions.length} non-binding suggestion(s) to editor.`
        : 'Pre-flight passed. Proceeding to editor.',
    );
    engine.scheduler.kick();
  }
}

async function runTeamVerification(engine, root, { afterReview }) {
  const tree = afterReview ? root.team.tree : await snapshotWorktree(root.workingDir);
  const testingStage = afterReview ? 'testing' : 'verifying';
  const testingTeam = { ...root.team, stage: testingStage, tree };
  if (!engine.updateAndEmitJob(root.id, { team: testingTeam, status: 'verifying' }, root.team)) return;
  engine.emitAndStoreEvent(
    root.id,
    'verify',
    `${afterReview ? 'Review passed. ' : ''}Running verification: ${root.verifyCommand}`,
  );

  const controller = new AbortController();
  engine.teamTests.set(root.id, controller);
  const slot = engine.allocateWorktreeSlot(root.id);
  const verifyEnv = engine.buildRuntimeEnv(root, { id: root.memberId }, slot);
  let result;
  try {
    result = await runShellCommand(root.verifyCommand, root.workingDir, 180_000, controller.signal, verifyEnv);
  } finally {
    engine.teamTests.delete(root.id);
    engine.releaseWorktreeSlot(root.id);
  }
  if (engine.stopping) return;
  if (controller.signal.aborted) {
    blockTeam(engine, { ...root, team: testingTeam }, 'Team verification was cancelled.', {
      status: 'cancelled',
      errorKind: 'cancelled',
    });
    return;
  }

  const evidence = { verifyExitCode: result.exitCode, verifyOutput: result.output.slice(0, 8000) };
  engine.emitAndStoreEvent(
    root.id,
    'verify',
    `Verification exited with code ${result.exitCode}${result.timedOut ? ' (timed out)' : ''}.`,
    evidence,
  );

  if (result.timedOut || result.exitCode !== 0) {
    const rawError = result.output || `exit ${result.exitCode}`;
    const record = {
      round: testingTeam.round,
      stage: 'verify',
      errorDigest: computeFailureDigest('verify', rawError),
      errorSample: summarizeErrorSample(rawError),
      treeHash: tree,
      changedFiles: [],
    };
    const thrash = detectRepairThrashing(testingTeam.repairHistory, record);
    const nextHistory = appendRepairRecord(testingTeam.repairHistory, record);
    if (!afterReview && (testingTeam.verifyRepairs ?? 0) < (testingTeam.maxVerifyRepairs ?? 0)) {
      if (thrash.thrashing) {
        haltForRepairThrashing(engine, { ...root, team: testingTeam }, { ...testingTeam, repairHistory: nextHistory }, thrash, evidence);
        return;
      }
      const nextTeam = {
        ...testingTeam,
        stage: 'editing',
        round: testingTeam.round + 1,
        repairs: (testingTeam.repairs ?? 0) + 1,
        verifyRepairs: (testingTeam.verifyRepairs ?? 0) + 1,
        repairHistory: nextHistory,
        lastRepairBaseTree: tree,
        note: `Verification failed; auto-repair attempt ${(testingTeam.verifyRepairs ?? 0) + 1}/${testingTeam.maxVerifyRepairs}.`,
      };
      engine.emitAndStoreEvent(root.id, 'team', nextTeam.note);
      await engine.resume(
        root.id,
        {
          feedback: `Verification command failed (exit ${result.exitCode}). Fix the issue before code review:\n${result.output.slice(0, 8000)}${formatRepairContext(nextHistory)}`,
        },
        testingTeam,
        { nextTeam },
      );
      return;
    }
    blockTeam(
      engine,
      { ...root, team: { ...testingTeam, repairHistory: nextHistory, lastRepairBaseTree: null } },
      'Team verification failed. See the Verify tab for output.',
      evidence,
      testingTeam,
    );
    return;
  }

  if (await snapshotWorktree(root.workingDir) !== tree) {
    blockTeam(
      engine,
      { ...root, team: testingTeam },
      'Verification changed the reviewed worktree. Resume the team mission before merging.',
      evidence,
    );
    return;
  }

  if (afterReview) {
    if (
      engine.updateAndEmitJob(
        root.id,
        {
          ...evidence,
          verifiedTree: tree,
          status: 'completed',
          ownerPid: null,
          finishedAt: new Date().toISOString(),
          team: { ...testingTeam, stage: 'ready', pendingDecision: null, note: null },
        },
        testingTeam,
      )
    ) {
      engine.emitAndStoreEvent(root.id, 'team', 'Review and verification passed. The worktree is ready to merge.');
      engine.scheduler.kick();
    }
    return;
  }

  // Verified before review: pin verifiedTree and proceed to independent review
  const updated = engine.updateAndEmitJob(
    root.id,
    {
      ...evidence,
      verifiedTree: tree,
      status: 'completed',
      ownerPid: null,
      team: testingTeam,
    },
    testingTeam,
  );
  if (updated) {
    await startReview(engine, updated);
  }
}

async function startReview(engine, root) {
  if (root.status !== 'completed') {
    blockTeam(engine, root, root.errorMessage || 'The editor did not complete the mission.');
    return;
  }
  const tree = root.verifiedTree || (await snapshotWorktree(root.workingDir));
  let effectiveGates = [];
  if (Array.isArray(root.team.gates)) {
    effectiveGates = root.team.gates;
  } else {
    try {
      effectiveGates = loadRepoConfig(root.repoPath).config?.gates ?? [];
    } catch {
      effectiveGates = [];
    }
  }
  let currentRoot = root;
  if (effectiveGates.length > 0) {
    const diff = await getWorktreeDiff(root.workingDir, 200_000, {
      baseRef: root.baseCommit || root.baseBranch,
    });
    const gateRes = await runPreReviewGates({
      worktreePath: root.workingDir,
      baseRef: diff.mergeBase || root.baseCommit,
      diffText: diff.diffText,
      changedFiles: diff.changedFiles,
      treeHash: diff.treeHash,
      gates: effectiveGates,
      commitMessage: root.title,
    });
    const gatedTeam = { ...root.team, preReviewGates: gateRes, tree: diff.treeHash };
    const saved = engine.updateAndEmitJob(root.id, { team: gatedTeam }, root.team);
    if (!saved) return;
    currentRoot = saved;
    const summaryText = gateRes.results
      .map((r) => `${r.gate}:${r.status}${r.findingsCount ? `(${r.findingsCount})` : ''}`)
      .join(', ');
    engine.emitAndStoreEvent(
      root.id,
      'team',
      `Pre-review gates ${gateRes.passed ? 'passed' : 'failed'}: ${summaryText}`,
      { preReviewGates: gateRes },
    );
    if (!gateRes.passed) {
      const details = gateRes.results
        .filter((r) => r.status === 'fail')
        .flatMap((r) => [`[${r.gate}] ${r.summary}`, ...r.findings.map((f) => `- ${f}`)])
        .join('\n');
      const record = {
        round: gatedTeam.round,
        stage: 'gate',
        errorDigest: computeFailureDigest('gate', details),
        errorSample: summarizeErrorSample(details),
        treeHash: diff.treeHash,
        changedFiles: (diff.changedFiles || []).slice(0, 8),
      };
      const thrash = detectRepairThrashing(gatedTeam.repairHistory, record);
      const nextHistory = appendRepairRecord(gatedTeam.repairHistory, record);
      if ((gatedTeam.verifyRepairs ?? 0) < (gatedTeam.maxVerifyRepairs ?? 0)) {
        if (thrash.thrashing) {
          haltForRepairThrashing(engine, currentRoot, { ...gatedTeam, repairHistory: nextHistory }, thrash);
          return;
        }
        const nextTeam = {
          ...gatedTeam,
          stage: 'editing',
          round: gatedTeam.round + 1,
          repairs: (gatedTeam.repairs ?? 0) + 1,
          verifyRepairs: (gatedTeam.verifyRepairs ?? 0) + 1,
          preReviewGates: gateRes,
          repairHistory: nextHistory,
          lastRepairBaseTree: diff.treeHash,
          note: `Pre-review gate failed; auto-repair attempt ${(gatedTeam.verifyRepairs ?? 0) + 1}/${gatedTeam.maxVerifyRepairs}.`,
        };
        await engine.resume(
          root.id,
          { feedback: `Deterministic pre-review gates failed before reviewer handoff. Fix these issues:\n${details}${formatRepairContext(nextHistory)}` },
          gatedTeam,
          { nextTeam },
        );
        return;
      }
      blockTeam(
        engine,
        { ...currentRoot, team: { ...gatedTeam, repairHistory: nextHistory, lastRepairBaseTree: null } },
        `Pre-review gate(s) failed before review:\n${details.slice(0, 1500)}`,
        {},
        gatedTeam,
      );
      return;
    }
  }

  const reviewId = `${currentRoot.id}-review-${currentRoot.team.round}`;
  const team = { ...currentRoot.team, stage: 'reviewing', reviewId, tree, note: null };
  if (!engine.updateAndEmitJob(currentRoot.id, { team }, currentRoot.team)) return;
  engine.emitAndStoreEvent(currentRoot.id, 'team', `Handing revision ${team.round} to a separate reviewer.`, { reviewId });

  const excludeIds = new Set([root.memberId, ...root.attempts.map((attempt) => attempt.memberId)]);
  const originalPrompt = team.originalPrompt || root.prompt;
  const isCollaborative = team.mode === 'collaborative';
  const promptLines = [
    'Review the editor’s changes against the task below. This is a read-only review. Do not edit or commit files.',
    `Inspect committed changes since the merge base with ${root.baseBranch || 'the target branch'}, staged and unstaged changes, and new files in this worktree.`,
  ];
  if (isCollaborative) {
    promptLines.push(
      'Return ONLY a single JSON object matching schemaVersion 1:',
      '{"schemaVersion":1,"decision":"pass|changes","findings":[{"id":"rv-1","severity":"blocker|suggestion|note","claim":"...","evidence":[{"kind":"file|symbol|test|config|invariant","ref":"..."}]}]}',
    );
  } else {
    promptLines.push(
      'Start your final response with exactly one decision line: REVIEW: PASS or REVIEW: CHANGES. If changes are needed, list actionable findings below it.',
    );
  }
  if (currentRoot.verifyExitCode === 0) {
    promptLines.push('', `Verification already passed on this exact tree (exit 0): ${currentRoot.verifyCommand}`);
  }
  if (currentRoot.team.preReviewGates?.results?.length) {
    promptLines.push('', 'Deterministic pre-review gates passed on this tree:');
    for (const g of currentRoot.team.preReviewGates.results) {
      promptLines.push(`- ${g.gate}: ${g.status} (${g.summary})`);
    }
    const probeGate = currentRoot.team.preReviewGates.results.find(
      (g) => g.gate === 'z-probe' && Array.isArray(g.anchors) && g.anchors.length > 0,
    );
    if (probeGate) {
      promptLines.push(
        '',
        'Advisory risk anchors to verify (static hints from z-probe — NOT confirmed bugs; verify against real code/tests before flagging):',
      );
      for (const a of probeGate.anchors.slice(0, 3)) {
        const tag = a.patternId || a.axis;
        const ev = a.evidence ? `: ${a.evidence}` : '';
        promptLines.push(`- ${a.sourceRef} [${tag}]${ev} | Check trigger: ${a.failureTrigger}`);
      }
    }
  }
  if (Array.isArray(team.suggestions) && team.suggestions.length > 0) {
    promptLines.push('', 'Pre-flight suggestions (non-binding considerations):');
    for (const s of team.suggestions) promptLines.push(`- [${s.id}] ${s.claim}`);
  }
  promptLines.push('', 'Task under review:', originalPrompt.slice(0, 8000));

  await engine.dispatch(
    {
      repoPath: root.workingDir,
      memberId: team.reviewerId || undefined,
      role: 'review',
      title: `Review ${team.round} · ${root.title}`,
      isolation: 'direct',
      permissionMode: 'read_only',
      prompt: promptLines.join('\n'),
      allowFallback: Boolean(team.reviewerFallback),
      waveId: root.waveId,
      parentTitle: root.parentTitle,
    },
    { id: reviewId, excludeIds, queuePriority: 10, team: { kind: 'review', rootId: root.id } },
  );
}

export function parseReviewOutcome(summary, isCollaborative) {
  const structured = parseStructuredJson(summary);
  if (structured) {
    const validated = validateReviewPayload(structured);
    if (validated.ok) {
      return {
        ok: true,
        decision: validated.data.decision,
        findings: validated.data.findings,
        textFindings: validated.data.findings.map((f) => `[${f.id}] (${f.severity || 'blocker'}) ${f.claim}`).join('\n'),
      };
    }
    if (isCollaborative) return { ok: false, error: validated.error };
  }
  if (isCollaborative) {
    return { ok: false, error: 'Collaborative review must return valid schemaVersion 1 JSON.' };
  }
  const text = summary || '';
  const decisions = [...text.matchAll(/^REVIEW:[ \t]*(PASS|CHANGES)[ \t]*$/gim)];
  if (decisions.length !== 1) {
    return { ok: false, error: 'The reviewer did not return one clear PASS or CHANGES decision.' };
  }
  const decision = decisions[0][1].toLowerCase();
  const body = text.replace(decisions[0][0], '').trim();
  const findings =
    decision === 'changes' && body
      ? [{ id: 'rv-1', severity: 'blocker', claim: body.slice(0, 2000), evidence: [] }]
      : [];
  return { ok: true, decision, findings, textFindings: body };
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

  const parsed = parseReviewOutcome(review.summary || '', root.team.mode === 'collaborative');
  if (!parsed.ok) {
    blockTeam(engine, root, parsed.error);
    return;
  }

  if (parsed.decision === 'changes') {
    const record = {
      round: root.team.round,
      stage: 'review',
      errorDigest: computeFailureDigest('review', parsed.textFindings || ''),
      errorSample: summarizeErrorSample(parsed.textFindings || ''),
      treeHash: root.team.tree || null,
      changedFiles: [],
    };
    const thrash = detectRepairThrashing(root.team.repairHistory, record);
    const nextHistory = appendRepairRecord(root.team.repairHistory, record);
    if ((root.team.reviewRepairs ?? root.team.repairs ?? 0) >= (root.team.maxReviewRepairs ?? 1) || !parsed.textFindings) {
      blockTeam(
        engine,
        { ...root, team: { ...root.team, repairHistory: nextHistory, lastRepairBaseTree: null } },
        parsed.textFindings
          ? `Review still requests changes. ${parsed.textFindings.slice(0, 1500)}`
          : 'Review requested changes without findings.',
        {},
        root.team,
      );
      return;
    }

    if (thrash.thrashing) {
      haltForRepairThrashing(engine, root, { ...root.team, repairHistory: nextHistory }, thrash);
      return;
    }

    if (root.team.mode === 'collaborative') {
      const nextTeam = {
        ...root.team,
        stage: 'editor_response',
        round: root.team.round + 1,
        reviewFindings: parsed.findings,
        repairHistory: nextHistory,
        lastRepairBaseTree: null,
        note: 'Reviewer requested changes; awaiting structured editor accept/counter response.',
      };
      const feedback = [
        'Respond to these independent review findings. Fix every finding you ACCEPT, and provide concrete evidence for any finding you COUNTER.',
        'Include exactly one response for each finding ID listed below.',
        'End your final response with ONLY a single JSON object matching schemaVersion 1:',
        '{"schemaVersion":1,"responses":[{"findingId":"rv-1","action":"accept|counter","rationale":"...","evidence":[{"kind":"file|symbol|test|config|invariant","ref":"..."}]}]}',
        '',
        'Review findings:',
        JSON.stringify(parsed.findings, null, 2),
      ].join('\n');
      await engine.resume(root.id, { feedback: `${feedback}${formatRepairContext(nextHistory)}` }, root.team, { nextTeam });
      return;
    }

    const nextTeam = {
      ...root.team,
      stage: 'editing',
      round: root.team.round + 1,
      repairs: (root.team.repairs ?? 0) + 1,
      reviewRepairs: (root.team.reviewRepairs ?? 0) + 1,
      reviewFindings: parsed.findings,
      repairHistory: nextHistory,
      lastRepairBaseTree: root.team.tree || null,
      note: null,
    };
    await engine.resume(
      root.id,
      { feedback: `Address these findings from the independent review:\n${parsed.textFindings.slice(0, 8000)}${formatRepairContext(nextHistory)}` },
      root.team,
      { nextTeam },
    );
    return;
  }

  // Review passed
  if (root.team.verifyOrder === 'before_review' && root.verifiedTree === root.team.tree) {
    if (
      engine.updateAndEmitJob(
        root.id,
        {
          status: 'completed',
          ownerPid: null,
          finishedAt: new Date().toISOString(),
          team: { ...root.team, stage: 'ready', pendingDecision: null, note: null },
        },
        root.team,
      )
    ) {
      engine.emitAndStoreEvent(
        root.id,
        'team',
        'Verification and independent review passed on the same tree. Ready to merge.',
      );
      engine.scheduler.kick();
    }
    return;
  }

  await runTeamVerification(engine, root, { afterReview: true });
}

async function finishEditorResponse(engine, root) {
  if (root.status !== 'completed') {
    blockTeam(engine, root, root.errorMessage || 'The editor failed while responding to review findings.');
    return;
  }
  const validation = validateEditorResponsePayload(parseStructuredJson(root.summary));
  if (!validation.ok) {
    blockTeam(engine, root, `Editor response invalid (must be schemaVersion 1 JSON): ${validation.error}`);
    return;
  }

  const responses = validation.data.responses;
  const findingsById = new Map((root.team.reviewFindings || []).map((f) => [f.id, f]));
  const responseIds = new Set(responses.map((response) => response.findingId));
  if (
    responses.length !== findingsById.size ||
    responseIds.size !== findingsById.size ||
    responses.some((response) => !findingsById.has(response.findingId))
  ) {
    blockTeam(engine, root, 'The editor must respond to each review finding exactly once.');
    return;
  }
  const disputed = responses.filter((r) => r.action === 'counter');
  const acceptedCount = responses.filter((r) => r.action === 'accept').length;

  if (disputed.length > 0) {
    const newDissent = disputed.map((r) => ({
      round: root.team.round,
      findingId: r.findingId,
      reviewerClaim: findingsById.get(r.findingId)?.claim || '',
      editorRationale: r.rationale,
      editorEvidence: r.evidence ?? [],
    }));
    const decision = {
      id: `dec-review-${root.team.round}`,
      kind: 'review_dispute',
      createdAt: new Date().toISOString(),
      findings: root.team.reviewFindings || [],
      responses,
      disputed,
      acceptedCount,
    };
    const nextTeam = {
      ...root.team,
      stage: 'awaiting_decision',
      dissent: [...(root.team.dissent || []), ...newDissent],
      pendingDecision: decision,
      ownerPid: null,
      note: `Editor countered ${disputed.length} review finding(s); awaiting decision.`,
    };
    if (
      engine.updateAndEmitJob(
        root.id,
        {
          status: 'queued',
          blockedReason: 'awaiting_decision: review_dispute',
          ownerPid: null,
          team: nextTeam,
        },
        root.team,
      )
    ) {
      engine.emitAndStoreEvent(root.id, 'team', nextTeam.note, { decisionId: decision.id });
      engine.scheduler.kick();
    }
    return;
  }

  // All findings accepted -> increment reviewRepairs, clear stale verifiedTree, run cleanup -> verify -> review
  const nextTeam = {
    ...root.team,
    stage: 'editing',
    repairs: (root.team.repairs ?? 0) + 1,
    reviewRepairs: (root.team.reviewRepairs ?? 0) + 1,
    lastRepairBaseTree: null,
    note: null,
  };
  const updated = engine.updateAndEmitJob(root.id, { verifiedTree: null, team: nextTeam }, root.team);
  if (updated) {
    await engine.runTrustedCleanupHook(updated);
    if (updated.team.verifyOrder === 'before_review') {
      await runTeamVerification(engine, updated, { afterReview: false });
    } else {
      await startReview(engine, updated);
    }
  }
}

export async function decideTeam(engine, jobId, input = {}) {
  const root = engine.getJob(jobId);
  if (!root) throw new Error(`Job not found: ${jobId}`);
  if (root.team?.kind !== 'root' || root.team.stage !== 'awaiting_decision' || !root.team.pendingDecision) {
    throw new Error(`Job ${jobId} is not awaiting a team decision.`);
  }
  const decision = root.team.pendingDecision;
  const { decisionId, action, optionId, allowedFiles, note } = input;
  if (!decisionId || decisionId !== decision.id) {
    throw new Error(`Invalid decisionId. Expected '${decision.id}'.`);
  }
  if (!VALID_DECISION_ACTIONS.has(action)) {
    throw new Error(`Invalid decision action '${action}'.`);
  }
  if (allowedFiles !== undefined && (!Array.isArray(allowedFiles) || allowedFiles.some((f) => typeof f !== 'string'))) {
    throw new Error('Invalid allowedFiles. Expected an array of strings.');
  }

  const record = {
    decisionId,
    kind: decision.kind,
    action,
    optionId: optionId ?? null,
    note: note ? String(note).trim().slice(0, 1000) : null,
    decidedAt: new Date().toISOString(),
  };
  const baseTeam = {
    ...root.team,
    pendingDecision: null,
    decisions: [...(root.team.decisions || []), record],
  };

  if (action === 'cancel') {
    if (root.worktreePath && root.branchName) {
      await discardWorktree(root.repoPath, root.worktreePath, root.branchName, true);
    }
    const cancelled = engine.updateAndEmitJob(
      root.id,
      {
        status: 'cancelled',
        errorKind: 'cancelled',
        blockedReason: null,
        ownerPid: null,
        worktreePath: null,
        finishedAt: new Date().toISOString(),
        team: { ...baseTeam, stage: 'blocked', blockedAt: 'awaiting_decision', note: 'Cancelled by decision.' },
      },
      root.team,
    );
    if (!cancelled) throw new Error('Decision could not be applied because the team stage already changed.');
    engine.emitAndStoreEvent(root.id, 'team', 'Team mission cancelled at awaiting_decision.');
    engine.scheduler.kick();
    return cancelled;
  }

  const extraScopePatch = allowedFiles !== undefined ? { allowedFilesJson: JSON.stringify(allowedFiles) } : {};

  if (decision.kind === 'preflight_challenge') {
    if (!['approve_spec', 'override_challenge', 'pick_option'].includes(action)) {
      throw new Error(`Action '${action}' is not valid for a preflight_challenge decision.`);
    }
    let directive = null;
    if (action === 'pick_option') {
      const matched = decision.items?.flatMap((it) => it.options || []).find((opt) => opt.id === optionId);
      directive = matched ? `Selected option [${matched.id}]: ${matched.summary}` : optionId ? `Selected option: ${optionId}` : null;
    } else if (action === 'override_challenge') {
      directive = note ? `Override challenge: ${note}` : 'Proceed with the original prompt (challenge overridden).';
    } else {
      directive = note ? `Approved spec with note: ${note}` : 'Approved pre-flight considerations.';
    }
    const acceptedSuggestions =
      action === 'override_challenge' ? [] : (root.team.suggestions || []);
    const updated = engine.updateAndEmitJob(
      root.id,
      {
        ...extraScopePatch,
        status: 'queued',
        blockedReason: null,
        ownerPid: null,
        team: {
          ...baseTeam,
          stage: 'editing',
          acceptedSuggestions,
          directive,
          note: directive,
        },
      },
      root.team,
    );
    if (!updated) throw new Error('Decision could not be applied because the team stage already changed.');
    engine.emitAndStoreEvent(root.id, 'team', `Decision recorded (${action}); queuing editor.`, { decisionId, action, optionId });
    engine.scheduler.kick();
    return updated;
  }

  if (decision.kind === 'repair_thrashing') {
    if (action !== 'request_fix') {
      throw new Error(`Action '${action}' is not valid for a repair_thrashing decision.`);
    }
    const nextHistory = appendRepairRecord(root.team.repairHistory, {
      round: root.team.round,
      stage: 'human_decision',
      errorDigest: null,
      errorSample: note ? String(note).trim() : 'Human steering applied',
      treeHash: null,
      changedFiles: [],
    });
    const nextTeam = {
      ...baseTeam,
      stage: 'editing',
      round: root.team.round + 1,
      repairHistory: nextHistory,
      lastRepairBaseTree: null,
      note: 'Human steering applied after repair thrashing; resuming editor.',
    };
    return engine.resume(
      root.id,
      {
        feedback: `Human steering after repair thrashing:\n${note ? String(note).trim() : 'Try a different approach.'}`,
      },
      root.team,
      { nextTeam, extraPatch: extraScopePatch },
    );
  }

  // review_dispute
  if (action === 'override_challenge') {
    const currentTree = await snapshotWorktree(root.workingDir);
    if (root.verifiedTree && currentTree === root.verifiedTree) {
      const updated = engine.updateAndEmitJob(
        root.id,
        {
          ...extraScopePatch,
          status: 'completed',
          blockedReason: null,
          ownerPid: null,
          finishedAt: new Date().toISOString(),
          team: { ...baseTeam, stage: 'ready', note: 'Reviewer dispute overridden; verified tree ready to merge.' },
        },
        root.team,
      );
      if (!updated) throw new Error('Decision could not be applied because the team stage already changed.');
      engine.emitAndStoreEvent(root.id, 'team', 'Dispute resolved in favor of editor; verified tree ready to merge.');
      engine.scheduler.kick();
      return updated;
    }
    const updated = engine.updateAndEmitJob(
      root.id,
      {
        ...extraScopePatch,
        status: 'verifying',
        blockedReason: null,
        team: { ...baseTeam, stage: 'testing', tree: currentTree, note: 'Re-verifying updated worktree after dispute override.' },
      },
      root.team,
    );
    if (!updated) throw new Error('Decision could not be applied because the team stage already changed.');
    await runTeamVerification(engine, updated, { afterReview: true });
    return engine.getJob(root.id);
  }

  if (action === 'request_fix') {
    const disputedText = (decision.disputed || [])
      .map((d) => `[${d.findingId}] ${d.rationale}`)
      .join('\n');
    const nextTeam = {
      ...baseTeam,
      stage: 'editing',
      round: root.team.round + 1,
      repairs: (root.team.repairs ?? 0) + 1,
      reviewRepairs: (root.team.reviewRepairs ?? 0) + 1,
      note: 'Decision sided with reviewer; editor asked to address disputed findings.',
    };
    const updated = await engine.resume(
      root.id,
      {
        feedback: `Human decision sided with the reviewer. Address these disputed findings:\n${disputedText}${note ? `\nNote: ${note}` : ''}`,
      },
      root.team,
      { nextTeam, extraPatch: extraScopePatch },
    );
    return updated;
  }

  throw new Error(`Action '${action}' is not valid for a review_dispute decision.`);
}

export async function advanceTeam(engine, jobId) {
  if (engine.stopping) return;
  const job = engine.getJob(jobId);
  if (!job?.team) return;
  const root = job.team.kind === 'root' ? job : engine.getJob(job.team.rootId);
  if (!isTeamActive(root?.team)) return;
  try {
    if (job.id === root.team.preflightId && root.team.stage === 'preflight') {
      await finishPreflight(engine, root, job);
      return;
    }
    if (job.id === root.id && root.team.stage === 'editing') {
      if (root.status !== 'completed') {
        blockTeam(engine, root, root.errorMessage || 'The editor did not complete the mission.');
        return;
      }
      await engine.runTrustedCleanupHook(root);
      if ((root.team.repairs ?? 0) > 0 && root.team.lastRepairBaseTree) {
        const afterTree = await snapshotWorktree(root.workingDir);
        if (afterTree === root.team.lastRepairBaseTree) {
          const nextHistory = appendRepairRecord(root.team.repairHistory, {
            round: root.team.round,
            stage: 'noop',
            errorDigest: computeFailureDigest('noop', afterTree),
            errorSample: 'Editor completed repair turn without modifying any file.',
            treeHash: afterTree,
            changedFiles: [],
          });
          haltForRepairThrashing(engine, root, { ...root.team, repairHistory: nextHistory }, {
            thrashing: true,
            reason: 'noop_repair',
            message: `Repair thrashing detected (no-op edit): editor finished repair round ${root.team.round} without modifying worktree tree ${afterTree.slice(0, 12)}.`,
          });
          return;
        }
      }
      if (root.team.verifyOrder === 'before_review') {
        await runTeamVerification(engine, root, { afterReview: false });
      } else {
        await startReview(engine, root);
      }
      return;
    }
    if (job.id === root.id && root.team.stage === 'editor_response') {
      await finishEditorResponse(engine, root);
      return;
    }
    if (job.id === root.team.reviewId && root.team.stage === 'reviewing') {
      await finishReview(engine, root, job);
    }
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
    const preflight = team.preflightId ? engine.getJob(team.preflightId) : null;
    if (team.stage === 'preflight' && preflight?.status === 'completed') {
      void advanceTeam(engine, preflight.id);
    } else if (team.stage === 'editing' && root.status === 'completed') {
      void advanceTeam(engine, root.id);
    } else if (team.stage === 'editor_response' && root.status === 'completed') {
      void advanceTeam(engine, root.id);
    } else if (team.stage === 'reviewing' && review?.status === 'completed') {
      void advanceTeam(engine, review.id);
    } else {
      if (team.stage === 'reviewing' && review && ['queued', 'running'].includes(review.status)) {
        engine.updateAndEmitJob(review.id, {
          status: 'failed',
          errorKind: 'team_interrupted',
          errorMessage: 'The review worker was interrupted.',
          finishedAt: new Date().toISOString(),
        });
      }
      blockTeam(engine, claimed, 'The crew host stopped during this handoff. Inspect the worktree and resume the mission.');
    }
  }
}
