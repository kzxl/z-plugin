const STORAGE_THEME_KEY = 'zcrew.theme';
const STORAGE_REPO_KEY = 'zcrew.lastRepoPath';
const STORAGE_FLOOR_KEY = 'zcrew.floorOpen';
const STORAGE_WAVE_KEY = 'zcrew.waveDockOpen';
const STORAGE_SFX_KEY = 'zcrew.sfxEnabled';
const SVG_NS = 'http://www.w3.org/2000/svg';

const state = {
  view: 'jobs',
  floorOpen: localStorage.getItem(STORAGE_FLOOR_KEY) !== '0',
  waveDockOpen: localStorage.getItem(STORAGE_WAVE_KEY) !== '0',
  sfxEnabled: localStorage.getItem(STORAGE_SFX_KEY) === '1',
  dispatchMode: 'single',
  drivers: [],
  roster: [],
  jobs: [],
  events: [],
  latestEventByJob: new Map(),
  quickTargetIds: new Set(),
  selectedJobId: null,
  selectedWaveId: null,
  waveFilterId: null,
  statusFilter: 'all',
  memberFilter: 'all',
  search: '',
  activeTab: 'stream',
  timelineFilter: 'all',
  followTail: true,
  currentDiffText: '',
  loading: true,
  editingMemberId: null,
  confirmAction: null,
  batchSlices: [],
};

let selectJobSeq = 0;
let loadDiffSeq = 0;
let sseHasDisconnected = false;
let confirmBusy = false;
const lastCablePaths = new Map();
const lastMergeReturnPaths = new Map();
const cooldownInitialMs = new Map();

const els = {
  hudReady: document.getElementById('hudReady'),
  hudActive: document.getElementById('hudActive'),
  hudMerge: document.getElementById('hudMerge'),
  sseBadge: document.getElementById('sseBadge'),
  toggleFloorBtn: document.getElementById('toggleFloorBtn'),
  toggleWaveDockBtn: document.getElementById('toggleWaveDockBtn'),
  opsCountBadge: document.getElementById('opsCountBadge'),
  toggleRosterViewBtn: document.getElementById('toggleRosterViewBtn'),
  probeAllBtn: document.getElementById('probeAllBtn'),
  sfxToggleBtn: document.getElementById('sfxToggleBtn'),
  addMemberBtn: document.getElementById('addMemberBtn'),
  bossHub: document.getElementById('bossHub'),
  bossSub: document.getElementById('bossSub'),
  hqIntakeFeed: document.getElementById('hqIntakeFeed'),
  hqMergeBeacon: document.getElementById('hqMergeBeacon'),
  hqMergeBeaconLabel: document.getElementById('hqMergeBeaconLabel'),
  bossBatchBtn: document.getElementById('bossBatchBtn'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  openDispatchBtn: document.getElementById('openDispatchBtn'),
  tacticalFloor: document.getElementById('tacticalFloor'),
  roomLinksSvg: document.getElementById('roomLinksSvg'),
  roomOverlaySvg: document.getElementById('roomOverlaySvg'),
  roomCablesLayer: document.getElementById('roomCablesLayer'),
  roomFailoverLayer: document.getElementById('roomFailoverLayer'),
  roomLabelsLayer: document.getElementById('roomLabelsLayer'),
  roomPacketsLayer: document.getElementById('roomPacketsLayer'),
  waveDock: document.getElementById('waveDock'),
  waveSelector: document.getElementById('waveSelector'),
  waveFilterToggleBtn: document.getElementById('waveFilterToggleBtn'),
  waveRootCard: document.getElementById('waveRootCard'),
  waveSliceGrid: document.getElementById('waveSliceGrid'),
  operatorGrid: document.getElementById('operatorGrid'),
  clearMemberFilterBtn: document.getElementById('clearMemberFilterBtn'),
  clearMemberFilterLabel: document.getElementById('clearMemberFilterLabel'),
  quickCommandBar: document.getElementById('quickCommandBar'),
  quickTargets: document.getElementById('quickTargets'),
  quickRoleSelect: document.getElementById('quickRoleSelect'),
  quickRepoInput: document.getElementById('quickRepoInput'),
  quickPromptInput: document.getElementById('quickPromptInput'),
  quickIsoSelect: document.getElementById('quickIsoSelect'),
  quickDeployBtn: document.getElementById('quickDeployBtn'),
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
  missionStepper: document.getElementById('missionStepper'),
  cancelJobBtn: document.getElementById('cancelJobBtn'),
  mergeJobBtn: document.getElementById('mergeJobBtn'),
  finalizeDivider: document.getElementById('finalizeDivider'),
  discardJobBtn: document.getElementById('discardJobBtn'),
  followTailBtn: document.getElementById('followTailBtn'),
  inspAttemptsBox: document.getElementById('inspAttemptsBox'),
  inspSummaryBox: document.getElementById('inspSummaryBox'),
  eventList: document.getElementById('eventList'),
  tabStream: document.getElementById('tabStream'),
  tabDiff: document.getElementById('tabDiff'),
  tabBrief: document.getElementById('tabBrief'),
  diffFilesInfo: document.getElementById('diffFilesInfo'),
  diffOutput: document.getElementById('diffOutput'),
  copyDiffBtn: document.getElementById('copyDiffBtn'),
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
  batchWaveTitle: document.getElementById('batchWaveTitle'),
  batchSliceList: document.getElementById('batchSliceList'),
  batchOverlapWarning: document.getElementById('batchOverlapWarning'),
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
  submitMemberBtn: document.getElementById('submitMemberBtn'),
  confirmModal: document.getElementById('confirmModal'),
  confirmTitle: document.getElementById('confirmTitle'),
  confirmMessage: document.getElementById('confirmMessage'),
  confirmDetails: document.getElementById('confirmDetails'),
  confirmWarning: document.getElementById('confirmWarning'),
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

function syncSfxButton() {
  els.sfxToggleBtn.classList.toggle('is-active', state.sfxEnabled);
  els.sfxToggleBtn.setAttribute('aria-pressed', String(state.sfxEnabled));
}
syncSfxButton();

let audioCtx = null;
function playSfx(kind) {
  if (!state.sfxEnabled) return;
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioCtx) audioCtx = new AudioCtor();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    const now = audioCtx.currentTime;
    gain.gain.setValueAtTime(0.04, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    if (kind === 'launch') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(380, now);
      osc.frequency.exponentialRampToValueAtTime(620, now + 0.12);
    } else if (kind === 'complete') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.setValueAtTime(740, now + 0.07);
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.14);
    }
    osc.start(now);
    osc.stop(now + 0.17);
  } catch {
    // Ignore autoplay or Web Audio errors
  }
}

