import { api, isImeComposing, showToast, withButtonBusy } from './api.js';
import {
  bindCommandDockEvents,
  configureCommandDock,
  renderQuickTargets,
  selectStationTarget,
  syncRepoPickerLabel,
} from './command-dock.js';
import {
  bindFloorEvents,
  configureFloorHandlers,
  fireDispatchPacket,
  renderHqCore,
  renderOperatorFloor,
  scheduleCableRedraw,
} from './floor.js';
import {
  bindInspectorEvents,
  closeInspector,
  configureInspectorHandlers,
  openJobDiffTab,
  selectJob,
} from './inspector.js';
import {
  bindModalEvents,
  configureModalHandlers,
  isConfirmBusy,
  openConfirm,
  openDispatchModal,
  openMemberModal,
  populateSelects,
} from './modals.js';
import { configureTrackerHandlers, renderQuestTracker } from './quest-tracker.js';
import { playSfx, syncSfxButton } from './sfx.js';
import { configureSse, connectSse, seedMemberLevels, startTicker } from './sse.js';
import {
  els,
  isJobActive,
  isJobReadyMerge,
  isMergeQueueItemActive,
  state,
  STORAGE_REPO_KEY,
  STORAGE_SFX_KEY,
  STORAGE_THEME_KEY,
  STORAGE_TRACKER_KEY,
} from './state.js';
import { configureViewsHandlers, renderJobsTable, renderRosterTable } from './views.js';

function applyTheme(theme) {
  const safe = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', safe);
  localStorage.setItem(STORAGE_THEME_KEY, safe);
}

function renderHud() {
  const readyCount = state.roster.filter((m) => m.enabled && m.available && !m.cooldownActive).length;
  const activeCount = state.jobs.filter(isJobActive).length;
  const mergeCount = state.jobs.filter(isJobReadyMerge).length;

  els.hudReady.textContent = `${readyCount}/${state.roster.length}`;
  els.hudActive.textContent = String(activeCount);
  els.hudMerge.textContent = String(mergeCount);
  els.questsCountBadge.textContent = String(state.jobs.length);

  if (state.memberFilter !== 'all') {
    els.clearMemberFilterBtn.hidden = false;
    els.clearMemberFilterLabel.textContent = `Operator: ${state.memberFilter}`;
  } else {
    els.clearMemberFilterBtn.hidden = true;
  }

  renderHqCore(activeCount, mergeCount);
  renderQuestTracker();
}

function mergeItemBadgeClass(status) {
  if (status === 'merged') return 'badge-success';
  if (['queued', 'rebasing', 'verifying', 'merging'].includes(status)) return 'badge-info';
  if (status === 'conflict' || status === 'failed') return 'badge-danger';
  return 'badge-warning';
}

