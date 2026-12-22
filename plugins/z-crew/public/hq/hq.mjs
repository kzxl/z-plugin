import { groupMissions, isUnitWorking, missionPhases, missionStatus, workflowTitle } from './operations.mjs';

const ui = Object.fromEntries([
  'connection', 'refresh', 'deploy', 'workspace-summary', 'missions', 'mission-count',
  'overview', 'overview-body', 'field', 'field-count', 'tree', 'tree-count',
  'inspector', 'context-tabs', 'details-tab', 'agents-tab', 'agent-panel',
  'dispatch-dialog', 'dispatch-form', 'dispatch-error', 'close-dispatch',
].map((id) => [id, document.getElementById(id)]));
const state = {
  jobs: [], members: [], missionId: null, selectedNode: null,
  detail: null, tree: null, diff: null, loadError: '', actionError: '', busy: false,
};

const labels = {
  assigned: 'Assigned', working: 'In progress', checking: 'Checking', verified: 'Verified',
  decision: 'Decision required', reported: 'Reported', overridden: 'Exception approved',
  preflight: 'Preflight', editing: 'In implementation', testing: 'Testing', verifying: 'Verifying',
  reviewing: 'In review', editor_response: 'Responding to review', changes: 'Changes requested',
  awaiting_decision: 'Decision required', ready: 'Ready to merge', merging: 'Merging', merged: 'Merged',
  queued: 'Queued', running: 'Running', completed: 'Completed',
  blocked: 'Blocked', failed: 'Failed', cancelled: 'Cancelled', discarded: 'Discarded',
  available: 'Available', disabled: 'Disabled',
};
const good = new Set(['verified', 'ready', 'merged', 'completed', 'available']);
const negative = new Set(['failed', 'blocked', 'discarded', 'cancelled']);
const attention = new Set(['awaiting_decision', 'decision', 'changes', 'overridden']);
const active = new Set(['preflight', 'running', 'verifying', 'working', 'checking', 'editor_response',
  'editing', 'reviewing', 'testing', 'merging', 'assigned']);
const roleNames = { bugfix: 'Bug fixes', test: 'Testing', review: 'Review', audit: 'Audit', architecture: 'Architecture',
  refactor: 'Refactoring', crud: 'Implementation', research: 'Research', docs: 'Documentation', explore: 'Exploration' };
const missions = () => state.jobs.filter((job) => job.team?.kind === 'root');
const jobUrl = (id, sub = '') => '/api/jobs/' + encodeURIComponent(id) + sub;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(text, click, className = '') {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', click);
  return node;
}

function memberName(id) {
  if (!id) return '';
  return state.members.find((member) => member.id === id)?.displayName || id;
}

function badge(status) {
  const chip = el('span', 'badge', labels[status] || status);
  chip.dataset.tone = good.has(status) ? 'good' : negative.has(status) ? 'negative' :
    attention.has(status) ? 'attention' : active.has(status) ? 'active' : 'neutral';
  return chip;
}

async function api(path, body) {
  const response = await fetch(path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'HTTP ' + response.status);
  return payload;
}

function replaceInteractive(container, children) {
  const focusKey = container.contains(document.activeElement) ? document.activeElement.dataset.control : null;
  container.replaceChildren(...children);
  if (focusKey) container.querySelector('[data-control="' + CSS.escape(focusKey) + '"]')?.focus({ preventScroll: true });
}

function renderMissions() {
  const all = missions();
  const groups = groupMissions(all);
  const metrics = [
    ['Needs attention', groups[0].jobs.length, 'attention'],
    ['In progress', groups[1].jobs.length, 'active'],
    ['Total missions', all.length, 'neutral'],
  ];
  ui['workspace-summary'].replaceChildren(...metrics.map(([label, count, tone]) => {
    const metric = el('div', 'metric');
    if (count) metric.dataset.tone = tone;
    metric.append(el('strong', '', count), el('span', '', label));
    return metric;
  }));
  ui.missions.setAttribute('aria-busy', 'false');
  ui['mission-count'].textContent = String(all.length);
  if (!all.length) {
    const empty = el('div', 'empty', 'No missions yet.');
    empty.append(button('New mission', openDispatch, 'primary'));
    ui.missions.replaceChildren(empty);
    return;
  }
  const sections = groups.filter(({ jobs }) => jobs.length).map(({ id, label, jobs }) => {
    const section = el('section', 'mission-group');
    section.dataset.group = id;
    const heading = el('h3', 'mission-group-title');
    heading.append(el('span', '', label), el('span', 'group-count', jobs.length));
    section.append(heading);
    for (const mission of jobs) {
      const item = button('', () => selectMission(mission.id), 'mission-button');
      item.dataset.control = mission.id;
      item.setAttribute('aria-pressed', String(mission.id === state.missionId));
      const repo = mission.repoPath?.split(/[\\/]/).filter(Boolean).at(-1);
      item.append(el('span', 'title', mission.title), el('span', 'meta', repo), badge(missionStatus(mission)));
      section.append(item);
    }
    return section;
  });
  replaceInteractive(ui.missions, sections);
}