function showToast(message, isError = false) {
  const toast = document.createElement('div');
  toast.className = `toast${isError ? ' is-error' : ''}`;
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

async function withButtonBusy(btn, busyLabel, fn) {
  if (!btn || btn.disabled) return;
  const origLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = busyLabel;
  try {
    return await fn();
  } finally {
    btn.textContent = origLabel;
    btn.disabled = false;
  }
}

function syncJobUrlParam(jobId) {
  try {
    const url = new URL(window.location.href);
    if (jobId) url.searchParams.set('job', jobId);
    else url.searchParams.delete('job');
    window.history.replaceState(null, '', url.toString());
  } catch {
    // Ignore history API restrictions
  }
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
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function createCharacterScene(driver, stateKey) {
  const svg = svgEl('svg', {
    width: 40,
    height: 36,
    viewBox: '0 0 40 36',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.6,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  });

  // Operator silhouette head tailored slightly per driver
  if (driver === 'claude-cli') {
    svg.append(svgEl('polygon', { points: '13 6 19 10 19 16 13 20 7 16 7 10 13 6' }), svgEl('circle', { cx: 13, cy: 13, r: 1.8 }));
  } else if (driver === 'codex-cli') {
    svg.append(svgEl('rect', { x: 7, y: 7, width: 12, height: 11, rx: 3 }), svgEl('path', { d: 'M10 12.5h2M14 12.5h2' }));
  } else if (driver === 'opencode-cli') {
    svg.append(svgEl('rect', { x: 8, y: 7, width: 10, height: 10, rx: 1.5 }), svgEl('rect', { x: 11, y: 10, width: 4, height: 4 }));
  } else if (driver === 'grok-cli') {
    svg.append(svgEl('circle', { cx: 13, cy: 13, r: 6 }), svgEl('path', { d: 'm9 17 8-8' }));
  } else if (driver === 'gemini-cli') {
    svg.append(svgEl('path', { d: 'M13 6 15.2 10.8 20 13l-4.8 2.2L13 20l-2.2-4.8L6 13l4.8-2.2L13 6Z' }));
  } else {
    svg.append(svgEl('rect', { x: 7, y: 7, width: 12, height: 10, rx: 2 }), svgEl('path', { d: 'M10 12h6' }));
  }

  // Shoulders & desk line
  svg.append(
    svgEl('path', { d: 'M6 28c1.5-5 12.5-5 14 0' }),
    svgEl('path', { d: 'M3 29h34' }),
  );

  // State-specific workstation prop on the right side
  if (stateKey === 'working') {
    svg.append(
      svgEl('rect', { x: 24, y: 15, width: 12, height: 9, rx: 1.5 }),
      svgEl('path', { d: 'M27 18h6M27 21h4M30 24v5' }),
    );
  } else if (stateKey === 'verifying') {
    svg.append(
      svgEl('circle', { cx: 29, cy: 17, r: 4.5 }),
      svgEl('path', { d: 'm32.5 20.5 4 4' }),
    );
  } else if (stateKey === 'cooldown') {
    svg.append(
      svgEl('path', { d: 'M26 11h8l-8 7h8' }),
      svgEl('path', { d: 'M28 24h6v4h-6z' }),
    );
  } else if (stateKey === 'disabled' || stateKey === 'missing') {
    svg.append(
      svgEl('path', { d: 'm26 15 8 8M34 15l-8 8' }),
    );
  } else {
    // Ready: coffee mug on desk
    svg.append(
      svgEl('rect', { x: 26, y: 21, width: 7, height: 8, rx: 1 }),
      svgEl('path', { d: 'M33 23h2a1.5 1.5 0 0 1 0 3h-2M28 18v1M31 17v2' }),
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
  if (activeJob) return { key: 'working', label: 'coding', badgeClass: 'badge-info', job: activeJob };
  return { key: 'ready', label: 'ready', badgeClass: 'badge-success', job: memberJobs[0] || null };
}

function getSpeechText(member, opState) {
  if (opState.key === 'missing') return `Binary '${member.binary}' missing`;
  if (opState.key === 'cooldown') return member.lastError || 'Cooling down (quota/error)';
  if (opState.key === 'disabled') return 'Standby (disabled)';
  if (opState.key === 'working' || opState.key === 'verifying') {
    const latest = opState.job ? state.latestEventByJob.get(opState.job.id) : null;
    return latest || opState.job?.title || 'Executing mission...';
  }
  if (opState.job) {
    if (opState.job.status === 'merged') return `Merged: ${opState.job.title}`;
    if (opState.job.status === 'completed') return `Done: ${opState.job.title}`;
    if (opState.job.status === 'failed') return `Fail: ${opState.job.errorKind || opState.job.title}`;
  }
  return 'Awaiting orders.';
}

function getFallbackStats(member) {
  const s = member.stats;
  if (s && typeof s.level === 'number') return s;
  // Local fallback computation if backend server has not restarted yet
  const mJobs = state.jobs.filter((j) => j.memberId === member.id);
  const wins = mJobs.filter((j) => j.status === 'completed' || j.status === 'merged').length;
  const verifyPass = mJobs.filter((j) => j.verifyExitCode === 0).length;
  const totalJobs = mJobs.length;
  const xp = wins * 25 + verifyPass * 10 + totalJobs * 5;
  return { totalJobs, wins, verifyPass, avgSec: null, xp, level: 1 + Math.floor(xp / 100), xpProgress: xp % 100 };
}

function getVerifyStage(job) {
  if (!job.verifyCommand) return 'skipped';
  if (job.verifyExitCode === 0) return 'done';
  if (job.verifyExitCode === null || job.verifyExitCode === undefined) return 'pending';
  return 'fail';
}

function getPipelineStages(job) {
  if (job.status === 'queued') return ['active', 'pending', 'pending', 'pending'];
  if (job.status === 'running') return ['done', 'active', 'pending', 'pending'];
  if (job.status === 'verifying') return ['done', 'done', 'active', 'pending'];
  if (job.status === 'completed') {
    const hasMerge = job.isolation === 'worktree';
    return ['done', 'done', getVerifyStage(job), hasMerge ? 'active' : 'done'];
  }
  if (job.status === 'merged') return ['done', 'done', getVerifyStage(job), 'done'];
  if (job.status === 'failed') {
    if (job.errorKind === 'verification_failed') return ['done', 'done', 'fail', 'pending'];
    return ['done', 'fail', 'pending', 'pending'];
  }
  if (job.status === 'discarded' || job.status === 'cancelled') return ['done', 'fail', 'pending', 'pending'];
  return ['pending', 'pending', 'pending', 'pending'];
}

function getJobAllowedFiles(job) {
  if (Array.isArray(job.allowedFiles)) return job.allowedFiles.filter(Boolean);
  if (!job.allowedFilesJson) return [];
  try {
    const parsed = JSON.parse(job.allowedFilesJson);
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return [];
  }
}

function fileBasename(p) {
  const parts = String(p || '').replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : String(p || '');
}

function repoBasename(p) {
  return fileBasename(p) || 'repo';
}

function computeWaves() {
  const explicitMap = new Map();
  const ungrouped = [];

  for (const job of state.jobs) {
    if (job.waveId) {
      if (!explicitMap.has(job.waveId)) explicitMap.set(job.waveId, []);
      explicitMap.get(job.waveId).push(job);
    } else {
      ungrouped.push(job);
    }
  }

  const waves = [];
  for (const [id, jobs] of explicitMap.entries()) {
    const sorted = jobs.slice().sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const parentTitle = sorted.find((j) => j.parentTitle)?.parentTitle || 'Squad Operation';
    waves.push({
      id,
      title: parentTitle,
      explicit: true,
      jobs: sorted,
      latestAt: Math.max(...sorted.map((j) => Date.parse(j.updatedAt || j.createdAt) || 0)),
      hasActive: sorted.some(isJobActive),
      mergeCount: sorted.filter(isJobReadyMerge).length,
      doneCount: sorted.filter((j) => j.status === 'completed' || j.status === 'merged').length,
      activeCount: sorted.filter(isJobActive).length,
    });
  }

  // Implicit clusters for legacy/untagged parallel dispatches in same repo within 15s
  const byRepo = new Map();
  for (const j of ungrouped) {
    const key = j.repoPath || 'default';
    if (!byRepo.has(key)) byRepo.set(key, []);
    byRepo.get(key).push(j);
  }
  for (const [repo, list] of byRepo.entries()) {
    list.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    let cluster = [];
    for (const j of list) {
      const ts = Date.parse(j.createdAt) || 0;
      const lastTs = cluster.length > 0 ? Date.parse(cluster[cluster.length - 1].createdAt) || 0 : 0;
      if (cluster.length === 0 || ts - lastTs <= 15_000) {
        cluster.push(j);
      } else {
        if (cluster.length >= 2) {
          waves.push({
            id: `auto-${cluster[0].id}`,
            title: `${repoBasename(repo)} Parallel Batch`,
            explicit: false,
            jobs: cluster,
            latestAt: Math.max(...cluster.map((x) => Date.parse(x.updatedAt || x.createdAt) || 0)),
            hasActive: cluster.some(isJobActive),
            mergeCount: cluster.filter(isJobReadyMerge).length,
            doneCount: cluster.filter((x) => x.status === 'completed' || x.status === 'merged').length,
            activeCount: cluster.filter(isJobActive).length,
          });
        }
        cluster = [j];
      }
    }
    if (cluster.length >= 2) {
      waves.push({
        id: `auto-${cluster[0].id}`,
        title: `${repoBasename(repo)} Parallel Batch`,
        explicit: false,
        jobs: cluster,
        latestAt: Math.max(...cluster.map((x) => Date.parse(x.updatedAt || x.createdAt) || 0)),
        hasActive: cluster.some(isJobActive),
        mergeCount: cluster.filter(isJobReadyMerge).length,
        doneCount: cluster.filter((x) => x.status === 'completed' || x.status === 'merged').length,
        activeCount: cluster.filter(isJobActive).length,
      });
    }
  }

  waves.sort((a, b) => {
    const aLive = a.hasActive || a.mergeCount > 0 ? 1 : 0;
    const bLive = b.hasActive || b.mergeCount > 0 ? 1 : 0;
    if (aLive !== bLive) return bLive - aLive;
    return b.latestAt - a.latestAt;
  });

  return waves;
}

function openJobDiffTab(jobId) {
  state.activeTab = 'diff';
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === 'diff'));
  els.tabStream.hidden = true;
  els.tabDiff.hidden = false;
  els.tabBrief.hidden = true;
  void selectJob(jobId);
}

function createStageBars(job, activeOverride) {
  const bars = document.createElement('div');
  bars.className = 'pod-stage-bars';
  bars.title = 'Queued | Coding | Verify | Merge';
  const stages = getPipelineStages(job);
  stages.forEach((s, idx) => {
    const seg = document.createElement('span');
    let cls = 'pod-stage-seg';
    if (s === 'done') cls += ' is-done';
    else if (s === 'fail') cls += ' is-fail';
    else if (s === 'skipped') cls += ' is-skipped';
    else if (s === 'active') cls += activeOverride && idx === 2 ? ' is-verify' : ' is-active';
    seg.className = cls;
    bars.appendChild(seg);
  });
  return bars;
}

function renderHqDock(mergeCount) {
  if (!els.hqIntakeFeed || !els.hqMergeBeacon) return;
  const prioritized = state.jobs
    .slice()
    .sort((a, b) => {
      const aRank = a.status === 'queued' ? 3 : isJobActive(a) ? 2 : 1;
      const bRank = b.status === 'queued' ? 3 : isJobActive(b) ? 2 : 1;
      if (aRank !== bRank) return bRank - aRank;
      return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
    })
    .slice(0, 2);

  els.hqIntakeFeed.innerHTML = '';
  if (prioritized.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'intake-item is-empty';
    empty.textContent = 'Standing by for orders';
    els.hqIntakeFeed.appendChild(empty);
  } else {
    for (const job of prioritized) {
      const row = document.createElement('div');
      row.className = 'intake-item';
      const title = document.createElement('div');
      title.className = 'intake-title';
      title.textContent = job.title;
      title.title = job.title;
      const meta = document.createElement('div');
      meta.className = 'intake-meta';
      const tag = job.waveId ? 'WAVE' : job.requestedRole ? `AUTO:${job.requestedRole}` : 'DIRECT';
      meta.textContent = `${tag} -> ${job.memberId}`;
      row.append(title, meta);
      els.hqIntakeFeed.appendChild(row);
    }
  }

  if (mergeCount > 0) {
    els.hqMergeBeacon.hidden = false;
    els.hqMergeBeaconLabel.textContent = `${mergeCount} Ready to Merge`;
  } else {
    els.hqMergeBeacon.hidden = true;
  }
}

function renderWaveDock() {
  if (!els.waveDock) return;
  const waves = computeWaves();
  const liveWaves = waves.filter((w) => w.hasActive || w.mergeCount > 0).length;
  if (els.opsCountBadge) {
    els.opsCountBadge.textContent = String(liveWaves || waves.length);
  }

  const show = state.view === 'jobs' && state.waveDockOpen && waves.length > 0;
  els.waveDock.hidden = !show;
  if (els.toggleWaveDockBtn) {
    els.toggleWaveDockBtn.classList.toggle('is-active', state.waveDockOpen);
    els.toggleWaveDockBtn.setAttribute('aria-pressed', String(state.waveDockOpen));
  }
  if (!show) return;

  const recentWaves = waves.slice(0, 6);
  let activeWave = recentWaves.find((w) => w.id === state.selectedWaveId) || recentWaves[0];
  state.selectedWaveId = activeWave.id;

  els.waveSelector.innerHTML = '';
  for (const w of recentWaves) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.role = 'tab';
    pill.className = `wave-pill${w.id === activeWave.id ? ' is-active' : ''}`;
    const prefix = w.hasActive ? '* ' : w.mergeCount > 0 ? '+ ' : '';
    pill.textContent = `${prefix}${w.title} (${w.doneCount}/${w.jobs.length})`;
    pill.title = `${w.title} (${w.id})`;
    pill.addEventListener('click', () => {
      state.selectedWaveId = w.id;
      if (state.waveFilterId) {
        state.waveFilterId = w.id;
        renderJobsTable();
      }
      renderWaveDock();
    });
    els.waveSelector.appendChild(pill);
  }

  const filteringThisWave = state.waveFilterId === activeWave.id;
  els.waveFilterToggleBtn.classList.toggle('is-active', filteringThisWave);
  els.waveFilterToggleBtn.setAttribute('aria-pressed', String(filteringThisWave));
  els.waveFilterToggleBtn.textContent = filteringThisWave ? 'Showing Wave' : 'Filter Board';

  els.waveRootCard.innerHTML = '';
  const rootTitle = document.createElement('div');
  rootTitle.className = 'wave-root-title';
  rootTitle.textContent = activeWave.title;
  rootTitle.title = activeWave.title;
  const rootId = document.createElement('div');
  rootId.className = 'wave-root-id';
  rootId.textContent = `${activeWave.explicit ? 'WAVE' : 'AUTO'} · ${activeWave.id.slice(0, 14)}`;
  const rootStats = document.createElement('div');
  rootStats.className = 'wave-root-stats';
  rootStats.textContent = `${activeWave.doneCount}/${activeWave.jobs.length} done · ${activeWave.activeCount} active · ${activeWave.mergeCount} merge`;
  els.waveRootCard.append(rootTitle, rootId, rootStats);

  els.waveSliceGrid.innerHTML = '';
  for (const job of activeWave.jobs) {
    const card = document.createElement('article');
    card.className = `wave-slice-card${job.id === state.selectedJobId ? ' is-selected' : ''}`;
    card.dataset.driver = job.driver;
    card.addEventListener('click', () => {
      void selectJob(job.id);
    });

    const top = document.createElement('div');
    top.className = 'slice-top';
    const title = document.createElement('span');
    title.className = 'slice-title';
    title.textContent = job.title;
    title.title = job.title;
    const badge = document.createElement('span');
    badge.className = `badge ${statusBadgeClass(job.status)}`;
    badge.textContent = isJobReadyMerge(job) ? 'merge' : job.status;
    top.append(title, badge);

    const meta = document.createElement('div');
    meta.className = 'slice-meta';
    const route = job.requestedRole ? `auto:${job.requestedRole}` : 'explicit';
    const hops = Array.isArray(job.attempts) && job.attempts.length > 1 ? ` · ${job.attempts.length} hops` : '';
    const opSpan = document.createElement('span');
    opSpan.textContent = job.memberId;
    const routeSpan = document.createElement('span');
    routeSpan.textContent = `${route}${hops}`;
    meta.append(opSpan, routeSpan);

    const filesRow = document.createElement('div');
    filesRow.className = 'slice-files-row';
    const files = getJobAllowedFiles(job);
    if (files.length === 0) {
      const openChip = document.createElement('span');
      openChip.className = 'file-chip is-open';
      openChip.textContent = 'open scope';
      filesRow.appendChild(openChip);
    } else {
      files.slice(0, 3).forEach((f) => {
        const chip = document.createElement('span');
        chip.className = 'file-chip';
        chip.textContent = fileBasename(f);
        chip.title = f;
        filesRow.appendChild(chip);
      });
      if (files.length > 3) {
        const more = document.createElement('span');
        more.className = 'file-chip';
        more.textContent = `+${files.length - 3}`;
        more.title = files.join(', ');
        filesRow.appendChild(more);
      }
    }

    const footer = document.createElement('div');
    footer.className = 'slice-footer';
    footer.appendChild(createStageBars(job, job.status === 'verifying'));
    if (isJobReadyMerge(job)) {
      const mergeBtn = document.createElement('button');
      mergeBtn.type = 'button';
      mergeBtn.className = 'btn btn-primary btn-sm';
      mergeBtn.textContent = 'Diff';
      mergeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openJobDiffTab(job.id);
      });
      footer.appendChild(mergeBtn);
    }

    card.append(top, meta, filesRow, footer);
    els.waveSliceGrid.appendChild(card);
  }
}

