import {
  api,
  getRecentRepos,
  isImeComposing,
  rememberRepo,
  repoBasename,
  showToast,
  withButtonBusy,
} from './api.js';
import { playSfx } from './sfx.js';
import { els, state } from './state.js';

let onDeployed = async () => {};
let waveRetry = null;
export function configureCommandDock(cb) {
  onDeployed = cb;
}

export function selectStationTarget(memberId, addToSquad) {
  if (els.quickDeployBtn.disabled) return;
  const deselect = state.quickTargetIds.has(memberId) && (addToSquad || state.quickTargetIds.size === 1);
  if (!addToSquad) state.quickTargetIds.clear();
  if (deselect) state.quickTargetIds.delete(memberId);
  else state.quickTargetIds.add(memberId);
  renderQuickTargets();
  els.quickPromptInput.focus({ preventScroll: true });
}

export function syncRepoPickerLabel() {
  const val = els.quickRepoInput.value.trim();
  els.repoPickerLabel.textContent = val ? repoBasename(val) : 'Set repo';
  els.repoPickerBtn.title = val || 'Set repository path';
}

export function renderRecentRepos() {
  els.recentReposList.innerHTML = '';
  const repos = getRecentRepos();
  for (const r of repos) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'recent-repo-btn';
    btn.textContent = r;
    btn.title = r;
    btn.addEventListener('click', () => {
      els.quickRepoInput.value = r;
      rememberRepo(r);
      syncRepoPickerLabel();
      els.repoPopover.hidden = true;
      els.repoPickerBtn.setAttribute('aria-expanded', 'false');
    });
    els.recentReposList.appendChild(btn);
  }
}

export function renderQuickRoleOptions() {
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
  const hasExplicit = state.quickTargetIds.size > 0;
  els.quickRoleSelect.disabled = hasExplicit;
  els.quickRoleSelect.title = hasExplicit
    ? 'Disabled while target operator(s) selected'
    : 'Auto-route role when no operator selected';
}

export function renderQuickTargets() {
  els.quickTargets.innerHTML = '';
  for (const m of state.roster) {
    const selected = state.quickTargetIds.has(m.id);
    if ((!m.enabled || !m.available || m.cooldownActive) && !selected) continue;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `target-chip${selected ? ' is-active' : ''}`;
    chip.dataset.targetId = m.id;
    chip.setAttribute('aria-pressed', String(selected));
    chip.textContent = m.id;
    chip.addEventListener('click', () => {
      if (els.quickDeployBtn.disabled) return;
      if (state.quickTargetIds.has(m.id)) state.quickTargetIds.delete(m.id);
      else state.quickTargetIds.add(m.id);
      renderQuickTargets();
      els.quickTargets.querySelector(`[data-target-id="${CSS.escape(m.id)}"]`)?.focus();
    });
    els.quickTargets.appendChild(chip);
  }
  for (const pod of els.operatorGrid.querySelectorAll('.station-pod[data-member-id]')) {
    const selected = state.quickTargetIds.has(pod.dataset.memberId);
    pod.classList.toggle('is-deploy-target', selected);
    pod.querySelector('.workstation-target')?.setAttribute('aria-pressed', String(selected));
  }
  const targets = Array.from(state.quickTargetIds);
  els.quickPromptInput.placeholder = targets.length === 1
    ? `Give ${targets[0]} a mission…`
    : targets.length > 1 ? `Give ${targets.length} operators a mission…` : 'Enter a mission or select an operator on the map…';
  renderQuickRoleOptions();
}

export function bindCommandDockEvents() {
  els.repoPickerBtn.addEventListener('click', () => {
    const nextOpen = els.repoPopover.hidden;
    els.repoPopover.hidden = !nextOpen;
    els.repoPickerBtn.setAttribute('aria-expanded', String(nextOpen));
    if (nextOpen) {
      renderRecentRepos();
      els.quickRepoInput.focus();
    }
  });

  els.quickRepoInput.addEventListener('input', () => syncRepoPickerLabel());
  els.quickRepoInput.addEventListener('keydown', (e) => {
    if (isImeComposing(e)) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      rememberRepo(els.quickRepoInput.value);
      syncRepoPickerLabel();
      els.repoPopover.hidden = true;
      els.repoPickerBtn.setAttribute('aria-expanded', 'false');
    }
  });

  document.addEventListener('click', (e) => {
    if (!els.repoPopover.hidden && !e.target.closest('.repo-picker')) {
      rememberRepo(els.quickRepoInput.value);
      syncRepoPickerLabel();
      els.repoPopover.hidden = true;
      els.repoPickerBtn.setAttribute('aria-expanded', 'false');
    }
  });

  els.quickPromptInput.addEventListener('keydown', (e) => {
    if (isImeComposing(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      els.commandDock.requestSubmit();
    }
  });

  els.commandDock.addEventListener('submit', async (e) => {
    e.preventDefault();
    const repoPath = els.quickRepoInput.value.trim();
    const prompt = els.quickPromptInput.value.trim();
    if (!repoPath) {
      els.repoPopover.hidden = false;
      els.repoPickerBtn.setAttribute('aria-expanded', 'true');
      renderRecentRepos();
      els.quickRepoInput.focus();
      return showToast('Set repository path first.', true);
    }
    if (!prompt) return showToast('Enter a mission order.', true);

    rememberRepo(repoPath);
    syncRepoPickerLabel();
    const targets = Array.from(state.quickTargetIds);
    const isolation = els.quickIsoSelect.value;
    const autoRole = els.quickRoleSelect.value || 'bugfix';
    const draft = els.quickPromptInput.value;

    await withButtonBusy(els.quickDeployBtn, 'Deploying...', async () => {
      els.quickMissionStatus.textContent = 'Sending mission…';
      els.quickMissionStatus.classList.remove('is-error');
      els.quickMissionStatus.hidden = false;
      const missionKey = JSON.stringify([repoPath, isolation, prompt, targets]);
      const waveMeta = waveRetry?.key === missionKey ? waveRetry.meta : targets.length > 1
        ? { waveId: `wave-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`, parentTitle: prompt.slice(0, 64) }
        : {};
      waveRetry = null;
      const routes = targets.length
        ? targets.map((memberId) => ({ memberId, allowFallback: false }))
        : [{ role: autoRole, allowFallback: true }];
      const results = await Promise.allSettled(routes.map((route) => api('/api/jobs', {
        method: 'POST',
        body: JSON.stringify({ repoPath, isolation, prompt, ...route, ...waveMeta }),
      })));
      const jobs = [];
      const errors = [];
      results.forEach((result, i) => {
        if (result.status === 'fulfilled') jobs.push(result.value);
        else errors.push(`${targets[i] ? `${targets[i]}: ` : ''}${result.reason.message}`);
      });

      if (jobs.length) {
        playSfx('launch');
        await onDeployed(jobs);
      }
      if (errors.length) {
        if (waveMeta.waveId) {
          const remaining = targets.filter((_, i) => results[i].status === 'rejected');
          waveRetry = { key: JSON.stringify([repoPath, isolation, prompt, remaining]), meta: waveMeta };
          state.quickTargetIds = new Set(remaining);
          renderQuickTargets();
        }
        playSfx('error');
        els.quickMissionStatus.classList.add('is-error');
        els.quickMissionStatus.textContent = `${jobs.length ? `${jobs.length} launched. ` : ''}${errors.join(' · ')}`;
        return;
      }
      if (els.quickPromptInput.value === draft) els.quickPromptInput.value = '';
      els.quickMissionStatus.textContent = `Mission sent to ${jobs.map((job) => job.memberId).join(', ')}.`;
    });
  });
}