const contextTabs = [ui['details-tab'], ui['agents-tab']];
function selectContext(tab, focus = false) {
  for (const item of contextTabs) {
    const selected = item === tab;
    item.setAttribute('aria-selected', String(selected));
    item.tabIndex = selected ? 0 : -1;
    ui[item.getAttribute('aria-controls')].hidden = !selected;
  }
  if (focus) tab.focus();
}

function showMissionDetails() {
  state.selectedNode = null;
  selectContext(ui['details-tab']);
  renderTree();
  renderInspector();
  ui.inspector.focus();
}

function renderRoster() {
  ui.field.setAttribute('aria-busy', 'false');
  const jobs = state.jobs.filter(isUnitWorking);
  const working = new Set(jobs.map((job) => job.memberId));
  ui['field-count'].textContent = working.size + ' of ' + state.members.length + ' active';
  if (!state.members.length) {
    ui.field.replaceChildren(el('p', 'empty', 'No agents are configured.'));
    return;
  }
  const roster = el('ul', 'roster');
  const rank = (member) => !member.enabled ? 3 : working.has(member.id) ? 1 : member.defaultPermission === 'read_only' ? 2 : 0;
  for (const member of [...state.members].sort((a, b) => rank(a) - rank(b))) {
    const row = el('li', 'agent-row');
    const name = member.displayName || member.id;
    const initials = name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
    const avatar = el('span', 'avatar', initials);
    avatar.setAttribute('aria-hidden', 'true');
    const profile = el('div', 'agent-profile');
    const workingOn = jobs.find((job) => job.memberId === member.id);
    const roles = member.roles?.map((role) => roleNames[role] || role).join(' · ');
    profile.append(el('span', 'title', name), el('span', 'meta', workingOn?.title || roles || member.driver));
    row.append(avatar, profile, badge(!member.enabled ? 'disabled' : workingOn ? 'working' : 'available'));
    if (member.enabled && member.defaultPermission !== 'read_only') {
      const assign = button('Assign', () => openDispatch(member.id), 'quiet compact');
      assign.dataset.control = member.id;
      assign.setAttribute('aria-label', 'Assign a mission to ' + name);
      row.append(assign);
    }
    roster.append(row);
  }
  replaceInteractive(ui.field, [roster]);
}

function viewMissionDiff(job) {
  showMissionDetails();
  return runAction(async () => {
    const diff = await api(jobUrl(job.id, '/diff') + '?maxChars=12000');
    if (state.missionId === job.id) state.diff = diff.diff || diff.diffText || 'No changes to show.';
  });
}

