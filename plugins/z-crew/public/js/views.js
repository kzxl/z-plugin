import { api, formatDuration, showToast } from './api.js';
import {
  computeWaves,
  els,
  getPipelineStages,
  getRpgProfile,
  isJobActive,
  isJobReadyMerge,
  state,
  statusBadgeClass,
} from './state.js';

let handlers = {
  onSelectJob: async () => {},
  onOpenMember: () => {},
  onOpenConfirm: () => {},
};

export function configureViewsHandlers(next) {
  handlers = { ...handlers, ...next };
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

export function renderJobsTable() {
  if (state.waveFilterId) {
    els.clearWaveFilterBtn.hidden = false;
    els.clearWaveFilterLabel.textContent = `Wave: ${state.waveFilterId.slice(0, 12)}`;
  } else {
    els.clearWaveFilterBtn.hidden = true;
  }

  if (state.memberFilter !== 'all') {
    els.clearQuestsMemberBtn.hidden = false;
    els.clearQuestsMemberLabel.textContent = `Operator: ${state.memberFilter}`;
  } else {
    els.clearQuestsMemberBtn.hidden = true;
  }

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
    tr.className = `data-row${job.id === state.selectedJobId ? ' is-selected' : ''}`;
    tr.draggable = !job.team;
    tr.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('text/zcrew-job', job.id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
    });
    tr.addEventListener('click', () => void handlers.onSelectJob(job.id));

    const tdId = document.createElement('td');
    tdId.className = 'col-mono';
    tdId.textContent = job.id.replace('job-', '').slice(0, 7);

    const tdTitle = document.createElement('td');
    tdTitle.title = job.title;
    const titleSpan = document.createElement('span');
    titleSpan.textContent = job.title;
    tdTitle.appendChild(titleSpan);
    if (Array.isArray(job.attempts) && job.attempts.length > 1) {
      const tag = document.createElement('span');
      tag.className = 'failover-tag';
      tag.textContent = `${job.attempts.length} hops`;
      tdTitle.appendChild(tag);
    }

    const tdWave = document.createElement('td');
    tdWave.className = 'col-mono';
    tdWave.textContent = job.parentTitle || (job.waveId ? job.waveId.slice(0, 10) : '--');
    tdWave.title = job.parentTitle || job.waveId || '';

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

    tr.append(tdId, tdTitle, tdWave, tdMember, tdPipe, tdStatus, tdFiles, tdDur);
    els.jobsTbody.appendChild(tr);
  }
}

export function renderRosterTable() {
  if (state.roster.length === 0) {
    els.rosterTableWrap.hidden = true;
    els.rosterEmptyState.hidden = false;
    return;
  }

  els.rosterEmptyState.hidden = true;
  els.rosterTableWrap.hidden = false;
  els.rosterTbody.innerHTML = '';

  for (const m of state.roster) {
    const rpg = getRpgProfile(m);
    const tr = document.createElement('tr');
    tr.className = 'data-row';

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
    tdRpg.className = 'col-mono';
    tdRpg.textContent = `Lv.${rpg.level} ${rpg.classTitle} · ${rpg.wins}W`;
    tdRpg.title = `XP: ${rpg.xp} (${rpg.xpProgress}/100) · Total jobs: ${rpg.totalJobs}`;

    const tdVerify = document.createElement('td');
    tdVerify.className = 'col-num';
    tdVerify.textContent = rpg.verifyRate !== null ? `${rpg.verifyRate}%` : '--';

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
    editBtn.addEventListener('click', () => handlers.onOpenMember(m));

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
      handlers.onOpenConfirm(`Dismiss ${m.id}`, `Remove '${m.id}' from roster and clear any fallbackTo references?`, async () => {
        await api(`/api/roster/${encodeURIComponent(m.id)}`, { method: 'DELETE' });
        showToast(`Dismissed ${m.id}.`);
      });
    });

    actions.append(editBtn, delBtn);
    tdActions.appendChild(actions);
    tr.append(tdId, tdDriver, tdRoles, tdModel, tdRpg, tdVerify, tdLoad, tdFallback, tdState, tdActions);
    els.rosterTbody.appendChild(tr);
  }
}
