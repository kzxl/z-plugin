import { api, rememberRepo, showToast, withButtonBusy } from './api.js';
import { renderQuickRoleOptions, syncRepoPickerLabel } from './command-dock.js';
import { playSfx } from './sfx.js';
import { els, state, STORAGE_REPO_KEY } from './state.js';

let confirmBusy = false;
let onLaunched = async () => {};

export function configureModalHandlers(cb) {
  onLaunched = cb;
}

export function isConfirmBusy() {
  return confirmBusy;
}

export function populateSelects() {
  const prevMember = els.dispMember.value;
  const prevReviewer = els.dispReviewer.value;
  els.dispMember.innerHTML = '<option value="">Auto-route by role</option>';
  els.dispReviewer.innerHTML = '<option value="">Auto-route to a reviewer</option>';
  for (const m of state.roster) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = `${m.id} (${m.driver}${m.available ? '' : ' - missing'})`;
    els.dispMember.appendChild(opt);
    if (m.enabled && m.available) els.dispReviewer.appendChild(opt.cloneNode(true));
  }
  els.dispMember.value = prevMember;
  els.dispReviewer.value = prevReviewer;

  els.memDriver.innerHTML = '';
  for (const d of state.drivers) {
    const opt = document.createElement('option');
    opt.value = d.id;
    opt.textContent = `${d.id} — ${d.displayName}`;
    els.memDriver.appendChild(opt);
  }
  renderQuickRoleOptions();
}

