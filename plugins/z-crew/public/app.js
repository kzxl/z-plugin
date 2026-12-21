const STORAGE_THEME_KEY = 'zcrew.theme';
const STORAGE_REPO_KEY = 'zcrew.lastRepoPath';
const STORAGE_FLOOR_KEY = 'zcrew.floorOpen';
const SVG_NS = 'http://www.w3.org/2000/svg';

const state = {
  view: 'jobs',
  floorOpen: localStorage.getItem(STORAGE_FLOOR_KEY) !== '0',
  dispatchMode: 'single',
  drivers: [],
  roster: [],
  jobs: [],
  events: [],
  latestEventByJob: new Map(),
  selectedJobId: null,
  statusFilter: 'all',
  memberFilter: 'all',
  search: '',
  activeTab: 'stream',
  loading: true,
  editingMemberId: null,
  confirmAction: null,
  batchSlices: [],
};

const els = {
  hudReady: document.getElementById('hudReady'),
  hudActive: document.getElementById('hudActive'),
  hudMerge: document.getElementById('hudMerge'),
  sseBadge: document.getElementById('sseBadge'),
  toggleFloorBtn: document.getElementById('toggleFloorBtn'),
  toggleRosterViewBtn: document.getElementById('toggleRosterViewBtn'),
  probeAllBtn: document.getElementById('probeAllBtn'),
  addMemberBtn: document.getElementById('addMemberBtn'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  openDispatchBtn: document.getElementById('openDispatchBtn'),
  tacticalFloor: document.getElementById('tacticalFloor'),
  operatorGrid: document.getElementById('operatorGrid'),
  clearMemberFilterBtn: document.getElementById('clearMemberFilterBtn'),
  clearMemberFilterLabel: document.getElementById('clearMemberFilterLabel'),
  viewJobs: document.getElementById('viewJobs'),
  viewRoster: document.getElementById('viewRoster'),
  errorBar: document.getElementById('errorBar'),
  errorBarText: document.getElementById('errorBarText'),
  retryLoadBtn: document.getElementById('retryLoadBtn'),
  searchInput: document.getElementById('searchInput'),
  loadingSkeleton: document.getElementById('loadingSkeleton'),
  emptyState: document.getElementById('emptyState'),
  emptyStateText: document.getElementById('emptyStateText'),
  emptyActionBtn: document.getElementById('emptyActionBtn'),
  jobsTableWrap: document.getElementById('jobsTableWrap'),
  jobsTbody: document.getElementById('jobsTbody'),
  inspectorEmpty: document.getElementById('inspectorEmpty'),
  inspectorBody: document.getElementById('inspectorBody'),
  inspTitle: document.getElementById('inspTitle'),
  inspMeta: document.getElementById('inspMeta'),
  cancelJobBtn: document.getElementById('cancelJobBtn'),
  mergeJobBtn: document.getElementById('mergeJobBtn'),
  discardJobBtn: document.getElementById('discardJobBtn'),
  inspAttemptsBox: document.getElementById('inspAttemptsBox'),
  inspSummaryBox: document.getElementById('inspSummaryBox'),
  eventList: document.getElementById('eventList'),
  tabStream: document.getElementById('tabStream'),
  tabDiff: document.getElementById('tabDiff'),
  tabBrief: document.getElementById('tabBrief'),
  diffFilesInfo: document.getElementById('diffFilesInfo'),
  diffOutput: document.getElementById('diffOutput'),
  reloadDiffBtn: document.getElementById('reloadDiffBtn'),
  briefOutput: document.getElementById('briefOutput'),
  resumeForm: document.getElementById('resumeForm'),
  resumeInput: document.getElementById('resumeInput'),
  resumeBtn: document.getElementById('resumeBtn'),
  rosterRefreshBtn: document.getElementById('rosterRefreshBtn'),
  rosterAddBtn: document.getElementById('rosterAddBtn'),
  rosterEmptyAddBtn: document.getElementById('rosterEmptyAddBtn'),
  rosterEmptyState: document.getElementById('rosterEmptyState'),
  rosterTableWrap: document.getElementById('rosterTableWrap'),
  rosterTbody: document.getElementById('rosterTbody'),
  dispatchModal: document.getElementById('dispatchModal'),
  dispatchModalTitle: document.getElementById('dispatchModalTitle'),
  modeSingleBtn: document.getElementById('modeSingleBtn'),
  modeBatchBtn: document.getElementById('modeBatchBtn'),
  singleModeFields: document.getElementById('singleModeFields'),
  batchModeFields: document.getElementById('batchModeFields'),
  batchSliceList: document.getElementById('batchSliceList'),
  addBatchSliceBtn: document.getElementById('addBatchSliceBtn'),
  dispatchForm: document.getElementById('dispatchForm'),
  closeDispatchBtn: document.getElementById('closeDispatchBtn'),
  cancelDispatchBtn: document.getElementById('cancelDispatchBtn'),
  dispMember: document.getElementById('dispMember'),
  dispRole: document.getElementById('dispRole'),
  dispRepoPath: document.getElementById('dispRepoPath'),
  dispIsolation: document.getElementById('dispIsolation'),
  dispPermission: document.getElementById('dispPermission'),
  dispTitle: document.getElementById('dispTitle'),
  dispVerify: document.getElementById('dispVerify'),
  dispAllowedFiles: document.getElementById('dispAllowedFiles'),
  dispPrompt: document.getElementById('dispPrompt'),
  dispAllowFallback: document.getElementById('dispAllowFallback'),
  dispatchError: document.getElementById('dispatchError'),
  submitDispatchBtn: document.getElementById('submitDispatchBtn'),
  memberModal: document.getElementById('memberModal'),
  memberModalTitle: document.getElementById('memberModalTitle'),
  memberForm: document.getElementById('memberForm'),
  closeMemberBtn: document.getElementById('closeMemberBtn'),
  cancelMemberBtn: document.getElementById('cancelMemberBtn'),
  deleteMemberModalBtn: document.getElementById('deleteMemberModalBtn'),
  memId: document.getElementById('memId'),
  memDisplayName: document.getElementById('memDisplayName'),
  memDriver: document.getElementById('memDriver'),
  memModel: document.getElementById('memModel'),
  memBinary: document.getElementById('memBinary'),
  memPermission: document.getElementById('memPermission'),
  memConcurrency: document.getElementById('memConcurrency'),
  memPriority: document.getElementById('memPriority'),
  memFallback: document.getElementById('memFallback'),
  memRoles: document.getElementById('memRoles'),
  memSystemPrompt: document.getElementById('memSystemPrompt'),
  memCustomArgs: document.getElementById('memCustomArgs'),
  memEnabled: document.getElementById('memEnabled'),
  memberError: document.getElementById('memberError'),
  confirmModal: document.getElementById('confirmModal'),
  confirmTitle: document.getElementById('confirmTitle'),
  confirmMessage: document.getElementById('confirmMessage'),
  confirmCancelBtn: document.getElementById('confirmCancelBtn'),
  confirmOkBtn: document.getElementById('confirmOkBtn'),
  toastContainer: document.getElementById('toastContainer'),
};

function applyTheme(theme) {
  const safe = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', safe);
  localStorage.setItem(STORAGE_THEME_KEY, safe);
}

applyTheme(localStorage.getItem(STORAGE_THEME_KEY) || 'dark');

function showToast(message, isError = false) {
  const toast = document.createElement('div');
  toast.className = `toast${isError ? ' is-error' : ''}`;
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

async function api(url, init) {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function statusBadgeClass(status) {
  if (status === 'completed' || status === 'merged') return 'badge-success';
  if (status === 'running' || status === 'verifying' || status === 'queued') return 'badge-info';
  if (status === 'cancelled' || status === 'discarded') return 'badge-warning';
  if (status === 'failed') return 'badge-danger';
  return '';
}

function isJobActive(job) {
  return ['queued', 'running', 'verifying'].includes(job.status);
}

function isJobReadyMerge(job) {
  return !isJobActive(job) && job.isolation === 'worktree' && job.status === 'completed';
}

function formatDuration(job) {
  if (!job.startedAt) return '--';
  const start = Date.parse(job.startedAt);
  const end = job.finishedAt ? Date.parse(job.finishedAt) : Date.now();
  const sec = Math.max(0, Math.round((end - start) / 1000));
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

function formatTime(iso) {
  if (!iso) return '--';
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatCooldownRemaining(cooldownUntil) {
  if (!cooldownUntil) return '';
  const remainMs = Date.parse(cooldownUntil) - Date.now();
  if (!Number.isFinite(remainMs) || remainMs <= 0) return '';
  const totalSec = Math.ceil(remainMs / 1000);
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function createOperatorAvatar(driver) {
  const svg = svgEl('svg', {
    width: 24,
    height: 24,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.8,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  });

  if (driver === 'claude-cli') {
    svg.append(
      svgEl('polygon', { points: '12 3 19 8 19 16 12 21 5 16 5 8 12 3' }),
      svgEl('circle', { cx: 12, cy: 11, r: 2.5 }),
      svgEl('path', { d: 'M8 16h8' }),
    );
  } else if (driver === 'codex-cli') {
    svg.append(
      svgEl('rect', { x: 4, y: 5, width: 16, height: 14, rx: 3 }),
      svgEl('path', { d: 'm9 10-2 2 2 2' }),
      svgEl('path', { d: 'm15 10 2 2-2 2' }),
      svgEl('path', { d: 'M12.8 9.5 11.2 14.5' }),
    );
  } else if (driver === 'opencode-cli') {
    svg.append(
      svgEl('rect', { x: 5, y: 5, width: 14, height: 14, rx: 2 }),
      svgEl('rect', { x: 9, y: 9, width: 6, height: 6 }),
    );
  } else if (driver === 'grok-cli') {
    svg.append(
      svgEl('circle', { cx: 12, cy: 12, r: 8 }),
      svgEl('path', { d: 'm7 17 10-10' }),
      svgEl('circle', { cx: 9, cy: 9, r: 1.2 }),
    );
  } else if (driver === 'gemini-cli') {
    svg.append(
      svgEl('path', { d: 'M12 3 14.8 9.2 21 12l-6.2 2.8L12 21l-2.8-6.2L3 12l6.2-2.8L12 3Z' }),
    );
  } else {
    svg.append(
      svgEl('rect', { x: 5, y: 6, width: 14, height: 12, rx: 2 }),
      svgEl('path', { d: 'M9 11h6' }),
      svgEl('path', { d: 'M9 14h4' }),
    );
  }
  return svg;
}

function getOperatorState(member) {
  const memberJobs = state.jobs.filter((j) => j.memberId === member.id);
  const verifyingJob = memberJobs.find((j) => j.status === 'verifying');
  const activeJob = verifyingJob || memberJobs.find((j) => j.status === 'running' || j.status === 'queued');

  if (!member.available) return { key: 'missing', label: 'missing', badgeClass: 'badge-warning', job: null };
  if (member.cooldownActive) return { key: 'cooldown', label: 'cooldown', badgeClass: 'badge-danger', job: null };
  if (!member.enabled) return { key: 'disabled', label: 'off', badgeClass: '', job: null };
  if (verifyingJob) return { key: 'verifying', label: 'verify', badgeClass: 'badge-warning', job: verifyingJob };
  if (activeJob) return { key: 'working', label: 'busy', badgeClass: 'badge-info', job: activeJob };
  return { key: 'ready', label: 'ready', badgeClass: 'badge-success', job: memberJobs[0] || null };
}

function getSpeechText(member, opState) {
  if (opState.key === 'missing') return `Binary '${member.binary}' missing on PATH`;
  if (opState.key === 'cooldown') return member.lastError || 'Cooling down after error/quota';
  if (opState.key === 'disabled') return 'Standby (disabled by operator)';
  if (opState.key === 'working' || opState.key === 'verifying') {
    const latest = opState.job ? state.latestEventByJob.get(opState.job.id) : null;
    if (latest) return latest;
    return opState.job?.title || 'Processing mission...';
  }
  if (opState.job) {
    if (opState.job.status === 'merged') return `Merged: ${opState.job.title}`;
    if (opState.job.status === 'completed') return `Done: ${opState.job.title}`;
    if (opState.job.status === 'failed') return `Last fail: ${opState.job.errorKind || opState.job.title}`;
  }
  return 'Awaiting orders.';
}

function renderHud() {
  const readyCount = state.roster.filter((m) => m.enabled && m.available && !m.cooldownActive).length;
  const activeCount = state.jobs.filter(isJobActive).length;
  const mergeCount = state.jobs.filter(isJobReadyMerge).length;

  els.hudReady.textContent = `${readyCount}/${state.roster.length}`;
  els.hudActive.textContent = String(activeCount);
  els.hudMerge.textContent = String(mergeCount);

  if (state.memberFilter !== 'all') {
    els.clearMemberFilterBtn.hidden = false;
    els.clearMemberFilterLabel.textContent = `Operator: ${state.memberFilter}`;
  } else {
    els.clearMemberFilterBtn.hidden = true;
  }
}

function syncLayoutVisibility() {
  const isJobs = state.view === 'jobs';
  els.viewJobs.hidden = !isJobs;
  els.viewRoster.hidden = isJobs;
  els.toggleRosterViewBtn.classList.toggle('is-active', !isJobs);
  els.toggleRosterViewBtn.setAttribute('aria-pressed', String(!isJobs));

  const showFloor = isJobs && state.floorOpen;
  els.tacticalFloor.hidden = !showFloor;
  els.toggleFloorBtn.classList.toggle('is-active', state.floorOpen);
  els.toggleFloorBtn.setAttribute('aria-pressed', String(state.floorOpen));
}

function renderOperatorFloor() {
  els.operatorGrid.innerHTML = '';

  for (const m of state.roster) {
    const opState = getOperatorState(m);
    const card = document.createElement('article');
    card.className = `operator-card is-${opState.key}${state.memberFilter === m.id ? ' is-selected' : ''}`;
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      state.memberFilter = state.memberFilter === m.id ? 'all' : m.id;
      renderHud();
      renderOperatorFloor();
      renderJobsTable();
      if (opState.job && (opState.key === 'working' || opState.key === 'verifying')) {
        void selectJob(opState.job.id);
      }
    });

    // Top row: ID + State/Cooldown Badge + Toggle
    const top = document.createElement('div');
    top.className = 'operator-top';

    const ident = document.createElement('div');
    ident.className = 'operator-identity';
    const idText = document.createElement('span');
    idText.className = 'operator-id';
    idText.textContent = m.id;
    idText.title = `${m.displayName} [${m.driver}]`;
    const badge = document.createElement('span');
    badge.className = `badge ${opState.badgeClass}${opState.key === 'cooldown' ? ' cooldown-badge' : ''}`;
    if (opState.key === 'cooldown') {
      badge.dataset.cooldownUntil = m.cooldownUntil || '';
      const cd = formatCooldownRemaining(m.cooldownUntil);
      badge.textContent = cd ? `CD ${cd}` : 'CD';
    } else {
      badge.textContent = opState.label;
    }
    ident.append(idText, badge);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.role = 'switch';
    toggle.className = 'agent-switch';
    toggle.setAttribute('aria-checked', String(Boolean(m.enabled)));
    toggle.setAttribute('aria-label', `${m.enabled ? 'Disable' : 'Enable'} ${m.id}`);
    toggle.addEventListener('click', async () => {
      try {
        await api(`/api/roster/${encodeURIComponent(m.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ enabled: !m.enabled }),
        });
        showToast(`${m.id} ${!m.enabled ? 'enabled' : 'disabled'}.`);
      } catch (err) {
        showToast(err.message, true);
      }
    });
    const thumb = document.createElement('span');
    thumb.className = 'agent-switch-thumb';
    toggle.appendChild(thumb);
    top.append(ident, toggle);

    // Scene row: Avatar + Monitor LED + Speech Bubble
    const scene = document.createElement('div');
    scene.className = 'operator-scene';
    const avatarFrame = document.createElement('div');
    avatarFrame.className = 'avatar-frame';
    avatarFrame.dataset.driver = m.driver;
    avatarFrame.appendChild(createOperatorAvatar(m.driver));
    const led = document.createElement('span');
    led.className = `monitor-led is-${opState.key}`;
    avatarFrame.appendChild(led);

    const bubble = document.createElement('div');
    bubble.className = `speech-bubble${opState.key === 'working' || opState.key === 'verifying' ? ' is-active' : opState.key === 'cooldown' ? ' is-cooldown' : ''}`;
    bubble.textContent = getSpeechText(m, opState);
    scene.append(avatarFrame, bubble);

    // Stats row: Load slot pips + Fallback route
    const stats = document.createElement('div');
    stats.className = 'operator-stats';
    const slotGroup = document.createElement('div');
    slotGroup.className = 'slot-group';
    const pips = document.createElement('div');
    pips.className = 'slot-pips';
    const cap = Math.min(Math.max(m.maxConcurrency || 1, 1), 6);
    for (let i = 0; i < cap; i++) {
      const pip = document.createElement('span');
      pip.className = `slot-pip${i < (m.activeJobs || 0) ? ' is-filled' : ''}`;
      pips.appendChild(pip);
    }
    const slotText = document.createElement('span');
    slotText.textContent = `${m.activeJobs || 0}/${m.maxConcurrency}`;
    slotGroup.append(pips, slotText);

    const fb = document.createElement('span');
    fb.className = 'fallback-route';
    fb.textContent = m.fallbackTo ? `-> ${m.fallbackTo}` : 'no fallback';
    stats.append(slotGroup, fb);

    // Bottom row: Roles + Quick Actions
    const footer = document.createElement('div');
    footer.className = 'operator-roles';
    const rolesWrap = document.createElement('div');
    rolesWrap.className = 'role-chip-row';
    for (const r of (m.roles || []).slice(0, 2)) {
      const rc = document.createElement('span');
      rc.className = 'role-chip';
      rc.textContent = r;
      rolesWrap.appendChild(rc);
    }
    if ((m.roles || []).length > 2) {
      const more = document.createElement('span');
      more.className = 'role-chip';
      more.textContent = `+${m.roles.length - 2}`;
      rolesWrap.appendChild(more);
    }

    const actions = document.createElement('div');
    actions.className = 'operator-actions';
    if (opState.key === 'cooldown') {
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'btn btn-default btn-sm';
      resetBtn.textContent = 'Reset';
      resetBtn.addEventListener('click', async () => {
        try {
          await api(`/api/roster/${encodeURIComponent(m.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ clearCooldown: true }),
          });
          showToast(`Cooldown cleared for ${m.id}.`);
        } catch (err) {
          showToast(err.message, true);
        }
      });
      actions.appendChild(resetBtn);
    } else {
      const assignBtn = document.createElement('button');
      assignBtn.type = 'button';
      assignBtn.className = 'btn btn-default btn-sm';
      assignBtn.textContent = 'Assign';
      assignBtn.addEventListener('click', () => openDispatchModal('single', m.id));
      actions.appendChild(assignBtn);
    }
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-ghost btn-sm';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => openMemberModal(m));
    actions.appendChild(editBtn);

    footer.append(rolesWrap, actions);
    card.append(top, scene, stats, footer);
    els.operatorGrid.appendChild(card);
  }

  // Recruit card
  const recruit = document.createElement('button');
  recruit.type = 'button';
  recruit.className = 'operator-card is-recruit';
  recruit.addEventListener('click', () => openMemberModal(null));
  const plusIcon = svgEl('svg', {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 2,
    'stroke-linecap': 'round',
    'aria-hidden': 'true',
  });
  plusIcon.append(svgEl('path', { d: 'M12 5v14' }), svgEl('path', { d: 'M5 12h14' }));
  const rLabel = document.createElement('span');
  rLabel.textContent = 'Recruit Operator';
  recruit.append(plusIcon, rLabel);
  els.operatorGrid.appendChild(recruit);
}

function getFilteredJobs() {
  const term = state.search.trim().toLowerCase();
  return state.jobs.filter((job) => {
    if (state.statusFilter === 'active' && !isJobActive(job)) return false;
    if (state.statusFilter === 'ready_merge' && !isJobReadyMerge(job)) return false;
    if (!['all', 'active', 'ready_merge'].includes(state.statusFilter) && job.status !== state.statusFilter) return false;
    if (state.memberFilter !== 'all' && job.memberId !== state.memberFilter) return false;
    if (term && !`${job.id} ${job.title} ${job.memberId} ${job.prompt}`.toLowerCase().includes(term)) return false;
    return true;
  });
}

function renderJobsTable() {
  if (state.loading) {
    els.loadingSkeleton.hidden = false;
    els.emptyState.hidden = true;
    els.jobsTableWrap.hidden = true;
    return;
  }

  els.loadingSkeleton.hidden = true;
  const rows = getFilteredJobs();

  if (rows.length === 0) {
    els.jobsTableWrap.hidden = true;
    els.emptyState.hidden = false;
    const isFiltered = state.statusFilter !== 'all' || state.memberFilter !== 'all' || state.search.trim().length > 0;
    els.emptyStateText.textContent = isFiltered ? 'No missions match the current filters.' : 'No missions launched yet.';
    els.emptyActionBtn.textContent = isFiltered ? 'Clear Filters' : 'Launch Squad';
    return;
  }

  els.emptyState.hidden = true;
  els.jobsTableWrap.hidden = false;
  els.jobsTbody.innerHTML = '';

  for (const job of rows) {
    const tr = document.createElement('tr');
    tr.className = `job-row${job.id === state.selectedJobId ? ' is-selected' : ''}`;
    tr.addEventListener('click', () => selectJob(job.id));

    const tdId = document.createElement('td');
    tdId.className = 'col-mono';
    tdId.textContent = job.id.replace('job-', '').slice(0, 8);

    const tdTitle = document.createElement('td');
    tdTitle.title = job.title;
    const titleSpan = document.createElement('span');
    titleSpan.textContent = job.title;
    tdTitle.appendChild(titleSpan);
    if (Array.isArray(job.attempts) && job.attempts.length > 1) {
      const fbTag = document.createElement('span');
      fbTag.className = 'failover-tag';
      fbTag.textContent = `${job.attempts.length} hops`;
      tdTitle.appendChild(fbTag);
    }

    const tdMember = document.createElement('td');
    tdMember.className = 'col-mono';
    tdMember.textContent = job.memberId;

    const tdStatus = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `badge ${statusBadgeClass(job.status)}`;
    badge.textContent = isJobReadyMerge(job) ? 'merge' : job.status;
    tdStatus.appendChild(badge);

    const tdFiles = document.createElement('td');
    tdFiles.className = 'col-num';
    tdFiles.textContent = String(job.changedFilesCount ?? 0);

    const tdDur = document.createElement('td');
    tdDur.className = 'col-num';
    tdDur.textContent = formatDuration(job);

    const tdUpd = document.createElement('td');
    tdUpd.className = 'col-num';
    tdUpd.textContent = formatTime(job.updatedAt);

    tr.append(tdId, tdTitle, tdMember, tdStatus, tdFiles, tdDur, tdUpd);
    els.jobsTbody.appendChild(tr);
  }
}

function renderRosterTable() {
  if (state.roster.length === 0) {
    els.rosterTableWrap.hidden = true;
    els.rosterEmptyState.hidden = false;
    return;
  }

  els.rosterEmptyState.hidden = true;
  els.rosterTableWrap.hidden = false;
  els.rosterTbody.innerHTML = '';

  for (const m of state.roster) {
    const tr = document.createElement('tr');
    tr.className = 'job-row';

    const tdId = document.createElement('td');
    tdId.className = 'col-mono';
    tdId.textContent = m.id;

    const tdDriver = document.createElement('td');
    tdDriver.className = 'col-mono';
    tdDriver.textContent = m.driver;

    const tdRoles = document.createElement('td');
    const roleWrap = document.createElement('div');
    roleWrap.className = 'role-chip-row';
    for (const r of m.roles || []) {
      const chip = document.createElement('span');
      chip.className = 'role-chip';
      chip.textContent = r;
      roleWrap.appendChild(chip);
    }
    tdRoles.appendChild(roleWrap);

    const tdModel = document.createElement('td');
    tdModel.className = 'col-mono';
    tdModel.textContent = m.model || 'default';

    const tdLoad = document.createElement('td');
    tdLoad.className = 'col-num';
    tdLoad.textContent = `${m.activeJobs ?? 0}/${m.maxConcurrency}`;

    const tdPrio = document.createElement('td');
    tdPrio.className = 'col-num';
    tdPrio.textContent = String(m.priority);

    const tdFallback = document.createElement('td');
    tdFallback.className = 'col-mono';
    tdFallback.textContent = m.fallbackTo || '--';

    const tdState = document.createElement('td');
    const badge = document.createElement('span');
    if (!m.available) {
      badge.className = 'badge badge-warning';
      badge.textContent = 'missing';
    } else if (m.cooldownActive) {
      badge.className = 'badge badge-danger';
      badge.textContent = 'cooldown';
      badge.title = m.lastError || m.cooldownUntil || '';
    } else if (!m.enabled) {
      badge.className = 'badge';
      badge.textContent = 'off';
    } else {
      badge.className = 'badge badge-success';
      badge.textContent = 'ready';
    }
    tdState.appendChild(badge);

    const tdActions = document.createElement('td');
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-default btn-sm';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => openMemberModal(m));

    if (m.cooldownActive) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'btn btn-default btn-sm';
      clearBtn.textContent = 'Reset';
      clearBtn.addEventListener('click', async () => {
        try {
          await api(`/api/roster/${encodeURIComponent(m.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ clearCooldown: true }),
          });
          showToast(`Cleared cooldown for ${m.id}.`);
        } catch (err) {
          showToast(err.message, true);
        }
      });
      actions.appendChild(clearBtn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger btn-sm';
    delBtn.textContent = 'Dismiss';
    delBtn.addEventListener('click', () => {
      openConfirm(`Dismiss ${m.id}`, `Remove '${m.id}' from roster and clear any fallbackTo references?`, async () => {
        await api(`/api/roster/${encodeURIComponent(m.id)}`, { method: 'DELETE' });
        showToast(`Dismissed ${m.id}.`);
      });
    });

    actions.append(editBtn, delBtn);
    tdActions.appendChild(actions);
    tr.append(tdId, tdDriver, tdRoles, tdModel, tdLoad, tdPrio, tdFallback, tdState, tdActions);
    els.rosterTbody.appendChild(tr);
  }
}

function renderDiffViewer(diffText) {
  els.diffOutput.innerHTML = '';
  const text = (diffText || '').trim();
  if (!text) {
    const empty = document.createElement('div');
    empty.className = 'diff-empty';
    empty.textContent = 'No changes detected.';
    els.diffOutput.appendChild(empty);
    return;
  }

  for (const line of text.split(/\r?\n/)) {
    const div = document.createElement('div');
    let cls = 'diff-line';
    if (line.startsWith('diff --git ')) cls += ' is-file';
    else if (line.startsWith('@@')) cls += ' is-hunk';
    else if (line.startsWith('+') && !line.startsWith('+++')) cls += ' is-add';
    else if (line.startsWith('-') && !line.startsWith('---')) cls += ' is-del';
    div.className = cls;
    div.textContent = line;
    els.diffOutput.appendChild(div);
  }
}

function renderInspector() {
  const job = state.jobs.find((j) => j.id === state.selectedJobId);
  if (!job) {
    els.inspectorEmpty.hidden = false;
    els.inspectorBody.hidden = true;
    return;
  }

  els.inspectorEmpty.hidden = true;
  els.inspectorBody.hidden = false;
  els.inspTitle.textContent = job.title;

  const metaParts = [
    job.id,
    job.memberId,
    job.driver,
    job.status,
    job.isolation,
    job.errorKind ? `err:${job.errorKind}` : '',
    job.branchName ? `branch:${job.branchName}` : '',
  ].filter(Boolean);
  els.inspMeta.textContent = metaParts.join(' / ');

  const active = isJobActive(job);
  const canFinalize = !active && job.isolation === 'worktree' && !['merged', 'discarded'].includes(job.status);
  els.cancelJobBtn.hidden = !active;
  els.mergeJobBtn.hidden = !canFinalize;
  els.discardJobBtn.hidden = !canFinalize;

  const canResume = !active && !['merged', 'discarded'].includes(job.status);
  els.resumeBtn.disabled = !canResume;
  els.resumeInput.disabled = !canResume;

  const attempts = Array.isArray(job.attempts) ? job.attempts : [];
  if (attempts.length > 0) {
    els.inspAttemptsBox.hidden = false;
    els.inspAttemptsBox.innerHTML = '';
    attempts.forEach((a, idx) => {
      if (idx > 0) {
        const arrow = document.createElement('span');
        arrow.className = 'chain-arrow';
        arrow.textContent = '->';
        els.inspAttemptsBox.appendChild(arrow);
      }
      const chip = document.createElement('span');
      const ok = a.exitCode === 0;
      chip.className = `attempt-chip ${ok ? 'is-ok' : 'is-fail'}`;
      chip.textContent = `#${a.attempt} ${a.memberId} [${ok ? 'OK' : a.errorKind || a.exitCode}] ${Math.round((a.durationMs || 0) / 1000)}s`;
      els.inspAttemptsBox.appendChild(chip);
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

  els.eventList.innerHTML = '';
  for (const evt of state.events) {
    const row = document.createElement('div');
    const kindCls =
      evt.kind === 'fallback'
        ? ' is-fallback'
        : evt.kind === 'error'
          ? ' is-error'
          : evt.kind === 'verify'
            ? ' is-verify'
            : '';
    row.className = `event-row${kindCls}`;
    const ts = document.createElement('span');
    ts.className = 'event-ts';
    ts.textContent = formatTime(evt.ts);
    const kind = document.createElement('span');
    kind.className = 'event-kind';
    kind.textContent = evt.kind;
    const text = document.createElement('span');
    text.className = 'event-text';
    text.textContent = evt.text;
    row.append(ts, kind, text);
    els.eventList.appendChild(row);
  }

  els.briefOutput.textContent = [
    `Operator: ${job.memberId} (${job.driver})`,
    `Requested Role: ${job.requestedRole || 'explicit'}`,
    `Auto-Fallback: ${job.allowFallback ? 'enabled' : 'disabled'}`,
    `Repo: ${job.repoPath}`,
    `Working Dir: ${job.workingDir}`,
    `Permission: ${job.permissionMode}`,
    job.verifyCommand ? `Verify: ${job.verifyCommand}` : '',
    '',
    job.prompt,
  ]
    .filter(Boolean)
    .join('\n');
}

async function selectJob(jobId) {
  state.selectedJobId = jobId;
  renderJobsTable();
  try {
    const data = await api(`/api/jobs/${encodeURIComponent(jobId)}?tail=200`);
    const idx = state.jobs.findIndex((j) => j.id === jobId);
    if (idx >= 0) state.jobs[idx] = data.job;
    else state.jobs.unshift(data.job);
    state.events = data.events || [];
    if (state.events.length > 0) {
      const last = state.events[state.events.length - 1];
      state.latestEventByJob.set(jobId, last.text);
    }
    renderInspector();
    renderOperatorFloor();
    if (state.activeTab === 'diff') await loadDiff(jobId);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function loadDiff(jobId) {
  try {
    const diff = await api(`/api/jobs/${encodeURIComponent(jobId)}/diff`);
    els.diffFilesInfo.textContent = `${diff.changedFiles.length} changed file(s)${diff.truncated ? ' (truncated)' : ''}`;
    renderDiffViewer(diff.diffText);
  } catch (err) {
    renderDiffViewer(`Error loading diff: ${err.message}`);
  }
}

function populateSelects() {
  const prevMember = els.dispMember.value;
  els.dispMember.innerHTML = '<option value="">Auto-route by role</option>';
  for (const m of state.roster) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = `${m.id} (${m.driver}${m.available ? '' : ' - missing'})`;
    els.dispMember.appendChild(opt);
  }
  els.dispMember.value = prevMember;

  els.memDriver.innerHTML = '';
  for (const d of state.drivers) {
    const opt = document.createElement('option');
    opt.value = d.id;
    opt.textContent = `${d.id} — ${d.displayName}`;
    els.memDriver.appendChild(opt);
  }
}

function setDispatchMode(mode) {
  state.dispatchMode = mode;
  const isBatch = mode === 'batch';
  els.modeSingleBtn.classList.toggle('is-active', !isBatch);
  els.modeBatchBtn.classList.toggle('is-active', isBatch);
  els.singleModeFields.hidden = isBatch;
  els.batchModeFields.hidden = !isBatch;
  els.dispatchModalTitle.textContent = isBatch ? 'Launch Squad (Parallel)' : 'Launch Mission';
  els.submitDispatchBtn.textContent = isBatch ? 'Launch All Slices' : 'Launch Mission';
  if (isBatch && state.batchSlices.length === 0) {
    const ready = state.roster.filter((m) => m.enabled && m.available && !m.cooldownActive);
    state.batchSlices = [
      { memberId: ready[0]?.id || '', title: '', prompt: '', verifyCommand: '' },
      { memberId: ready[1]?.id || ready[0]?.id || '', title: '', prompt: '', verifyCommand: '' },
    ];
    renderBatchSlices();
  }
}

function renderBatchSlices() {
  els.batchSliceList.innerHTML = '';
  state.batchSlices.forEach((slice, idx) => {
    const card = document.createElement('div');
    card.className = 'batch-slice-card';

    const head = document.createElement('div');
    head.className = 'batch-slice-head';
    const label = document.createElement('span');
    label.className = 'strip-label';
    label.textContent = `Slice #${idx + 1}`;
    head.appendChild(label);

    if (state.batchSlices.length > 1) {
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-ghost btn-sm';
      rmBtn.textContent = 'Remove';
      rmBtn.addEventListener('click', () => {
        state.batchSlices.splice(idx, 1);
        renderBatchSlices();
      });
      head.appendChild(rmBtn);
    }

    const grid = document.createElement('div');
    grid.className = 'form-grid';

    const sel = document.createElement('select');
    sel.className = 'select';
    sel.innerHTML = '<option value="">Auto-route</option>';
    for (const m of state.roster) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = `${m.id} (${m.driver})`;
      sel.appendChild(opt);
    }
    sel.value = slice.memberId || '';
    sel.addEventListener('change', () => { slice.memberId = sel.value; });

    const verifyInput = document.createElement('input');
    verifyInput.className = 'input';
    verifyInput.type = 'text';
    verifyInput.placeholder = 'Verify command (optional)';
    verifyInput.value = slice.verifyCommand || '';
    verifyInput.addEventListener('input', () => { slice.verifyCommand = verifyInput.value; });

    const promptInput = document.createElement('textarea');
    promptInput.className = 'textarea form-col-span-2';
    promptInput.rows = 2;
    promptInput.placeholder = 'Task prompt for this isolated worktree slice...';
    promptInput.value = slice.prompt || '';
    promptInput.addEventListener('input', () => { slice.prompt = promptInput.value; });

    grid.append(sel, verifyInput, promptInput);
    card.append(head, grid);
    els.batchSliceList.appendChild(card);
  });
}

function openDispatchModal(mode = 'single', memberId = '') {
  populateSelects();
  const savedRepo = localStorage.getItem(STORAGE_REPO_KEY);
  if (savedRepo && !els.dispRepoPath.value) {
    els.dispRepoPath.value = savedRepo;
  }
  if (memberId) {
    els.dispMember.value = memberId;
  }
  els.dispatchError.hidden = true;
  setDispatchMode(mode);
  els.dispatchModal.hidden = false;
}

function openMemberModal(member = null) {
  state.editingMemberId = member ? member.id : null;
  els.memberModalTitle.textContent = member ? `Edit ${member.id}` : 'Recruit Operator';
  els.deleteMemberModalBtn.hidden = !member;
  els.memberError.hidden = true;
  populateSelects();

  els.memFallback.innerHTML = '<option value="">None</option>';
  for (const m of state.roster) {
    if (member && m.id === member.id) continue;
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.id;
    els.memFallback.appendChild(opt);
  }

  els.memId.value = member ? member.id : '';
  els.memId.disabled = Boolean(member);
  els.memDisplayName.value = member ? member.displayName : '';
  els.memDriver.value = member ? member.driver : state.drivers[0]?.id || 'codex-cli';
  els.memModel.value = member?.model || '';
  els.memBinary.value = member?.binaryOverride || '';
  els.memPermission.value = member?.defaultPermission || 'auto_edit';
  els.memConcurrency.value = String(member?.maxConcurrency ?? 1);
  els.memPriority.value = String(member?.priority ?? 50);
  els.memFallback.value = member?.fallbackTo || '';
  els.memRoles.value = member ? (member.roles || []).join(', ') : '';
  els.memSystemPrompt.value = member?.systemPrompt || '';
  els.memCustomArgs.value = member?.customArgs?.length ? JSON.stringify(member.customArgs) : '';
  els.memEnabled.checked = member ? Boolean(member.enabled) : true;
  els.memberModal.hidden = false;
}

function openConfirm(title, message, action) {
  state.confirmAction = action;
  els.confirmTitle.textContent = title;
  els.confirmMessage.textContent = message;
  els.confirmModal.hidden = false;
}

async function loadAll(refreshRoster = false) {
  state.loading = true;
  els.errorBar.hidden = true;
  renderJobsTable();
  try {
    const [drivers, roster, jobs] = await Promise.all([
      api('/api/drivers'),
      api(`/api/roster${refreshRoster ? '?refresh=1' : ''}`),
      api('/api/jobs?limit=200'),
    ]);
    state.drivers = drivers;
    state.roster = roster;
    state.jobs = jobs;
    state.loading = false;
    populateSelects();
    renderHud();
    renderOperatorFloor();
    renderRosterTable();
    renderJobsTable();

    const params = new URLSearchParams(window.location.search);
    const initialJob = params.get('job');
    if (initialJob && !state.selectedJobId) {
      await selectJob(initialJob);
    } else if (state.selectedJobId) {
      renderInspector();
    }
  } catch (err) {
    state.loading = false;
    els.errorBarText.textContent = `Unable to load Z-Crew HQ: ${err.message}`;
    els.errorBar.hidden = false;
    renderJobsTable();
  }
}

function connectSse() {
  const es = new EventSource('/api/events');
  es.onopen = () => {
    els.sseBadge.textContent = 'Live';
    els.sseBadge.className = 'badge badge-success';
  };
  es.onerror = () => {
    els.sseBadge.textContent = 'Retry';
    els.sseBadge.className = 'badge badge-warning';
  };
  es.addEventListener('roster_updated', (e) => {
    state.roster = JSON.parse(e.data);
    populateSelects();
    renderHud();
    renderOperatorFloor();
    renderRosterTable();
  });
  es.addEventListener('job_updated', (e) => {
    const job = JSON.parse(e.data);
    const idx = state.jobs.findIndex((j) => j.id === job.id);
    if (idx >= 0) state.jobs[idx] = job;
    else state.jobs.unshift(job);
    renderHud();
    renderOperatorFloor();
    renderJobsTable();
    if (state.selectedJobId === job.id) renderInspector();
  });
  es.addEventListener('job_event', (e) => {
    const evt = JSON.parse(e.data);
    state.latestEventByJob.set(evt.jobId, evt.text);
    renderOperatorFloor();
    if (state.selectedJobId === evt.jobId) {
      state.events.push(evt);
      renderInspector();
    }
  });
}

// Live cooldown countdown ticker (lightweight DOM text updates only)
setInterval(() => {
  const nodes = document.querySelectorAll('[data-cooldown-until]');
  let expired = false;
  nodes.forEach((el) => {
    const cd = formatCooldownRemaining(el.dataset.cooldownUntil);
    if (!cd) expired = true;
    else el.textContent = `CD ${cd}`;
  });
  if (expired && state.roster.some((m) => m.cooldownActive)) {
    void loadAll(false);
  }
}, 1000);

// Event bindings
els.toggleFloorBtn.addEventListener('click', () => {
  state.floorOpen = !state.floorOpen;
  localStorage.setItem(STORAGE_FLOOR_KEY, state.floorOpen ? '1' : '0');
  syncLayoutVisibility();
});

els.toggleRosterViewBtn.addEventListener('click', () => {
  state.view = state.view === 'jobs' ? 'roster' : 'jobs';
  syncLayoutVisibility();
});

els.clearMemberFilterBtn.addEventListener('click', () => {
  state.memberFilter = 'all';
  renderHud();
  renderOperatorFloor();
  renderJobsTable();
});

els.retryLoadBtn.addEventListener('click', () => loadAll(true));
els.rosterRefreshBtn.addEventListener('click', () => loadAll(true));
els.addMemberBtn.addEventListener('click', () => openMemberModal(null));
els.rosterAddBtn.addEventListener('click', () => openMemberModal(null));
els.rosterEmptyAddBtn.addEventListener('click', () => openMemberModal(null));
els.closeMemberBtn.addEventListener('click', () => { els.memberModal.hidden = true; });
els.cancelMemberBtn.addEventListener('click', () => { els.memberModal.hidden = true; });

els.deleteMemberModalBtn.addEventListener('click', () => {
  const id = state.editingMemberId;
  if (!id) return;
  openConfirm(`Dismiss ${id}`, `Remove '${id}' from roster and clear any fallbackTo references?`, async () => {
    await api(`/api/roster/${encodeURIComponent(id)}`, { method: 'DELETE' });
    els.memberModal.hidden = true;
    showToast(`Dismissed ${id}.`);
  });
});

els.probeAllBtn.addEventListener('click', async () => {
  try {
    const res = await api('/api/roster/health', { method: 'POST', body: '{}' });
    const ready = res.filter((r) => r.available).length;
    showToast(`Health check: ${ready}/${res.length} binaries available.`);
    await loadAll(false);
  } catch (err) {
    showToast(err.message, true);
  }
});

els.themeToggleBtn.addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  applyTheme(next);
});

els.openDispatchBtn.addEventListener('click', () => openDispatchModal('single', ''));
els.modeSingleBtn.addEventListener('click', () => setDispatchMode('single'));
els.modeBatchBtn.addEventListener('click', () => setDispatchMode('batch'));
els.addBatchSliceBtn.addEventListener('click', () => {
  state.batchSlices.push({ memberId: '', title: '', prompt: '', verifyCommand: '' });
  renderBatchSlices();
});
els.closeDispatchBtn.addEventListener('click', () => { els.dispatchModal.hidden = true; });
els.cancelDispatchBtn.addEventListener('click', () => { els.dispatchModal.hidden = true; });

els.emptyActionBtn.addEventListener('click', () => {
  const isFiltered = state.statusFilter !== 'all' || state.memberFilter !== 'all' || state.search.trim().length > 0;
  if (isFiltered) {
    state.statusFilter = 'all';
    state.memberFilter = 'all';
    state.search = '';
    els.searchInput.value = '';
    document.querySelectorAll('[data-status]').forEach((b) => b.classList.toggle('is-active', b.dataset.status === 'all'));
    renderHud();
    renderOperatorFloor();
    renderJobsTable();
  } else {
    openDispatchModal('single', '');
  }
});

document.querySelectorAll('[data-status]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.statusFilter = btn.dataset.status;
    document.querySelectorAll('[data-status]').forEach((b) => b.classList.toggle('is-active', b === btn));
    renderJobsTable();
  });
});

document.querySelectorAll('[data-tab]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    state.activeTab = btn.dataset.tab;
    document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('is-active', b === btn));
    els.tabStream.hidden = state.activeTab !== 'stream';
    els.tabDiff.hidden = state.activeTab !== 'diff';
    els.tabBrief.hidden = state.activeTab !== 'brief';
    if (state.activeTab === 'diff' && state.selectedJobId) await loadDiff(state.selectedJobId);
  });
});

