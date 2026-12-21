import {
  api,
  createStageBars,
  formatCooldownRemaining,
  showToast,
  svgEl,
} from './api.js';
import { playSfx } from './sfx.js';
import { createWorkstationSprite } from './sprites.js';
import {
  cooldownInitialMs,
  els,
  getJobAllowedFiles,
  getOperatorState,
  getPipelineStages,
  getRpgProfile,
  isJobActive,
  isJobReadyMerge,
  state,
} from './state.js';

const lastCablePaths = new Map();
const lastMergeReturnPaths = new Map();
let handlers = {
  onSelectJob: async () => {},
  onOpenDiff: () => {},
  onOpenDispatch: () => {},
  onTargetStation: () => {},
  onOpenMember: () => {},
  onOpenConfirm: () => {},
  onFilterChanged: () => {},
};

export function configureFloorHandlers(next) {
  handlers = { ...handlers, ...next };
}

function getSpeechText(member, opState) {
  if (opState.key === 'missing') return `Binary '${member.binary}' missing`;
  if (opState.key === 'cooldown') return member.lastError || 'Cooling down (quota/auth)';
  if (opState.key === 'disabled') return 'Standby (disabled)';
  if (opState.key === 'working' || opState.key === 'verifying') {
    const latest = opState.job ? state.latestEventByJob.get(opState.job.id) : null;
    return latest || opState.job?.title || 'Executing mission...';
  }
  if (opState.key === 'ready_merge' && opState.job) {
    return `Ready merge: ${opState.job.title}`;
  }
  if (opState.job) {
    if (opState.job.status === 'merged') return `Merged: ${opState.job.title}`;
    if (opState.job.status === 'completed') return `Done: ${opState.job.title}`;
    if (opState.job.status === 'failed') return `Fail: ${opState.job.errorKind || opState.job.title}`;
  }
  return 'Awaiting orders.';
}

function addCableLabel(x, y, label, variant = '') {
  if (!els.roomLabelsLayer || !label) return;
  const textLen = String(label).length;
  const w = Math.max(40, textLen * 5.8 + 10);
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

export function fireDispatchPacket(memberId, variant = 'dispatch') {
  if (!els.commandFloor || state.view !== 'base' || !els.roomPacketsLayer) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
  const d =
    variant === 'merge'
      ? lastMergeReturnPaths.get(memberId) || lastCablePaths.get(memberId)
      : lastCablePaths.get(memberId);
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
    r: 4.5,
    cx: 0,
    cy: 0,
    class: `dispatch-packet${variant === 'failover' ? ' is-failover' : variant === 'merge' ? ' is-merge' : ''}`,
  });
  els.roomPacketsLayer.appendChild(dot);

  const duration = 560;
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

export function spawnStationFx(memberId, label, variant = 'win') {
  if (!els.roomFxLayer || !els.commandFloor || state.view !== 'base') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
  const pod = els.operatorGrid.querySelector(`.station-pod[data-member-id="${CSS.escape(memberId)}"]`);
  if (!pod) return;
  const floorRect = els.commandFloor.getBoundingClientRect();
  const podRect = pod.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = `fx-float${variant === 'levelup' ? ' is-levelup' : variant === 'failover' ? ' is-failover' : ''}`;
  el.textContent = label;
  el.style.left = `${podRect.left - floorRect.left + els.commandFloor.scrollLeft + podRect.width / 2}px`;
  el.style.top = `${podRect.top - floorRect.top + els.commandFloor.scrollTop + 14}px`;
  els.roomFxLayer.appendChild(el);
  setTimeout(() => el.remove(), 1450);
}

