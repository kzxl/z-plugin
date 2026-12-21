export const STORAGE_THEME_KEY = 'zcrew.theme';
export const STORAGE_REPO_KEY = 'zcrew.lastRepoPath';
export const STORAGE_RECENT_REPOS_KEY = 'zcrew.recentRepos';
export const STORAGE_TRACKER_KEY = 'zcrew.trackerOpen';
export const STORAGE_SFX_KEY = 'zcrew.sfxEnabled';
export const STORAGE_DRAWER_WIDTH_KEY = 'zcrew.drawerWidth';
export const STORAGE_STREAM_MODE_KEY = 'zcrew.streamMode';

export const state = {
  view: 'base',
  trackerOpen: localStorage.getItem(STORAGE_TRACKER_KEY) !== '0',
  sfxEnabled: localStorage.getItem(STORAGE_SFX_KEY) === '1',
  streamMode: localStorage.getItem(STORAGE_STREAM_MODE_KEY) === 'cards' ? 'cards' : 'compact',
  drawerExpanded: false,
  drawerWidth: Number(localStorage.getItem(STORAGE_DRAWER_WIDTH_KEY)) || 540,
  dispatchMode: 'single',
  drivers: [],
  roster: [],
  jobs: [],
  mergeQueue: [],
  events: [],
  latestEventByJob: new Map(),
  memberLevels: new Map(),
  quickTargetIds: new Set(),
  selectedJobId: null,
  statusFilter: 'all',
  memberFilter: 'all',
  waveFilterId: null,
  search: '',
  activeTab: 'stream',
  timelineFilter: 'all',
  streamSearch: '',
  followTail: true,
  currentDiffText: '',
  currentDiffFiles: [],
  loading: true,
  editingMemberId: null,
  confirmAction: null,
  batchSlices: [],
};