function renderHud() {
  const readyCount = state.roster.filter((m) => m.enabled && m.available && !m.cooldownActive).length;
  const activeCount = state.jobs.filter(isJobActive).length;
  const mergeCount = state.jobs.filter(isJobReadyMerge).length;

  els.hudReady.textContent = `${readyCount}/${state.roster.length}`;
  els.hudActive.textContent = String(activeCount);
  els.hudMerge.textContent = String(mergeCount);
  els.bossSub.textContent = `${activeCount} active / ${mergeCount} merge`;

  if (state.memberFilter !== 'all') {
    els.clearMemberFilterBtn.hidden = false;
    els.clearMemberFilterLabel.textContent = `Operator: ${state.memberFilter}`;
  } else {
    els.clearMemberFilterBtn.hidden = true;
  }

  renderHqDock(mergeCount);
  renderWaveDock();
}

function syncLayoutVisibility() {
  const isJobs = state.view === 'jobs';
  els.viewJobs.hidden = !isJobs;
  els.viewRoster.hidden = isJobs;
  els.quickCommandBar.hidden = !isJobs;
  els.toggleRosterViewBtn.classList.toggle('is-active', !isJobs);
  els.toggleRosterViewBtn.setAttribute('aria-pressed', String(!isJobs));

  const showFloor = isJobs && state.floorOpen;
  els.tacticalFloor.hidden = !showFloor;
  els.toggleFloorBtn.classList.toggle('is-active', state.floorOpen);
  els.toggleFloorBtn.setAttribute('aria-pressed', String(state.floorOpen));
  renderWaveDock();
  if (showFloor) requestAnimationFrame(drawRoomCables);
}

function addCableLabel(x, y, label, variant = '') {
  if (!els.roomLabelsLayer || !label) return;
  const textLen = String(label).length;
  const w = Math.max(38, textLen * 5.6 + 10);
  const h = 15;
  const g = svgEl('g', {});
  g.append(
    svgEl('rect', {
      x: x - w / 2,
      y: y - h / 2,
      width: w,
      height: h,
      rx: 7,
      class: `cable-label-bg${variant ? ` is-${variant}` : ''}`,
    }),
  );
  const t = svgEl('text', {
    x,
    y: y + 3,
    'text-anchor': 'middle',
    class: `cable-label-text${variant ? ` is-${variant}` : ''}`,
  });
  t.textContent = label;
  g.appendChild(t);
  els.roomLabelsLayer.appendChild(g);
}

function fireDispatchPacket(memberId, variant = 'dispatch') {
  if (!els.tacticalFloor || els.tacticalFloor.hidden || !els.roomPacketsLayer) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
  const d = variant === 'merge' ? lastMergeReturnPaths.get(memberId) || lastCablePaths.get(memberId) : lastCablePaths.get(memberId);
  if (!d) return;

  const tempPath = svgEl('path', { d });
  let totalLen = 0;
  try {
    totalLen = tempPath.getTotalLength();
  } catch {
    return;
  }
  if (!totalLen || !Number.isFinite(totalLen)) return;

  const dot = svgEl('circle', {
    r: 4,
    cx: 0,
    cy: 0,
    class: `dispatch-packet${variant === 'failover' ? ' is-failover' : variant === 'merge' ? ' is-merge' : ''}`,
  });
  els.roomPacketsLayer.appendChild(dot);

  const duration = 520;
  const start = performance.now();
  const reverse = variant === 'merge' && !lastMergeReturnPaths.has(memberId);

  function step(now) {
    const p = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - p) ** 3;
    const dist = (reverse ? 1 - eased : eased) * totalLen;
    const pt = tempPath.getPointAtLength(dist);
    dot.setAttribute('cx', String(pt.x));
    dot.setAttribute('cy', String(pt.y));
    dot.setAttribute('opacity', String(1 - p * 0.35));
    if (p < 1) requestAnimationFrame(step);
    else dot.remove();
  }
  requestAnimationFrame(step);
}