export function drawRoomCables() {
  if (state.view !== 'base' || !els.commandFloor || !els.bossHub) return;
  const floorRect = els.commandFloor.getBoundingClientRect();
  const scrollTop = els.commandFloor.scrollTop;
  const scrollLeft = els.commandFloor.scrollLeft;
  const sw = Math.max(els.commandFloor.scrollWidth, els.commandFloor.clientWidth);
  const sh = Math.max(els.commandFloor.scrollHeight, els.commandFloor.clientHeight);

  els.roomLinksSvg.setAttribute('width', String(sw));
  els.roomLinksSvg.setAttribute('height', String(sh));
  els.roomOverlaySvg.setAttribute('width', String(sw));
  els.roomOverlaySvg.setAttribute('height', String(sh));
  els.roomFxLayer.style.width = `${sw}px`;
  els.roomFxLayer.style.height = `${sh}px`;

  els.roomCablesLayer.innerHTML = '';
  els.roomFailoverLayer.innerHTML = '';
  els.roomLabelsLayer.innerHTML = '';
  lastCablePaths.clear();
  lastMergeReturnPaths.clear();

  const hubRect = els.bossHub.getBoundingClientRect();
  if (hubRect.width === 0 || hubRect.height === 0) return;

  const startX = hubRect.right - floorRect.left + scrollLeft;
  const startY = hubRect.top + hubRect.height / 2 - floorRect.top + scrollTop;
  const stacked = hubRect.bottom + 8 < (els.operatorGrid.getBoundingClientRect().top || 0);
  if (stacked) return;

  const podRects = new Map();
  els.operatorGrid.querySelectorAll('.station-pod[data-member-id]').forEach((pod) => {
    const id = pod.dataset.memberId;
    const opKey = pod.dataset.stateKey;
    const r = pod.getBoundingClientRect();
    podRects.set(id, r);
    const endX = r.left - floorRect.left + scrollLeft;
    const endY = r.top + r.height / 2 - floorRect.top + scrollTop;
    const midX = startX + Math.max(20, (endX - startX) * 0.42);
    const d = `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`;
    lastCablePaths.set(id, d);

    const cls =
      opKey === 'working'
        ? 'cable-path is-active'
        : opKey === 'verifying'
          ? 'cable-path is-verify'
          : 'cable-path';
    els.roomCablesLayer.appendChild(svgEl('path', { d, class: cls }));

    if (opKey === 'working' || opKey === 'verifying') {
      const activeJob = state.jobs.find((j) => j.memberId === id && isJobActive(j));
      if (activeJob) {
        const label =
          Array.isArray(activeJob.attempts) && activeJob.attempts.length > 1
            ? `hop #${activeJob.attempts.length}`
            : activeJob.requestedRole
              ? activeJob.requestedRole.slice(0, 7)
              : 'direct';
        const isFirstCol = Math.abs(r.left - hubRect.right) < 90;
        if (isFirstCol) {
          addCableLabel(startX + (endX - startX) * 0.52, (startY + endY) / 2, label, '');
        }
      }
    }

    const mergeJob = state.jobs.find((j) => j.memberId === id && isJobReadyMerge(j));
    if (mergeJob) {
      const retStartY = endY + 14;
      const retEndY = hubRect.bottom - 20 - floorRect.top + scrollTop;
      const retMidX = startX + Math.max(18, (endX - startX) * 0.5);
      const retD = `M ${endX} ${retStartY} C ${retMidX} ${retStartY + 12}, ${retMidX} ${retEndY + 12}, ${startX} ${retEndY}`;
      lastMergeReturnPaths.set(id, retD);
      els.roomCablesLayer.appendChild(svgEl('path', { d: retD, class: 'cable-path is-merge-return' }));
      if (Math.abs(r.left - hubRect.right) < 90) {
        addCableLabel(startX + (endX - startX) * 0.5, retEndY + 2, 'MERGE', 'merge');
      }
    }
  });

  const failoverJobs = state.jobs.filter(
    (j) => Array.isArray(j.attempts) && j.attempts.length > 1 && (j.id === state.selectedJobId || isJobActive(j)),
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
      const sameCol = Math.abs(fromR.left - toR.left) < Math.min(fromR.width, toR.width) * 0.5;
      const sameRow = Math.abs(fromR.top - toR.top) < Math.min(fromR.height, toR.height) * 0.5;
      const failoverLabel = prevAttempt.errorKind || 'failover';
      if (sameCol && !sameRow) {
        // Direct vertical connector in the row gap between stacked desks (zero card or header crossing)
        const fromBelow = fromR.top > toR.top;
        const fx = fromR.left + fromR.width / 2 - floorRect.left + scrollLeft;
        const fy = (fromBelow ? fromR.top : fromR.bottom) - floorRect.top + scrollTop;
        const tx = toR.left + toR.width / 2 - floorRect.left + scrollLeft;
        const ty = (fromBelow ? toR.bottom : toR.top) - floorRect.top + scrollTop;
        els.roomFailoverLayer.appendChild(
          svgEl('path', {
            d: `M ${fx} ${fy} L ${tx} ${ty}`,
            class: 'cable-path is-failover',
          }),
        );
        addCableLabel((fx + tx) / 2, (fy + ty) / 2, failoverLabel, 'failover');
      } else {
        const fx = fromR.left + fromR.width / 2 - floorRect.left + scrollLeft;
        const fy = fromR.top - floorRect.top + scrollTop;
        const tx = toR.left + toR.width / 2 - floorRect.left + scrollLeft;
        const ty = toR.top - floorRect.top + scrollTop;
        const liftY = Math.max(12, Math.min(fy, ty) - 18);
        els.roomFailoverLayer.appendChild(
          svgEl('path', {
            d: `M ${fx} ${fy} Q ${(fx + tx) / 2} ${liftY}, ${tx} ${ty}`,
            class: 'cable-path is-failover',
          }),
        );
        addCableLabel((fx + tx) / 2, liftY + 2, failoverLabel, 'failover');
      }
    }
  }
}