export const els = {
  hudReady: document.getElementById('hudReady'),
  hudActive: document.getElementById('hudActive'),
  hudMerge: document.getElementById('hudMerge'),
  sseBadge: document.getElementById('sseBadge'),
  viewBaseBtn: document.getElementById('viewBaseBtn'),
  viewQuestsBtn: document.getElementById('viewQuestsBtn'),
  viewRosterBtn: document.getElementById('viewRosterBtn'),
  questsCountBadge: document.getElementById('questsCountBadge'),
  probeAllBtn: document.getElementById('probeAllBtn'),
  sfxToggleBtn: document.getElementById('sfxToggleBtn'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  openDispatchBtn: document.getElementById('openDispatchBtn'),
  errorBar: document.getElementById('errorBar'),
  errorBarText: document.getElementById('errorBarText'),
  retryLoadBtn: document.getElementById('retryLoadBtn'),

  viewBase: document.getElementById('viewBase'),
  viewQuests: document.getElementById('viewQuests'),
  viewRoster: document.getElementById('viewRoster'),
  commandFloor: document.getElementById('commandFloor'),
  roomLinksSvg: document.getElementById('roomLinksSvg'),
  roomOverlaySvg: document.getElementById('roomOverlaySvg'),
  roomCablesLayer: document.getElementById('roomCablesLayer'),
  roomFailoverLayer: document.getElementById('roomFailoverLayer'),
  roomLabelsLayer: document.getElementById('roomLabelsLayer'),
  roomPacketsLayer: document.getElementById('roomPacketsLayer'),
  roomFxLayer: document.getElementById('roomFxLayer'),
  toggleTrackerBtn: document.getElementById('toggleTrackerBtn'),
  clearMemberFilterBtn: document.getElementById('clearMemberFilterBtn'),
  clearMemberFilterLabel: document.getElementById('clearMemberFilterLabel'),
  bossHub: document.getElementById('bossHub'),
  bossSub: document.getElementById('bossSub'),
  hqIntakeFeed: document.getElementById('hqIntakeFeed'),
  hqMergeBeacon: document.getElementById('hqMergeBeacon'),
  hqMergeBeaconLabel: document.getElementById('hqMergeBeaconLabel'),
  bossBatchBtn: document.getElementById('bossBatchBtn'),
  bossTeamBtn: document.getElementById('bossTeamBtn'),
  addMemberBtn: document.getElementById('addMemberBtn'),
  operatorGrid: document.getElementById('operatorGrid'),

  questTracker: document.getElementById('questTracker'),
  trackerOpenQuestsBtn: document.getElementById('trackerOpenQuestsBtn'),
  closeTrackerBtn: document.getElementById('closeTrackerBtn'),
  trackerBody: document.getElementById('trackerBody'),

  commandDock: document.getElementById('commandDock'),
  quickTargets: document.getElementById('quickTargets'),
  quickRoleSelect: document.getElementById('quickRoleSelect'),
  repoPickerBtn: document.getElementById('repoPickerBtn'),
  repoPickerLabel: document.getElementById('repoPickerLabel'),
  repoPopover: document.getElementById('repoPopover'),
  quickRepoInput: document.getElementById('quickRepoInput'),
  recentReposList: document.getElementById('recentReposList'),
  quickIsoSelect: document.getElementById('quickIsoSelect'),
  quickPromptInput: document.getElementById('quickPromptInput'),
  quickDeployBtn: document.getElementById('quickDeployBtn'),
  quickMissionStatus: document.getElementById('quickMissionStatus'),

  clearWaveFilterBtn: document.getElementById('clearWaveFilterBtn'),
  clearWaveFilterLabel: document.getElementById('clearWaveFilterLabel'),
  clearQuestsMemberBtn: document.getElementById('clearQuestsMemberBtn'),
  clearQuestsMemberLabel: document.getElementById('clearQuestsMemberLabel'),
  searchInput: document.getElementById('searchInput'),
  mergeQueueBar: document.getElementById('mergeQueueBar'),
  loadingSkeleton: document.getElementById('loadingSkeleton'),
  emptyState: document.getElementById('emptyState'),
  emptyStateText: document.getElementById('emptyStateText'),
  emptyActionBtn: document.getElementById('emptyActionBtn'),
  jobsTableWrap: document.getElementById('jobsTableWrap'),
  jobsTbody: document.getElementById('jobsTbody'),

  gcBtn: document.getElementById('gcBtn'),
  rosterRefreshBtn: document.getElementById('rosterRefreshBtn'),
  rosterAddBtn: document.getElementById('rosterAddBtn'),
  rosterEmptyAddBtn: document.getElementById('rosterEmptyAddBtn'),
  rosterEmptyState: document.getElementById('rosterEmptyState'),
  rosterTableWrap: document.getElementById('rosterTableWrap'),
  rosterTbody: document.getElementById('rosterTbody'),

  inspectorDrawer: document.getElementById('inspectorDrawer'),
  drawerResizeHandle: document.getElementById('drawerResizeHandle'),
  inspTitle: document.getElementById('inspTitle'),
  inspMeta: document.getElementById('inspMeta'),
  mergeJobBtn: document.getElementById('mergeJobBtn'),
  queueMergeBtn: document.getElementById('queueMergeBtn'),
  finalizeDivider: document.getElementById('finalizeDivider'),
  cancelJobBtn: document.getElementById('cancelJobBtn'),
  discardJobBtn: document.getElementById('discardJobBtn'),
  expandDrawerBtn: document.getElementById('expandDrawerBtn'),
  closeDrawerBtn: document.getElementById('closeDrawerBtn'),
  missionStepper: document.getElementById('missionStepper'),
  inspProofStrip: document.getElementById('inspProofStrip'),
  inspDecisionBox: document.getElementById('inspDecisionBox'),
  teamStageNote: document.getElementById('teamStageNote'),
  inspAttemptsBox: document.getElementById('inspAttemptsBox'),
  tabStream: document.getElementById('tabStream'),
  tabDiff: document.getElementById('tabDiff'),
  tabVerify: document.getElementById('tabVerify'),
  tabBrief: document.getElementById('tabBrief'),
  streamSearchInput: document.getElementById('streamSearchInput'),
  streamModeBtn: document.getElementById('streamModeBtn'),
  followTailBtn: document.getElementById('followTailBtn'),
  inspSummaryBox: document.getElementById('inspSummaryBox'),
  eventList: document.getElementById('eventList'),
  diffFilesInfo: document.getElementById('diffFilesInfo'),
  diffScopeBadge: document.getElementById('diffScopeBadge'),
  diffMergeBadge: document.getElementById('diffMergeBadge'),
  diffExpandAllBtn: document.getElementById('diffExpandAllBtn'),
  diffCollapseAllBtn: document.getElementById('diffCollapseAllBtn'),
  copyDiffBtn: document.getElementById('copyDiffBtn'),
  reloadDiffBtn: document.getElementById('reloadDiffBtn'),
  diffFileJump: document.getElementById('diffFileJump'),
  diffOutput: document.getElementById('diffOutput'),
  verifyPanel: document.getElementById('verifyPanel'),
  briefMetaGrid: document.getElementById('briefMetaGrid'),
  briefOutput: document.getElementById('briefOutput'),
  resumeForm: document.getElementById('resumeForm'),
  resumeInput: document.getElementById('resumeInput'),
  resumeBtn: document.getElementById('resumeBtn'),

  dispatchModal: document.getElementById('dispatchModal'),
  dispatchModalTitle: document.getElementById('dispatchModalTitle'),
  modeSingleBtn: document.getElementById('modeSingleBtn'),
  modeBatchBtn: document.getElementById('modeBatchBtn'),
  modeTeamBtn: document.getElementById('modeTeamBtn'),
  closeDispatchBtn: document.getElementById('closeDispatchBtn'),
  cancelDispatchBtn: document.getElementById('cancelDispatchBtn'),
  dispatchForm: document.getElementById('dispatchForm'),
  dispRepoPath: document.getElementById('dispRepoPath'),
  dispIsolation: document.getElementById('dispIsolation'),
  dispPermission: document.getElementById('dispPermission'),
  singleModeFields: document.getElementById('singleModeFields'),
  batchModeFields: document.getElementById('batchModeFields'),
  batchWaveTitle: document.getElementById('batchWaveTitle'),
  batchSliceList: document.getElementById('batchSliceList'),
  batchOverlapWarning: document.getElementById('batchOverlapWarning'),
  addBatchSliceBtn: document.getElementById('addBatchSliceBtn'),
  dispMember: document.getElementById('dispMember'),
  dispRole: document.getElementById('dispRole'),
  dispTitle: document.getElementById('dispTitle'),
  dispVerify: document.getElementById('dispVerify'),
  dispVerifyLabel: document.getElementById('dispVerifyLabel'),
  dispReviewer: document.getElementById('dispReviewer'),
  teamModeField: document.getElementById('teamModeField'),
  dispTeamMode: document.getElementById('dispTeamMode'),
  teamReviewerField: document.getElementById('teamReviewerField'),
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
  confirmStrategyWrap: document.getElementById('confirmStrategyWrap'),
  confirmStrategySelect: document.getElementById('confirmStrategySelect'),
  confirmWarning: document.getElementById('confirmWarning'),
  confirmCancelBtn: document.getElementById('confirmCancelBtn'),
  confirmOkBtn: document.getElementById('confirmOkBtn'),

  toastContainer: document.getElementById('toastContainer'),
};

export const cooldownInitialMs = new Map();

export function statusBadgeClass(status) {
  if (status === 'completed' || status === 'merged') return 'badge-success';
  if (status === 'kept' || status === 'running' || status === 'verifying' || status === 'queued') return 'badge-info';
  if (status === 'cancelled' || status === 'discarded') return 'badge-warning';
  if (status === 'failed') return 'badge-danger';
  return '';
}

export function isJobActive(job) {
  return Boolean(job) && ['queued', 'running', 'verifying'].includes(job.status);
}

export function isJobReadyMerge(job) {
  return Boolean(job) && job.isolation === 'worktree' && job.status === 'completed' &&
    (job.team?.kind !== 'root' || job.team.stage === 'ready');
}

export function isMergeQueueItemActive(item) {
  return Boolean(item) && ['queued', 'rebasing', 'verifying', 'merging'].includes(item.status);
}

export function getActiveMergeItemForJob(jobId) {
  return state.mergeQueue.find((it) => it.jobId === jobId && isMergeQueueItemActive(it)) || null;
}

export function getLatestMergeItemForJob(jobId) {
  const active = getActiveMergeItemForJob(jobId);
  if (active) return active;
  return state.mergeQueue.find((it) => it.jobId === jobId) || null;
}

export function getTeamStageLabel(team) {
  return {
    preflight: 'Preflight',
    editing: 'Editing',
    verifying: 'Verify',
    reviewing: 'Review',
    editor_response: 'Response',
    testing: 'Testing',
    awaiting_decision: 'Decision',
    ready: 'Ready',
    merging: 'Merging',
    blocked: 'Blocked',
  }[team?.stage] || '';
}

export function getVerifyStage(job) {
  if (!job?.verifyCommand) return 'skipped';
  if (job.verifyExitCode === 0) return 'done';
  if (job.verifyExitCode === null || job.verifyExitCode === undefined) return 'pending';
  return 'fail';
}

export function getPipelineStages(job) {
  if (job.team?.kind === 'root') {
    if (job.status === 'merged' || job.status === 'kept') return ['done', 'done', 'done', 'done'];
    const team = job.team;
    const order = team.verifyOrder === 'before_review'
      ? ['editing', 'verifying', 'reviewing', 'ready']
      : ['editing', 'reviewing', 'testing', 'ready'];
    const stage = team.stage === 'blocked' ? team.blockedAt : team.stage;
    if (stage === 'preflight') return ['active', 'pending', 'pending', 'pending'];
    if (stage === 'awaiting_decision') return ['active', 'pending', 'pending', 'pending'];
    const mapped = stage === 'editor_response' ? 'reviewing' : stage === 'merging' ? 'ready' : stage;
    const current = order.indexOf(mapped);
    return order.map((_, i) => i < current ? 'done' : i > current ? 'pending' : team.stage === 'blocked' ? 'fail' : 'active');
  }
  if (job.status === 'queued') return ['active', 'pending', 'pending', 'pending'];
  if (job.status === 'running') return ['done', 'active', 'pending', 'pending'];
  if (job.status === 'verifying') return ['done', 'done', 'active', 'pending'];
  if (job.status === 'completed') {
    const hasMerge = job.isolation === 'worktree';
    return ['done', 'done', getVerifyStage(job), hasMerge ? 'active' : 'done'];
  }
  if (job.status === 'merged' || job.status === 'kept') return ['done', 'done', getVerifyStage(job), 'done'];
  if (job.status === 'failed') {
    return job.errorKind === 'verification_failed'
      ? ['done', 'done', 'fail', 'pending']
      : ['done', 'fail', 'pending', 'pending'];
  }
  if (job.status === 'discarded' || job.status === 'cancelled') return ['done', 'fail', 'pending', 'pending'];
  return ['pending', 'pending', 'pending', 'pending'];
}

export function getJobAllowedFiles(job) {
  if (Array.isArray(job?.allowedFiles)) return job.allowedFiles.filter(Boolean);
  if (!job?.allowedFilesJson) return [];
  try {
    const parsed = JSON.parse(job.allowedFilesJson);
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function getOperatorState(member) {
  const memberJobs = state.jobs.filter((j) => j.memberId === member.id);
  const verifyingJob = memberJobs.find((j) => j.status === 'verifying');
  const activeJob = verifyingJob || memberJobs.find((j) => j.status === 'running' || j.status === 'queued');
  const mergeJob = memberJobs.find(isJobReadyMerge);

  if (!member.available) return { key: 'missing', label: 'missing', badgeClass: 'badge-warning', job: null };
  if (member.cooldownActive) return { key: 'cooldown', label: 'cooldown', badgeClass: 'badge-danger', job: null };
  if (!member.enabled) return { key: 'disabled', label: 'off', badgeClass: '', job: null };
  if (verifyingJob) return { key: 'verifying', label: 'verify', badgeClass: 'badge-warning', job: verifyingJob };
  if (activeJob) return { key: 'working', label: activeJob.status === 'queued' ? 'queued' : 'working', badgeClass: 'badge-info', job: activeJob };
  if (mergeJob) return { key: 'ready_merge', label: 'merge', badgeClass: 'badge-success', job: mergeJob };
  return { key: 'ready', label: 'ready', badgeClass: 'badge-success', job: memberJobs[0] || null };
}

const DRIVER_CLASS_BASE = {
  'claude-cli': 'Architect',
  'codex-cli': 'Striker',
  'opencode-cli': 'Builder',
  'grok-cli': 'Recon',
  'gemini-cli': 'Scholar',
  'generic-cli': 'Specialist',
  mock: 'Cadet',
};

function getRankTier(level) {
  if (level >= 10) return 'Apex';
  if (level >= 6) return 'Veteran';
  if (level >= 3) return 'Tactical';
  return 'Field';
}

export function getRpgProfile(member) {
  const raw = member.stats;
  let stats;
  if (raw && typeof raw.level === 'number') {
    stats = raw;
  } else {
    const mJobs = state.jobs.filter((j) => j.memberId === member.id);
    const wins = mJobs.filter((j) => j.status === 'completed' || j.status === 'merged').length;
    const verifyPass = mJobs.filter((j) => j.verifyExitCode === 0).length;
    const verifyTotal = mJobs.filter((j) => j.verifyExitCode !== null && j.verifyExitCode !== undefined).length;
    const totalJobs = mJobs.length;
    const xp = wins * 25 + verifyPass * 10 + totalJobs * 5;
    stats = {
      totalJobs,
      wins,
      verifyPass,
      verifyTotal,
      verifyRate: verifyTotal > 0 ? Math.round((verifyPass / verifyTotal) * 100) : null,
      avgSec: null,
      xp,
      level: 1 + Math.floor(xp / 100),
      xpProgress: xp % 100,
    };
  }
  const baseClass =
    member.roles?.includes('review') && member.defaultPermission === 'read_only'
      ? 'Sentinel'
      : DRIVER_CLASS_BASE[member.driver] || 'Operator';
  return {
    ...stats,
    classTitle: `${getRankTier(stats.level)} ${baseClass}`,
  };
}

export function computeWaves() {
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

  const buildWave = (id, title, explicit, jobs) => {
    const sorted = jobs.slice().sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    return {
      id,
      title,
      explicit,
      jobs: sorted,
      latestAt: Math.max(...sorted.map((j) => Date.parse(j.updatedAt || j.createdAt) || 0)),
      hasActive: sorted.some(isJobActive),
      mergeCount: sorted.filter(isJobReadyMerge).length,
      doneCount: sorted.filter((j) => j.status === 'completed' || j.status === 'merged').length,
      activeCount: sorted.filter(isJobActive).length,
    };
  };

  const waves = [];
  for (const [id, jobs] of explicitMap.entries()) {
    const parentTitle = jobs.find((j) => j.parentTitle)?.parentTitle || 'Squad Operation';
    waves.push(buildWave(id, parentTitle, true, jobs));
  }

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
          const parts = String(repo).replace(/\\/g, '/').split('/').filter(Boolean);
          waves.push(buildWave(`auto-${cluster[0].id}`, `${parts.at(-1) || 'repo'} Parallel Batch`, false, cluster));
        }
        cluster = [j];
      }
    }
    if (cluster.length >= 2) {
      const parts = String(repo).replace(/\\/g, '/').split('/').filter(Boolean);
      waves.push(buildWave(`auto-${cluster[0].id}`, `${parts.at(-1) || 'repo'} Parallel Batch`, false, cluster));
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