function renderMergeQueueBar() {
  if (!els.mergeQueueBar) return;
  const activeQueuedIds = new Set(state.mergeQueue.filter(isMergeQueueItemActive).map((it) => it.jobId));
  const readyUnqueued = state.jobs.filter((j) => isJobReadyMerge(j) && !activeQueuedIds.has(j.id));
  const recentItems = state.mergeQueue.slice(0, 6);
  const shouldShow = recentItems.length > 0 || readyUnqueued.length >= 2;
  els.mergeQueueBar.hidden = !shouldShow;
  if (!shouldShow) {
    els.mergeQueueBar.innerHTML = '';
    return;
  }

  els.mergeQueueBar.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'refinery-head';
  const activeCount = state.mergeQueue.filter(isMergeQueueItemActive).length;
  const label = document.createElement('span');
  label.className = 'strip-label';
  label.textContent = `Refinery Queue (${activeCount} active · ${readyUnqueued.length} ready)`;
  head.appendChild(label);

  if (readyUnqueued.length > 0) {
    const queueBtn = document.createElement('button');
    queueBtn.type = 'button';
    queueBtn.className = 'btn btn-default btn-sm';
    queueBtn.textContent = `Queue Ready (${readyUnqueued.length})`;
    queueBtn.addEventListener('click', () =>
      withButtonBusy(queueBtn, 'Queuing...', async () => {
        let queued = 0;
        for (const job of readyUnqueued) {
          try {
            await api('/api/merge-queue', { method: 'POST', body: JSON.stringify({ jobId: job.id }) });
            queued++;
          } catch (err) {
            showToast(`${job.id}: ${err.message}`, true);
          }
        }
        if (queued > 0) showToast(`Queued ${queued} worktree(s) in Refinery.`);
      }),
    );
    head.appendChild(queueBtn);
  }
  els.mergeQueueBar.appendChild(head);

  if (recentItems.length === 0) return;
  const list = document.createElement('div');
  list.className = 'refinery-list';
  for (const item of recentItems) {
    const job = state.jobs.find((j) => j.id === item.jobId);
    const row = document.createElement('div');
    row.className = 'refinery-item';

    const meta = document.createElement('div');
    meta.className = 'refinery-item-meta';
    const badge = document.createElement('span');
    badge.className = `badge ${mergeItemBadgeClass(item.status)}`;
    badge.textContent = item.status;
    const title = document.createElement('span');
    title.className = 'refinery-item-title';
    title.textContent = job?.title || item.jobId;
    title.title = item.errorMessage || item.jobId;
    const detail = document.createElement('span');
    detail.textContent = `${item.strategy}${item.rebased ? ' · rebased' : ''}${item.conflictFiles?.length ? ` · ${item.conflictFiles.length} conflict` : ''}`;
    meta.append(badge, title, detail);

    const actions = document.createElement('div');
    actions.className = 'row-actions';
    if (item.status === 'queued' || item.status === 'verifying') {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-ghost btn-sm';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', async () => {
        try {
          await api(`/api/merge-queue/${encodeURIComponent(item.id)}/cancel`, { method: 'POST', body: '{}' });
          showToast(`Cancelled ${item.id}.`);
        } catch (err) {
          showToast(err.message, true);
        }
      });
      actions.appendChild(cancelBtn);
    } else if (['failed', 'conflict', 'cancelled'].includes(item.status)) {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn btn-default btn-sm';
      retryBtn.textContent = 'Retry';
      retryBtn.addEventListener('click', async () => {
        try {
          await api(`/api/merge-queue/${encodeURIComponent(item.id)}/retry`, { method: 'POST', body: '{}' });
          showToast(`Re-queued ${item.id}.`);
        } catch (err) {
          showToast(err.message, true);
        }
      });
      actions.appendChild(retryBtn);
    }
    row.append(meta, actions);
    list.appendChild(row);
  }
  els.mergeQueueBar.appendChild(list);
}

function renderAll() {
  renderHud();
  renderQuickTargets();
  renderOperatorFloor();
  renderMergeQueueBar();
  renderJobsTable();
  renderRosterTable();
}