function missionActions(job) {
  const pending = job.team?.pendingDecision;
  const status = missionStatus(job);
  const section = el('div', 'next-action');
  const heading = el('h4', 'next-action-title');
  const actions = el('div', 'actions');
  const addAction = (id, text, callback, style = 'quiet') => {
    const action = button(text, callback, style);
    action.dataset.control = id;
    action.disabled = state.busy;
    actions.append(action);
  };
  if (job.status === 'completed' && status === 'ready') {
    heading.textContent = job.baseBranch ? 'Merge into ' + job.baseBranch : 'Merge approval';
    if (job.worktreePath) addAction('view-diff', 'View diff', () => viewMissionDiff(job));
    addAction('merge', 'Merge changes', () => {
      if (window.confirm('Merge this mission into ' + (job.baseBranch || 'the target branch') + '?')) {
        void runAction(() => api(jobUrl(job.id, '/finalize'), { action: 'merge' }));
      }
    }, 'primary');
  } else if (pending) {
    heading.textContent = 'Decision required';
    const action = pending.kind === 'preflight_challenge' ? 'approve_spec' : 'request_fix';
    const decide = (choice) => runAction(() => api(jobUrl(job.id, '/decide'), { decisionId: pending.id, ...choice }));
    addAction('decision-details', 'View details', showMissionDetails);
    addAction('decision', action === 'approve_spec' ? 'Approve preflight' : 'Request a fix', () => decide({ action }), 'primary');
    for (const option of (pending.items || []).flatMap((item) => item.options || [])) {
      addAction('option-' + option.id, option.summary, () => decide({ action: 'pick_option', optionId: option.id }));
    }
  } else if (['blocked', 'failed'].includes(status)) {
    heading.textContent = status === 'blocked' ? 'Mission blocked' : 'Mission failed';
    addAction('blocker', 'View details', showMissionDetails);
  } else {
    return null;
  }
  section.append(heading, actions);
  return section;
}

function renderOverview() {
  const panel = ui['overview-body'];
  const job = state.detail?.job;
  ui.overview.setAttribute('aria-busy', String(Boolean(state.missionId && !job && !state.loadError)));
  if (!job) {
    panel.replaceChildren();
    if (state.loadError) panel.append(el('p', 'message error', state.loadError), button('Retry', loadSelection, 'quiet'));
    else if (state.missionId) panel.append(el('div', 'skeleton'));
    else panel.append(el('p', 'empty', 'Select a mission to see its progress.'));
    return;
  }
  const heading = el('div', 'overview-heading');
  heading.append(el('h3', '', job.title), badge(missionStatus(job)));
  const phases = el('ol', 'phases');
  phases.setAttribute('aria-label', 'Mission progress');
  const descriptions = { done: 'Complete', current: 'In progress', stopped: 'Paused', waiting: 'Pending', waived: 'Exception approved' };
  for (const [index, phase] of missionPhases(job, state.tree).entries()) {
    const step = el('li', 'phase');
    step.dataset.status = phase.status;
    if (['current', 'stopped'].includes(phase.status)) step.setAttribute('aria-current', 'step');
    const marker = el('span', 'phase-marker', phase.status === 'done' ? '✓' : String(index + 1));
    marker.setAttribute('aria-hidden', 'true');
    step.append(marker, el('span', 'phase-label', phase.label), el('small', '', descriptions[phase.status]));
    phases.append(step);
  }
  const content = [heading, phases];
  const actions = missionActions(job);
  if (actions) content.push(actions);
  if (state.actionError) {
    const error = el('p', 'message error', state.actionError);
    error.setAttribute('role', 'alert');
    content.push(error);
  }
  replaceInteractive(panel, content);
}