function drawRoomCables() {
  if (els.tacticalFloor.hidden) return;
  const stageRect = els.tacticalFloor.getBoundingClientRect();
  const scrollTop = els.tacticalFloor.scrollTop;
  const scrollLeft = els.tacticalFloor.scrollLeft;

  els.roomLinksSvg.setAttribute('width', String(els.tacticalFloor.scrollWidth));
  els.roomLinksSvg.setAttribute('height', String(els.tacticalFloor.scrollHeight));
  if (els.roomOverlaySvg) {
    els.roomOverlaySvg.setAttribute('width', String(els.tacticalFloor.scrollWidth));
    els.roomOverlaySvg.setAttribute('height', String(els.tacticalFloor.scrollHeight));
  }
  els.roomCablesLayer.innerHTML = '';
  if (els.roomFailoverLayer) els.roomFailoverLayer.innerHTML = '';
  if (els.roomLabelsLayer) els.roomLabelsLayer.innerHTML = '';
  lastCablePaths.clear();
  lastMergeReturnPaths.clear();

  const hubRect = els.bossHub.getBoundingClientRect();
  const startX = hubRect.right - stageRect.left + scrollLeft;
  const startY = hubRect.top + hubRect.height / 2 - stageRect.top + scrollTop;

  const podRects = new Map();
  document.querySelectorAll('.station-pod[data-member-id]').forEach((pod) => {
    const id = pod.dataset.memberId;
    const opKey = pod.dataset.stateKey;
    const r = pod.getBoundingClientRect();
    podRects.set(id, r);
    const endX = r.left - stageRect.left + scrollLeft;
    const endY = r.top + r.height / 2 - stageRect.top + scrollTop;
    const midX = startX + Math.max(18, (endX - startX) * 0.45);
    const d = `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`;
    lastCablePaths.set(id, d);
    const cls = opKey === 'working' ? 'cable-path is-active' : opKey === 'verifying' ? 'cable-path is-verify' : 'cable-path';
    els.roomCablesLayer.appendChild(svgEl('path', { d, class: cls }));

    // Routing label on active cables (compact & centered in the 44px gutter)
    if (opKey === 'working' || opKey === 'verifying') {
      const activeJob = state.jobs.find((j) => j.memberId === id && isJobActive(j));
      if (activeJob) {
        const shortRole = activeJob.requestedRole ? activeJob.requestedRole.slice(0, 6) : '';
        const label =
          Array.isArray(activeJob.attempts) && activeJob.attempts.length > 1
            ? `hop #${activeJob.attempts.length}`
            : shortRole || 'direct';
        const isFirstRow = Math.abs(endY - (hubRect.top + r.height / 2 - stageRect.top + scrollTop)) < r.height * 0.6;
        if (isFirstRow || r.left - hubRect.right < 80) {
          addCableLabel(startX + (endX - startX) * 0.48, (startY + endY) / 2, label, '');
        }
      }
    }

    // Merge-ready return arc to HQ Core
    const mergeJob = state.jobs.find((j) => j.memberId === id && isJobReadyMerge(j));
    if (mergeJob) {
      const retStartX = endX;
      const retStartY = endY + 14;
      const retEndX = startX;
      const retEndY = hubRect.bottom - 18 - stageRect.top + scrollTop;
      const retMidX = retEndX + Math.max(18, (retStartX - retEndX) * 0.5);
      const retD = `M ${retStartX} ${retStartY} C ${retMidX} ${retStartY + 12}, ${retMidX} ${retEndY + 12}, ${retEndX} ${retEndY}`;
      lastMergeReturnPaths.set(id, retD);
      els.roomCablesLayer.appendChild(svgEl('path', { d: retD, class: 'cable-path is-merge-return' }));
      addCableLabel(startX + 22, retEndY + 2, 'MERGE', 'merge');
    }
  });

  // Draw amber failover arcs for selected job or any active multi-hop job
  const failoverJobs = state.jobs.filter(
    (j) =>
      Array.isArray(j.attempts) &&
      j.attempts.length > 1 &&
      (j.id === state.selectedJobId || isJobActive(j)),
  );
  const drawnPairs = new Set();
  for (const job of failoverJobs) {
    for (let i = 1; i < job.attempts.length; i++) {
      const prevAttempt = job.attempts[i - 1];
      const nextAttempt = job.attempts[i];
      const pairKey = `${prevAttempt.memberId}->${nextAttempt.memberId}`;
      if (drawnPairs.has(pairKey)) continue;
      drawnPairs.add(pairKey);
      const fromR = podRects.get(prevAttempt.memberId);
      const toR = podRects.get(nextAttempt.memberId);
      if (!fromR || !toR) continue;
      const fx = fromR.left + fromR.width / 2 - stageRect.left + scrollLeft;
      const fy = fromR.top - stageRect.top + scrollTop;
      const tx = toR.left + toR.width / 2 - stageRect.left + scrollLeft;
      const ty = toR.top - stageRect.top + scrollTop;
      const liftY = Math.min(fy, ty) - 14;
      const failoverTarget = els.roomFailoverLayer || els.roomCablesLayer;
      failoverTarget.appendChild(
        svgEl('path', {
          d: `M ${fx} ${fy} Q ${(fx + tx) / 2} ${liftY}, ${tx} ${ty}`,
          class: 'cable-path is-failover',
        }),
      );
      addCableLabel((fx + tx) / 2, liftY + 2, prevAttempt.errorKind || 'failover', 'failover');
    }
  }
}

function renderQuickRoleOptions() {
  if (!els.quickRoleSelect) return;
  const prev = els.quickRoleSelect.value || 'bugfix';
  const roleSet = new Set();
  for (const m of state.roster) {
    for (const r of m.roles || []) {
      const clean = String(r).trim().toLowerCase();
      if (clean) roleSet.add(clean);
    }
  }
  if (roleSet.size === 0) {
    ['bugfix', 'review', 'test', 'architecture', 'docs'].forEach((r) => roleSet.add(r));
  }
  const roles = Array.from(roleSet).sort();
  els.quickRoleSelect.innerHTML = '';
  for (const r of roles) {
    const opt = document.createElement('option');
    opt.value = r;
    opt.textContent = `Auto: ${r}`;
    els.quickRoleSelect.appendChild(opt);
  }
  els.quickRoleSelect.value = roleSet.has(prev) ? prev : roles[0];
  const hasExplicitTargets = state.quickTargetIds.size > 0;
  els.quickRoleSelect.disabled = hasExplicitTargets;
  els.quickRoleSelect.title = hasExplicitTargets
    ? 'Disabled while explicit target operator(s) are selected'
    : 'Auto-route role used when no operator chip is selected';
}

function renderQuickTargets() {
  els.quickTargets.innerHTML = '';
  for (const m of state.roster) {
    if (!m.enabled || !m.available) continue;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `target-chip${state.quickTargetIds.has(m.id) ? ' is-active' : ''}`;
    chip.textContent = m.id;
    chip.addEventListener('click', () => {
      if (state.quickTargetIds.has(m.id)) state.quickTargetIds.delete(m.id);
      else state.quickTargetIds.add(m.id);
      renderQuickTargets();
    });
    els.quickTargets.appendChild(chip);
  }
  renderQuickRoleOptions();
}

function patchOperatorSpeechBubble(jobId, text) {
  const job = state.jobs.find((j) => j.id === jobId);
  if (!job || !isJobActive(job)) return;
  for (const child of els.operatorGrid.children) {
    if (child.dataset && child.dataset.memberId === job.memberId) {
      const bubble = child.querySelector('.speech-bubble');
      if (bubble) bubble.textContent = text;
      break;
    }
  }
}