els.searchInput.addEventListener('input', () => {
  state.search = els.searchInput.value;
  renderJobsTable();
});

els.reloadDiffBtn.addEventListener('click', () => {
  if (state.selectedJobId) void loadDiff(state.selectedJobId);
});

els.dispatchForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.dispatchError.hidden = true;
  try {
    const repoPath = els.dispRepoPath.value.trim();
    if (!repoPath) throw new Error('Repository path is required.');
    localStorage.setItem(STORAGE_REPO_KEY, repoPath);

    const common = {
      repoPath,
      isolation: els.dispIsolation.value,
      permissionMode: els.dispPermission.value,
      allowFallback: els.dispAllowFallback.checked,
    };

    if (state.dispatchMode === 'batch') {
      const validSlices = state.batchSlices.filter((s) => s.prompt && s.prompt.trim().length > 0);
      if (validSlices.length === 0) throw new Error('Enter a prompt for at least one slice.');
      const launched = await Promise.all(
        validSlices.map((s) =>
          api('/api/jobs', {
            method: 'POST',
            body: JSON.stringify({
              ...common,
              memberId: s.memberId || undefined,
              verifyCommand: s.verifyCommand?.trim() || undefined,
              prompt: s.prompt.trim(),
            }),
          }),
        ),
      );
      els.dispatchModal.hidden = true;
      state.batchSlices = [];
      state.view = 'jobs';
      syncLayoutVisibility();
      if (launched[0]) await selectJob(launched[0].id);
      showToast(`Launched ${launched.length} parallel squad mission(s).`);
    } else {
      const prompt = els.dispPrompt.value.trim();
      if (!prompt) throw new Error('Mission prompt is required.');
      const allowedFiles = els.dispAllowedFiles.value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const job = await api('/api/jobs', {
        method: 'POST',
        body: JSON.stringify({
          ...common,
          memberId: els.dispMember.value || undefined,
          role: els.dispRole.value.trim() || undefined,
          title: els.dispTitle.value.trim() || undefined,
          verifyCommand: els.dispVerify.value.trim() || undefined,
          allowedFiles: allowedFiles.length > 0 ? allowedFiles : undefined,
          prompt,
        }),
      });
      els.dispatchModal.hidden = true;
      els.dispPrompt.value = '';
      els.dispTitle.value = '';
      els.dispAllowedFiles.value = '';
      state.view = 'jobs';
      syncLayoutVisibility();
      await selectJob(job.id);
      showToast(`Launched ${job.id} on ${job.memberId}.`);
    }
  } catch (err) {
    els.dispatchError.textContent = err.message;
    els.dispatchError.hidden = false;
  }
});

