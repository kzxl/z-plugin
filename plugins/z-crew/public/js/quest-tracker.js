import { api, createStageBars, showToast } from './api.js';
import { playSfx } from './sfx.js';
import {
  computeWaves,
  els,
  getPipelineStages,
  getTeamStageLabel,
  isJobActive,
  isJobReadyMerge,
  state,
  statusBadgeClass,
} from './state.js';

let handlers = {
  onSelectJob: async () => {},
  onOpenConfirm: () => {},
  onSwitchToQuests: () => {},
};

export function configureTrackerHandlers(next) {
  handlers = { ...handlers, ...next };
}

function createQuestItem(job) {
  const item = document.createElement('article');
  item.className = `tracker-quest${job.id === state.selectedJobId ? ' is-selected' : ''}`;
  item.dataset.driver = job.driver;
  item.draggable = !job.team;
  item.addEventListener('dragstart', (e) => {
    e.dataTransfer?.setData('text/zcrew-job', job.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
  });
  item.addEventListener('click', () => void handlers.onSelectJob(job.id));

  const top = document.createElement('div');
  top.className = 'tracker-quest-top';
  const title = document.createElement('span');
  title.className = 'tracker-quest-title';
  title.textContent = job.title;
  title.title = job.title;
  const badge = document.createElement('span');
  badge.className = `badge ${statusBadgeClass(job.status)}`;
  badge.textContent = isJobReadyMerge(job) ? 'merge' : (job.status === 'completed' ? getTeamStageLabel(job.team) || job.status : job.status);
  if (job.status === 'queued' && job.blockedReason) {
    badge.title = job.blockedReason;
    item.title = `Queued: ${job.blockedReason}`;
  }
  top.append(title, badge);

  const meta = document.createElement('div');
  meta.className = 'tracker-quest-meta';
  const progress = job.team?.kind === 'root' && job.team.round > 1
    ? ` · Round ${job.team.round}`
    : Array.isArray(job.attempts) && job.attempts.length > 1 ? ` · ${job.attempts.length} hops` : '';
  const op = document.createElement('span');
  op.textContent = `${job.memberId}${progress}`;
  const files = document.createElement('span');
  files.textContent = `${job.changedFilesCount ?? 0}f`;
  meta.append(op, files);

  item.append(top, meta, createStageBars(getPipelineStages(job), job.status === 'verifying'));
  return item;
}

export function renderQuestTracker() {
  const open = state.view === 'base' && state.trackerOpen;
  els.questTracker.hidden = !open;
  els.commandFloor.classList.toggle('has-tracker', open);
  els.toggleTrackerBtn.classList.toggle('is-active', state.trackerOpen);
  els.toggleTrackerBtn.setAttribute('aria-pressed', String(state.trackerOpen));
  if (!open) return;

  els.trackerBody.innerHTML = '';
  const waves = computeWaves();
  const waveJobIds = new Set();
  for (const w of waves.slice(0, 4)) w.jobs.forEach((j) => waveJobIds.add(j.id));

  if (waves.length > 0) {
    const label = document.createElement('div');
    label.className = 'tracker-section-label';
    label.textContent = 'Active Waves';
    els.trackerBody.appendChild(label);

    for (const wave of waves.slice(0, 4)) {
      const box = document.createElement('div');
      box.className = 'tracker-wave';
      const head = document.createElement('div');
      head.className = 'tracker-wave-head';
      const title = document.createElement('span');
      title.className = 'tracker-wave-title';
      title.textContent = wave.title;
      title.title = wave.title;
      const stats = document.createElement('span');
      stats.className = 'tracker-wave-stats';
      const mission = wave.jobs.find((job) => job.team?.kind === 'root');
      stats.textContent = mission?.status === 'merged' ? 'Merged' : getTeamStageLabel(mission?.team) || `${wave.doneCount}/${wave.jobs.length}`;
      head.append(title, stats);
      box.appendChild(head);

      for (const job of wave.jobs) {
        box.appendChild(createQuestItem(job));
      }

      const verifiedReady = wave.jobs.filter(
        (j) => isJobReadyMerge(j) && (!j.verifyCommand || j.verifyExitCode === 0),
      );
      const activeJobs = wave.jobs.filter(isJobActive);
      if (verifiedReady.length > 0 || activeJobs.length > 0) {
        const actions = document.createElement('div');
        actions.className = 'tracker-wave-actions';
        if (verifiedReady.length > 0) {
          const mergeAllBtn = document.createElement('button');
          mergeAllBtn.type = 'button';
          mergeAllBtn.className = 'btn btn-primary btn-sm flex-1';
          mergeAllBtn.textContent = `Merge Verified (${verifiedReady.length})`;
          mergeAllBtn.addEventListener('click', () => {
            handlers.onOpenConfirm(
              `Merge Wave (${verifiedReady.length})`,
              `Sequentially merge ${verifiedReady.length} verified worktree branch(es) from "${wave.title}"?`,
              async () => {
                let merged = 0;
                const failed = [];
                for (const j of verifiedReady) {
                  try {
                    await api(`/api/jobs/${encodeURIComponent(j.id)}/finalize`, {
                      method: 'POST',
                      body: JSON.stringify({ action: 'merge' }),
                    });
                    merged++;
                  } catch (err) {
                    failed.push(`${j.id}: ${err.message}`);
                  }
                }
                if (merged > 0) playSfx('merge');
                if (failed.length > 0) {
                  showToast(`Merged ${merged}/${verifiedReady.length}. Failed: ${failed.join('; ')}`, true);
                } else {
                  showToast(`Merged all ${merged} verified wave branches.`);
                }
              },
              {
                okLabel: 'Merge All',
                okVariant: 'primary',
                details: verifiedReady.map((j) => `${j.memberId}: ${j.branchName || j.id}`),
              },
            );
          });
          actions.appendChild(mergeAllBtn);
        }
        if (activeJobs.length > 0) {
          const abortBtn = document.createElement('button');
          abortBtn.type = 'button';
          abortBtn.className = 'btn btn-danger btn-sm';
          abortBtn.textContent = 'Abort';
          abortBtn.addEventListener('click', () => {
            handlers.onOpenConfirm(
              `Abort Wave (${activeJobs.length})`,
              `Stop ${activeJobs.length} running job(s) in "${wave.title}"?`,
              async () => {
                await Promise.allSettled(
                  activeJobs.map((j) => api(`/api/jobs/${encodeURIComponent(j.id)}/cancel`, { method: 'POST', body: '{}' })),
                );
                showToast(`Abort requested for ${activeJobs.length} wave job(s).`);
              },
              { okLabel: 'Abort Wave', okVariant: 'danger' },
            );
          });
          actions.appendChild(abortBtn);
        }
        box.appendChild(actions);
      }

      els.trackerBody.appendChild(box);
    }
  }

  const standalone = state.jobs
    .filter((j) => !waveJobIds.has(j.id))
    .slice(0, 12);

  if (standalone.length > 0) {
    const label = document.createElement('div');
    label.className = 'tracker-section-label';
    label.textContent = 'Quests';
    els.trackerBody.appendChild(label);
    for (const job of standalone) {
      els.trackerBody.appendChild(createQuestItem(job));
    }
  }

  if (waves.length === 0 && standalone.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'tracker-empty';
    empty.textContent = 'No quests yet. Issue an order from the Command Dock below.';
    els.trackerBody.appendChild(empty);
  }
}