function renderOperatorFloor() {
  els.operatorGrid.innerHTML = '';

  for (const m of state.roster) {
    const opState = getOperatorState(m);
    const stats = getFallbackStats(m);
    const mergeJob = state.jobs.find((j) => j.memberId === m.id && isJobReadyMerge(j));
    const isIdleMergeReady = opState.key === 'ready' && Boolean(mergeJob);
    const card = document.createElement('article');
    card.className = `station-pod is-${opState.key}${state.memberFilter === m.id ? ' is-selected' : ''}${isIdleMergeReady ? ' is-merge-ready' : ''}`;
    card.dataset.memberId = m.id;
    card.dataset.stateKey = opState.key;
    card.dataset.driver = m.driver;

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

    // Drag-and-drop mission reassignment
    card.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types?.includes('text/zcrew-job')) return;
      e.preventDefault();
      card.classList.add('is-drop-target');
    });
    card.addEventListener('dragleave', () => card.classList.remove('is-drop-target'));
    card.addEventListener('drop', (e) => {
      card.classList.remove('is-drop-target');
      const jobId = e.dataTransfer?.getData('text/zcrew-job');
      if (!jobId) return;
      e.preventDefault();
      const job = state.jobs.find((j) => j.id === jobId);
      if (!job) return;
      openConfirm(`Reassign to ${m.id}`, `Re-run mission "${job.title}" on operator '${m.id}' in a fresh ${job.isolation} run?`, async () => {
        const created = await api('/api/jobs', {
          method: 'POST',
          body: JSON.stringify({
            memberId: m.id,
            repoPath: job.repoPath,
            isolation: job.isolation,
            permissionMode: job.permissionMode,
            verifyCommand: job.verifyCommand || undefined,
            prompt: job.prompt,
            title: job.title,
            allowFallback: true,
          }),
        });
        playSfx('launch');
        await selectJob(created.id);
        showToast(`Dispatched retry to ${m.id}.`);
      });
    });

    // Top row
    const top = document.createElement('div');
    top.className = 'operator-top';
    const ident = document.createElement('div');
    ident.className = 'operator-identity';
    const idText = document.createElement('span');
    idText.className = 'operator-id';
    idText.textContent = m.id;
    idText.title = `${m.displayName} [${m.driver}]`;
    const lvlInline = document.createElement('span');
    lvlInline.className = 'lvl-pill';
    lvlInline.textContent = `L${stats.level}`;
    lvlInline.title = `XP: ${stats.xp} (${stats.xpProgress}/100 to next level)`;
    const badge = document.createElement('span');
    badge.className = `badge ${opState.badgeClass}${opState.key === 'cooldown' ? ' cooldown-badge' : ''}`;
    if (opState.key === 'cooldown') {
      badge.dataset.cooldownUntil = m.cooldownUntil || '';
      const cd = formatCooldownRemaining(m.cooldownUntil);
      badge.textContent = cd ? `CD ${cd}` : 'CD';
    } else {
      badge.textContent = opState.label;
    }
    ident.append(idText, lvlInline, badge);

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

    // Character scene + speech bubble
    const scene = document.createElement('div');
    scene.className = 'character-scene';
    const avatarFrame = document.createElement('div');
    avatarFrame.className = 'avatar-frame';
    avatarFrame.dataset.driver = m.driver;
    avatarFrame.appendChild(createCharacterScene(m.driver, opState.key));
    const led = document.createElement('span');
    led.className = `monitor-led is-${opState.key}`;
    avatarFrame.appendChild(led);

    const bubble = document.createElement('div');
    bubble.className = `speech-bubble${opState.key === 'working' || opState.key === 'verifying' ? ' is-active' : opState.key === 'cooldown' ? ' is-cooldown' : ''}`;
    bubble.textContent = getSpeechText(m, opState);
    scene.append(avatarFrame, bubble);

    // Compact operational metadata row (model when explicitly set, roles, fallbackTo)
    const metaRow = document.createElement('div');
    metaRow.className = 'operator-meta-row';
    if (m.model) {
      const modelChip = document.createElement('span');
      modelChip.className = 'meta-chip is-model';
      modelChip.textContent = m.model;
      modelChip.title = `Model: ${m.model}`;
      metaRow.appendChild(modelChip);
    }
    const rolesList = Array.isArray(m.roles) ? m.roles : [];
    rolesList.slice(0, 2).forEach((r) => {
      const rc = document.createElement('span');
      rc.className = 'meta-chip';
      rc.textContent = r;
      metaRow.appendChild(rc);
    });
    if (rolesList.length > 2) {
      const more = document.createElement('span');
      more.className = 'meta-chip';
      more.textContent = `+${rolesList.length - 2}`;
      more.title = rolesList.join(', ');
      metaRow.appendChild(more);
    }
    if (m.fallbackTo) {
      const fb = document.createElement('span');
      fb.className = 'meta-chip is-fallback';
      fb.textContent = `-> ${m.fallbackTo}`;
      fb.title = `Fallback to ${m.fallbackTo}`;
      metaRow.appendChild(fb);
    }

    // Tactical state progress strip (replaces static standalone RPG bar)
    const podProgress = document.createElement('div');
    podProgress.className = 'pod-progress-strip';
    if ((opState.key === 'working' || opState.key === 'verifying') && opState.job) {
      podProgress.appendChild(createStageBars(opState.job, opState.key === 'verifying'));
      const mLine = document.createElement('div');
      mLine.className = 'pod-mission-line';
      const mTitle = document.createElement('span');
      mTitle.className = 'pod-mission-title';
      mTitle.textContent = opState.job.title;
      mTitle.title = opState.job.title;
      const scopeFiles = getJobAllowedFiles(opState.job);
      const mScope = document.createElement('span');
      mScope.textContent = scopeFiles.length > 0 ? `${scopeFiles.length}f` : opState.job.isolation;
      mLine.append(mTitle, mScope);
      podProgress.appendChild(mLine);
    } else if (opState.key === 'cooldown') {
      const remainMs = Math.max(0, (Date.parse(m.cooldownUntil || '') || 0) - Date.now());
      const prevInit = cooldownInitialMs.get(m.id);
      if (!prevInit || remainMs > prevInit) cooldownInitialMs.set(m.id, Math.max(remainMs, 1000));
      const baseMs = cooldownInitialMs.get(m.id) || 60_000;
      const heatTrack = document.createElement('div');
      heatTrack.className = 'cooldown-heat-track';
      heatTrack.title = m.lastError || 'Cooldown active';
      const heatFill = document.createElement('div');
      heatFill.className = 'cooldown-heat-fill';
      heatFill.dataset.cooldownHeatUntil = m.cooldownUntil || '';
      heatFill.dataset.cooldownHeatMember = m.id;
      heatFill.style.transform = `scaleX(${Math.max(0.05, Math.min(1, remainMs / baseMs))})`;
      heatTrack.appendChild(heatFill);
      podProgress.appendChild(heatTrack);
    } else if (mergeJob) {
      const strip = document.createElement('div');
      strip.className = 'pod-merge-strip';
      const mt = document.createElement('span');
      mt.className = 'pod-merge-title';
      mt.textContent = `Merge: ${mergeJob.title}`;
      mt.title = mergeJob.title;
      const diffBtn = document.createElement('button');
      diffBtn.type = 'button';
      diffBtn.className = 'btn btn-ghost btn-sm';
      diffBtn.textContent = 'Diff';
      diffBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openJobDiffTab(mergeJob.id);
      });
      strip.append(mt, diffBtn);
      podProgress.appendChild(strip);
    } else {
      const rpgRow = document.createElement('div');
      rpgRow.className = 'rpg-row';
      const xpTrack = document.createElement('div');
      xpTrack.className = 'xp-track';
      xpTrack.title = `XP: ${stats.xp} (${stats.xpProgress}/100 to next level)`;
      const xpFill = document.createElement('div');
      xpFill.className = 'xp-fill';
      const pct = Math.max(4, Math.min(100, stats.xpProgress || 0)) / 100;
      xpFill.style.transform = `scaleX(${pct})`;
      xpTrack.appendChild(xpFill);
      const statText = document.createElement('span');
      statText.className = 'rpg-stat-text';
      statText.textContent = stats.avgSec !== null ? `${stats.wins}W · ${stats.avgSec}s` : `${stats.wins}W`;
      rpgRow.append(xpTrack, statText);
      podProgress.appendChild(rpgRow);
    }

    // Load pips + quick actions
    const footer = document.createElement('div');
    footer.className = 'operator-roles';
    const slotGroup = document.createElement('div');
    slotGroup.className = 'slot-group';
    const pips = document.createElement('div');
    pips.className = 'slot-pips';
    const cap = Math.min(Math.max(m.maxConcurrency || 1, 1), 5);
    for (let i = 0; i < cap; i++) {
      const pip = document.createElement('span');
      pip.className = `slot-pip${i < (m.activeJobs || 0) ? ' is-filled' : ''}`;
      pips.appendChild(pip);
    }
    const slotText = document.createElement('span');
    slotText.textContent = `${m.activeJobs || 0}/${m.maxConcurrency}`;
    slotGroup.append(pips, slotText);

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

    footer.append(slotGroup, actions);
    card.append(top, scene, metaRow, podProgress, footer);
    els.operatorGrid.appendChild(card);
  }

  // Recruit pod
  const recruit = document.createElement('button');
  recruit.type = 'button';
  recruit.className = 'station-pod is-recruit';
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

  requestAnimationFrame(drawRoomCables);
}

function getFilteredJobs() {
  const term = state.search.trim().toLowerCase();
  let waveJobIds = null;
  if (state.waveFilterId) {
    const wave = computeWaves().find((w) => w.id === state.waveFilterId);
    if (wave) waveJobIds = new Set(wave.jobs.map((j) => j.id));
  }
  return state.jobs.filter((job) => {
    if (waveJobIds && !waveJobIds.has(job.id)) return false;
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
    const isFiltered =
      state.statusFilter !== 'all' ||
      state.memberFilter !== 'all' ||
      Boolean(state.waveFilterId) ||
      state.search.trim().length > 0;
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
    tr.draggable = true;
    tr.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('text/zcrew-job', job.id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
    });
    tr.addEventListener('click', () => selectJob(job.id));

    const tdId = document.createElement('td');
    tdId.className = 'col-mono';
    tdId.textContent = job.id.replace('job-', '').slice(0, 7);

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

    const tdPipe = document.createElement('td');
    const pipe = document.createElement('div');
    pipe.className = 'mini-pipeline';
    pipe.title = 'Queued -> Coding -> Verify -> Merge';
    for (const s of getPipelineStages(job)) {
      const d = document.createElement('span');
      d.className = `mini-dot is-${s}`;
      pipe.appendChild(d);
    }
    tdPipe.appendChild(pipe);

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
    tdDur.dataset.jobActive = isJobActive(job) ? '1' : '0';
    tdDur.dataset.jobStartedAt = job.startedAt || '';
    tdDur.textContent = formatDuration(job);

    tr.append(tdId, tdTitle, tdMember, tdPipe, tdStatus, tdFiles, tdDur);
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
    const stats = getFallbackStats(m);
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

    const tdRpg = document.createElement('td');
    tdRpg.className = 'col-num col-mono';
    tdRpg.textContent = `L${stats.level} ${stats.wins}W`;

    const tdLoad = document.createElement('td');
    tdLoad.className = 'col-num';
    tdLoad.textContent = `${m.activeJobs ?? 0}/${m.maxConcurrency}`;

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
    tr.append(tdId, tdDriver, tdRoles, tdModel, tdRpg, tdLoad, tdFallback, tdState, tdActions);
    els.rosterTbody.appendChild(tr);
  }
}