function findNode(node, id) {
  if (!node || node.id === id) return node;
  for (const child of node.children || []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function countFollowUps(node) {
  if (!node) return 0;
  return Number(node.kind === 'follow-up') + (node.children || []).reduce((sum, child) => sum + countFollowUps(child), 0);
}

function selectTreeNode(id) {
  state.selectedNode = id;
  state.actionError = '';
  selectContext(ui['details-tab']);
  renderTree();
  renderInspector();
  if (window.matchMedia('(max-width: 910px)').matches) ui.inspector.focus();
}

function renderTree() {
  const count = countFollowUps(state.tree);
  ui['tree-count'].textContent = state.tree ? count + (count === 1 ? ' follow-up' : ' follow-ups') : '';
  if (!state.tree) {
    const message = state.loadError ? 'The mission workflow could not be loaded.' :
      state.missionId ? 'Loading mission workflow…' : 'Reviews and follow-ups will appear here.';
    ui.tree.replaceChildren(el('p', 'empty', message));
    return;
  }
  function branch(node) {
    const item = button('', () => selectTreeNode(node.id), 'node');
    item.dataset.kind = node.kind;
    item.dataset.control = node.id;
    item.setAttribute('aria-pressed', String((state.selectedNode || state.missionId) === node.id));
    const header = el('span', 'node-header');
    header.append(el('span', 'title', workflowTitle(node)), badge(node.status));
    item.append(header);
    const people = [memberName(node.reportedBy), memberName(node.memberId)].filter(Boolean).join(' → ');
    if (people) item.append(el('span', 'meta', people));
    const row = el('li');
    row.append(item);
    if (node.children?.length) {
      const children = el('ul');
      children.append(...node.children.map(branch));
      row.append(children);
    }
    return row;
  }
  const tree = el('ul');
  tree.append(branch(state.tree));
  replaceInteractive(ui.tree, [tree]);
}

function appendDetails(parent, entries) {
  const dl = el('dl', 'details');
  for (const [label, value] of entries) {
    if (!value) continue;
    const row = el('div');
    row.append(el('dt', '', label), el('dd', '', value));
    dl.append(row);
  }
  parent.append(dl);
}

function renderInspector() {
  const panel = ui.inspector;
  panel.replaceChildren();
  const selected = findNode(state.tree, state.selectedNode);
  if (selected && selected.kind !== 'mission') {
    panel.append(el('h3', 'title', workflowTitle(selected)), badge(selected.status));
    appendDetails(panel, [
      ['Reported by', memberName(selected.reportedBy)], ['Assignee', memberName(selected.memberId)],
      ['Evidence', selected.evidence?.map((item) => item.ref).join(', ')],
    ]);
    return;
  }
  const job = state.detail?.job;
  if (!job) {
    panel.append(el('p', 'empty', 'Select a mission or follow-up to inspect its details.'));
    return;
  }
  panel.append(el('h3', 'title', job.title), badge(missionStatus(job)));
  appendDetails(panel, [
    ['Repository', job.repoPath], ['Editor', memberName(job.memberId)], ['Verification command', job.verifyCommand],
    ['Verification result', job.verifyExitCode == null ? '' : job.verifyExitCode === 0 ? 'Passed (exit code 0)' : 'Failed (exit code ' + job.verifyExitCode + ')'],
    ['Target branch', job.baseBranch], ['Merge commit', job.mergedCommit],
  ]);
  const pending = job.team?.pendingDecision;
  if (pending?.summary || job.errorMessage) panel.append(el('p', 'message', pending?.summary || job.errorMessage));
  for (const dispute of pending?.disputed || []) {
    panel.append(el('p', 'message', dispute.editorRationale || dispute.rationale));
  }
  const actions = el('div', 'actions');
  if (job.worktreePath && !job.mergedCommit && missionStatus(job) !== 'ready') {
    actions.append(button('View diff', () => viewMissionDiff(job), 'quiet'));
  }
  for (const control of actions.children) control.disabled = state.busy;
  if (actions.childElementCount) panel.append(actions);
  if (state.diff) panel.append(el('pre', 'message diff', state.diff));
  const events = state.detail.events.filter((event) => ['team', 'status', 'error'].includes(event.kind)).slice(-6).reverse();
  if (events.length) {
    const history = el('ul', 'history');
    for (const event of events) history.append(el('li', '', event.text));
    panel.append(el('h4', 'section-label', 'Recent activity'), history);
  }
}

function renderSelection() {
  renderOverview();
  renderTree();
  renderInspector();
}

let selectionRequest = 0;
async function loadSelection() {
  const id = state.missionId;
  if (!id) return;
  const request = ++selectionRequest;
  try {
    const [detail, tree] = await Promise.all([api(jobUrl(id) + '?tail=40'), api(jobUrl(id, '/mission-tree'))]);
    if (request !== selectionRequest || state.missionId !== id) return;
    Object.assign(state, { detail, tree, loadError: '' });
  } catch (error) {
    if (request !== selectionRequest || state.missionId !== id) return;
    state.loadError = error.message;
  }
  renderSelection();
}

async function selectMission(id) {
  Object.assign(state, { missionId: id, selectedNode: null, tree: null, detail: null, diff: null, loadError: '', actionError: '' });
  selectContext(ui['details-tab']);
  renderMissions();
  renderSelection();
  await loadSelection();
}

let refreshing = false;
let refreshAgain = false;
async function refresh() {
  if (refreshing) { refreshAgain = true; return; }
  refreshing = true;
  try {
    [state.jobs, state.members] = await Promise.all([api('/api/jobs?limit=120'), api('/api/roster')]);
    ui.connection.textContent = 'Connected';
    ui.connection.dataset.online = 'true';
    renderMissions();
    renderRoster();
    if (!state.missionId && missions().length) {
      const top = groupMissions(missions()).find((group) => group.jobs.length).jobs[0];
      await selectMission(top.id);
    }
    else if (state.missionId) await loadSelection();
    else {
      state.loadError = '';
      renderSelection();
    }
  } catch (error) {
    ui.connection.textContent = 'Disconnected';
    ui.connection.dataset.online = 'false';
    ui.missions.setAttribute('aria-busy', 'false');
    if (!state.jobs.length) {
      const retry = el('div', 'empty', 'Missions could not be loaded.');
      retry.append(button('Retry', refresh, 'quiet'));
      ui.missions.replaceChildren(retry);
      ui.field.setAttribute('aria-busy', 'false');
      ui.field.replaceChildren(el('p', 'empty', 'Agent availability could not be loaded.'));
      state.loadError = error.message;
      renderSelection();
    }
  } finally {
    refreshing = false;
    if (refreshAgain) { refreshAgain = false; void refresh(); }
  }
}

async function runAction(action) {
  if (state.busy) return;
  state.busy = true;
  state.actionError = '';
  renderOverview();
  renderInspector();
  try {
    await action();
    await refresh();
  }
  catch (error) { state.actionError = error.message; }
  finally {
    state.busy = false;
    renderOverview();
    renderInspector();
  }
}

function openDispatch(memberId) {
  const select = ui['dispatch-form'].elements.memberId;
  const editors = state.members.filter((member) => member.enabled && member.defaultPermission !== 'read_only');
  select.replaceChildren(
    new Option('Choose automatically', 'auto'),
    ...editors.map((editor) => new Option(editor.displayName || editor.id, editor.id)),
  );
  if (editors.some((editor) => editor.id === memberId)) select.value = memberId;
  ui['dispatch-error'].hidden = editors.length > 0;
  ui['dispatch-error'].textContent = editors.length ? '' : 'No editors are available. Check the agent roster or reconnect to Z-Crew.';
  ui['dispatch-form'].querySelector('[type=submit]').disabled = !editors.length;
  ui['dispatch-dialog'].showModal();
}

ui.deploy.addEventListener('click', openDispatch);
ui.refresh.addEventListener('click', refresh);
ui['close-dispatch'].addEventListener('click', () => ui['dispatch-dialog'].close());
ui['context-tabs'].addEventListener('click', (event) => {
  const tab = event.target.closest('[role="tab"]');
  if (tab) selectContext(tab);
});
ui['context-tabs'].addEventListener('keydown', (event) => {
  const current = contextTabs.indexOf(event.target);
  if (current === -1) return;
  const target = { ArrowLeft: (current + 1) % 2, ArrowRight: (current + 1) % 2, Home: 0, End: 1 }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  selectContext(contextTabs[target], true);
});
ui['dispatch-form'].addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = event.submitter;
  if (!submit || submit.disabled) return;
  const data = Object.fromEntries(new FormData(event.currentTarget));
  const allowedFiles = data.allowedFiles.split(/\r?\n/).map((file) => file.trim()).filter(Boolean);
  try {
    submit.disabled = true;
    ui['dispatch-error'].hidden = true;
    if (!allowedFiles.length) throw new Error('Enter at least one allowed path.');
    const job = await api('/api/jobs', {
      repoPath: data.repoPath.trim(), prompt: data.prompt.trim(),
      ...(data.memberId === 'auto' ? { role: 'bugfix' } : { memberId: data.memberId }),
      allowedFiles, verifyCommand: data.verifyCommand.trim(), isolation: 'worktree',
      team: { mode: 'collaborative' },
    });
    ui['dispatch-form'].reset();
    ui['dispatch-dialog'].close();
    await selectMission(job.id);
    await refresh();
  } catch (error) {
    ui['dispatch-error'].textContent = error.message;
    ui['dispatch-error'].hidden = false;
  } finally {
    submit.disabled = false;
  }
});

const stream = new EventSource('/api/events');
let updateTimer;
function queueRefresh() {
  if (updateTimer) return;
  updateTimer = setTimeout(() => { updateTimer = null; void refresh(); }, 250);
}
for (const name of ['job_updated', 'roster_updated', 'merge_queue_updated']) stream.addEventListener(name, queueRefresh);
stream.onopen = queueRefresh;
stream.onerror = () => {
  ui.connection.textContent = 'Reconnecting';
  ui.connection.dataset.online = 'false';
};
void refresh();