els.memberForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.memberError.hidden = true;
  try {
    let customArgs = [];
    const rawArgs = els.memCustomArgs.value.trim();
    if (rawArgs) {
      customArgs = JSON.parse(rawArgs);
      if (!Array.isArray(customArgs)) throw new Error('Custom Args must be a JSON array.');
    }
    const payload = {
      displayName: els.memDisplayName.value.trim() || undefined,
      driver: els.memDriver.value,
      model: els.memModel.value.trim() || null,
      binaryOverride: els.memBinary.value.trim() || null,
      defaultPermission: els.memPermission.value,
      maxConcurrency: Number(els.memConcurrency.value) || 1,
      priority: Number(els.memPriority.value) || 50,
      fallbackTo: els.memFallback.value || null,
      roles: els.memRoles.value.split(',').map((s) => s.trim()).filter(Boolean),
      systemPrompt: els.memSystemPrompt.value.trim() || null,
      customArgs,
      enabled: els.memEnabled.checked,
    };

    if (state.editingMemberId) {
      await api(`/api/roster/${encodeURIComponent(state.editingMemberId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      showToast(`Updated ${state.editingMemberId}.`);
    } else {
      await api('/api/roster', {
        method: 'POST',
        body: JSON.stringify({ id: els.memId.value.trim(), ...payload }),
      });
      showToast(`Recruited ${els.memId.value.trim()}.`);
    }
    els.memberModal.hidden = true;
  } catch (err) {
    els.memberError.textContent = err.message;
    els.memberError.hidden = false;
  }
});

els.resumeForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.selectedJobId || !els.resumeInput.value.trim()) return;
  try {
    await api(`/api/jobs/${encodeURIComponent(state.selectedJobId)}/resume`, {
      method: 'POST',
      body: JSON.stringify({ feedback: els.resumeInput.value.trim() }),
    });
    els.resumeInput.value = '';
    showToast('Resumed mission.');
  } catch (err) {
    showToast(err.message, true);
  }
});

els.cancelJobBtn.addEventListener('click', async () => {
  if (!state.selectedJobId) return;
  try {
    await api(`/api/jobs/${encodeURIComponent(state.selectedJobId)}/cancel`, { method: 'POST', body: '{}' });
    showToast('Abort requested.');
  } catch (err) {
    showToast(err.message, true);
  }
});

els.mergeJobBtn.addEventListener('click', () => {
  if (!state.selectedJobId) return;
  const id = state.selectedJobId;
  openConfirm('Merge Worktree Branch', `Merge mission ${id} branch into its base branch and clean up the worktree?`, async () => {
    await api(`/api/jobs/${encodeURIComponent(id)}/finalize`, {
      method: 'POST',
      body: JSON.stringify({ action: 'merge' }),
    });
    showToast(`Merged ${id}.`);
  });
});

els.discardJobBtn.addEventListener('click', () => {
  if (!state.selectedJobId) return;
  const id = state.selectedJobId;
  openConfirm('Discard Worktree', `Permanently discard uncommitted changes and branch for ${id}?`, async () => {
    await api(`/api/jobs/${encodeURIComponent(id)}/finalize`, {
      method: 'POST',
      body: JSON.stringify({ action: 'discard' }),
    });
    showToast(`Discarded ${id}.`);
  });
});

els.confirmCancelBtn.addEventListener('click', () => {
  els.confirmModal.hidden = true;
  state.confirmAction = null;
});

els.confirmOkBtn.addEventListener('click', async () => {
  const action = state.confirmAction;
  els.confirmModal.hidden = true;
  state.confirmAction = null;
  if (!action) return;
  try {
    await action();
  } catch (err) {
    showToast(err.message, true);
  }
});

syncLayoutVisibility();
void loadAll(false);
connectSse();
