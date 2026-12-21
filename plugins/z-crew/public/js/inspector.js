import {
  api,
  fileBasename,
  formatTime,
  isImeComposing,
  showToast,
  syncJobUrlParam,
  withButtonBusy,
} from './api.js';
import { scheduleCableRedraw } from './floor.js';
import { playSfx } from './sfx.js';
import {
  els,
  getActiveMergeItemForJob,
  getJobAllowedFiles,
  getLatestMergeItemForJob,
  getPipelineStages,
  getVerifyStage,
  isJobActive,
  isJobReadyMerge,
  state,
  STORAGE_DRAWER_WIDTH_KEY,
  STORAGE_STREAM_MODE_KEY,
} from './state.js';

let selectJobSeq = 0;
let loadDiffSeq = 0;
let lastDiffInfo = null;

let handlers = {
  onOpenConfirm: () => {},
  onJobSelectionChanged: () => {},
};

export function configureInspectorHandlers(next) {
  handlers = { ...handlers, ...next };
}

export function applyDrawerWidth() {
  const clamped = Math.max(380, Math.min(window.innerWidth * 0.92, state.drawerWidth || 540));
  els.inspectorDrawer.style.setProperty('--drawer-width', `${Math.round(clamped)}px`);
}

export function closeInspector() {
  state.selectedJobId = null;
  lastDiffInfo = null;
  state.drawerExpanded = false;
  els.inspectorDrawer.classList.remove('is-expanded');
  els.expandDrawerBtn.setAttribute('aria-pressed', 'false');
  els.inspectorDrawer.hidden = true;
  syncJobUrlParam(null);
  handlers.onJobSelectionChanged();
  scheduleCableRedraw();
}

export function setActiveTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('[data-tab]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.tab === tab);
  });
  els.tabStream.hidden = tab !== 'stream';
  els.tabDiff.hidden = tab !== 'diff';
  els.tabVerify.hidden = tab !== 'verify';
  els.tabBrief.hidden = tab !== 'brief';
  if (tab === 'diff' && state.selectedJobId) void loadDiff(state.selectedJobId);
}

export function openJobDiffTab(jobId) {
  setActiveTab('diff');
  void selectJob(jobId);
}

function renderMissionStepper(job) {
  const labels =
    job.team?.kind === 'root'
      ? job.team.verifyOrder === 'before_review'
        ? ['Edit', 'Verify', 'Review', 'Merge']
        : ['Edit', 'Review', 'Test', 'Merge']
      : ['Queued', 'Coding', 'Verify', 'Merge'];
  const stages = getPipelineStages(job);
  const teamNote = job.team?.note;
  els.teamStageNote.hidden = !teamNote;
  els.teamStageNote.textContent = teamNote || '';
  els.missionStepper.innerHTML = '';
  labels.forEach((label, idx) => {
    if (idx > 0) {
      const bar = document.createElement('span');
      bar.className = `step-bar${stages[idx - 1] === 'done' ? ' is-done' : ''}`;
      els.missionStepper.appendChild(bar);
    }
    const item = document.createElement('span');
    item.className = `step-item is-${stages[idx]}`;
    item.title = `${label}: ${stages[idx]}`;
    const dot = document.createElement('span');
    dot.className = 'step-dot';
    const text = document.createElement('span');
    text.textContent = label;
    item.append(dot, text);
    els.missionStepper.appendChild(item);
  });
}

function eventMatchesFilter(evt) {
  if (state.timelineFilter !== 'all' && evt.kind !== state.timelineFilter) return false;
  const term = state.streamSearch.trim().toLowerCase();
  if (term && !`${evt.kind} ${evt.text}`.toLowerCase().includes(term)) return false;
  return true;
}

function createStreamNode(evt) {
  const safeKind = ['message', 'tool_call', 'fallback', 'verify', 'error'].includes(evt.kind) ? evt.kind : 'status';
  if (state.streamMode === 'cards') {
    const card = document.createElement('div');
    card.className = `timeline-card is-${safeKind}`;
    const head = document.createElement('div');
    head.className = 'timeline-head';
    const kind = document.createElement('span');
    kind.className = 'timeline-kind';
    kind.textContent = evt.kind;
    const ts = document.createElement('span');
    ts.className = 'timeline-ts';
    ts.textContent = formatTime(evt.ts);
    head.append(kind, ts);
    const body = document.createElement('div');
    body.className = 'timeline-body';
    body.textContent = evt.text;
    card.append(head, body);
    return card;
  }

  const line = document.createElement('div');
  line.className = `stream-line is-${safeKind}`;
  const ts = document.createElement('span');
  ts.className = 'stream-line-ts';
  ts.textContent = formatTime(evt.ts);
  const kind = document.createElement('span');
  kind.className = 'stream-line-kind';
  kind.textContent = evt.kind === 'tool_call' ? 'tool' : evt.kind;
  const text = document.createElement('span');
  text.className = 'stream-line-text';
  text.textContent = evt.text;
  line.append(ts, kind, text);
  line.addEventListener('click', () => line.classList.toggle('is-expanded'));
  return line;
}