function renderMissionStepper(job) {
  const labels = ['Queued', 'Coding', 'Verify', 'Merge'];
  const stages = getPipelineStages(job);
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

function parseDiffSections(text) {
  const sections = [];
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      const match = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      current = { file: match ? match[2] : line.replace('diff --git ', ''), adds: 0, dels: 0, lines: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      current = { file: 'changes', adds: 0, dels: 0, lines: [] };
      sections.push(current);
    }
    if (line.startsWith('+') && !line.startsWith('+++')) current.adds++;
    else if (line.startsWith('-') && !line.startsWith('---')) current.dels++;
    current.lines.push(line);
  }
  return sections;
}

function renderDiffViewer(diffText, isError = false) {
  els.diffOutput.innerHTML = '';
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

  for (const sec of parseDiffSections(text)) {
    const group = document.createElement('details');
    group.className = 'diff-file-group';
    group.open = true;

    const summary = document.createElement('summary');
    summary.className = 'diff-file-summary';
    const nameEl = document.createElement('span');
    nameEl.className = 'diff-file-name';
    nameEl.textContent = sec.file;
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

    for (const line of sec.lines) {
      const div = document.createElement('div');
      let cls = 'diff-line';
      if (line.startsWith('@@')) cls += ' is-hunk';
      else if (line.startsWith('+') && !line.startsWith('+++')) cls += ' is-add';
      else if (line.startsWith('-') && !line.startsWith('---')) cls += ' is-del';
      div.className = cls;
      div.textContent = line;
      group.appendChild(div);
    }
    els.diffOutput.appendChild(group);
  }
}

function eventMatchesFilter(evt) {
  if (state.timelineFilter === 'all') return true;
  return evt.kind === state.timelineFilter;
}

function createTimelineCard(evt) {
  const card = document.createElement('div');
  const safeKind = ['message', 'tool_call', 'fallback', 'verify', 'error'].includes(evt.kind) ? evt.kind : 'status';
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

function scrollTimelineToTail() {
  if (state.followTail && state.activeTab === 'stream') {
    els.tabStream.scrollTop = els.tabStream.scrollHeight;
  }
}

function appendTimelineEventCard(evt) {
  if (!eventMatchesFilter(evt)) return;
  els.eventList.appendChild(createTimelineCard(evt));
  while (els.eventList.children.length > 200) {
    els.eventList.firstElementChild?.remove();
  }
  scrollTimelineToTail();
}

function renderTimeline(events) {
  els.eventList.innerHTML = '';
  for (const evt of events) {
    if (!eventMatchesFilter(evt)) continue;
    els.eventList.appendChild(createTimelineCard(evt));
  }
  scrollTimelineToTail();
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

  const active = isJobActive(job);
  const canFinalize = !active && job.isolation === 'worktree' && !['merged', 'discarded'].includes(job.status);
  els.cancelJobBtn.hidden = !active;
  els.mergeJobBtn.hidden = !canFinalize;
  els.finalizeDivider.hidden = !canFinalize;
  els.discardJobBtn.hidden = !canFinalize;

  const canResume = !active && !['merged', 'discarded'].includes(job.status);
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
      els.inspAttemptsBox.appendChild(arrow);
      const chip = document.createElement('span');
      const ok = a.exitCode === 0;
      chip.className = `attempt-chip ${ok ? 'is-ok' : 'is-fail'}`;
      chip.textContent = `#${a.attempt} ${a.memberId} [${ok ? 'OK' : a.errorKind || a.exitCode}] ${Math.round((a.durationMs || 0) / 1000)}s`;
      els.inspAttemptsBox.appendChild(chip);
    });

    if (job.verifyCommand) {
      const vArrow = document.createElement('span');
      vArrow.className = 'chain-arrow';
      vArrow.textContent = '->';
      const vStage = getVerifyStage(job);
      const vChip = document.createElement('span');
      vChip.className = `attempt-chip ${vStage === 'done' ? 'is-ok' : vStage === 'fail' ? 'is-fail' : ''}`;
      vChip.textContent = `Verify [${vStage.toUpperCase()}]`;
      els.inspAttemptsBox.append(vArrow, vChip);
    }

    if (job.isolation === 'worktree') {
      const mArrow = document.createElement('span');
      mArrow.className = 'chain-arrow';
      mArrow.textContent = '->';
      const mState = job.status === 'merged' ? 'MERGED' : isJobReadyMerge(job) ? 'READY' : 'PENDING';
      const mChip = document.createElement('span');
      mChip.className = `attempt-chip ${job.status === 'merged' || isJobReadyMerge(job) ? 'is-ok' : ''}`;
      mChip.textContent = `Merge [${mState}]`;
      els.inspAttemptsBox.append(mArrow, mChip);
    }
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
  const seq = ++selectJobSeq;
  state.selectedJobId = jobId;
  syncJobUrlParam(jobId);
  renderJobsTable();
  if (state.jobs.some((j) => j.id === jobId)) {
    renderInspector();
  }
  if (state.activeTab === 'diff') {
    state.currentDiffText = '';
    els.diffFilesInfo.textContent = 'Loading diff...';
    els.diffOutput.innerHTML = '';
    const loading = document.createElement('div');
    loading.className = 'diff-empty';
    loading.textContent = 'Loading diff...';
    els.diffOutput.appendChild(loading);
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
    renderOperatorFloor();
    if (state.activeTab === 'diff') await loadDiff(jobId);
  } catch (err) {
    if (seq !== selectJobSeq) return;
    showToast(err.message, true);
  }
}

async function loadDiff(jobId) {
  const seq = ++loadDiffSeq;
  state.currentDiffText = '';
  els.diffFilesInfo.textContent = 'Loading diff...';
  els.diffOutput.innerHTML = '';
  const loading = document.createElement('div');
  loading.className = 'diff-empty';
  loading.textContent = 'Loading diff...';
  els.diffOutput.appendChild(loading);
  try {
    const diff = await api(`/api/jobs/${encodeURIComponent(jobId)}/diff`);
    if (seq !== loadDiffSeq || state.selectedJobId !== jobId) return;
    state.currentDiffText = diff.diffText || '';
    els.diffFilesInfo.textContent = `${diff.changedFiles.length} changed file(s)${diff.truncated ? ' (truncated)' : ''}`;
    renderDiffViewer(diff.diffText);
  } catch (err) {
    if (seq !== loadDiffSeq || state.selectedJobId !== jobId) return;
    state.currentDiffText = '';
    els.diffFilesInfo.textContent = 'Failed to load diff';
    renderDiffViewer(`Error loading diff: ${err.message}`, true);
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
  renderQuickRoleOptions();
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
      { memberId: ready[0]?.id || '', title: '', allowedFiles: '', prompt: '', verifyCommand: '' },
      { memberId: ready[1]?.id || ready[0]?.id || '', title: '', allowedFiles: '', prompt: '', verifyCommand: '' },
    ];
    renderBatchSlices();
  }
  if (isBatch) updateBatchOverlapWarning();
}