export function renderHqCore(activeCount, mergeCount) {
  els.bossSub.textContent = `${activeCount} active · ${mergeCount} merge`;
  const prioritized = state.jobs
    .slice()
    .sort((a, b) => {
      const rank = (j) => (j.status === 'queued' ? 3 : isJobActive(j) ? 2 : isJobReadyMerge(j) ? 1 : 0);
      const diff = rank(b) - rank(a);
      if (diff !== 0) return diff;
      return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
    })
    .slice(0, 3);

  els.hqIntakeFeed.innerHTML = '';
  if (prioritized.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'intake-item is-empty';
    empty.textContent = 'Standing by for orders';
    els.hqIntakeFeed.appendChild(empty);
  } else {
    for (const job of prioritized) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'intake-item';
      row.addEventListener('click', () => handlers.onSelectJob(job.id));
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

export function patchOperatorSpeechBubble(jobId, text) {
  const job = state.jobs.find((j) => j.id === jobId);
  if (!job || !isJobActive(job)) return;
  const pod = els.operatorGrid.querySelector(`.station-pod[data-member-id="${CSS.escape(job.memberId)}"]`);
  const bubble = pod?.querySelector('.speech-bubble');
  if (bubble) bubble.textContent = text;
}

export function renderOperatorFloor() {
  els.operatorGrid.innerHTML = '';

  for (const m of state.roster) {
    const opState = getOperatorState(m);
    const rpg = getRpgProfile(m);
    const card = document.createElement('article');
    card.className = `station-pod is-${opState.key}${state.memberFilter === m.id ? ' is-selected' : ''}${opState.key === 'ready_merge' ? ' is-merge-ready' : ''}`;
    const isTarget = state.quickTargetIds.has(m.id);
    card.classList.toggle('is-deploy-target', isTarget);
    card.dataset.memberId = m.id;
    card.dataset.stateKey = opState.key;
    card.dataset.driver = m.driver;

    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      state.memberFilter = state.memberFilter === m.id ? 'all' : m.id;
      handlers.onFilterChanged();
      if (opState.job && (opState.key === 'working' || opState.key === 'verifying' || opState.key === 'ready_merge')) {
        void handlers.onSelectJob(opState.job.id);
      }
    });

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
      if (!job || job.team) return;
      handlers.onOpenConfirm(
        `Reassign to ${m.id}`,
        `Re-run "${job.title}" on operator '${m.id}' in a fresh ${job.isolation} run?`,
        async () => {
          const created = await api('/api/jobs', {
            method: 'POST',
            body: JSON.stringify({
              memberId: m.id,
              repoPath: job.repoPath,
              isolation: job.isolation,
              permissionMode: job.permissionMode,
              verifyCommand: job.verifyCommand || undefined,
              allowedFiles: getJobAllowedFiles(job),
              prompt: job.prompt,
              title: job.title,
              allowFallback: true,
            }),
          });
          playSfx('launch');
          await handlers.onSelectJob(created.id);
          showToast(`Dispatched retry to ${m.id}.`);
        },
        { okLabel: 'Reassign', okVariant: 'primary' },
      );
    });

    // Header
    const top = document.createElement('div');
    top.className = 'operator-top';
    const stack = document.createElement('div');
    stack.className = 'operator-title-stack';
    const idRow = document.createElement('div');
    idRow.className = 'operator-id-row';
    const idText = document.createElement('span');
    idText.className = 'operator-id';
    idText.textContent = m.id;
    idText.title = `${m.displayName} [${m.driver}]`;
    idRow.appendChild(idText);
    const clsText = document.createElement('div');
    clsText.className = 'operator-class';
    clsText.textContent = `Lv.${rpg.level} · ${rpg.classTitle}`;
    clsText.title = `XP: ${rpg.xp} (${rpg.xpProgress}/100 to Lv.${rpg.level + 1})`;
    stack.append(idRow, clsText);

    const topRight = document.createElement('div');
    topRight.className = 'operator-top-right';
    const badge = document.createElement('span');
    badge.className = `badge ${opState.badgeClass}${opState.key === 'cooldown' ? ' cooldown-badge' : ''}`;
    if (opState.key === 'cooldown') {
      badge.dataset.cooldownUntil = m.cooldownUntil || '';
      const cd = formatCooldownRemaining(m.cooldownUntil);
      badge.textContent = cd ? `CD ${cd}` : 'CD';
    } else {
      badge.textContent = opState.label;
    }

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
    topRight.append(badge, toggle);
    top.append(stack, topRight);

    // Neo-Tactical Workstation Scene + Speech Bubble
    const scene = document.createElement('div');
    scene.className = 'character-scene';
    const avatarFrame = document.createElement('button');
    avatarFrame.type = 'button';
    avatarFrame.className = `avatar-frame workstation-target${opState.key === 'working' || opState.key === 'verifying' ? ' is-active' : ''}`;
    avatarFrame.dataset.driver = m.driver;
    avatarFrame.disabled = !m.enabled || !m.available || m.cooldownActive;
    avatarFrame.setAttribute('aria-pressed', String(isTarget));
    avatarFrame.setAttribute('aria-label', `Select ${m.displayName || m.id} for deployment`);
    avatarFrame.title = avatarFrame.disabled ? opState.label : 'Select operator · Shift+click to add to squad';
    avatarFrame.addEventListener('click', (e) => handlers.onTargetStation(m.id, e.shiftKey));
    avatarFrame.appendChild(createWorkstationSprite(m.driver, opState.key));
    const led = document.createElement('span');
    led.className = `monitor-led is-${opState.key}`;
    avatarFrame.appendChild(led);

    const bubble = document.createElement('div');
    bubble.className = `speech-bubble${
      opState.key === 'working' || opState.key === 'verifying'
        ? ' is-active'
        : opState.key === 'cooldown'
          ? ' is-cooldown'
          : opState.key === 'ready_merge'
            ? ' is-merge'
            : ''
    }`;
    bubble.textContent = getSpeechText(m, opState);
    scene.append(avatarFrame, bubble);

    // Full-width role/model/fallback chip strip (no horizontal crowding next to sprite)
    const chips = document.createElement('div');
    chips.className = 'meta-chip-row';
    if (m.model) {
      const mc = document.createElement('span');
      mc.className = 'meta-chip';
      mc.textContent = m.model;
      mc.title = `Model: ${m.model}`;
      chips.appendChild(mc);
    }
    const roles = Array.isArray(m.roles) ? m.roles : [];
    const maxRoles = m.model ? 1 : m.fallbackTo && roles.some((r) => r.length > 8) ? 1 : 2;
    roles.slice(0, maxRoles).forEach((r) => {
      const rc = document.createElement('span');
      rc.className = 'meta-chip';
      rc.textContent = r;
      chips.appendChild(rc);
    });
    if (roles.length > maxRoles) {
      const more = document.createElement('span');
      more.className = 'meta-chip';
      more.textContent = `+${roles.length - maxRoles}`;
      more.title = roles.join(', ');
      chips.appendChild(more);
    }
    if (m.fallbackTo) {
      const fb = document.createElement('span');
      fb.className = 'meta-chip is-fallback';
      fb.textContent = `-> ${m.fallbackTo}`;
      fb.title = `Fallback: ${m.fallbackTo}`;
      chips.appendChild(fb);
    }

    // Tactical state progress strip
    const podProgress = document.createElement('div');
    podProgress.className = 'pod-progress-strip';
    if ((opState.key === 'working' || opState.key === 'verifying') && opState.job) {
      podProgress.appendChild(createStageBars(getPipelineStages(opState.job), opState.key === 'verifying'));
      const mLine = document.createElement('div');
      mLine.className = 'pod-mission-line';
      const mTitle = document.createElement('span');
      mTitle.className = 'pod-mission-title';
      mTitle.textContent = opState.job.title;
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
      const track = document.createElement('div');
      track.className = 'cooldown-heat-track';
      track.title = m.lastError || 'Cooldown active';
      const fill = document.createElement('div');
      fill.className = 'cooldown-heat-fill';
      fill.dataset.cooldownHeatUntil = m.cooldownUntil || '';
      fill.dataset.cooldownHeatMember = m.id;
      fill.style.transform = `scaleX(${Math.max(0.05, Math.min(1, remainMs / baseMs))})`;
      track.appendChild(fill);
      podProgress.appendChild(track);
    } else if (opState.key === 'ready_merge' && opState.job) {
      const strip = document.createElement('div');
      strip.className = 'pod-merge-strip';
      const lbl = document.createElement('span');
      lbl.className = 'pod-mission-title';
      lbl.textContent = `${opState.job.changedFilesCount ?? 0} file(s) ready`;
      const diffBtn = document.createElement('button');
      diffBtn.type = 'button';
      diffBtn.className = 'btn btn-primary btn-sm';
      diffBtn.textContent = 'Review Diff';
      diffBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        handlers.onOpenDiff(opState.job.id);
      });
      strip.append(lbl, diffBtn);
      podProgress.appendChild(strip);
    }

    // RPG XP Strip
    const rpgRow = document.createElement('div');
    rpgRow.className = 'rpg-row';
    const xpTrack = document.createElement('div');
    xpTrack.className = 'xp-track';
    xpTrack.title = `XP: ${rpg.xp} (${rpg.xpProgress}/100 to Lv.${rpg.level + 1})`;
    const xpFill = document.createElement('div');
    xpFill.className = 'xp-fill';
    xpFill.style.transform = `scaleX(${Math.max(4, Math.min(100, rpg.xpProgress || 0)) / 100})`;
    xpTrack.appendChild(xpFill);
    const statText = document.createElement('span');
    statText.textContent = rpg.avgSec !== null ? `${rpg.wins}W · ${rpg.avgSec}s` : `${rpg.wins}W`;
    rpgRow.append(xpTrack, statText);

    // Footer: Concurrency pips + actions
    const footer = document.createElement('div');
    footer.className = 'operator-footer';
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
      assignBtn.addEventListener('click', () => handlers.onOpenDispatch('single', m.id));
      actions.appendChild(assignBtn);
    }
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-ghost btn-sm';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => handlers.onOpenMember(m));
    actions.appendChild(editBtn);

    footer.append(slotGroup, actions);
    card.append(top, scene, chips, podProgress, rpgRow, footer);
    els.operatorGrid.appendChild(card);
  }

  const recruit = document.createElement('button');
  recruit.type = 'button';
  recruit.className = 'station-pod is-recruit';
  recruit.addEventListener('click', () => handlers.onOpenMember(null));
  const plusIcon = svgEl('svg', {
    width: 20,
    height: 20,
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

let cableRaf = null;
export function scheduleCableRedraw() {
  if (cableRaf !== null) return;
  cableRaf = requestAnimationFrame(() => {
    cableRaf = null;
    drawRoomCables();
  });
}

export function bindFloorEvents() {
  els.commandFloor.addEventListener('scroll', scheduleCableRedraw, { passive: true });
  window.addEventListener('resize', scheduleCableRedraw);
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(scheduleCableRedraw);
    ro.observe(els.commandFloor);
  }
}
