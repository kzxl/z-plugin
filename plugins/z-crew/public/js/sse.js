import { formatCooldownRemaining, formatDuration } from './api.js';
import { fireDispatchPacket, patchOperatorSpeechBubble, spawnStationFx } from './floor.js';
import { appendStreamEvent, renderInspector } from './inspector.js';
import { playSfx } from './sfx.js';
import { cooldownInitialMs, els, getRpgProfile, isJobActive, state } from './state.js';

let sseHasDisconnected = false;
let callbacks = {
  onReload: async () => {},
  onRosterUpdated: () => {},
  onJobUpdated: () => {},
  onMergeQueueUpdated: () => {},
};

export function configureSse(next) {
  callbacks = { ...callbacks, ...next };
}

function checkLevelUps() {
  for (const m of state.roster) {
    const rpg = getRpgProfile(m);
    const prev = state.memberLevels.get(m.id);
    if (prev !== undefined && rpg.level > prev) {
      playSfx('levelup');
      spawnStationFx(m.id, `LEVEL UP! Lv.${rpg.level}`, 'levelup');
    }
    state.memberLevels.set(m.id, rpg.level);
  }
}

export function seedMemberLevels() {
  for (const m of state.roster) {
    state.memberLevels.set(m.id, getRpgProfile(m).level);
  }
}

export function connectSse() {
  const es = new EventSource('/api/events');
  es.onopen = () => {
    els.sseBadge.textContent = 'Live';
    els.sseBadge.className = 'badge badge-success';
    if (sseHasDisconnected) {
      sseHasDisconnected = false;
      void callbacks.onReload(false);
    }
  };
  es.onerror = () => {
    sseHasDisconnected = true;
    els.sseBadge.textContent = 'Retry';
    els.sseBadge.className = 'badge badge-warning';
  };

  es.addEventListener('roster_updated', (e) => {
    state.roster = JSON.parse(e.data);
    checkLevelUps();
    callbacks.onRosterUpdated();
  });

  es.addEventListener('merge_queue_updated', (e) => {
    const item = JSON.parse(e.data);
    const idx = state.mergeQueue.findIndex((x) => x.id === item.id);
    if (idx >= 0) state.mergeQueue[idx] = item;
    else state.mergeQueue.unshift(item);
    state.mergeQueue.sort((a, b) => {
      const rank = (s) => (['rebasing', 'verifying', 'merging'].includes(s) ? 0 : s === 'queued' ? 1 : 2);
      return rank(a.status) - rank(b.status) || (a.priority ?? 50) - (b.priority ?? 50) || (a.queueSeq ?? 0) - (b.queueSeq ?? 0);
    });
    callbacks.onMergeQueueUpdated();
    if (state.selectedJobId === item.jobId) renderInspector();
  });

  es.addEventListener('job_updated', (e) => {
    const job = JSON.parse(e.data);
    const prev = state.jobs.find((j) => j.id === job.id);
    const idx = state.jobs.findIndex((j) => j.id === job.id);
    const isNew = idx < 0;
    const prevAttempts = Array.isArray(prev?.attempts) ? prev.attempts.length : 0;
    const nextAttempts = Array.isArray(job.attempts) ? job.attempts.length : 0;

    if (idx >= 0) state.jobs[idx] = job;
    else state.jobs.unshift(job);

    callbacks.onJobUpdated();
    if (state.selectedJobId === job.id) renderInspector();

    if (prev && prev.status !== job.status) {
      if (job.status === 'merged') {
        playSfx('merge');
        spawnStationFx(job.memberId, 'MERGED!', 'win');
      } else if (job.status === 'completed') {
        playSfx('complete');
        spawnStationFx(job.memberId, `+${job.verifyExitCode === 0 ? 40 : 30} XP`, 'win');
      } else if (job.status === 'failed') {
        playSfx('error');
      }
    }

    if (isNew || (!isJobActive(prev) && isJobActive(job))) {
      fireDispatchPacket(job.memberId, 'dispatch');
    } else if (nextAttempts > prevAttempts) {
      playSfx('failover');
      fireDispatchPacket(job.memberId, 'failover');
      spawnStationFx(job.memberId, 'FAILOVER', 'failover');
    } else if (prev?.status !== 'completed' && job.status === 'completed' && job.isolation === 'worktree') {
      fireDispatchPacket(job.memberId, 'merge');
    }
  });

  es.addEventListener('job_event', (e) => {
    const evt = JSON.parse(e.data);
    state.latestEventByJob.set(evt.jobId, evt.text);
    patchOperatorSpeechBubble(evt.jobId, evt.text);
    if (state.selectedJobId === evt.jobId) {
      const evtKey = evt.seq ?? evt.id;
      if (evtKey !== undefined && evtKey !== null && state.events.some((x) => (x.seq ?? x.id) === evtKey)) return;
      state.events.push(evt);
      while (state.events.length > 200) state.events.shift();
      appendStreamEvent(evt);
    }
  });
}

export function startTicker() {
  setInterval(() => {
    let expired = false;
    document.querySelectorAll('[data-cooldown-until]').forEach((el) => {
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
    if (expired && state.roster.some((m) => m.cooldownActive)) {
      void callbacks.onReload(false);
    }
  }, 1000);
}