function updateBatchOverlapWarning() {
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
  if (overlaps.length > 0) warnings.push(`Overlapping allowedFiles: ${overlaps.join('; ')}`);

  if (els.dispIsolation.value === 'direct') {
    const counts = new Map();
    state.batchSlices.forEach((s) => {
      if (!s.memberId) return;
      counts.set(s.memberId, (counts.get(s.memberId) || 0) + 1);
    });
    const dups = Array.from(counts.entries())
      .filter(([, c]) => c > 1)
      .map(([id, c]) => `${id} (x${c})`);
    if (dups.length > 0) warnings.push(`Direct isolation with duplicate operator(s): ${dups.join(', ')}`);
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

export function setDispatchMode(mode) {
  state.dispatchMode = mode;
  const isBatch = mode === 'batch';
  const isTeam = mode === 'team';
  els.modeSingleBtn.classList.toggle('is-active', mode === 'single');
  els.modeBatchBtn.classList.toggle('is-active', isBatch);
  els.modeTeamBtn.classList.toggle('is-active', isTeam);
  els.singleModeFields.hidden = isBatch;
  els.batchModeFields.hidden = !isBatch;
  if (els.teamModeField) els.teamModeField.hidden = !isTeam;
  els.teamReviewerField.hidden = !isTeam;
  els.dispIsolation.disabled = isTeam;
  if (isTeam) {
    els.dispIsolation.value = 'worktree';
    if (els.dispPermission.value === 'read_only') els.dispPermission.value = 'auto_edit';
  }
  els.dispVerify.required = isTeam;
  els.dispVerifyLabel.textContent = isTeam ? 'Test Command (required)' : 'Verify Command (optional)';
  els.dispatchModalTitle.textContent = isTeam ? 'Team Mission' : isBatch ? 'Launch Squad (Parallel)' : 'Launch Mission';
  els.submitDispatchBtn.textContent = isTeam ? 'Launch Team Mission' : isBatch ? 'Launch All Slices' : 'Launch Mission';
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

export function openDispatchModal(mode = 'single', memberId = '') {
  populateSelects();
  const savedRepo = localStorage.getItem(STORAGE_REPO_KEY);
  if (savedRepo && !els.dispRepoPath.value) els.dispRepoPath.value = savedRepo;
  if (memberId) els.dispMember.value = memberId;
  els.dispatchError.hidden = true;
  setDispatchMode(mode);
  els.dispatchModal.hidden = false;
}

export function openMemberModal(member = null) {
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

export function openConfirm(title, message, action, options = {}) {
  const {
    okLabel = 'Confirm',
    okVariant = 'danger',
    details = [],
    warning = '',
    warningDanger = false,
    showStrategy = false,
    defaultStrategy = 'merge',
  } = options;
  state.confirmAction = action;
  els.confirmTitle.textContent = title;
  els.confirmMessage.textContent = message;
  els.confirmOkBtn.textContent = okLabel;
  els.confirmOkBtn.className = `btn btn-sm ${okVariant === 'primary' ? 'btn-primary' : 'btn-danger'}`;
  els.confirmOkBtn.disabled = false;
  els.confirmCancelBtn.disabled = false;

  els.confirmStrategyWrap.hidden = !showStrategy;
  els.confirmStrategySelect.value = defaultStrategy;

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

export function bindModalEvents() {
  els.modeSingleBtn.addEventListener('click', () => setDispatchMode('single'));
  els.modeBatchBtn.addEventListener('click', () => setDispatchMode('batch'));
  els.modeTeamBtn.addEventListener('click', () => setDispatchMode('team'));
  els.dispIsolation.addEventListener('change', () => {
    if (state.dispatchMode === 'batch') updateBatchOverlapWarning();
  });
  els.addBatchSliceBtn.addEventListener('click', () => {
    state.batchSlices.push({ memberId: '', title: '', allowedFiles: '', prompt: '', verifyCommand: '' });
    renderBatchSlices();
  });
  els.closeDispatchBtn.addEventListener('click', () => { els.dispatchModal.hidden = true; });
  els.cancelDispatchBtn.addEventListener('click', () => { els.dispatchModal.hidden = true; });
  els.closeMemberBtn.addEventListener('click', () => { els.memberModal.hidden = true; });
  els.cancelMemberBtn.addEventListener('click', () => { els.memberModal.hidden = true; });

  [els.dispatchModal, els.memberModal, els.confirmModal].forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target !== backdrop) return;
      if (backdrop === els.confirmModal && confirmBusy) return;
      backdrop.hidden = true;
      if (backdrop === els.confirmModal) state.confirmAction = null;
    });
  });

  els.deleteMemberModalBtn.addEventListener('click', () => {
    const id = state.editingMemberId;
    if (!id) return;
    openConfirm(`Dismiss ${id}`, `Remove '${id}' from roster and clear any fallbackTo references?`, async () => {
      await api(`/api/roster/${encodeURIComponent(id)}`, { method: 'DELETE' });
      els.memberModal.hidden = true;
      showToast(`Dismissed ${id}.`);
    });
  });

  els.dispatchForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.dispatchError.hidden = true;
    await withButtonBusy(els.submitDispatchBtn, 'Launching...', async () => {
      try {
        const repoPath = els.dispRepoPath.value.trim();
        if (!repoPath) throw new Error('Repository path is required.');
        rememberRepo(repoPath);
        els.quickRepoInput.value = repoPath;
        syncRepoPickerLabel();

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
            els.batchWaveTitle.value.trim() || validSlices[0]?.title?.trim() || 'Squad Batch';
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
          els.batchWaveTitle.value = '';
          playSfx('launch');
          if (launched[0]) await onLaunched(launched[0].id);
          showToast(`Launched ${launched.length} parallel slice(s).`);
        } else {
          const prompt = els.dispPrompt.value.trim();
          if (!prompt) throw new Error('Mission prompt is required.');
          const isTeam = state.dispatchMode === 'team';
          const allowedFiles = els.dispAllowedFiles.value.split(',').map((s) => s.trim()).filter(Boolean);
          const job = await api('/api/jobs', {
            method: 'POST',
            body: JSON.stringify({
              ...common,
              memberId: els.dispMember.value || undefined,
              role: els.dispRole.value.trim() || (isTeam ? 'bugfix' : undefined),
              title: els.dispTitle.value.trim() || undefined,
              verifyCommand: els.dispVerify.value.trim() || undefined,
              team: isTeam
                ? {
                    mode: els.dispTeamMode?.value || 'fast',
                    reviewerId: els.dispReviewer.value || undefined,
                  }
                : undefined,
              allowedFiles: allowedFiles.length > 0 ? allowedFiles : undefined,
              prompt,
            }),
          });
          els.dispatchModal.hidden = true;
          els.dispPrompt.value = '';
          els.dispTitle.value = '';
          els.dispAllowedFiles.value = '';
          playSfx('launch');
          await onLaunched(job.id);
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
    const orig = els.confirmOkBtn.textContent;
    els.confirmOkBtn.disabled = true;
    els.confirmCancelBtn.disabled = true;
    els.confirmOkBtn.textContent = 'Working...';
    try {
      const selectedStrategy = els.confirmStrategyWrap.hidden ? undefined : els.confirmStrategySelect.value;
      await action(selectedStrategy);
      els.confirmModal.hidden = true;
      els.confirmStrategyWrap.hidden = true;
      state.confirmAction = null;
    } catch (err) {
      els.confirmWarning.hidden = false;
      els.confirmWarning.className = 'confirm-warning is-danger';
      els.confirmWarning.textContent = err.message;
    } finally {
      els.confirmOkBtn.textContent = orig;
      els.confirmOkBtn.disabled = false;
      els.confirmCancelBtn.disabled = false;
      confirmBusy = false;
    }
  });
}