function setView(view) {
  state.view = ['base', 'quests', 'roster'].includes(view) ? view : 'base';
  els.viewBase.hidden = state.view !== 'base';
  els.viewQuests.hidden = state.view !== 'quests';
  els.viewRoster.hidden = state.view !== 'roster';

  document.querySelectorAll('[data-view]').forEach((btn) => {
    const active = btn.dataset.view === state.view;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  renderQuestTracker();
  if (state.view === 'base') scheduleCableRedraw();
}

async function loadAll(refreshRoster = false) {
  state.loading = true;
  els.errorBar.hidden = true;
  renderJobsTable();
  try {
    const savedRepo = localStorage.getItem(STORAGE_REPO_KEY);
    if (savedRepo && !els.quickRepoInput.value) els.quickRepoInput.value = savedRepo;
    syncRepoPickerLabel();

    const [drivers, roster, jobs, mergeQueue] = await Promise.all([
      api('/api/drivers'),
      api(`/api/roster${refreshRoster ? '?refresh=1' : ''}`),
      api('/api/jobs?limit=200'),
      api('/api/merge-queue?limit=100'),
    ]);
    state.drivers = drivers;
    state.roster = roster;
    state.jobs = jobs;
    state.mergeQueue = Array.isArray(mergeQueue) ? mergeQueue : [];
    state.loading = false;
    seedMemberLevels();
    populateSelects();
    renderAll();

    const initialJob = new URLSearchParams(window.location.search).get('job');
    if (initialJob && !state.selectedJobId) await selectJob(initialJob);
    else if (state.selectedJobId) await selectJob(state.selectedJobId);
  } catch (err) {
    state.loading = false;
    els.errorBarText.textContent = `Unable to load Z-Crew HQ: ${err.message}`;
    els.errorBar.hidden = false;
    renderJobsTable();
  }
}

// Configure cross-module handlers
configureFloorHandlers({
  onSelectJob: selectJob,
  onOpenDiff: openJobDiffTab,
  onOpenDispatch: openDispatchModal,
  onTargetStation: selectStationTarget,
  onOpenMember: openMemberModal,
  onOpenConfirm: openConfirm,
  onFilterChanged: renderAll,
});
configureTrackerHandlers({
  onSelectJob: selectJob,
  onOpenConfirm: openConfirm,
  onSwitchToQuests: () => setView('quests'),
});
configureViewsHandlers({
  onSelectJob: selectJob,
  onOpenMember: openMemberModal,
  onOpenConfirm: openConfirm,
});
configureInspectorHandlers({
  onOpenConfirm: openConfirm,
  onJobSelectionChanged: () => {
    renderOperatorFloor();
    renderQuestTracker();
    renderJobsTable();
  },
});
configureCommandDock((jobs) => {
  const newJobs = jobs.filter((job) => !state.jobs.some((known) => known.id === job.id));
  if (!newJobs.length) return;
  state.jobs.unshift(...newJobs);
  renderAll();
  newJobs.forEach((job) => fireDispatchPacket(job.memberId));
});
configureModalHandlers(async (jobId) => {
  await selectJob(jobId);
});
configureSse({
  onReload: loadAll,
  onRosterUpdated: () => {
    populateSelects();
    renderHud();
    renderQuickTargets();
    renderOperatorFloor();
    renderRosterTable();
  },
  onJobUpdated: () => {
    renderHud();
    renderOperatorFloor();
    renderMergeQueueBar();
    renderJobsTable();
  },
  onMergeQueueUpdated: () => {
    renderMergeQueueBar();
  },
});

// Top HUD & Navigation bindings
applyTheme(localStorage.getItem(STORAGE_THEME_KEY) || 'dark');
syncSfxButton();

document.querySelectorAll('[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => setView(btn.dataset.view));
});

els.toggleTrackerBtn.addEventListener('click', () => {
  state.trackerOpen = !state.trackerOpen;
  localStorage.setItem(STORAGE_TRACKER_KEY, state.trackerOpen ? '1' : '0');
  renderQuestTracker();
  scheduleCableRedraw();
});
els.closeTrackerBtn.addEventListener('click', () => {
  state.trackerOpen = false;
  localStorage.setItem(STORAGE_TRACKER_KEY, '0');
  renderQuestTracker();
  scheduleCableRedraw();
});
els.trackerOpenQuestsBtn.addEventListener('click', () => setView('quests'));

els.clearMemberFilterBtn.addEventListener('click', () => {
  state.memberFilter = 'all';
  renderAll();
});
els.clearQuestsMemberBtn.addEventListener('click', () => {
  state.memberFilter = 'all';
  renderAll();
});
els.clearWaveFilterBtn.addEventListener('click', () => {
  state.waveFilterId = null;
  renderJobsTable();
});

els.hqMergeBeacon.addEventListener('click', () => {
  const readyJob = state.jobs.find(isJobReadyMerge);
  if (readyJob) openJobDiffTab(readyJob.id);
});
els.bossBatchBtn.addEventListener('click', () => openDispatchModal('batch', ''));
els.bossTeamBtn.addEventListener('click', () => openDispatchModal('team', ''));
els.addMemberBtn.addEventListener('click', () => openMemberModal(null));
els.openDispatchBtn.addEventListener('click', () => openDispatchModal('single', ''));
els.rosterRefreshBtn.addEventListener('click', () => loadAll(true));
els.gcBtn?.addEventListener('click', () =>
  withButtonBusy(els.gcBtn, 'Scanning...', async () => {
    try {
      const preview = await api('/api/gc', { method: 'POST', body: JSON.stringify({ dryRun: true, maxAgeDays: 7 }) });
      const total = preview.removedWorktrees.length + preview.removedLogs.length + preview.removedPrompts.length;
      if (total === 0) {
        showToast(`No stale finalized artifacts to prune (${preview.skippedActive} active/retained protected).`);
        return;
      }
      openConfirm(
        'Prune Stale Artifacts',
        `Remove ${total} finalized artifact(s) older than ${preview.maxAgeDays} days?`,
        async () => {
          const done = await api('/api/gc', { method: 'POST', body: JSON.stringify({ dryRun: false, maxAgeDays: 7 }) });
          const removed = done.removedWorktrees.length + done.removedLogs.length + done.removedPrompts.length;
          showToast(`Pruned ${removed} artifact(s) (${Math.round((done.bytesReclaimed || 0) / 1024)} KB reclaimed).`);
        },
        {
          okLabel: 'Prune',
          okVariant: 'danger',
          details: [
            `Worktrees: ${preview.removedWorktrees.length}`,
            `Logs: ${preview.removedLogs.length}`,
            `Prompts: ${preview.removedPrompts.length}`,
            `Protected: ${preview.skippedActive}`,
            `Reclaimable: ${Math.round((preview.bytesReclaimed || 0) / 1024)} KB`,
          ],
        },
      );
    } catch (err) {
      showToast(err.message, true);
    }
  }),
);
els.rosterAddBtn.addEventListener('click', () => openMemberModal(null));
els.rosterEmptyAddBtn.addEventListener('click', () => openMemberModal(null));
els.retryLoadBtn.addEventListener('click', () => loadAll(true));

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

els.sfxToggleBtn.addEventListener('click', () => {
  state.sfxEnabled = !state.sfxEnabled;
  localStorage.setItem(STORAGE_SFX_KEY, state.sfxEnabled ? '1' : '0');
  syncSfxButton();
  if (state.sfxEnabled) playSfx('launch');
});

els.themeToggleBtn.addEventListener('click', () => {
  applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
});

document.querySelectorAll('[data-status]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.statusFilter = btn.dataset.status;
    document.querySelectorAll('[data-status]').forEach((b) => b.classList.toggle('is-active', b === btn));
    renderJobsTable();
  });
});