function scrollStreamToTail() {
  if (state.followTail && state.activeTab === 'stream') {
    els.tabStream.scrollTop = els.tabStream.scrollHeight;
  }
}

export function appendStreamEvent(evt) {
  if (!eventMatchesFilter(evt)) return;
  els.eventList.appendChild(createStreamNode(evt));
  while (els.eventList.children.length > 200) {
    els.eventList.firstElementChild?.remove();
  }
  scrollStreamToTail();
}

export function renderTimeline(events) {
  els.eventList.className = `stream-list ${state.streamMode === 'cards' ? 'is-cards' : 'is-compact'}`;
  els.streamModeBtn.textContent = state.streamMode === 'cards' ? 'Compact' : 'Cards';
  els.eventList.innerHTML = '';
  for (const evt of events) {
    if (!eventMatchesFilter(evt)) continue;
    els.eventList.appendChild(createStreamNode(evt));
  }
  scrollStreamToTail();
}

function isFileInScope(filePath, allowedFiles) {
  if (!allowedFiles || allowedFiles.length === 0) return true;
  const norm = String(filePath || '').replace(/^(\.\/)+/, '');
  return allowedFiles.some((pat) => {
    const clean = String(pat || '').replaceAll('\\', '/').replace(/^(\.\/)+/, '');
    if (!clean) return false;
    return norm === clean || (clean.endsWith('/') && norm.startsWith(clean));
  });
}

function parseDiffSections(text) {
  const sections = [];
  let current = null;
  let oldLn = 0;
  let newLn = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      const match = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      current = { file: match ? match[2] : line.replace('diff --git ', ''), adds: 0, dels: 0, lines: [] };
      sections.push(current);
      oldLn = 0;
      newLn = 0;
      continue;
    }
    if (!current) {
      current = { file: 'changes', adds: 0, dels: 0, lines: [] };
      sections.push(current);
    }
    if (line.startsWith('@@')) {
      const m = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      oldLn = m ? Number(m[1]) : 0;
      newLn = m ? Number(m[2]) : 0;
      current.lines.push({ type: 'hunk', oldLn: '', newLn: '', text: line });
      continue;
    }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      current.adds++;
      current.lines.push({ type: 'add', oldLn: '', newLn: newLn++, text: line });
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      current.dels++;
      current.lines.push({ type: 'del', oldLn: oldLn++, newLn: '', text: line });
    } else if (line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('new file') || line.startsWith('deleted file')) {
      current.lines.push({ type: 'meta', oldLn: '', newLn: '', text: line });
    } else {
      current.lines.push({ type: 'ctx', oldLn: oldLn || '', newLn: newLn || '', text: line });
      if (oldLn) oldLn++;
      if (newLn) newLn++;
    }
  }
  return sections;
}