function updateBatchOverlapWarning() {
  if (!els.batchOverlapWarning) return;
  const warnings = [];
  const fileOwners = new Map();
  state.batchSlices.forEach((slice, idx) => {
    const files = String(slice.allowedFiles || '')
      .split(',')
      .map((s) => s.trim().replace(/\\/g, '/').toLowerCase())
      .filter(Boolean);
    for (const f of files) {
      if (!fileOwners.has(f)) fileOwners.set(f, []);
      fileOwners.get(f).push(`#${idx + 1}`);
    }
  });
  const overlaps = [];
  for (const [file, owners] of fileOwners.entries()) {
    if (owners.length > 1) overlaps.push(`${file} (${owners.join(', ')})`);
  }
  if (overlaps.length > 0) {
    warnings.push(`Overlapping allowedFiles: ${overlaps.join('; ')}`);
  }
  if (els.dispIsolation.value === 'direct') {
    const memberCounts = new Map();
    state.batchSlices.forEach((slice) => {
      if (!slice.memberId) return;
      memberCounts.set(slice.memberId, (memberCounts.get(slice.memberId) || 0) + 1);
    });
    const dupMembers = [];
    for (const [id, count] of memberCounts.entries()) {
      if (count > 1) dupMembers.push(`${id} (x${count})`);
    }
    if (dupMembers.length > 0) {
      warnings.push(`Direct isolation with duplicate operator(s): ${dupMembers.join(', ')}`);
    }
  }
  if (warnings.length > 0) {
    els.batchOverlapWarning.hidden = false;
    els.batchOverlapWarning.textContent = warnings.join(' | ');
  } else {
    els.batchOverlapWarning.hidden = true;
    els.batchOverlapWarning.textContent = '';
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
    sel.addEventListener('change', () => {
      slice.memberId = sel.value;
      updateBatchOverlapWarning();
    });

    const verifyInput = document.createElement('input');
    verifyInput.className = 'input';
    verifyInput.type = 'text';
    verifyInput.placeholder = 'Verify command (optional)';
    verifyInput.value = slice.verifyCommand || '';
    verifyInput.addEventListener('input', () => { slice.verifyCommand = verifyInput.value; });

    const titleInput = document.createElement('input');
    titleInput.className = 'input';
    titleInput.type = 'text';
    titleInput.placeholder = 'Slice title (optional)';
    titleInput.value = slice.title || '';
    titleInput.addEventListener('input', () => { slice.title = titleInput.value; });

    const allowedInput = document.createElement('input');
    allowedInput.className = 'input';
    allowedInput.type = 'text';
    allowedInput.placeholder = 'Allowed files, comma-separated (disjoint)';
    allowedInput.value = slice.allowedFiles || '';
    allowedInput.addEventListener('input', () => {
      slice.allowedFiles = allowedInput.value;
      updateBatchOverlapWarning();
    });

    const promptInput = document.createElement('textarea');
    promptInput.className = 'textarea form-col-span-2';
    promptInput.rows = 2;
    promptInput.placeholder = 'Task prompt for this isolated worktree slice...';
    promptInput.value = slice.prompt || '';
    promptInput.addEventListener('input', () => { slice.prompt = promptInput.value; });

    grid.append(sel, verifyInput, titleInput, allowedInput, promptInput);
    card.append(head, grid);
    els.batchSliceList.appendChild(card);
  });
  updateBatchOverlapWarning();
}