els.searchInput.addEventListener('input', () => {
  state.search = els.searchInput.value;
  renderJobsTable();
});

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
    renderAll();
  } else {
    openDispatchModal('single', '');
  }
});

// Keyboard shortcuts (Vietnamese IME safe)
document.addEventListener('keydown', (e) => {
  if (isImeComposing(e)) return;

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (state.view !== 'base') setView('base');
    els.quickPromptInput.focus();
    return;
  }

  if (e.key === 'Escape') {
    if (!els.confirmModal.hidden) {
      if (!isConfirmBusy()) {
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
    if (!els.repoPopover.hidden) {
      els.repoPopover.hidden = true;
      els.repoPickerBtn.setAttribute('aria-expanded', 'false');
      return;
    }
    if (!els.inspectorDrawer.hidden) {
      closeInspector();
      return;
    }
  }

  const tag = document.activeElement?.tagName;
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (e.key === '1') setView('base');
    else if (e.key === '2') setView('quests');
    else if (e.key === '3') setView('roster');
  }

  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    const active = document.activeElement;
    if (active === els.dispPrompt || els.batchSliceList.contains(active)) {
      e.preventDefault();
      els.dispatchForm.requestSubmit();
    }
  }
});

bindFloorEvents();
bindCommandDockEvents();
bindInspectorEvents();
bindModalEvents();
setView('base');
void loadAll(false);
connectSse();
startTicker();