function renderDiffViewer(diffText, job, changedFiles = [], isError = false) {
  els.diffOutput.innerHTML = '';
  els.diffFileJump.innerHTML = '';
  els.diffFileJump.hidden = true;
  els.diffScopeBadge.hidden = true;

  const text = (diffText || '').trim();
  if (!text) {
    const empty = document.createElement('div');
    empty.className = 'diff-empty';
    empty.textContent = 'No changes detected.';
    els.diffOutput.appendChild(empty);
    return;
  }
  if (isError) {
    const empty = document.createElement('div');
    empty.className = 'diff-empty is-error';
    empty.textContent = text;
    els.diffOutput.appendChild(empty);
    return;
  }

  const allowedFiles = getJobAllowedFiles(job);
  const sections = parseDiffSections(text);
  let outOfScopeCount = 0;

  if (sections.length > 0) {
    els.diffFileJump.hidden = false;
  }

  sections.forEach((sec, idx) => {
    const inScope = isFileInScope(sec.file, allowedFiles);
    if (!inScope) outOfScopeCount++;

    const groupId = `diff-sec-${idx}`;
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = `diff-jump-chip${inScope ? '' : ' is-out-of-scope'}`;
    jump.textContent = inScope ? fileBasename(sec.file) : `! ${fileBasename(sec.file)}`;
    jump.title = inScope ? sec.file : `Out of allowedFiles scope: ${sec.file}`;
    jump.addEventListener('click', () => {
      const target = document.getElementById(groupId);
      if (target) {
        target.open = true;
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
    els.diffFileJump.appendChild(jump);

    const group = document.createElement('details');
    group.id = groupId;
    group.className = 'diff-file-group';
    group.open = true;

    const summary = document.createElement('summary');
    summary.className = 'diff-file-summary';
    const nameEl = document.createElement('span');
    nameEl.className = 'diff-file-name';
    nameEl.textContent = inScope ? sec.file : `${sec.file} (out of scope)`;
    nameEl.title = sec.file;

    const statsEl = document.createElement('span');
    statsEl.className = 'diff-file-stats';
    const addEl = document.createElement('span');
    addEl.className = 'diff-stat-add';
    addEl.textContent = `+${sec.adds}`;
    const delEl = document.createElement('span');
    delEl.className = 'diff-stat-del';
    delEl.textContent = `-${sec.dels}`;
    statsEl.append(addEl, delEl);
    summary.append(nameEl, statsEl);
    group.appendChild(summary);

    for (const row of sec.lines) {
      const div = document.createElement('div');
      div.className = `diff-line${
        row.type === 'hunk'
          ? ' is-hunk'
          : row.type === 'add'
            ? ' is-add'
            : row.type === 'del'
              ? ' is-del'
              : ''
      }`;
      const lnOld = document.createElement('span');
      lnOld.className = 'diff-ln';
      lnOld.textContent = String(row.oldLn);
      const lnNew = document.createElement('span');
      lnNew.className = 'diff-ln';
      lnNew.textContent = String(row.newLn);
      const code = document.createElement('span');
      code.className = 'diff-code';
      code.textContent = row.text;
      div.append(lnOld, lnNew, code);
      group.appendChild(div);
    }
    els.diffOutput.appendChild(group);
  });

  if (outOfScopeCount === 0 && changedFiles.length > 0 && allowedFiles.length > 0) {
    outOfScopeCount = changedFiles.filter((f) => !isFileInScope(f, allowedFiles)).length;
  }
  if (outOfScopeCount > 0) {
    els.diffScopeBadge.hidden = false;
    els.diffScopeBadge.textContent = `${outOfScopeCount} Out of Scope`;
  }
}

function renderVerifyTab(job) {
  els.verifyPanel.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'verify-header';
  const cmd = document.createElement('span');
  cmd.className = 'verify-cmd';
  cmd.textContent = job.verifyCommand || 'No verify command configured';
  cmd.title = job.verifyCommand || '';

  const vStage = getVerifyStage(job);
  const badge = document.createElement('span');
  badge.className = `badge ${vStage === 'done' ? 'badge-success' : vStage === 'fail' ? 'badge-danger' : vStage === 'pending' ? 'badge-info' : ''}`;
  badge.textContent =
    vStage === 'done'
      ? `PASS (exit ${job.verifyExitCode})`
      : vStage === 'fail'
        ? `FAIL (exit ${job.verifyExitCode})`
        : vStage === 'pending'
          ? 'PENDING'
          : 'SKIPPED';
  head.append(cmd, badge);
  els.verifyPanel.appendChild(head);

  const output = job.verifyOutput
    ? job.verifyOutput
    : state.events
        .filter((e) => e.kind === 'verify')
        .map((e) => `[${formatTime(e.ts)}] ${e.text}`)
        .join('\n');

  const pre = document.createElement('pre');
  pre.className = 'code-block';
  pre.textContent = output || (job.verifyCommand ? 'Verification output not available yet.' : 'This mission was dispatched without a verifyCommand.');
  els.verifyPanel.appendChild(pre);
}

function renderBriefTab(job) {
  els.briefMetaGrid.innerHTML = '';
  const allowed = getJobAllowedFiles(job);
  const pairs = [
    ['Operator', `${job.memberId} (${job.driver})`],
    ['Role / Route', job.requestedRole ? `auto:${job.requestedRole}` : 'explicit'],
    ['Isolation', job.isolation],
    ['Permission', job.permissionMode],
    ['Repo Path', job.repoPath],
    ['Branch', job.branchName || '--'],
    ['Working Dir', job.workingDir],
    ['Allowed Files', allowed.length > 0 ? allowed.join(', ') : 'open scope'],
  ];
  for (const [k, v] of pairs) {
    const kv = document.createElement('div');
    kv.className = 'brief-kv';
    const keyEl = document.createElement('div');
    keyEl.className = 'brief-k';
    keyEl.textContent = k;
    const valEl = document.createElement('div');
    valEl.className = 'brief-v';
    valEl.textContent = v;
    kv.append(keyEl, valEl);
    els.briefMetaGrid.appendChild(kv);
  }
  els.briefOutput.textContent = job.prompt || '';
}

function addProofChip(label, variant = '', title = '') {
  const chip = document.createElement('span');
  chip.className = `proof-chip${variant ? ` is-${variant}` : ''}`;
  chip.textContent = label;
  if (title) chip.title = title;
  els.inspProofStrip.appendChild(chip);
}

function renderProofStrip(job, diffInfo = null) {
  if (!els.inspProofStrip) return;
  els.inspProofStrip.innerHTML = '';
  const activeDiff = diffInfo && diffInfo.jobId === job.id ? diffInfo : null;

  if (job.status === 'queued' && job.blockedReason) {
    addProofChip(`queued: ${job.blockedReason}`, 'warn', `Waiting in queue: ${job.blockedReason}`);
  } else if (job.blockedReason && job.status === 'failed') {
    addProofChip(job.blockedReason, 'fail', job.errorMessage || job.blockedReason);
  }

  if (job.baseCommit) {
    addProofChip(`base ${job.baseCommit.slice(0, 7)}`, '', `Base commit: ${job.baseCommit}`);
  } else if (job.baseBranch) {
    addProofChip(`base ${job.baseBranch}`, '', `Base branch: ${job.baseBranch}`);
  }

  if (job.verifiedTree) {
    const matched = activeDiff?.treeHash ? activeDiff.treeHash === job.verifiedTree : null;
    if (matched === false) {
      addProofChip('tree drifted', 'fail', `Verified ${job.verifiedTree.slice(0, 7)} != current ${activeDiff.treeHash.slice(0, 7)}`);
    } else {
      addProofChip(`tree ${job.verifiedTree.slice(0, 7)}`, 'ok', `Verified tree: ${job.verifiedTree}`);
    }
  } else if (activeDiff?.treeHash) {
    addProofChip(`tree ${activeDiff.treeHash.slice(0, 7)}`, '', `Current tree: ${activeDiff.treeHash}`);
  }

  const outCount = activeDiff?.outOfScopeFiles?.length ?? 0;
  if (outCount > 0) {
    addProofChip(`scope ${outCount} out`, 'warn', activeDiff.outOfScopeFiles.join(', '));
  } else if (Array.isArray(job.allowedFiles) && job.allowedFiles.length > 0 && activeDiff) {
    addProofChip('scope ok', 'ok', `Allowed: ${job.allowedFiles.join(', ')}`);
  }

  if (activeDiff?.mergeability) {
    const m = activeDiff.mergeability;
    if (m.status === 'clean') {
      addProofChip('merge clean', 'ok', 'Preflight merge-tree clean');
    } else if (m.status === 'conflict') {
      addProofChip(`conflict (${m.conflictFiles.length})`, 'fail', m.conflictFiles.join(', '));
    } else {
      addProofChip('merge unknown', 'warn', m.reason || 'Unable to verify mergeability');
    }
  }

  const vStage = getVerifyStage(job);
  if (vStage !== 'skipped') {
    addProofChip(
      vStage === 'done' ? 'verify pass' : vStage === 'fail' ? 'verify fail' : 'verify pending',
      vStage === 'done' ? 'ok' : vStage === 'fail' ? 'fail' : 'info',
      job.verifyCommand || '',
    );
  }

  if (job.usage && job.usage.totalTokens > 0) {
    const costPart = typeof job.usage.costUsd === 'number' ? ` · $${job.usage.costUsd.toFixed(4)}` : '';
    addProofChip(
      `${job.usage.totalTokens.toLocaleString()} tok${costPart}`,
      'info',
      `in:${job.usage.inputTokens} out:${job.usage.outputTokens} cached:${job.usage.cachedTokens}`,
    );
  }

  if (job.finalizeStrategy && job.mergedCommit) {
    addProofChip(
      `${job.finalizeStrategy} ${job.mergedCommit.slice(0, 7)}`,
      job.status === 'kept' ? 'info' : 'ok',
      `Finalized commit: ${job.mergedCommit}`,
    );
  }

  if (job.team?.kind === 'root' && job.team.mode === 'collaborative') {
    addProofChip(
      `team ${job.team.stage}`,
      job.team.stage === 'awaiting_decision' ? 'warn' : 'info',
      `Dissent: ${job.team.dissent?.length ?? 0} · Decisions: ${job.team.decisions?.length ?? 0}`,
    );
  }
  if (Array.isArray(job.team?.dissent) && job.team.dissent.length > 0) {
    addProofChip(`dissent ${job.team.dissent.length}`, 'warn', 'Recorded editor/reviewer disagreements');
  }

  const mqItem = getLatestMergeItemForJob(job.id);
  if (mqItem) {
    const mqVariant =
      mqItem.status === 'merged'
        ? 'ok'
        : mqItem.status === 'conflict' || mqItem.status === 'failed'
          ? 'fail'
          : 'info';
    addProofChip(
      `refinery ${mqItem.status}${mqItem.rebased ? ' (rebased)' : ''}`,
      mqVariant,
      mqItem.errorMessage || `Queue item ${mqItem.id} (${mqItem.strategy})`,
    );
  }

  els.inspProofStrip.hidden = els.inspProofStrip.children.length === 0;
}

function renderDecisionBox(job) {
  if (!els.inspDecisionBox) return;
  els.inspDecisionBox.innerHTML = '';
  const pending = job.team?.stage === 'awaiting_decision' ? job.team.pendingDecision : null;
  if (!pending) {
    els.inspDecisionBox.hidden = true;
    return;
  }

  els.inspDecisionBox.hidden = false;
  const title = document.createElement('p');
  title.className = 'decision-title';
  title.textContent =
    pending.kind === 'preflight_challenge'
      ? 'Decision Needed: Pre-flight Challenge'
      : 'Decision Needed: Review Dispute';
  els.inspDecisionBox.appendChild(title);

  const list = document.createElement('div');
  list.className = 'decision-list';
  if (pending.kind === 'preflight_challenge') {
    for (const item of pending.items || []) {
      const row = document.createElement('div');
      const ev = (item.evidence || []).map((e) => `${e.kind}:${e.ref}`).join(', ');
      row.textContent = `[${item.severity}] ${item.claim}${ev ? ` (${ev})` : ''}`;
      list.appendChild(row);
    }
  } else {
    for (const d of pending.disputed || []) {
      const row = document.createElement('div');
      row.textContent = `[${d.findingId}] Editor counter: ${d.rationale}`;
      list.appendChild(row);
    }
  }
  els.inspDecisionBox.appendChild(list);

  const actions = document.createElement('div');
  actions.className = 'decision-actions';
  const sendDecision = async (action, optionId) => {
    try {
      await api(`/api/jobs/${encodeURIComponent(job.id)}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decisionId: pending.id, action, optionId }),
      });
      showToast(`Decision applied: ${action}.`);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  if (pending.kind === 'preflight_challenge') {
    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = 'btn btn-primary btn-sm';
    approveBtn.textContent = 'Approve Spec';
    approveBtn.addEventListener('click', () => void sendDecision('approve_spec'));
    actions.appendChild(approveBtn);

    for (const item of pending.items || []) {
      for (const opt of item.options || []) {
        const optBtn = document.createElement('button');
        optBtn.type = 'button';
        optBtn.className = 'btn btn-default btn-sm';
        optBtn.textContent = `Pick: ${opt.summary.slice(0, 32)}`;
        optBtn.title = opt.summary;
        optBtn.addEventListener('click', () => void sendDecision('pick_option', opt.id));
        actions.appendChild(optBtn);
      }
    }

    const overrideBtn = document.createElement('button');
    overrideBtn.type = 'button';
    overrideBtn.className = 'btn btn-default btn-sm';
    overrideBtn.textContent = 'Override';
    overrideBtn.addEventListener('click', () => void sendDecision('override_challenge'));
    actions.appendChild(overrideBtn);
  } else {
    const fixBtn = document.createElement('button');
    fixBtn.type = 'button';
    fixBtn.className = 'btn btn-primary btn-sm';
    fixBtn.textContent = 'Side w/ Reviewer (Fix)';
    fixBtn.addEventListener('click', () => void sendDecision('request_fix'));
    const overrideBtn = document.createElement('button');
    overrideBtn.type = 'button';
    overrideBtn.className = 'btn btn-default btn-sm';
    overrideBtn.textContent = 'Side w/ Editor';
    overrideBtn.addEventListener('click', () => void sendDecision('override_challenge'));
    actions.append(fixBtn, overrideBtn);
  }

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-danger btn-sm';
  cancelBtn.textContent = 'Cancel Mission';
  cancelBtn.addEventListener('click', () => void sendDecision('cancel'));
  actions.appendChild(cancelBtn);
  els.inspDecisionBox.appendChild(actions);
}

export function renderInspector() {
  const job = state.jobs.find((j) => j.id === state.selectedJobId);
  if (!job) {
    els.inspectorDrawer.hidden = true;
    return;
  }

  applyDrawerWidth();
  els.inspectorDrawer.hidden = false;
  els.inspTitle.textContent = job.title;
  els.inspMeta.textContent = [
    job.id,
    job.memberId,
    job.driver,
    job.isolation,
    job.errorKind ? `err:${job.errorKind}` : '',
    job.branchName ? `branch:${job.branchName}` : '',
  ]
    .filter(Boolean)
    .join(' / ');

  renderMissionStepper(job);
  renderProofStrip(job, lastDiffInfo);
  renderDecisionBox(job);

  const active = isJobActive(job);
  const activeMergeItem = getActiveMergeItemForJob(job.id);
  const pendingTeam = job.team?.kind === 'root' && !['ready', 'blocked', 'awaiting_decision'].includes(job.team.stage);
  const canFinalize =
    !active &&
    !activeMergeItem &&
    !pendingTeam &&
    job.team?.stage !== 'awaiting_decision' &&
    job.isolation === 'worktree' &&
    !['merged', 'kept', 'discarded'].includes(job.status);
  const readyMerge = isJobReadyMerge(job);
  els.cancelJobBtn.hidden = !active;
  els.mergeJobBtn.hidden = !canFinalize || (job.team?.kind === 'root' && !readyMerge);
  if (els.queueMergeBtn) {
    els.queueMergeBtn.hidden = !canFinalize || !readyMerge;
  }
  els.finalizeDivider.hidden = !canFinalize;
  els.discardJobBtn.hidden = !canFinalize;

  const canResume =
    !active &&
    !activeMergeItem &&
    !pendingTeam &&
    job.team?.stage !== 'awaiting_decision' &&
    job.team?.kind !== 'review' &&
    !['merged', 'kept', 'discarded'].includes(job.status);
  els.resumeBtn.disabled = !canResume;
  els.resumeInput.disabled = !canResume;

  const attempts = Array.isArray(job.attempts) ? job.attempts : [];
  if (attempts.length > 0) {
    els.inspAttemptsBox.hidden = false;
    els.inspAttemptsBox.innerHTML = '';
    const hqChip = document.createElement('span');
    hqChip.className = 'attempt-chip';
    hqChip.textContent = `HQ [${job.requestedRole ? `auto:${job.requestedRole}` : 'explicit'}]`;
    els.inspAttemptsBox.appendChild(hqChip);

    attempts.forEach((a) => {
      const arrow = document.createElement('span');
      arrow.className = 'chain-arrow';
      arrow.textContent = '->';
      const chip = document.createElement('span');
      const ok = a.exitCode === 0;
      chip.className = `attempt-chip ${ok ? 'is-ok' : 'is-fail'}`;
      chip.textContent = `#${a.attempt} ${a.memberId} [${ok ? 'OK' : a.errorKind || a.exitCode}] ${Math.round((a.durationMs || 0) / 1000)}s`;
      els.inspAttemptsBox.append(arrow, chip);
    });
  } else {
    els.inspAttemptsBox.hidden = true;
  }

  if (job.summary || job.errorMessage) {
    els.inspSummaryBox.hidden = false;
    els.inspSummaryBox.textContent = job.errorMessage ? `Error: ${job.errorMessage}` : job.summary;
  } else {
    els.inspSummaryBox.hidden = true;
  }

  renderTimeline(state.events);
  renderVerifyTab(job);
  renderBriefTab(job);
}

export async function loadDiff(jobId) {
  const seq = ++loadDiffSeq;
  state.currentDiffText = '';
  state.currentDiffFiles = [];
  els.diffFilesInfo.textContent = 'Loading diff...';
  els.diffScopeBadge.hidden = true;
  if (els.diffMergeBadge) els.diffMergeBadge.hidden = true;
  els.diffFileJump.hidden = true;
  els.diffOutput.innerHTML = '';
  const loading = document.createElement('div');
  loading.className = 'diff-empty';
  loading.textContent = 'Loading diff...';
  els.diffOutput.appendChild(loading);
  try {
    const diff = await api(`/api/jobs/${encodeURIComponent(jobId)}/diff`);
    if (seq !== loadDiffSeq || state.selectedJobId !== jobId) return;
    lastDiffInfo = { jobId, ...diff };
    state.currentDiffText = diff.diffText || '';
    state.currentDiffFiles = diff.changedFiles || [];
    els.diffFilesInfo.textContent = `${state.currentDiffFiles.length} file(s)${diff.truncated ? ' (truncated)' : ''}`;
    if (els.diffMergeBadge) {
      const m = diff.mergeability;
      if (m?.status === 'clean') {
        els.diffMergeBadge.hidden = false;
        els.diffMergeBadge.className = 'badge badge-success';
        els.diffMergeBadge.textContent = 'Merge Clean';
        els.diffMergeBadge.title = 'Preflight merge-tree check passed';
      } else if (m?.status === 'conflict') {
        els.diffMergeBadge.hidden = false;
        els.diffMergeBadge.className = 'badge badge-danger';
        els.diffMergeBadge.textContent = `Conflict (${m.conflictFiles.length})`;
        els.diffMergeBadge.title = m.conflictFiles.join(', ');
      } else if (m?.status === 'unknown') {
        els.diffMergeBadge.hidden = false;
        els.diffMergeBadge.className = 'badge badge-warning';
        els.diffMergeBadge.textContent = 'Merge Unknown';
        els.diffMergeBadge.title = m.reason || 'Mergeability could not be checked';
      } else {
        els.diffMergeBadge.hidden = true;
      }
    }
    const job = state.jobs.find((j) => j.id === jobId);
    if (job) renderProofStrip(job, lastDiffInfo);
    renderDiffViewer(diff.diffText, job, state.currentDiffFiles);
  } catch (err) {
    if (seq !== loadDiffSeq || state.selectedJobId !== jobId) return;
    els.diffFilesInfo.textContent = 'Failed to load diff';
    renderDiffViewer(`Error loading diff: ${err.message}`, null, [], true);
  }
}

export async function selectJob(jobId) {
  const seq = ++selectJobSeq;
  state.selectedJobId = jobId;
  syncJobUrlParam(jobId);
  handlers.onJobSelectionChanged();
  if (state.jobs.some((j) => j.id === jobId)) {
    renderInspector();
  }
  try {
    const data = await api(`/api/jobs/${encodeURIComponent(jobId)}?tail=200`);
    if (seq !== selectJobSeq || state.selectedJobId !== jobId) return;
    const idx = state.jobs.findIndex((j) => j.id === jobId);
    if (idx >= 0) state.jobs[idx] = data.job;
    else state.jobs.unshift(data.job);
    state.events = data.events || [];
    if (state.events.length > 0) {
      state.latestEventByJob.set(jobId, state.events[state.events.length - 1].text);
    }
    renderInspector();
    scheduleCableRedraw();
    if (state.activeTab === 'diff') await loadDiff(jobId);
  } catch (err) {
    if (seq !== selectJobSeq) return;
    showToast(err.message, true);
  }
}

export function bindInspectorEvents() {
  els.closeDrawerBtn.addEventListener('click', closeInspector);
  els.expandDrawerBtn.addEventListener('click', () => {
    state.drawerExpanded = !state.drawerExpanded;
    els.inspectorDrawer.classList.toggle('is-expanded', state.drawerExpanded);
    els.expandDrawerBtn.setAttribute('aria-pressed', String(state.drawerExpanded));
  });

  // Drag-resize drawer
  els.drawerResizeHandle.addEventListener('pointerdown', (e) => {
    if (state.drawerExpanded) return;
    e.preventDefault();
    els.drawerResizeHandle.classList.add('is-dragging');
    els.drawerResizeHandle.setPointerCapture(e.pointerId);
    const onMove = (ev) => {
      state.drawerWidth = Math.max(380, Math.min(window.innerWidth * 0.92, window.innerWidth - ev.clientX));
      applyDrawerWidth();
    };
    const onUp = () => {
      els.drawerResizeHandle.classList.remove('is-dragging');
      localStorage.setItem(STORAGE_DRAWER_WIDTH_KEY, String(Math.round(state.drawerWidth)));
      els.drawerResizeHandle.removeEventListener('pointermove', onMove);
      els.drawerResizeHandle.removeEventListener('pointerup', onUp);
    };
    els.drawerResizeHandle.addEventListener('pointermove', onMove);
    els.drawerResizeHandle.addEventListener('pointerup', onUp);
  });

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
  });

  document.querySelectorAll('[data-timeline-kind]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.timelineFilter = btn.dataset.timelineKind || 'all';
      document.querySelectorAll('[data-timeline-kind]').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderTimeline(state.events);
    });
  });

  els.streamSearchInput.addEventListener('input', () => {
    state.streamSearch = els.streamSearchInput.value;
    renderTimeline(state.events);
  });

  els.streamModeBtn.addEventListener('click', () => {
    state.streamMode = state.streamMode === 'cards' ? 'compact' : 'cards';
    localStorage.setItem(STORAGE_STREAM_MODE_KEY, state.streamMode);
    renderTimeline(state.events);
  });

  els.followTailBtn.addEventListener('click', () => {
    state.followTail = !state.followTail;
    els.followTailBtn.classList.toggle('is-active', state.followTail);
    els.followTailBtn.setAttribute('aria-pressed', String(state.followTail));
    if (state.followTail) scrollStreamToTail();
  });

  els.tabStream.addEventListener('scroll', () => {
    const dist = els.tabStream.scrollHeight - els.tabStream.scrollTop - els.tabStream.clientHeight;
    if (dist > 40 && state.followTail) {
      state.followTail = false;
      els.followTailBtn.classList.remove('is-active');
      els.followTailBtn.setAttribute('aria-pressed', 'false');
    }
  });

  els.diffExpandAllBtn.addEventListener('click', () => {
    els.diffOutput.querySelectorAll('details.diff-file-group').forEach((d) => { d.open = true; });
  });
  els.diffCollapseAllBtn.addEventListener('click', () => {
    els.diffOutput.querySelectorAll('details.diff-file-group').forEach((d) => { d.open = false; });
  });
  els.copyDiffBtn.addEventListener('click', async () => {
    if (!state.currentDiffText.trim()) return showToast('No diff loaded to copy.', true);
    try {
      await navigator.clipboard.writeText(state.currentDiffText);
      showToast('Diff copied to clipboard.');
    } catch (err) {
      showToast(`Copy failed: ${err.message}`, true);
    }
  });
  els.reloadDiffBtn.addEventListener('click', () => {
    if (state.selectedJobId) void loadDiff(state.selectedJobId);
  });

  els.resumeInput.addEventListener('keydown', (e) => {
    if (isImeComposing(e)) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !els.resumeBtn.disabled) {
      e.preventDefault();
      els.resumeForm.requestSubmit();
    }
  });

  els.resumeForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.selectedJobId || !els.resumeInput.value.trim()) return;
    await withButtonBusy(els.resumeBtn, 'Resuming...', async () => {
      try {
        await api(`/api/jobs/${encodeURIComponent(state.selectedJobId)}/resume`, {
          method: 'POST',
          body: JSON.stringify({ feedback: els.resumeInput.value.trim() }),
        });
        els.resumeInput.value = '';
        playSfx('launch');
        showToast('Resumed mission.');
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  els.cancelJobBtn.addEventListener('click', () => {
    if (!state.selectedJobId) return;
    void withButtonBusy(els.cancelJobBtn, 'Aborting...', async () => {
      try {
        await api(`/api/jobs/${encodeURIComponent(state.selectedJobId)}/cancel`, { method: 'POST', body: '{}' });
        showToast('Abort requested.');
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  els.queueMergeBtn?.addEventListener('click', () => {
    if (!state.selectedJobId) return;
    const id = state.selectedJobId;
    void withButtonBusy(els.queueMergeBtn, 'Queuing...', async () => {
      try {
        await api('/api/merge-queue', { method: 'POST', body: JSON.stringify({ jobId: id }) });
        showToast(`Queued ${id} in Refinery.`);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  els.mergeJobBtn.addEventListener('click', () => {
    if (!state.selectedJobId) return;
    const id = state.selectedJobId;
    const job = state.jobs.find((j) => j.id === id);
    const verifyLabel = !job?.verifyCommand
      ? 'skipped (no verify command)'
      : job.verifyExitCode === 0
        ? 'passed (exit 0)'
        : `failed/incomplete (exit ${job.verifyExitCode ?? 'none'})`;
    const riskyStatus = job?.status === 'failed' || job?.status === 'cancelled';
    const riskyVerify = Boolean(job?.verifyCommand && job.verifyExitCode !== 0);
    const warning = riskyStatus
      ? `Mission status is '${job.status}'. Merging may introduce broken or partial edits.`
      : riskyVerify
        ? `Verification command did not pass (${verifyLabel}). Confirm before merging.`
        : '';
    handlers.onOpenConfirm(
      'Finalize Worktree Branch',
      `Finalize mission ${id} branch into its base branch or keep the branch?`,
      async (strategy = 'merge') => {
        await api(`/api/jobs/${encodeURIComponent(id)}/finalize`, {
          method: 'POST',
          body: JSON.stringify({ action: 'merge', strategy }),
        });
        playSfx('merge');
        showToast(strategy === 'keep_branch' ? `Kept branch for ${id}.` : `Finalized ${id} (${strategy}).`);
      },
      {
        okLabel: warning ? 'Finalize Anyway' : 'Finalize Branch',
        okVariant: warning ? 'danger' : 'primary',
        showStrategy: true,
        defaultStrategy: 'merge',
        details: [
          `Branch: ${job?.branchName || 'unknown'} -> ${job?.baseBranch || 'base'}`,
          `Changed files: ${job?.changedFilesCount ?? 0}`,
          `Verify: ${verifyLabel}`,
        ],
        warning,
        warningDanger: riskyStatus,
      },
    );
  });

  els.discardJobBtn.addEventListener('click', () => {
    if (!state.selectedJobId) return;
    const id = state.selectedJobId;
    const job = state.jobs.find((j) => j.id === id);
    handlers.onOpenConfirm(
      'Discard Worktree',
      `Permanently discard uncommitted changes and branch for ${id}?`,
      async () => {
        await api(`/api/jobs/${encodeURIComponent(id)}/finalize`, {
          method: 'POST',
          body: JSON.stringify({ action: 'discard' }),
        });
        showToast(`Discarded ${id}.`);
      },
      {
        okLabel: 'Discard',
        okVariant: 'danger',
        details: [
          `Branch: ${job?.branchName || 'unknown'}`,
          `Changed files: ${job?.changedFilesCount ?? 0}`,
          `Status: ${job?.status || 'unknown'}`,
        ],
        warning: 'This action cannot be undone.',
        warningDanger: true,
      },
    );
  });
}