function openDispatchModal(mode = 'single', memberId = '') {
  populateSelects();
  const savedRepo = localStorage.getItem(STORAGE_REPO_KEY);
  if (savedRepo && !els.dispRepoPath.value) els.dispRepoPath.value = savedRepo;
  if (memberId) els.dispMember.value = memberId;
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

function openConfirm(title, message, action, options = {}) {
  const {
    okLabel = 'Confirm',
    okVariant = 'danger',
    details = [],
    warning = '',
    warningDanger = false,
  } = options;
  state.confirmAction = action;
  els.confirmTitle.textContent = title;
  els.confirmMessage.textContent = message;
  els.confirmOkBtn.textContent = okLabel;
  els.confirmOkBtn.className = `btn ${okVariant === 'primary' ? 'btn-primary' : 'btn-danger'}`;
  els.confirmOkBtn.disabled = false;
  els.confirmCancelBtn.disabled = false;

  if (Array.isArray(details) && details.length > 0) {
    els.confirmDetails.hidden = false;
    els.confirmDetails.innerHTML = '';
    for (const line of details) {
      const row = document.createElement('div');
      row.textContent = line;
      els.confirmDetails.appendChild(row);
    }
  } else {
    els.confirmDetails.hidden = true;
    els.confirmDetails.innerHTML = '';
  }

  if (warning) {
    els.confirmWarning.hidden = false;
    els.confirmWarning.className = `confirm-warning${warningDanger ? ' is-danger' : ''}`;
    els.confirmWarning.textContent = warning;
  } else {
    els.confirmWarning.hidden = true;
    els.confirmWarning.textContent = '';
  }

  els.confirmModal.hidden = false;
}

async function loadAll(refreshRoster = false) {
  state.loading = true;
  els.errorBar.hidden = true;
  renderJobsTable();
  try {
    const savedRepo = localStorage.getItem(STORAGE_REPO_KEY);
    if (savedRepo && !els.quickRepoInput.value) els.quickRepoInput.value = savedRepo;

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
    renderQuickTargets();
    renderOperatorFloor();
    renderRosterTable();
    renderJobsTable();

    const params = new URLSearchParams(window.location.search);
    const initialJob = params.get('job');
    if (initialJob && !state.selectedJobId) await selectJob(initialJob);
    else if (state.selectedJobId) await selectJob(state.selectedJobId);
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
    if (sseHasDisconnected) {
      sseHasDisconnected = false;
      void loadAll(false);
    }
  };
  es.onerror = () => {
    sseHasDisconnected = true;
    els.sseBadge.textContent = 'Retry';
    els.sseBadge.className = 'badge badge-warning';
  };
  es.addEventListener('roster_updated', (e) => {
    state.roster = JSON.parse(e.data);
    populateSelects();
    renderHud();
    renderQuickTargets();
    renderOperatorFloor();
    renderRosterTable();
  });
  es.addEventListener('job_updated', (e) => {
    const job = JSON.parse(e.data);
    const prev = state.jobs.find((j) => j.id === job.id);
    if (prev && prev.status !== job.status) {
      if (job.status === 'completed' || job.status === 'merged') playSfx('complete');
      else if (job.status === 'failed') playSfx('error');
    }
    const idx = state.jobs.findIndex((j) => j.id === job.id);
    const isNew = idx < 0;
    const prevAttempts = Array.isArray(prev?.attempts) ? prev.attempts.length : 0;
    const nextAttempts = Array.isArray(job.attempts) ? job.attempts.length : 0;
    if (idx >= 0) state.jobs[idx] = job;
    else state.jobs.unshift(job);
    renderHud();
    renderOperatorFloor();
    renderJobsTable();
    if (state.selectedJobId === job.id) renderInspector();

    if (isNew || (!isJobActive(prev || {}) && isJobActive(job))) {
      fireDispatchPacket(job.memberId, 'dispatch');
    } else if (nextAttempts > prevAttempts) {
      fireDispatchPacket(job.memberId, 'failover');
    } else if (prev?.status !== 'completed' && job.status === 'completed' && job.isolation === 'worktree') {
      fireDispatchPacket(job.memberId, 'merge');
    }
  });
  es.addEventListener('job_event', (e) => {
    const evt = JSON.parse(e.data);
    state.latestEventByJob.set(evt.jobId, evt.text);
    patchOperatorSpeechBubble(evt.jobId, evt.text);
    if (state.selectedJobId === evt.jobId) {
      if (evt.id !== undefined && evt.id !== null && state.events.some((x) => x.id === evt.id)) return;
      state.events.push(evt);
      while (state.events.length > 200) state.events.shift();
      appendTimelineEventCard(evt);
    }
  });
}

// Keep cables aligned on resize
window.addEventListener('resize', () => requestAnimationFrame(drawRoomCables));
if (window.ResizeObserver) {
  const ro = new ResizeObserver(() => requestAnimationFrame(drawRoomCables));
  ro.observe(els.tacticalFloor);
}

// Live cooldown countdown & active job elapsed ticker
setInterval(() => {
  const nodes = document.querySelectorAll('[data-cooldown-until]');
  let expired = false;
  nodes.forEach((el) => {
    const cd = formatCooldownRemaining(el.dataset.cooldownUntil);
    if (!cd) expired = true;
    else el.textContent = `CD ${cd}`;
  });
  document.querySelectorAll('[data-cooldown-heat-until]').forEach((bar) => {
    const remainMs = Math.max(0, (Date.parse(bar.dataset.cooldownHeatUntil || '') || 0) - Date.now());
    const memberId = bar.dataset.cooldownHeatMember;
    const baseMs = cooldownInitialMs.get(memberId) || Math.max(remainMs, 1000);
    bar.style.transform = `scaleX(${Math.max(0.04, Math.min(1, remainMs / baseMs))})`;
  });
  document.querySelectorAll('td[data-job-active="1"][data-job-started-at]').forEach((td) => {
    const startedAt = td.dataset.jobStartedAt;
    if (startedAt) td.textContent = formatDuration({ startedAt, finishedAt: null });
  });
  if (expired && state.roster.some((m) => m.cooldownActive)) void loadAll(false);
}, 1000);

// Event bindings
els.toggleFloorBtn.addEventListener('click', () => {
  state.floorOpen = !state.floorOpen;
  localStorage.setItem(STORAGE_FLOOR_KEY, state.floorOpen ? '1' : '0');
  syncLayoutVisibility();
});
els.toggleWaveDockBtn.addEventListener('click', () => {
  state.waveDockOpen = !state.waveDockOpen;
  localStorage.setItem(STORAGE_WAVE_KEY, state.waveDockOpen ? '1' : '0');
  renderWaveDock();
});
els.waveFilterToggleBtn.addEventListener('click', () => {
  if (!state.selectedWaveId) return;
  state.waveFilterId = state.waveFilterId === state.selectedWaveId ? null : state.selectedWaveId;
  renderWaveDock();
  renderJobsTable();
});
els.hqMergeBeacon.addEventListener('click', () => {
  const readyJob = state.jobs.find(isJobReadyMerge);
  if (readyJob) openJobDiffTab(readyJob.id);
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
els.sfxToggleBtn.addEventListener('click', () => {
  state.sfxEnabled = !state.sfxEnabled;
  localStorage.setItem(STORAGE_SFX_KEY, state.sfxEnabled ? '1' : '0');
  syncSfxButton();
  if (state.sfxEnabled) playSfx('launch');
});
els.bossBatchBtn.addEventListener('click', () => openDispatchModal('batch', ''));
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

els.probeAllBtn.addEventListener('click', () =>
  withButtonBusy(els.probeAllBtn, 'Probing...', async () => {
    try {
      const res = await api('/api/roster/health', { method: 'POST', body: '{}' });
      const ready = res.filter((r) => r.available).length;
      showToast(`Health check: ${ready}/${res.length} binaries available.`);
      await loadAll(false);
    } catch (err) {
      showToast(err.message, true);
    }
  }),
);

els.themeToggleBtn.addEventListener('click', () => {
  applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
});

els.quickCommandBar.addEventListener('submit', async (e) => {
  e.preventDefault();
  const repoPath = els.quickRepoInput.value.trim();
  const prompt = els.quickPromptInput.value.trim();
  if (!repoPath) return showToast('Enter repository path in the Quick Bar.', true);
  if (!prompt) return showToast('Enter mission prompt in the Quick Bar.', true);

  localStorage.setItem(STORAGE_REPO_KEY, repoPath);
  const targets = Array.from(state.quickTargetIds);
  const isolation = els.quickIsoSelect.value;
  const autoRole = els.quickRoleSelect.value || 'bugfix';

  await withButtonBusy(els.quickDeployBtn, 'Deploying...', async () => {
    try {
      const waveMeta =
        targets.length >= 2
          ? {
              waveId: `wave-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
              parentTitle: prompt.slice(0, 64),
            }
          : {};
      const jobs =
        targets.length > 0
          ? await Promise.all(
              targets.map((memberId) =>
                api('/api/jobs', {
                  method: 'POST',
                  body: JSON.stringify({ memberId, repoPath, isolation, prompt, allowFallback: true, ...waveMeta }),
                }),
              ),
            )
          : [
              await api('/api/jobs', {
                method: 'POST',
                body: JSON.stringify({ role: autoRole, repoPath, isolation, prompt, allowFallback: true }),
              }),
            ];
      els.quickPromptInput.value = '';
      if (waveMeta.waveId) state.selectedWaveId = waveMeta.waveId;
      playSfx('launch');
      if (jobs[0]) await selectJob(jobs[0].id);
      showToast(`Deployed ${jobs.length} mission(s) via Quick Bar.`);
    } catch (err) {
      playSfx('error');
      showToast(err.message, true);
    }
  });
});

els.openDispatchBtn.addEventListener('click', () => openDispatchModal('single', ''));
els.modeSingleBtn.addEventListener('click', () => setDispatchMode('single'));
els.modeBatchBtn.addEventListener('click', () => setDispatchMode('batch'));
els.dispIsolation.addEventListener('change', () => {
  if (state.dispatchMode === 'batch') updateBatchOverlapWarning();
});
els.addBatchSliceBtn.addEventListener('click', () => {
  state.batchSlices.push({ memberId: '', title: '', allowedFiles: '', prompt: '', verifyCommand: '' });
  renderBatchSlices();
});
els.closeDispatchBtn.addEventListener('click', () => { els.dispatchModal.hidden = true; });
els.cancelDispatchBtn.addEventListener('click', () => { els.dispatchModal.hidden = true; });

els.emptyActionBtn.addEventListener('click', () => {
  const isFiltered =
    state.statusFilter !== 'all' ||
    state.memberFilter !== 'all' ||
    Boolean(state.waveFilterId) ||
    state.search.trim().length > 0;
  if (isFiltered) {
    state.statusFilter = 'all';
    state.memberFilter = 'all';
    state.waveFilterId = null;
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

document.querySelectorAll('[data-timeline-kind]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.timelineFilter = btn.dataset.timelineKind || 'all';
    document.querySelectorAll('[data-timeline-kind]').forEach((b) => b.classList.toggle('is-active', b === btn));
    renderTimeline(state.events);
  });
});

els.followTailBtn.addEventListener('click', () => {
  state.followTail = !state.followTail;
  els.followTailBtn.classList.toggle('is-active', state.followTail);
  els.followTailBtn.setAttribute('aria-pressed', String(state.followTail));
  if (state.followTail) scrollTimelineToTail();
});

els.tabStream.addEventListener('scroll', () => {
  const distFromBottom = els.tabStream.scrollHeight - els.tabStream.scrollTop - els.tabStream.clientHeight;
  if (distFromBottom > 40 && state.followTail) {
    state.followTail = false;
    els.followTailBtn.classList.remove('is-active');
    els.followTailBtn.setAttribute('aria-pressed', 'false');
  }
});

els.copyDiffBtn.addEventListener('click', async () => {
  if (!state.currentDiffText.trim()) {
    return showToast('No diff loaded to copy.', true);
  }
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

els.dispatchForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.dispatchError.hidden = true;
  await withButtonBusy(els.submitDispatchBtn, 'Launching...', async () => {
    try {
      const repoPath = els.dispRepoPath.value.trim();
      if (!repoPath) throw new Error('Repository path is required.');
      localStorage.setItem(STORAGE_REPO_KEY, repoPath);
      els.quickRepoInput.value = repoPath;

      const common = {
        repoPath,
        isolation: els.dispIsolation.value,
        permissionMode: els.dispPermission.value,
        allowFallback: els.dispAllowFallback.checked,
      };

      if (state.dispatchMode === 'batch') {
        const validSlices = state.batchSlices.filter((s) => s.prompt && s.prompt.trim().length > 0);
        if (validSlices.length === 0) throw new Error('Enter a prompt for at least one slice.');
        const waveId = `wave-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
        const parentTitle =
          (els.batchWaveTitle && els.batchWaveTitle.value.trim()) ||
          validSlices[0]?.title?.trim() ||
          'Squad Batch';
        const launched = await Promise.all(
          validSlices.map((s) => {
            const allowedFiles = String(s.allowedFiles || '')
              .split(',')
              .map((f) => f.trim())
              .filter(Boolean);
            return api('/api/jobs', {
              method: 'POST',
              body: JSON.stringify({
                ...common,
                waveId,
                parentTitle,
                memberId: s.memberId || undefined,
                title: s.title?.trim() || undefined,
                allowedFiles: allowedFiles.length > 0 ? allowedFiles : undefined,
                verifyCommand: s.verifyCommand?.trim() || undefined,
                prompt: s.prompt.trim(),
              }),
            });
          }),
        );
        els.dispatchModal.hidden = true;
        state.batchSlices = [];
        state.selectedWaveId = waveId;
        if (els.batchWaveTitle) els.batchWaveTitle.value = '';
        state.view = 'jobs';
        syncLayoutVisibility();
        playSfx('launch');
        if (launched[0]) await selectJob(launched[0].id);
        showToast(`Launched ${launched.length} parallel squad mission(s).`);
      } else {
        const prompt = els.dispPrompt.value.trim();
        if (!prompt) throw new Error('Mission prompt is required.');
        const allowedFiles = els.dispAllowedFiles.value.split(',').map((s) => s.trim()).filter(Boolean);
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
        playSfx('launch');
        await selectJob(job.id);
        showToast(`Launched ${job.id} on ${job.memberId}.`);
      }
    } catch (err) {
      playSfx('error');
      els.dispatchError.textContent = err.message;
      els.dispatchError.hidden = false;
    }
  });
});

els.memberForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.memberError.hidden = true;
  await withButtonBusy(els.submitMemberBtn, 'Saving...', async () => {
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
  openConfirm(
    'Merge Worktree Branch',
    `Merge mission ${id} branch into its base branch and clean up the worktree?`,
    async () => {
      await api(`/api/jobs/${encodeURIComponent(id)}/finalize`, {
        method: 'POST',
        body: JSON.stringify({ action: 'merge' }),
      });
      playSfx('complete');
      showToast(`Merged ${id}.`);
    },
    {
      okLabel: warning ? 'Merge Anyway' : 'Merge Branch',
      okVariant: warning ? 'danger' : 'primary',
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
  openConfirm(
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
      okLabel: 'Discard Worktree',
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

els.confirmCancelBtn.addEventListener('click', () => {
  if (confirmBusy) return;
  els.confirmModal.hidden = true;
  state.confirmAction = null;
});

els.confirmOkBtn.addEventListener('click', async () => {
  if (confirmBusy) return;
  const action = state.confirmAction;
  if (!action) {
    els.confirmModal.hidden = true;
    return;
  }
  confirmBusy = true;
  const origLabel = els.confirmOkBtn.textContent;
  els.confirmOkBtn.disabled = true;
  els.confirmCancelBtn.disabled = true;
  els.confirmOkBtn.textContent = 'Working...';
  try {
    await action();
    els.confirmModal.hidden = true;
    state.confirmAction = null;
  } catch (err) {
    showToast(err.message, true);
  } finally {
    els.confirmOkBtn.textContent = origLabel;
    els.confirmOkBtn.disabled = false;
    els.confirmCancelBtn.disabled = false;
    confirmBusy = false;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!els.confirmModal.hidden) {
      if (!confirmBusy) {
        els.confirmModal.hidden = true;
        state.confirmAction = null;
      }
      return;
    }
    if (!els.memberModal.hidden) {
      els.memberModal.hidden = true;
      return;
    }
    if (!els.dispatchModal.hidden) {
      els.dispatchModal.hidden = true;
      return;
    }
    return;
  }

  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    const active = document.activeElement;
    if (!active) return;
    if (active === els.resumeInput && !els.resumeBtn.disabled) {
      e.preventDefault();
      els.resumeForm.requestSubmit();
    } else if (active === els.dispPrompt || (els.batchSliceList && els.batchSliceList.contains(active))) {
      e.preventDefault();
      els.dispatchForm.requestSubmit();
    }
  }
});

syncLayoutVisibility();
void loadAll(false);
connectSse();
