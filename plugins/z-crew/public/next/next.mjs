import { buildScene, robot, crate, P } from './scene.mjs';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
};
const S = {
  roster: [], jobs: [], view: { kind: 'home' }, said: new Map(), sig: '', error: '', scene: null,
  room: store.get('zcrew-next-room', 'all'), cam: { z: 1, x: 0, y: 0 },
  safety: new Map(), away: new Map(), arriving: new Map(), fx: [],
  queue: [], inbox: { items: [], unacked: 0 }, drivers: [], waveUntil: 0, levels: new Map(),
  theme: store.get('zcrew-next-theme', 'auto'), sound: store.get('zcrew-next-sound') === 'on', alerts: store.get('zcrew-next-alerts') === 'on',
};
const ACTIVE = new Set(['queued', 'running', 'verifying']);
const DRIVER = { 'claude-cli': 'claude', 'codex-cli': 'codex', 'grok-cli': 'grok', 'opencode-cli': 'opencode', 'gemini-cli': 'gemini' };
const colorOf = (driver) => `var(--a-${DRIVER[driver] || 'generic'})`;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const FAIL_MS = 15 * 60000, WALK_MS = 2300;

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'style') n.style.cssText = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.filter((x) => x != null && x !== false));
  return n;
}
async function api(path, body, method = body ? 'POST' : 'GET') {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const isActive = (j) => ACTIVE.has(j.status);
const deciding = (j) => j.team?.kind === 'root' && j.team.stage === 'awaiting_decision' && Boolean(j.team.pendingDecision);
const MQ_LIVE = new Set(['queued', 'rebasing', 'verifying', 'merging']);
const queueItem = (jobId) => S.queue.find((q) => q.jobId === jobId);
const inQueue = (j) => MQ_LIVE.has(queueItem(j.id)?.status);
const unmerged = (j) => j.isolation === 'worktree' && j.status === 'completed' && (j.team?.kind !== 'root' || j.team.stage === 'ready') && !inQueue(j);
// Set when the branch or its base was removed outside Z-Crew: 'landed' work is already in the base, 'lost' work is not.
const branchIssue = (j) => (unmerged(j) ? S.safety.get(j.id)?.issue : null) || null;
const toMerge = (j) => unmerged(j) && !branchIssue(j);
const waitingAgent = (j) => j.status === 'queued' && !deciding(j);
const memberOf = (id) => S.roster.find((m) => m.id === id);
const jobsOf = (id) => S.jobs.filter((j) => j.memberId === id);
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const since = (job) => clock(Date.now() - (Date.parse(job.startedAt || job.createdAt) || Date.now()));
function ago(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(m)) return '';
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  return m < 1440 ? `${plural(Math.round(m / 60), 'hour')} ago` : `${plural(Math.round(m / 1440), 'day')} ago`;
}
const conflicts = (j) => S.safety.get(j.id)?.status === 'conflict';
const checks = (j) => (j.verifyExitCode === 0 ? 'checks passed' : j.verifyExitCode == null ? 'not verified' : 'checks failed') + (conflicts(j) ? ', merge conflict' : '');
const OUTCOME = { completed: 'Done', merged: 'Merged', kept: 'Branch kept', failed: 'Failed', cancelled: 'Cancelled', discarded: 'Discarded', queued: 'Queued', running: 'Running', verifying: 'Verifying' };
const STAGE = { preflight: 'planning', editing: 'editing', editor_response: 'answering review', verifying: 'testing', testing: 'testing', reviewing: 'reviewing', awaiting_decision: 'waiting for you', ready: 'ready', merging: 'merging', blocked: 'blocked' };
const DECISION = { preflight_challenge: 'The planner raised concerns', review_dispute: 'Editor and reviewer disagree', repair_thrashing: 'Fixes keep going in circles' };
const MQ = { queued: 'In the merge queue', rebasing: 'Rebasing on the latest base', verifying: 'Re-running checks', merging: 'Merging', failed: 'Merge queue failed', conflict: 'Merge conflict', merged: 'Merged', cancelled: 'Removed from queue' };
const outcome = (j) => (['completed', 'merged', 'kept'].includes(j.status) ? 'good' : j.status === 'failed' ? 'bad' : isActive(j) ? 'run' : 'off');

function stateOf(m) {
  const mine = jobsOf(m.id), job = mine.find((j) => j.status === 'verifying') || mine.find((j) => j.status === 'running');
  const waiting = mine.filter((j) => toMerge(j) && j.changedFilesCount).length, queued = mine.filter((j) => j.status === 'queued').length;
  if (!m.available) return { key: 'missing', text: 'CLI not found' };
  if (m.cooldownActive) return { key: 'cooldown', text: `Resting ${clock(Date.parse(m.cooldownUntil) - Date.now())}` };
  if (!m.enabled) return { key: 'disabled', text: 'Off duty' };
  if (job) return { key: job.status === 'verifying' ? 'verifying' : 'working', text: `${OUTCOME[job.status]} ${since(job)}`, job };
  const last = mine.find((j) => !isActive(j));
  if (last?.status === 'failed' && Date.now() - Date.parse(last.finishedAt || last.updatedAt) < FAIL_MS) return { key: 'failed', text: 'Mission failed', job: last };
  return { key: waiting ? 'ready_merge' : 'ready', text: [waiting && `${waiting} to merge`, queued && `${queued} queued`].filter(Boolean).join(', ') };
}
const RANK = { working: 0, verifying: 0, failed: 1, ready_merge: 2, ready: 3, disabled: 4, cooldown: 4, missing: 5 };

// A team mission is one root job plus its preflight and review jobs; everyone involved meets at the round table.
function teamNow() {
  const live = S.jobs.filter(isActive);
  for (const root of S.jobs.filter((j) => j.team?.kind === 'root')) {
    const crew = S.jobs.filter((j) => j.id === root.id || j.team?.rootId === root.id);
    const waiting = deciding(root);
    if (!waiting && !crew.some((j) => j.status === 'running' || j.status === 'verifying')) continue;
    const ids = [...new Set(crew.map((j) => j.memberId))].filter((id) => {
      const m = memberOf(id);
      return m && m.enabled && m.available && !m.cooldownActive && !live.some((j) => j.memberId === id && !crew.includes(j));
    });
    if (ids.length) return { root, ids, waiting, stage: STAGE[root.team.stage] || String(root.team.stage || 'working').replaceAll('_', ' ') };
  }
  return null;
}

// Rooms split the floor by first role once the crew outgrows one room.
const roomOf = (m) => m.roles?.[0] || 'general';
const rooms = () => { const names = [...new Set(S.roster.map(roomOf))].sort(); return names.length > 1 && S.roster.length > 8 ? names : []; };
const roomNow = () => (rooms().includes(S.room) ? S.room : 'all');
const roomMembers = () => (roomNow() === 'all' ? S.roster : S.roster.filter((m) => roomOf(m) === S.room));

// Agents stream word fragments; join them so the panel shows sentences instead of the last scrap.
function hear(evt) {
  const prev = S.said.get(evt.jobId);
  const join = evt.kind === 'message' && prev?.kind === 'message';
  S.said.set(evt.jobId, { kind: evt.kind, text: (join ? `${prev.text} ${evt.text}` : String(evt.text ?? '')).slice(-1200) });
}
const tail = (text = '', n) => (text.length > n ? '…' + text.slice(-n).replace(/^\S*\s/, '') : text);
const saying = (job) => tail(S.said.get(job.id)?.text, 220);

function safetyOf(j) {
  if (j.verifyExitCode != null && j.verifyExitCode !== 0) return 'risky';
  const m = S.safety.get(j.id)?.status;
  if (m === 'conflict') return 'risky';
  return j.verifyExitCode === 0 && m === 'clean' ? 'safe' : 'unverified';
}
const PROBE_MS = 5 * 60000;
let probing = false;
async function probeSafety(redraw = true) {
  if (probing) return;
  probing = true;
  let changed = false;
  try {
    await Promise.all(S.jobs.filter((j) => { const s = S.safety.get(j.id); return unmerged(j) && j.changedFilesCount && (s?.at !== j.updatedAt || Date.now() - s.probed > PROBE_MS); }).slice(0, 16).map(async (j) => {
      const was = S.safety.get(j.id);
      let next = { at: j.updatedAt, probed: Date.now(), status: 'unknown', files: [], issue: was?.issue ?? null };
      try { const d = await api(`/api/jobs/${encodeURIComponent(j.id)}/diff?maxChars=1`); next = { ...next, status: d.mergeability?.status || 'unknown', files: d.mergeability?.conflictFiles || [], issue: d.branchIssue ?? null }; } catch { /* keep unknown */ }
      changed ||= next.status !== was?.status || next.issue?.state !== was?.issue?.state;
      S.safety.set(j.id, next);
    }));
  } finally { probing = false; }
  if (changed && redraw) draw();
}

function statsOf() {
  const now = Date.now(), bars = Array.from({ length: 24 }, () => ({ good: 0, bad: 0 })), took = [];
  for (const j of S.jobs) {
    const t = Date.parse(j.finishedAt);
    if (!t || now - t >= 86400000 || now < t) continue;
    const b = bars[23 - Math.floor((now - t) / 3600000)];
    if (outcome(j) === 'good') { b.good++; const s = Date.parse(j.startedAt || j.createdAt); if (s) took.push(t - s); } else if (j.status === 'failed') b.bad++;
  }
  return { bars, caption: `24h · avg ${took.length ? clock(took.reduce((a, b) => a + b, 0) / took.length) : 'n/a'}` };
}
function weatherOf() {
  const recent = S.jobs.filter((j) => Date.now() - Date.parse(j.finishedAt) < 3 * 3600000 && (outcome(j) === 'good' || j.status === 'failed'));
  const bad = recent.filter((j) => j.status === 'failed').length;
  if (bad >= 2 && bad / recent.length >= 0.4) return 'rain';
  return recent.length >= 3 && !bad ? 'sun' : 'plain';
}
function starOf() {
  const top = [...S.roster].sort((a, b) => (b.stats?.wins ?? 0) - (a.stats?.wins ?? 0))[0];
  return top?.stats?.wins ? { name: top.id, color: colorOf(top.driver), caption: `${plural(top.stats.wins, 'win')}, level ${top.stats.level ?? 1}` } : null;
}
// The belt shows work the merge queue is handling, plus the latest stuck item per mission so it can be retried.
function belted() {
  const seen = new Set();
  return S.queue.filter((q) => {
    if (seen.has(q.jobId)) return false;
    seen.add(q.jobId);
    if (MQ_LIVE.has(q.status)) return true;
    const j = S.jobs.find((x) => x.id === q.jobId);
    return (q.status === 'failed' || q.status === 'conflict') && j?.status === 'completed' && Date.now() - Date.parse(q.updatedAt) < 86400000;
  }).slice(0, 4);
}

function drawRoom() {
  drawRooms();
  const now = Date.now(), team = teamNow(), waiting = S.jobs.filter(toMerge);
  const agents = roomMembers().map((m, i) => {
    const st = stateOf(m);
    return { id: m.id, driver: m.driver, color: colorOf(m.driver), key: st.key, level: m.stats?.level ?? 1, i, selected: S.view.kind === 'agent' && S.view.id === m.id, away: (S.away.get(m.id) || 0) > now, wave: S.waveUntil > now && m.available && m.enabled };
  }).sort((a, b) => RANK[a.key] - RANK[b.key] || a.i - b.i);
  const seats = team ? agents.filter((a) => team.ids.includes(a.id) && RANK[a.key] < 4 && !a.away).slice(0, 4) : [];
  for (const a of seats) a.atTable = true;
  const tickets = S.jobs.filter(waitingAgent).reverse().map((j) => ({ color: colorOf(j.driver) }));
  const input = {
    agents, tickets, team: seats.length ? { seats, id: team.root.id, waiting: team.waiting } : null,
    crates: waiting.map((j) => ({ id: j.id, color: colorOf(j.driver), files: j.changedFilesCount ?? 0, safety: safetyOf(j), hidden: (S.arriving.get(j.id) || 0) > now })),
    running: S.jobs.filter((j) => j.status === 'running' || j.status === 'verifying').length, queued: tickets.length,
    stats: statsOf(), merges: S.jobs.filter((j) => j.status === 'merged').length,
    conveyor: belted().map((q) => ({ jobId: q.jobId, status: q.status, color: colorOf(S.jobs.find((j) => j.id === q.jobId)?.driver) })),
    mail: S.inbox.unacked, star: starOf(), weather: weatherOf(),
  };
  const sig = JSON.stringify([input, roomNow()]);
  if (sig === S.sig) return tickTags();
  S.sig = sig;
  const scene = S.scene = buildScene(input);
  $('art').innerHTML = scene.svg;
  $('fx').setAttribute('viewBox', `${scene.vb.x} ${scene.vb.y} ${scene.vb.w} ${scene.vb.h}`);
  $('room').style.setProperty('--ratio', scene.ratio);
  const place = (p) => `left:${p.left}%;top:${p.top}%`;
  const focused = document.activeElement?.dataset?.tag, full = waiting.filter((j) => j.changedFilesCount).length;
  const busy = agents.filter((a) => a.key === 'working').length;
  $('tags').className = `tags${agents.length > 6 ? ' compact' : ''}${busy <= 4 ? ' chatty' : ''}`;
  $('tags').replaceChildren(
    ...agents.filter((a) => scene.tags[a.id]).map((a) => el('button', { type: 'button', class: 'tag', 'data-tag': a.id, 'data-key': a.key, 'aria-pressed': String(a.selected), style: place(scene.tags[a.id]), onclick: () => go({ kind: 'agent', id: a.id }) },
      el('span', { class: 'bubble', 'aria-hidden': 'true' }), a.id, el('small'))),
    full ? el('button', { type: 'button', class: 'tag bay', 'data-tag': '#bay', style: place(scene.bay), onclick: () => go({ kind: 'home' }) }, `${full} ready to merge`) : '',
    scene.table ? el('button', { type: 'button', class: `tag meet${team.waiting ? ' waiting' : ''}`, 'data-tag': '#team', style: place(scene.table), onclick: () => go({ kind: 'job', id: team.root.id }) }, team.waiting ? 'Your call' : 'Team mission', el('small', {}, team.stage)) : '',
    el('button', { type: 'button', class: 'tag free', 'data-tag': '#recruit', style: place(scene.free), onclick: () => go({ kind: 'recruit' }) }, 'Recruit'),
  );
  if (focused) $('tags').querySelector(`[data-tag="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  tickTags();
  playFx();
  applyCam();
}
function tickTags() {
  for (const m of S.roster) {
    const t = $('tags').querySelector(`[data-tag="${CSS.escape(m.id)}"]`);
    if (!t) continue;
    const st = stateOf(m), small = t.querySelector('small'), bubble = t.querySelector('.bubble');
    const say = st.key === 'working' ? tail(S.said.get(st.job.id)?.text, 80) : '';
    if (small.textContent !== st.text) small.textContent = st.text;
    small.hidden = !st.text;
    if (bubble.textContent !== say) bubble.textContent = say;
  }
  for (const n of document.querySelectorAll('[data-since]')) { const j = S.jobs.find((x) => x.id === n.dataset.since); if (j) n.textContent = since(j); }
}

let roomsSig = '';
function drawRooms() {
  const list = rooms(), nav = $('rooms'), now = roomNow();
  const groups = [['all', 'Everyone', S.roster], ...list.map((r) => [r, r, S.roster.filter((m) => roomOf(m) === r)])];
  const count = (ms) => { const run = ms.filter((m) => ['working', 'verifying'].includes(stateOf(m).key)).length; return run ? `${ms.length}, ${run} busy` : String(ms.length); };
  const sig = JSON.stringify([now, groups.map(([id, , ms]) => [id, count(ms)])]);
  if (sig === roomsSig) return;
  roomsSig = sig;
  nav.hidden = !list.length;
  nav.replaceChildren(...(list.length ? groups : []).map(([id, label, ms]) => el('button', { type: 'button', 'aria-pressed': String(now === id), onclick: () => setRoom(id) }, label, el('small', {}, count(ms)))));
}
function setRoom(id) {
  S.room = id; store.set('zcrew-next-room', id); S.cam = { z: 1, x: 0, y: 0 };
  drawRoom();
}

// Motion layer: couriers carry finished work to the bay, merged crates leave through the door, discarded ones hit the shredder.
const NS = 'http://www.w3.org/2000/svg';
function sprite(markup) { const g = document.createElementNS(NS, 'g'); g.innerHTML = markup; $('fx').append(g); return g; }
function travel(g, path, ms, fade = 0.12) {
  const pts = path.map(([x, y, z]) => P(x, y, z));
  let len = 0;
  const at = pts.map((p, i) => (i ? (len += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1])) : 0));
  const frames = pts.map(([x, y], i) => ({ transform: `translate(${x}px, ${y}px)`, opacity: 1, offset: len ? at[i] / len * (1 - fade) : i / (pts.length - 1) }));
  const [lx, ly] = pts.at(-1);
  frames.push({ transform: `translate(${lx}px, ${ly}px)`, opacity: 0, offset: 1 });
  return g.animate(frames, { duration: ms, easing: 'linear', fill: 'forwards' }).finished.then(() => g.remove(), () => g.remove());
}
function playFx() {
  const w = S.scene.world, list = S.fx.splice(0);
  for (const f of list) {
    if (f.kind === 'level') { celebrate(f); continue; }
    if (calm.matches) continue;
    if (f.kind === 'deliver') {
      const from = w.deskAt[f.job.memberId], to = w.crateAt[f.job.id];
      if (!from || !to) continue;
      const g = sprite(robot(0, 0, { driver: f.job.driver, color: colorOf(f.job.driver), key: 'ready', level: memberOf(f.job.memberId)?.stats?.level ?? 1 }, true));
      travel(g, [[from.x, from.y, 0], [from.x, from.y - 0.85, 0], [w.aisle, from.y - 0.85, 0], [w.aisle, to.y + 0.3, 0], [to.x + 0.33, to.y + 0.33, 0]], WALK_MS - 150, 0.04);
    } else if (f.from) {
      const g = sprite(crate(0, 0, 0, { id: '', files: 1, color: f.color, safety: f.safety }));
      const flash = (sel, cls, ms) => { $('art').querySelector(sel)?.classList.add(cls); setTimeout(() => $('art').querySelector(sel)?.classList.remove(cls), ms); };
      if (f.kind === 'merge') {
        flash('.door', 'open', 1700);
        travel(g, [[f.from.x, f.from.y, f.from.z], [f.from.x, f.from.y, f.from.z], [-0.2, f.from.y, 0]], 1500, 0.3);
      } else {
        travel(g, [[f.from.x, f.from.y, f.from.z], [w.shredAt.x - 0.33, w.shredAt.y - 0.33, 1.2], [w.shredAt.x - 0.33, w.shredAt.y - 0.33, 0.6]], 1300, 0.35)
          .then(() => flash('.shredder', 'chew', 900));
      }
    }
  }
}

const CONFETTI = ['var(--gold)', 'var(--a-claude)', 'var(--a-codex)', 'var(--a-gemini)', 'var(--h-good)', 'var(--a-grok)'];
function celebrate({ id, level }) {
  const tag = $('tags').querySelector(`[data-tag="${CSS.escape(id)}"]`);
  if (!tag) return;
  tag.dataset.level = `Level ${level}!`;
  tag.classList.add('levelup');
  setTimeout(() => tag.classList.remove('levelup'), 3200);
  tone('merged');
  if (calm.matches) return;
  for (let i = 0; i < 28; i++) {
    const bit = el('i', { class: 'confetti', 'aria-hidden': 'true', style: `left:${tag.style.left};top:${tag.style.top};background:${CONFETTI[i % CONFETTI.length]}` });
    $('tags').append(bit);
    const ang = Math.random() * Math.PI * 2, r = 50 + Math.random() * 70, spin = Math.random() * 720 - 360;
    bit.animate([
      { transform: 'translate(-50%, -50%)', opacity: 1 },
      { transform: `translate(calc(-50% + ${Math.cos(ang) * r}px), calc(-50% + ${Math.sin(ang) * r - 40}px)) rotate(${spin / 2}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(calc(-50% + ${Math.cos(ang) * r * 1.2}px), calc(-50% + ${Math.sin(ang) * r + 70}px)) rotate(${spin}deg)`, opacity: 0 },
    ], { duration: 1500 + Math.random() * 700, easing: 'cubic-bezier(.2,.7,.4,1)', fill: 'forwards' }).finished.then(() => bit.remove(), () => bit.remove());
  }
}

// Sound and system alerts are opt-in; both stay silent until the user turns them on.
let audio = null;
function tone(kind) {
  if (!S.sound) return;
  audio ||= new AudioContext();
  const notes = { ready: [[880, 0], [1320, 0.12]], merged: [[660, 0], [990, 0.1], [1320, 0.2]], failed: [[233, 0], [185, 0.16]] }[kind];
  for (const [f, t] of notes) {
    const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + t;
    o.type = kind === 'failed' ? 'triangle' : 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.12, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.38);
    o.connect(g).connect(audio.destination);
    o.start(at); o.stop(at + 0.4);
  }
}
function notify(kind, j) {
  tone(kind);
  if (kind === 'merged' || !S.alerts || !document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  const n = new Notification(j.title || 'Z-Crew', { body: kind === 'ready' ? `${j.memberId} finished. Ready to merge.` : `${j.memberId} could not finish this mission.`, tag: j.id, icon: $('icon').href });
  n.onclick = () => { window.focus(); go({ kind: 'job', id: j.id }); n.close(); };
}
let badgeN = -1;
function paintBadge() {
  const n = S.jobs.filter((j) => toMerge(j) && j.changedFilesCount).length;
  document.title = n ? `(${n}) Z-Crew HQ` : 'Z-Crew HQ';
  const box = $('inbox'), unread = S.inbox.unacked;
  if (box.dataset.n !== String(unread)) { box.dataset.n = unread; box.replaceChildren('Inbox', ...(unread ? [el('b', {}, unread > 99 ? '99+' : String(unread)), el('span', { class: 'sr' }, ' unread')] : [])); }
  if (n === badgeN) return;
  badgeN = n;
  const c = document.createElement('canvas'), x = c.getContext('2d');
  c.width = c.height = 64;
  x.fillStyle = '#4f7fe0';
  x.beginPath();
  for (let k = 0; k < 6; k++) { const r = Math.PI / 3 * k - Math.PI / 2; x.lineTo(32 + 29 * Math.cos(r), 32 + 29 * Math.sin(r)); }
  x.fill();
  x.fillStyle = '#fff'; x.beginPath(); x.arc(32, 32, 9, 0, 7); x.fill();
  if (n) {
    x.fillStyle = '#e5484d'; x.beginPath(); x.arc(46, 18, 18, 0, 7); x.fill();
    x.fillStyle = '#fff'; x.font = 'bold 24px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(n > 9 ? '9+' : String(n), 46, 19);
  }
  $('icon').href = c.toDataURL();
}

const face = (driver) => el('span', { class: 'face', style: `--c:${colorOf(driver)}`, 'aria-hidden': 'true' });
const row = (job, meta, extra) => el('button', { type: 'button', class: 'row', 'data-job': job.id, onclick: () => go({ kind: 'job', id: job.id }) }, face(job.driver), el('span', {}, el('b', { title: job.title }, job.title), el('small', {}, meta), extra));
const section = (title, rows) => (rows.length ? [el('h2', {}, title), el('ul', {}, ...rows.map((r) => el('li', {}, r)))] : []);
const live = (job) => row(job, el('span', {}, `${job.memberId}, ${OUTCOME[job.status].toLowerCase()} for `, el('span', { 'data-since': job.id }, since(job))), el('span', { class: 'say', 'data-say': job.id }, saying(job)));
const dot = (j) => el('i', { class: `safe-dot ${safetyOf(j)}`, 'aria-hidden': 'true' });

const staleNote = (i) => (i.state === 'landed' ? `already in ${i.landedIn}` : i.branchExists ? 'base branch is gone' : 'branch is gone, work not found');
const staleRow = (j) => row(j, el('span', {}, el('i', { class: `safe-dot ${branchIssue(j).state === 'landed' ? 'safe' : 'risky'}`, 'aria-hidden': 'true' }), `${j.memberId}, ${staleNote(branchIssue(j))}, ${ago(j.finishedAt)}`));

function home() {
  const waiting = S.jobs.filter(toMerge), full = waiting.filter((j) => j.changedFilesCount), empty = waiting.filter((j) => !j.changedFilesCount);
  const running = S.jobs.filter((j) => j.status === 'running' || j.status === 'verifying'), queued = S.jobs.filter(waitingAgent), calls = S.jobs.filter(deciding), stale = S.jobs.filter(branchIssue);
  const recent = S.jobs.filter((j) => !isActive(j) && !unmerged(j) && !inQueue(j)).slice(0, 6);
  const title = calls.length ? `${plural(calls.length, 'team mission needs', 'team missions need')} your call` : full.length ? `${plural(full.length, 'branch is', 'branches are')} ready for you to merge` : running.length ? `The crew is on ${plural(running.length, 'mission')}` : S.jobs.length ? 'All clear. The crew is free.' : 'No missions yet';
  const oldest = full.map((j) => j.finishedAt).filter(Boolean).sort()[0];
  return [
    el('h1', {}, title),
    el('p', { class: 'lede' }, full.length ? `The oldest one finished ${ago(oldest)}.` : S.jobs.length ? 'Give the next mission below.' : 'Describe the first one below and pick a repository.'),
    el('div', { class: 'acts' }, el('button', { type: 'button', onclick: (e) => rollCall(e.currentTarget) }, 'Roll call'), el('button', { type: 'button', onclick: (e) => weekly(e.currentTarget) }, 'Weekly report'),
      el('button', { type: 'button', onclick: () => go({ kind: 'recruit' }) }, 'Recruit')),
    ...section('Needs your call', calls.map((j) => row(j, `${DECISION[j.team.pendingDecision.kind] || 'Decision'}, ${ago(j.team.pendingDecision.createdAt || j.updatedAt)}`))),
    ...section('Running now', running.map(live)),
    ...section('Merge queue', belted().map((q) => { const j = S.jobs.find((x) => x.id === q.jobId); return j ? row(j, `${MQ[q.status] || q.status}${q.errorMessage && !MQ_LIVE.has(q.status) ? `: ${q.errorMessage.slice(0, 80)}` : ''}`) : null; }).filter(Boolean)),
    ...section('Ready to merge', full.map((j) => row(j, el('span', {}, dot(j), `${j.memberId}, ${plural(j.changedFilesCount, 'file')}, ${checks(j)}, ${ago(j.finishedAt)}`)))),
    ...section('Branch no longer available', stale.map(staleRow)),
    ...section('Waiting for an agent', queued.map((j) => row(j, `${j.memberId || 'unassigned'}, queued ${ago(j.createdAt)}`))),
    ...section('Finished without changes', empty.map((j) => row(j, `${j.memberId}, nothing to merge, ${ago(j.finishedAt)}`))),
    ...section('Recently closed', recent.map((j) => row(j, `${OUTCOME[j.status] || j.status}, ${j.memberId}, ${ago(j.finishedAt || j.updatedAt)}`))),
  ];
}

function agent(id) {
  const m = memberOf(id);
  if (!m) return [el('p', { class: 'note' }, 'This agent is no longer on the roster.')];
  const st = m.stats || {}, s = stateOf(m), mine = jobsOf(id);
  const toggle = el('button', { type: 'button', onclick: (e) => run(e.currentTarget, () => api(`/api/roster/${encodeURIComponent(id)}`, { enabled: !m.enabled }, 'PATCH')) }, m.enabled ? 'Send off duty' : 'Bring on duty');
  return [
    el('div', { class: 'who' }, face(m.driver), el('h1', { class: 'small' }, m.id)),
    el('p', { class: 'lede' }, `Takes ${(m.roles || []).join(', ') || 'any mission'}.${m.fallbackTo ? ` Hands over to ${m.fallbackTo} when stuck.` : ''}`),
    m.model && el('p', { class: 'note' }, m.model),
    s.key === 'cooldown' && el('p', { class: 'note bad' }, m.lastError || 'Cooling down.'),
    el('dl', { class: 'facts' }, ...[['Succeeded', st.wins ?? 0], ['Failed', st.fails ?? 0], ['Average', st.avgSec == null ? 'n/a' : clock(st.avgSec * 1000)], ['Level', st.level ?? 1], ['Checks passed', st.verifyTotal ? `${st.verifyRate}%` : 'n/a'], ['Slots in use', `${m.activeJobs || 0} of ${m.maxConcurrency}`]].map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, String(v))))),
    el('div', { class: 'acts' }, el('button', { type: 'button', class: 'go', disabled: !m.enabled || !m.available, onclick: () => { $('target').value = `m:${id}`; $('prompt').focus(); } }, 'Give a mission'), toggle,
      m.cooldownActive && el('button', { type: 'button', onclick: (e) => run(e.currentTarget, () => api(`/api/roster/${encodeURIComponent(id)}`, { clearCooldown: true }, 'PATCH')) }, 'Wake up'),
      el('button', { type: 'button', onclick: () => go({ kind: 'edit', id }) }, 'Edit')),
    ...section('Running now', mine.filter(isActive).map(live)),
    ...section('Ready to merge', mine.filter(toMerge).map((j) => row(j, el('span', {}, dot(j), `${plural(j.changedFilesCount ?? 0, 'file')}, ${checks(j)}, ${ago(j.finishedAt)}`)))),
    ...section('Branch no longer available', mine.filter(branchIssue).map(staleRow)),
    ...section('Recent missions', mine.filter((j) => !isActive(j) && !unmerged(j)).slice(0, 8).map((j) => row(j, `${OUTCOME[j.status] || j.status}, ${ago(j.finishedAt || j.updatedAt)}`))),
  ].filter(Boolean);
}

function job(id) {
  const j = S.jobs.find((x) => x.id === id);
  if (!j) return [el('p', { class: 'note' }, 'This mission is no longer listed.')];
  const v = S.view, issue = branchIssue(j), ready = toMerge(j), files = j.changedFilesCount ?? 0, clash = S.safety.get(j.id), q = queueItem(j.id), url = `/api/jobs/${encodeURIComponent(id)}`;
  const ask = (action) => () => { v.ask = action; draw(); $('confirm')?.focus(); };
  const confirmed = (e) => run(e.currentTarget, async () => {
    if (v.ask === 'cancel') await api(`${url}/cancel`, {});
    else if (v.ask === 'queue') await api('/api/merge-queue', { jobId: id });
    else { await api(`${url}/finalize`, { action: v.ask, ...(v.ask === 'merge' ? { strategy: 'merge' } : {}) }); go({ kind: 'home' }); }
    v.ask = null;
  });
  const QUESTION = {
    merge: [`Merge ${j.branchName || 'this branch'} into ${j.baseBranch || 'its base branch'}?`, 'Merge branch', 'go'],
    queue: [`Put ${j.branchName || 'this branch'} on the merge queue? It is rebased on the latest ${j.baseBranch || 'base'}, checked again, then merged.`, 'Add to queue', 'go'],
    discard: [issue ? `Delete the leftover folder${issue.branchExists ? ` and ${j.branchName}` : ''}? It may hold the only copy of this work, and this cannot be undone.` : `Delete ${j.branchName || 'this branch'} and its worktree? This cannot be undone.`, issue ? 'Delete for good' : 'Discard branch', 'danger'],
    mark_merged: ['Close this mission as merged? Nothing changes in the repository.', 'Mark as merged', 'go'],
    cancel: [`Stop ${j.memberId || 'the agent'} and cancel this mission?`, 'Stop mission', 'danger'],
  }[v.ask];
  const canResume = !isActive(j) && !['merged', 'discarded', 'kept'].includes(j.status) && !['review', 'preflight'].includes(j.team?.kind) && !deciding(j) && !inQueue(j) && !issue;
  return [
    el('div', { class: 'who' }, face(j.driver), el('span', { class: 'note' }, `${j.memberId}, ${isActive(j) ? 'started ' + ago(j.startedAt || j.createdAt) : ago(j.finishedAt || j.updatedAt)}`)),
    el('h1', { class: 'small', style: 'margin-top:12px' }, j.title),
    el('p', { class: 'lede' }, ready ? (files ? `${plural(files, 'changed file')}, ${checks(j)}. Merges into ${j.baseBranch || 'the base branch'}.` : 'No changed files were recorded. Read the report before you discard it.') : issue ? `${plural(files, 'changed file')}, but the branch can no longer be merged.` : deciding(j) ? `Waiting for your call, ${plural(files, 'changed file')} so far.` : `${OUTCOME[j.status] || j.status}${j.errorKind && j.errorKind !== j.status ? `: ${j.errorKind.replaceAll('_', ' ')}` : ''}, ${plural(files, 'changed file')}, ${checks(j)}.`),
    j.team?.kind === 'root' && el('p', { class: 'note' }, `Team mission, ${STAGE[j.team.stage] || j.team.stage}.`),
    ready && clash?.status === 'conflict' && el('p', { class: 'note bad' }, `Conflicts with ${j.baseBranch || 'the base branch'} in ${clash.files.join(', ') || 'some files'}. Merging will stop and leave the branch in place.`),
    issue && issueCard(j, issue, !QUESTION && ask),
    deciding(j) && decisionCard(j),
    q && (MQ_LIVE.has(q.status) || ['failed', 'conflict'].includes(q.status)) && queueCard(q),
    QUESTION && el('div', { class: 'ask' }, el('p', {}, QUESTION[0]),
      el('div', { class: 'acts' }, el('button', { type: 'button', id: 'confirm', class: QUESTION[2], onclick: confirmed }, QUESTION[1]), el('button', { type: 'button', onclick: ask(null) }, 'Keep it'))),
    !QUESTION && ready && el('div', { class: 'acts' }, files > 0 && el('button', { type: 'button', class: 'go', 'data-key': 'm', onclick: ask('merge') }, 'Merge branch'), files > 0 && el('button', { type: 'button', onclick: ask('queue') }, 'Merge via queue'), el('button', { type: 'button', class: 'danger', 'data-key': 'd', onclick: ask('discard') }, 'Discard')),
    !QUESTION && isActive(j) && !deciding(j) && el('div', { class: 'acts' }, el('button', { type: 'button', class: 'danger', onclick: ask('cancel') }, j.status === 'queued' ? 'Cancel mission' : 'Stop mission')),
    canResume && sendBack(j),
    ...(isActive(j) ? [el('h2', {}, 'Live'), el('p', { class: 'log', 'data-log': id }, S.said.get(id)?.text || 'Waiting for the first message…')] : j.summary ? [el('h2', {}, 'Report'), report(j.summary)] : []),
    ...(files && j.isolation === 'worktree' && !issue ? [el('h2', {}, 'Changes'), diffView(v)] : []),
  ].filter(Boolean);
}
function issueCard(j, issue, ask) {
  const landed = issue.state === 'landed', base = j.baseBranch || 'the base branch';
  const copy = async (e) => {
    const btn = e.currentTarget;
    try { await navigator.clipboard.writeText(issue.folder); btn.textContent = 'Copied'; } catch { btn.textContent = 'Copy blocked'; }
  };
  const why = landed ? `This work is already in ${issue.landedIn}, up to commit ${issue.commit.slice(0, 7)}. ${issue.branchExists ? `Its base branch ${base} was removed` : 'Its branch was removed'} outside Z-Crew.`
    : issue.branchExists ? (issue.baseExists ? `The branch ${j.branchName} is safe, but its worktree is no longer linked to git. Merge the branch by hand.` : `The branch ${j.branchName} is safe, but ${base} no longer exists, so there is nothing to merge into.`)
      : `The branch ${j.branchName} no longer exists, and no matching commit was found in ${base}.`;
  return el('section', { class: `decide${landed ? ' ok' : ' bad'}` }, el('h2', {}, landed ? `Already in ${issue.landedIn}` : issue.branchExists ? 'Needs a manual merge' : 'Work not found in git'),
    el('p', {}, why),
    !landed && issue.folder && el('p', { class: 'note' }, 'Changes that were never committed exist only in this folder:'),
    !landed && issue.folder && el('p', { class: 'path' }, issue.folder),
    ask && el('div', { class: 'acts' }, landed && el('button', { type: 'button', class: 'go', onclick: ask('mark_merged') }, 'Mark as merged'),
      !landed && issue.folder && el('button', { type: 'button', onclick: copy }, 'Copy folder path'), !landed && el('button', { type: 'button', class: 'danger', onclick: ask('discard') }, 'Discard')));
}
// Agents report in Markdown. Only the common marks are rendered, always as text nodes and never as HTML.
function inline(text) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/).filter(Boolean).map((t) => {
    if (/^`.+`$/.test(t)) return el('code', {}, t.slice(1, -1));
    if (/^\*\*.+\*\*$/.test(t)) return el('strong', {}, ...inline(t.slice(2, -2)));
    const link = t.match(/^\[(.+)\]\((.+)\)$/);
    return link ? el('span', { title: link[2] }, ...inline(link[1])) : t;
  });
}
function report(text) {
  const out = el('div', { class: 'report' });
  let list = null, para = null;
  text.split(/(```[^\n]*\n[\s\S]*?(?:```|$))/).forEach((part) => {
    if (part.startsWith('```')) { list = para = null; out.append(el('pre', { tabindex: '0' }, part.replace(/^```[^\n]*\n/, '').replace(/\n?```$/, ''))); return; }
    for (const line of part.split('\n')) {
      const head = line.match(/^#{1,6}\s+(.*)/), item = line.match(/^\s*(?:[-*]|(\d+)[.)])\s+(.*)/);
      if (!line.trim()) { para = null; if (list) list.gap = true; continue; }
      if (head) { list = para = null; out.append(el('h3', {}, ...inline(head[1]))); continue; }
      if (item) {
        const tag = item[1] ? 'OL' : 'UL';
        para = null;
        if (list?.node.tagName !== tag) { list = { node: el(tag, item[1] ? { start: item[1] } : {}) }; out.append(list.node); }
        list.gap = false;
        list.node.append(el('li', {}, ...inline(item[2])));
        continue;
      }
      if (list && !list.gap) { list.node.lastChild.append(' ', ...inline(line.trim())); continue; }
      list = null;
      if (para) para.append(el('br'), ...inline(line)); else { para = el('p', {}, ...inline(line)); out.append(para); }
    }
  });
  return out;
}
// Panel redraws on every live update, so typed text lives on the view and is put back after each redraw.
const kept = (key, props = {}) => el('textarea', { id: key, rows: '3', ...props, oninput: (e) => { S.view[key] = e.target.value; } }, S.view[key] || '');
function decisionCard(j) {
  const d = j.team.pendingDecision, url = `/api/jobs/${encodeURIComponent(j.id)}/decide`;
  const decide = (action, optionId) => (e) => {
    if (action === 'cancel' && !confirm('Cancel this team mission?')) return;
    run(e.currentTarget, () => api(url, { decisionId: d.id, action, ...(optionId ? { optionId } : {}), ...(S.view.note?.trim() ? { note: S.view.note.trim() } : {}) }));
  };
  const btn = (label, action, cls, optionId) => el('button', { type: 'button', class: cls, onclick: decide(action, optionId) }, label);
  let body = [], acts = [];
  if (d.kind === 'preflight_challenge') {
    body = (d.items || []).filter((it) => it.severity !== 'note').map((it) => el('li', { class: it.severity }, el('b', {}, it.severity === 'blocker' ? 'Blocker' : 'Suggestion'), ` ${it.claim || it.summary || ''}`,
      ...(it.options || []).map((o) => el('button', { type: 'button', class: 'opt', onclick: decide('pick_option', o.id) }, o.summary || o.id))));
    acts = [btn('Approve and start', 'approve_spec', 'go'), btn('Ignore the concerns', 'override_challenge')];
  } else if (d.kind === 'review_dispute') {
    body = (d.disputed || []).map((x) => el('li', {}, el('b', {}, 'Reviewer'), ` ${x.reviewerClaim}`, el('br'), el('b', {}, 'Editor'), ` ${x.editorRationale || ''}`));
    acts = [btn('Ask for a fix', 'request_fix', 'go'), btn('Side with the editor', 'override_challenge')];
  } else if (d.kind === 'repair_thrashing') {
    body = (d.repairHistory || []).slice(-3).map((r) => el('li', {}, `Round ${r.round}: ${r.errorSample || r.stage}`));
    acts = [btn('Try a different approach', 'request_fix', 'go')];
  }
  return el('section', { class: 'decide' }, el('h2', {}, DECISION[d.kind] || 'Decision needed'), d.summary && el('p', {}, d.summary), body.length ? el('ul', {}, ...body) : null,
    el('label', { for: 'note' }, 'Note for the crew (optional)'), kept('note', { placeholder: d.kind === 'repair_thrashing' ? 'Point them at a different approach' : 'Anything they should know' }),
    el('div', { class: 'acts' }, ...acts, btn('Cancel mission', 'cancel', 'danger')));
}
function queueCard(q) {
  const live = MQ_LIVE.has(q.status), url = `/api/merge-queue/${encodeURIComponent(q.id)}`;
  return el('section', { class: `decide${live ? '' : ' bad'}` }, el('h2', {}, MQ[q.status] || q.status),
    !live && q.errorMessage && el('p', {}, q.errorMessage),
    q.conflictFiles?.length > 0 && el('p', { class: 'note' }, `Conflicting files: ${q.conflictFiles.join(', ')}`),
    !live && q.verifyOutput && el('p', { class: 'log' }, tail(q.verifyOutput, 600)),
    el('div', { class: 'acts' }, !live && el('button', { type: 'button', class: 'go', onclick: (e) => run(e.currentTarget, () => api(`${url}/retry`, {})) }, 'Try again'),
      q.status === 'queued' && el('button', { type: 'button', onclick: (e) => run(e.currentTarget, () => api(`${url}/cancel`, {})) }, 'Take off the queue')));
}
function sendBack(j) {
  const send = (e) => {
    e.preventDefault();
    const feedback = S.view.feedback?.trim();
    if (!feedback) return $('feedback').focus();
    run(e.submitter, async () => { await api(`/api/jobs/${encodeURIComponent(j.id)}/resume`, { feedback }); S.view.feedback = ''; S.view.sendOpen = false; });
  };
  return el('details', { class: 'send-back', open: S.view.sendOpen, ontoggle: (e) => { S.view.sendOpen = e.target.open; } }, el('summary', {}, 'Send back with notes'),
    el('form', { onsubmit: send }, el('label', { for: 'feedback' }, `What should ${j.memberId || 'the agent'} change?`), kept('feedback', { required: true, placeholder: 'For example: also cover the empty list case' }),
      el('div', { class: 'acts' }, el('button', { class: 'go' }, 'Send back'))));
}
function diffView(v) {
  if (v.diffError) return el('p', { class: 'note' }, v.diffError);
  if (v.diff == null) return el('p', { class: 'note' }, 'Loading changes…');
  if (!v.diff) return el('p', { class: 'note' }, 'The worktree is gone, so there is no diff to show.');
  const kind = (l) => (l.startsWith('diff --git') ? 'file' : l.startsWith('@@') ? 'hunk' : /^\+(?!\+\+)/.test(l) ? 'add' : /^-(?!--)/.test(l) ? 'del' : '');
  return el('div', { class: 'diff', tabindex: '0', role: 'region', 'aria-label': 'Diff' }, ...v.diff.split('\n').filter((l) => !/^(index |--- |\+\+\+ )/.test(l)).slice(0, 1500).map((l) => el('span', { class: kind(l) || null }, l.startsWith('diff --git') ? l.replace(/^diff --git a\/.* b\//, '') : l || ' ')));
}

function inboxView() {
  const items = S.inbox.items, top = Math.max(0, ...items.map((it) => it.id));
  const ack = (body) => api('/api/inbox/ack', body).then(loadInbox);
  return [
    el('h1', { class: 'small' }, items.length ? `${plural(items.length, 'new update')}` : 'Inbox'),
    el('p', { class: 'lede' }, items.length ? 'Merges, failures and decisions the crew reported while you were away.' : 'Nothing new. Updates from merges, failures and team decisions land here.'),
    items.length > 0 && el('div', { class: 'acts' }, el('button', { type: 'button', onclick: (e) => run(e.currentTarget, () => ack({ upToId: top })) }, 'Mark all as read')),
    el('ul', {}, ...items.map((it) => el('li', {}, el('button', { type: 'button', class: 'row', onclick: async () => { await ack({ ids: [it.id] }).catch(() => {}); if (it.jobId && S.jobs.some((j) => j.id === it.jobId)) go({ kind: 'job', id: it.jobId }); else draw(); } },
      el('span', { class: `face mail-${/fail|error|conflict/.test(it.kind) ? 'bad' : /decision/.test(it.kind) ? 'ask' : 'ok'}`, 'aria-hidden': 'true' }), el('span', {}, el('b', {}, it.title), el('small', {}, `${it.summary ? it.summary + ', ' : ''}${ago(it.createdAt)}`)))))),
  ].filter(Boolean);
}

// Recruit and edit share one form; values live on the view so live redraws keep what was typed.
function memberForm(m) {
  const f = S.view.form ||= m
    ? { driver: m.driver, roles: (m.roles || []).join(', '), model: m.model || '', maxConcurrency: String(m.maxConcurrency ?? 1), fallbackTo: m.fallbackTo || '', binaryOverride: m.binaryOverride || '' }
    : { id: '', driver: S.drivers[0]?.id || 'claude-cli', roles: 'bugfix', model: '', maxConcurrency: '1', fallbackTo: '', binaryOverride: '' };
  const bind = (key) => ({ id: `f-${key}`, name: key, oninput: (e) => { f[key] = e.target.value; if (key === 'driver') draw(); } });
  const field = (key, label, input, hint) => el('div', { class: 'field' }, el('label', { for: `f-${key}` }, label), input, hint && el('small', {}, hint));
  const text = (key, props = {}) => el('input', { ...bind(key), value: f[key], autocomplete: 'off', spellcheck: 'false', ...props });
  const generic = f.driver === 'generic-cli';
  const save = (e) => {
    e.preventDefault();
    const body = { driver: f.driver, roles: f.roles.split(',').map((r) => r.trim()).filter(Boolean), model: f.model.trim(), maxConcurrency: Number(f.maxConcurrency), fallbackTo: f.fallbackTo, binaryOverride: f.binaryOverride.trim() };
    run(e.submitter, async () => {
      const saved = m ? await api(`/api/roster/${encodeURIComponent(m.id)}`, body, 'PATCH') : await api('/api/roster', { id: f.id.trim(), ...body });
      go({ kind: 'agent', id: saved?.id || m?.id || f.id.trim() });
    });
  };
  const remove = (e) => {
    if (!confirm(`Remove ${m.id} from the crew? Their past missions stay in the log.`)) return;
    run(e.currentTarget, async () => { await api(`/api/roster/${encodeURIComponent(m.id)}`, undefined, 'DELETE'); go({ kind: 'home' }); });
  };
  return [
    m ? el('div', { class: 'who' }, face(m.driver), el('h1', { class: 'small' }, `Edit ${m.id}`)) : el('h1', { class: 'small' }, 'Recruit an agent'),
    el('p', { class: 'lede' }, m ? 'Changes apply to the next mission this agent picks up.' : 'Each agent is one CLI on this machine. They take missions that match their roles.'),
    el('form', { class: 'member-form', onsubmit: save },
      !m && field('id', 'Name', text('id', { required: true, pattern: '[a-z0-9][a-z0-9_\\-]{1,39}', placeholder: 'fixer-2' }), 'Lowercase letters, digits, dashes.'),
      field('driver', 'CLI', el('select', bind('driver'), ...(S.drivers.length ? S.drivers : [{ id: f.driver, displayName: f.driver }]).map((d) => el('option', { value: d.id, selected: d.id === f.driver }, d.displayName || d.id)))),
      field('roles', 'Roles', text('roles', { placeholder: 'bugfix, docs, review' }), 'Comma separated. The first role picks the room.'),
      field('model', 'Model', text('model', { placeholder: 'CLI default' })),
      field('maxConcurrency', 'Missions at once', text('maxConcurrency', { type: 'number', min: '1', max: '16', required: true })),
      field('fallbackTo', 'Hands over to', el('select', bind('fallbackTo'), el('option', { value: '' }, 'Nobody'), ...S.roster.filter((x) => x.id !== m?.id).map((x) => el('option', { value: x.id, selected: x.id === f.fallbackTo }, x.id)))),
      field('binaryOverride', generic ? 'Command' : 'Command override', text('binaryOverride', { required: generic, placeholder: generic ? 'Path to the CLI' : 'Leave empty for the default' })),
      el('div', { class: 'acts' }, el('button', { class: 'go' }, m ? 'Save' : 'Recruit'), m && el('button', { type: 'button', class: 'danger', onclick: remove }, 'Remove from crew'))),
  ].filter(Boolean);
}

async function rollCall(btn) {
  await run(btn, async () => {
    const results = await api('/api/roster/health', {});
    S.waveUntil = Date.now() + 4000;
    setTimeout(drawRoom, 4100);
    go({ kind: 'rollcall', results });
  });
}
function rollCallView(results) {
  const here = results.filter((r) => r.available);
  return [
    el('h1', { class: 'small' }, `${here.length} of ${plural(results.length, 'agent')} answered`),
    el('p', { class: 'lede' }, 'Each CLI was started once to check that it is installed and reports a version.'),
    el('ul', {}, ...results.map((r) => el('li', {}, el('button', { type: 'button', class: 'row', onclick: () => go({ kind: 'agent', id: r.id }) }, face(r.driver),
      el('span', {}, el('b', {}, r.id), el('small', { class: r.available ? '' : 'bad' }, r.available ? [r.version || 'found', r.cooldownActive ? 'resting' : '', r.enabled ? '' : 'off duty'].filter(Boolean).join(', ') : `not found: ${r.binary || 'CLI'}`)))))),
  ];
}

// Weekly report: the office as it looks now plus seven days of outcomes, saved as a PNG.
function sceneImage() {
  const css = getComputedStyle(document.documentElement);
  const resolve = (text) => text.replace(/var\((--[\w-]+)\)/g, (_, k) => css.getPropertyValue(k).trim() || 'transparent');
  const rules = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } })
    .filter((r) => /\.(wall-n|wall-t|frame-t|frame-s)\b/.test(r.selectorText || '')).map((r) => r.cssText).join('');
  const { vb } = S.scene, w = 1000, h = Math.round(w * vb.h / vb.w);
  const svg = resolve(S.scene.svg.replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" `).replace('<defs>', `<defs><style>text{font-family:system-ui,sans-serif}${rules}</style>`));
  return new Promise((ok, bad) => { const img = new Image(); img.onload = () => ok(img); img.onerror = () => bad(new Error('Could not draw the office.')); img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })); });
}
async function weekly(btn) {
  await run(btn, async () => {
    const jobs = await api('/api/jobs?limit=500'), now = Date.now(), from = now - 7 * 86400000;
    const done = jobs.filter((j) => Date.parse(j.finishedAt) >= from), good = done.filter((j) => outcome(j) === 'good'), bad = done.filter((j) => j.status === 'failed');
    const days = Array.from({ length: 7 }, (_, i) => { const end = now - (6 - i) * 86400000, d = done.filter((j) => { const t = Date.parse(j.finishedAt); return t > end - 86400000 && t <= end; }); return { label: new Date(end).toLocaleDateString(undefined, { weekday: 'short' }), good: d.filter((j) => outcome(j) === 'good').length, bad: d.filter((j) => j.status === 'failed').length }; });
    const wins = {}; for (const j of good) wins[j.memberId] = (wins[j.memberId] || 0) + 1;
    const ranking = Object.entries(wins).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const took = good.map((j) => Date.parse(j.finishedAt) - Date.parse(j.startedAt || j.createdAt)).filter((t) => t > 0);
    const img = await sceneImage(), css = getComputedStyle(document.documentElement), c = (k) => css.getPropertyValue(k).trim();
    const W = 1500, H = Math.max(img.height + 160, 760), cv = document.createElement('canvas'), x = cv.getContext('2d');
    cv.width = W; cv.height = H;
    x.fillStyle = c('--bg-surface') || '#f4f1ea'; x.fillRect(0, 0, W, H);
    x.fillStyle = c('--text-primary') || '#222'; x.font = '700 38px system-ui, sans-serif'; x.fillText('Z-Crew weekly report', 40, 64);
    x.font = '20px system-ui, sans-serif'; x.fillStyle = c('--text-secondary') || '#666';
    x.fillText(`${new Date(from).toLocaleDateString()} to ${new Date(now).toLocaleDateString()}`, 40, 98);
    x.fillStyle = c('--stage'); x.beginPath(); x.roundRect(20, 126, img.width + 20, img.height + 8, 16); x.fill();
    x.drawImage(img, 30, 130);
    const L = 1080; let y = 170;
    const stat = (label, value, color) => { x.fillStyle = color || c('--text-primary'); x.font = '700 44px system-ui, sans-serif'; x.fillText(String(value), L, y); x.font = '18px system-ui, sans-serif'; x.fillStyle = c('--text-secondary'); x.fillText(label, L + 130, y - 8); y += 62; };
    stat('missions done', good.length, c('--h-good'));
    stat('failed', bad.length, c('--h-bad'));
    stat('merged', done.filter((j) => j.status === 'merged').length);
    stat('average time', took.length ? clock(took.reduce((a, b) => a + b, 0) / took.length) : 'n/a');
    const peak = Math.max(1, ...days.map((d) => d.good + d.bad)), base = y + 150;
    days.forEach((d, i) => {
      const bx = L + i * 52, gh = 140 * d.good / peak, rh = 140 * d.bad / peak;
      x.fillStyle = c('--h-good'); x.fillRect(bx, base - gh, 34, gh);
      x.fillStyle = c('--h-bad'); x.fillRect(bx, base - gh - rh, 34, rh);
      x.fillStyle = c('--text-secondary'); x.font = '15px system-ui, sans-serif'; x.fillText(d.label, bx, base + 22);
    });
    y = base + 74;
    x.fillStyle = c('--text-primary'); x.font = '700 22px system-ui, sans-serif'; x.fillText('Top agents', L, y); y += 34;
    x.font = '19px system-ui, sans-serif';
    ranking.forEach(([id, n], i) => { x.fillStyle = c('--text-primary'); x.font = `${i ? 400 : 700} 19px system-ui, sans-serif`; x.fillText(`${i + 1}. ${id}  ${plural(n, 'win')}`, L, y); y += 30; });
    if (!ranking.length) { x.fillStyle = c('--text-secondary'); x.fillText('No finished missions this week.', L, y); }
    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
    const a = el('a', { href: URL.createObjectURL(blob), download: `zcrew-week-${new Date(now).toISOString().slice(0, 10)}.png` });
    document.body.append(a); a.click(); a.remove();
    URL.revokeObjectURL(img.src);
  });
}

async function run(btn, task) {
  if (btn) btn.disabled = true;
  S.error = '';
  try { await task(); await load(); } catch (e) { S.error = e.message; draw(); } finally { if (btn?.isConnected) btn.disabled = false; }
}
function draw() {
  drawRoom();
  paintBadge();
  const p = $('panel'), v = S.view, a = p.contains(document.activeElement) ? document.activeElement : null;
  const focus = a?.dataset.job, typing = a?.id && 'selectionStart' in a ? [a.id, a.selectionStart, a.selectionEnd] : a?.id ? [a.id] : null;
  const VIEWS = { agent: () => agent(v.id), job: () => job(v.id), inbox: inboxView, recruit: () => memberForm(null), rollcall: () => rollCallView(v.results), edit: () => (memberOf(v.id) ? memberForm(memberOf(v.id)) : agent(v.id)) };
  p.setAttribute('aria-busy', 'false');
  p.replaceChildren(
    v.kind === 'home' ? '' : el('button', { type: 'button', class: 'back', onclick: () => go({ kind: 'home' }) }, '← All missions'),
    S.error ? el('p', { class: 'note bad', role: 'alert' }, S.error) : '',
    ...(VIEWS[v.kind] || home)(),
  );
  if (focus) p.querySelector(`[data-job="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  else if (typing) {
    const n = $(typing[0]);
    if (n && p.contains(n)) { n.focus({ preventScroll: true }); if (typing.length > 1) try { n.setSelectionRange(typing[1], typing[2]); } catch { /* number inputs */ } }
  }
}
async function go(view) {
  S.view = view; S.error = '';
  const m = view.kind === 'agent' && memberOf(view.id);
  if (m && roomNow() !== 'all' && roomOf(m) !== S.room) setRoom('all');
  draw();
  $('panel').scrollTop = 0;
  if (view.kind !== 'job') return;
  const j = S.jobs.find((x) => x.id === view.id);
  if (!j?.changedFilesCount || j.isolation !== 'worktree' || branchIssue(j)) return;
  try { const d = await api(`/api/jobs/${encodeURIComponent(view.id)}/diff`); view.diff = /^\[.*\]$/.test(d.diffText?.trim() ?? '') ? '' : d.diffText ?? ''; } catch (e) { view.diffError = e.message; }
  if (S.view === view) draw();
}

function fillOrder() {
  const t = $('target'), keep = t.value, roles = [...new Set(S.roster.flatMap((m) => m.roles || []))].sort();
  t.replaceChildren(
    el('optgroup', { label: 'Best agent for' }, ...roles.map((r) => el('option', { value: `r:${r}` }, `Best for ${r}`))),
    el('optgroup', { label: 'One agent' }, ...S.roster.map((m) => el('option', { value: `m:${m.id}`, disabled: !m.enabled || !m.available }, m.id))),
  );
  t.value = keep || 'r:bugfix';
  if (t.selectedIndex < 0) t.selectedIndex = 0;
  const seen = new Set(), repos = S.jobs.map((j) => j.repoPath).filter((r) => r && !seen.has(repoKey(r)) && seen.add(repoKey(r)));
  $('repos').replaceChildren(...repos.slice(0, 12).map((r) => el('option', { value: r })));
  if (!order.ready) {
    order.ready = true;
    if (!$('repo').value) $('repo').value = store.get('zcrew-next-repo', '');
    suggestCheck();
  }
}
// The check command follows the repository, taken from its latest mission, until the user types their own.
const order = { ready: false, ownCheck: false };
const repoKey = (r) => r.trim().replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
const scopeList = () => $('scope').value.split(/[\n,]/).map((f) => f.trim()).filter(Boolean);
function suggestCheck() {
  const key = repoKey($('repo').value);
  if (!order.ownCheck) $('check').value = (key && S.jobs.find((j) => j.verifyCommand && repoKey(j.repoPath) === key)?.verifyCommand) || '';
  describeCheck();
}
function describeCheck() {
  const cmd = $('check').value.trim(), n = scopeList().length;
  $('check-note').textContent = `${cmd ? `Check: ${cmd}` : 'No check, result stays unverified'}${n ? `, ${plural(n, 'path')} allowed` : ''}`;
}
$('repo').addEventListener('input', () => { order.ownCheck = false; suggestCheck(); });
$('check').addEventListener('input', () => { order.ownCheck = true; describeCheck(); });
$('scope').addEventListener('input', describeCheck);
$('order').addEventListener('submit', async (e) => {
  e.preventDefault();
  const note = $('order-note'), btn = $('deploy'), [kind, id] = [$('target').value.slice(0, 1), $('target').value.slice(2)];
  const repoPath = $('repo').value.trim(), verifyCommand = $('check').value.trim(), allowedFiles = scopeList();
  btn.disabled = true; note.hidden = false; note.className = 'note'; note.textContent = 'Sending…';
  try {
    const made = await api('/api/jobs', { prompt: $('prompt').value.trim(), repoPath, isolation: $('isolation').value, ...(verifyCommand ? { verifyCommand } : {}), ...(allowedFiles.length ? { allowedFiles } : {}), ...(kind === 'm' ? { memberId: id, allowFallback: false } : { role: id, allowFallback: true }) });
    $('prompt').value = ''; $('scope').value = ''; describeCheck(); store.set('zcrew-next-repo', repoPath); note.textContent = `${made.memberId} is on it.`;
    await load();
  } catch (err) { note.className = 'note bad'; note.textContent = err.message; }
  btn.disabled = false;
});

async function loadQueue(redraw = true) {
  try { S.queue = await api('/api/merge-queue?limit=40'); } catch { /* older daemon without a merge queue */ }
  if (redraw) draw();
}
async function loadInbox(redraw = true) {
  try { const r = await api('/api/inbox?limit=50'); S.inbox = { items: r.items || [], unacked: r.unackedCount ?? 0 }; } catch { /* older daemon without an inbox */ }
  if (redraw) draw();
}
const soon = (fn, ms = 250) => { let t = 0; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; };

// Level-ups throw confetti over the agent's tag; the first load only records levels.
function noteLevels(celebrate = false) {
  for (const m of S.roster) {
    const lv = m.stats?.level ?? 1, was = S.levels.get(m.id);
    S.levels.set(m.id, lv);
    if (celebrate && was != null && lv > was) S.fx.push({ kind: 'level', id: m.id, level: lv });
  }
}

async function load() {
  try {
    [S.roster, S.jobs] = await Promise.all([api('/api/roster'), api('/api/jobs'), loadQueue(false), loadInbox(false), S.drivers.length ? null : api('/api/drivers').then((d) => { S.drivers = d; }, () => {})]);
    noteLevels(true);
    await Promise.all(S.jobs.filter((j) => isActive(j) && !S.said.has(j.id)).map(async (j) => (await api(`/api/jobs/${encodeURIComponent(j.id)}?tail=60`)).events.forEach(hear)));
    fillOrder();
    // Wait briefly on the first load so stale branches are not announced as ready and then withdrawn.
    const probe = probeSafety(false);
    if (!S.scene) await Promise.race([probe, new Promise((ok) => { setTimeout(ok, 1500); })]);
    draw(); probe.then(draw);
  } catch (e) {
    $('panel').setAttribute('aria-busy', 'false');
    $('panel').replaceChildren(el('h1', { class: 'small' }, 'Could not reach the crew'), el('p', { class: 'lede' }, e.message), el('div', { class: 'acts' }, el('button', { type: 'button', class: 'go', onclick: load }, 'Try again')));
  }
}

const art = $('art'), stage = $('stage'), room = $('room');
art.addEventListener('click', (e) => {
  const c = e.target.closest('[data-crate]');
  if (c) return go({ kind: 'job', id: c.dataset.crate });
  if (e.target.closest('[data-mail]')) return go({ kind: 'inbox' });
  const m = memberOf(e.target.closest('.desk')?.dataset.member);
  if (m) go({ kind: 'agent', id: m.id });
});
// Hovering a robot reveals its tag even when the floor is crowded.
let peek = null;
art.addEventListener('pointerover', (e) => {
  const id = e.target.closest('.desk')?.dataset.member ?? null;
  if (id === peek) return;
  $('tags').querySelector('.peek')?.classList.remove('peek');
  peek = id;
  if (id) $('tags').querySelector(`[data-tag="${CSS.escape(id)}"]`)?.classList.add('peek');
});
art.addEventListener('pointerleave', () => { peek = null; $('tags').querySelector('.peek')?.classList.remove('peek'); });

// Camera: wheel or buttons zoom, drag pans, the mini-map shows where you are.
function clampCam({ z, x, y }) {
  const w = room.offsetWidth, h = room.offsetHeight;
  return { z, x: Math.min(0, Math.max(w * (1 - z), x)), y: Math.min(0, Math.max(h * (1 - z), y)) };
}
function applyCam() {
  const { z, x, y } = S.cam;
  room.style.transform = z === 1 ? '' : `translate(${x}px, ${y}px) scale(${z})`;
  room.style.setProperty('--z', z);
  stage.classList.toggle('zoomed', z > 1);
  if (S.scene) room.classList.toggle('far', room.offsetWidth * z / S.scene.vb.w * 80 < 34);
  $('zoom-out').disabled = z <= 1; $('zoom-in').disabled = z >= 4; $('zoom-fit').disabled = z === 1;
  const mm = $('minimap');
  mm.hidden = z <= 1;
  if (z <= 1 || !S.scene) return;
  if (mm.dataset.sig !== S.sig) { $('mm-art').innerHTML = S.scene.svg; mm.dataset.sig = S.sig; mm.style.setProperty('--ratio', S.scene.ratio); }
  Object.assign($('mm-view').style, { left: `${-x / (room.offsetWidth * z) * 100}%`, top: `${-y / (room.offsetHeight * z) * 100}%`, width: `${100 / z}%`, height: `${100 / z}%` });
}
function zoomTo(nz, px = room.offsetWidth / 2, py = room.offsetHeight / 2) {
  const { z, x, y } = S.cam;
  nz = Math.min(4, Math.max(1, nz));
  if (nz < 1.02) nz = 1;
  S.cam = clampCam({ z: nz, x: px - (px - x) * nz / z, y: py - (py - y) * nz / z });
  applyCam();
}
const local = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left - room.offsetLeft, e.clientY - r.top - room.offsetTop]; };
stage.addEventListener('wheel', (e) => {
  if (!e.ctrlKey && !matchMedia('(min-width: 861px)').matches) return;
  e.preventDefault();
  zoomTo(S.cam.z * Math.exp(-e.deltaY * 0.0016), ...local(e));
}, { passive: false });
let drag = null, dragged = false;
stage.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || S.cam.z === 1 || e.target.closest('.tag, .cam, .rooms, .minimap')) return;
  drag = { x: e.clientX, y: e.clientY, cx: S.cam.x, cy: S.cam.y, id: e.pointerId };
  dragged = false;
});
stage.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!dragged && Math.hypot(dx, dy) < 5) return;
  if (!dragged) { dragged = true; stage.setPointerCapture(drag.id); stage.classList.add('panning'); }
  S.cam = clampCam({ ...S.cam, x: drag.cx + dx, y: drag.cy + dy });
  applyCam();
});
const endDrag = () => { drag = null; stage.classList.remove('panning'); };
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);
stage.addEventListener('click', (e) => { if (dragged) { e.stopPropagation(); e.preventDefault(); dragged = false; } }, true);
stage.addEventListener('keydown', (e) => {
  if (e.target !== stage) return;
  const step = 70, pan = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
  if (e.key === '+' || e.key === '=') zoomTo(S.cam.z * 1.3);
  else if (e.key === '-') zoomTo(S.cam.z / 1.3);
  else if (e.key === '0') zoomTo(1);
  else if (pan && S.cam.z > 1) { S.cam = clampCam({ ...S.cam, x: S.cam.x + pan[0], y: S.cam.y + pan[1] }); applyCam(); }
  else return;
  e.preventDefault();
});
$('zoom-in').addEventListener('click', () => zoomTo(S.cam.z * 1.4));
$('zoom-out').addEventListener('click', () => zoomTo(S.cam.z / 1.4));
$('zoom-fit').addEventListener('click', () => zoomTo(1));
$('minimap').addEventListener('click', (e) => {
  const r = e.currentTarget.getBoundingClientRect(), { z } = S.cam, w = room.offsetWidth, h = room.offsetHeight;
  S.cam = clampCam({ z, x: w / 2 - (e.clientX - r.left) / r.width * w * z, y: h / 2 - (e.clientY - r.top) / r.height * h * z });
  applyCam();
});
new ResizeObserver(() => { S.cam = clampCam(S.cam); applyCam(); }).observe(stage);

// Drag the grip onto any robot to hand it the mission in the box.
const MIME = 'application/x-zcrew-mission';
const memberAt = (x, y) => {
  const n = document.elementFromPoint(x, y), m = memberOf(n?.closest('[data-tag]')?.dataset.tag ?? n?.closest('.desk')?.dataset.member);
  return m && m.enabled && m.available ? m : null;
};
const mark = (id) => { for (const t of $('tags').querySelectorAll('.tag[data-key]')) t.classList.toggle('drop', t.dataset.tag === id); };
$('grip').addEventListener('dragstart', (e) => {
  if (!$('order').checkValidity()) { e.preventDefault(); $('order').reportValidity(); return; }
  e.dataTransfer.setData(MIME, '1');
  e.dataTransfer.effectAllowed = 'move';
  document.body.classList.add('dragging');
});
$('grip').addEventListener('dragend', () => { document.body.classList.remove('dragging'); mark(null); });
stage.addEventListener('dragover', (e) => {
  if (!e.dataTransfer.types.includes(MIME)) return;
  const m = memberAt(e.clientX, e.clientY);
  mark(m?.id);
  if (m) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
});
stage.addEventListener('drop', (e) => {
  const m = memberAt(e.clientX, e.clientY);
  mark(null);
  if (!m) return;
  e.preventDefault();
  $('target').value = `m:${m.id}`;
  $('order').requestSubmit($('deploy'));
});

// Lighting follows the clock unless the user pins day or night.
const lightNow = () => { const h = new Date().getHours(); return h >= 6 && h < 17 ? 'light' : h >= 17 && h < 19 ? 'dusk' : 'dark'; };
function applyTheme() {
  const t = S.theme === 'auto' ? lightNow() : S.theme;
  document.documentElement.dataset.theme = t;
  $('theme').textContent = S.theme === 'auto' ? `Auto: ${{ light: 'day', dusk: 'dusk', dark: 'night' }[t]}` : t === 'dark' ? 'Night' : 'Day';
}
function cycleTheme() {
  S.theme = { auto: 'light', light: 'dark', dark: 'auto' }[S.theme] || 'auto';
  store.set('zcrew-next-theme', S.theme);
  applyTheme();
}
function toggleSound() {
  S.sound = !S.sound;
  store.set('zcrew-next-sound', S.sound ? 'on' : 'off');
  $('sound').setAttribute('aria-pressed', String(S.sound));
  if (S.sound) tone('ready');
}
async function toggleAlerts() {
  if (!S.alerts && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  const blocked = !('Notification' in window) || Notification.permission === 'denied';
  S.alerts = !S.alerts && !blocked;
  store.set('zcrew-next-alerts', S.alerts ? 'on' : 'off');
  $('alerts').setAttribute('aria-pressed', String(S.alerts));
  $('alerts').textContent = blocked ? 'Alerts blocked' : 'Alerts';
}
$('theme').addEventListener('click', cycleTheme);
$('inbox').addEventListener('click', () => go({ kind: 'inbox' }));
$('sound').addEventListener('click', toggleSound);
$('alerts').addEventListener('click', toggleAlerts);
$('sound').setAttribute('aria-pressed', String(S.sound));
$('alerts').setAttribute('aria-pressed', String(S.alerts && 'Notification' in window && Notification.permission === 'granted'));
applyTheme();

// Command palette (Ctrl+K).
const pal = { list: [], at: 0 };
function commands() {
  const roomList = rooms();
  return [
    { label: 'New mission', hint: 'Type it in the mission box', run: () => $('prompt').focus() },
    { label: 'Show the whole floor', hint: 'Reset zoom', run: () => zoomTo(1) },
    { label: 'Inbox', hint: S.inbox.unacked ? `${S.inbox.unacked} new` : 'Nothing new', run: () => go({ kind: 'inbox' }) },
    { label: 'Roll call', hint: 'Check every CLI answers', run: () => rollCall($('open-palette')) },
    { label: 'Recruit an agent', run: () => go({ kind: 'recruit' }) },
    { label: 'Weekly report', hint: 'Save a PNG of the last 7 days', run: () => weekly($('open-palette')) },
    ...[['J / K', 'Move between missions'], ['M', 'Merge the selected mission'], ['D', 'Discard the selected mission'], ['Esc', 'Back to all missions'], ['+ / − / 0', 'Zoom the floor']]
      .map(([k, what]) => ({ label: `Keyboard ${k}`, hint: what, run: () => {} })),
    { label: 'Change lighting', hint: $('theme').textContent, run: cycleTheme },
    { label: S.sound ? 'Turn sounds off' : 'Turn sounds on', run: toggleSound },
    { label: S.alerts ? 'Turn alerts off' : 'Turn alerts on', hint: 'Desktop notice when work is ready or fails', run: toggleAlerts },
    ...(roomList.length ? ['all', ...roomList] : []).map((r) => ({ label: r === 'all' ? 'Room: Everyone' : `Room: ${r}`, run: () => setRoom(r) })),
    ...S.roster.map((m) => ({ label: m.id, hint: `Agent, ${stateOf(m).text || 'free'}`, run: () => go({ kind: 'agent', id: m.id }) })),
    ...S.jobs.slice(0, 40).map((j) => ({ label: j.title, hint: `${OUTCOME[j.status] || j.status}, ${j.memberId}`, run: () => go({ kind: 'job', id: j.id }) })),
  ];
}
function pick(i) {
  pal.at = i;
  for (const [k, n] of [...$('pal-list').children].entries()) n.setAttribute('aria-selected', String(k === i));
  $('pal-q').setAttribute('aria-activedescendant', pal.list.length ? `pal-${i}` : '');
  $(`pal-${i}`)?.scrollIntoView({ block: 'nearest' });
}
function fillPalette() {
  const q = $('pal-q').value.trim().toLowerCase();
  pal.list = commands().filter((c) => !q || `${c.label} ${c.hint || ''}`.toLowerCase().includes(q)).slice(0, 40);
  $('pal-list').replaceChildren(...pal.list.map((c, i) => el('li', { id: `pal-${i}`, role: 'option', onclick: () => runCommand(i), onpointermove: () => pal.at !== i && pick(i) }, el('span', {}, c.label), c.hint && el('small', {}, c.hint))));
  if (!pal.list.length) $('pal-list').append(el('li', { class: 'empty' }, 'Nothing matches.'));
  pick(0);
}
function runCommand(i) {
  const c = pal.list[i];
  $('palette').close();
  c?.run();
}
function openPalette(q = '') {
  if ($('palette').open) return;
  $('pal-q').value = q;
  fillPalette();
  $('palette').showModal();
  $('pal-q').focus();
}
$('pal-q').addEventListener('input', fillPalette);
$('pal-q').addEventListener('keydown', (e) => {
  const n = pal.list.length;
  if (e.key === 'ArrowDown' && n) pick((pal.at + 1) % n);
  else if (e.key === 'ArrowUp' && n) pick((pal.at - 1 + n) % n);
  else if (e.key === 'Enter') runCommand(pal.at);
  else return;
  e.preventDefault();
});
$('palette').addEventListener('click', (e) => { if (e.target === $('palette')) $('palette').close(); });
$('open-palette').addEventListener('click', () => openPalette());
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey || $('palette').open || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  const key = e.key.toLowerCase(), p = $('panel'), v = S.view;
  if (key === 'j' || key === 'k') {
    const rows = [...p.querySelectorAll('.row')];
    if (!rows.length) return;
    const at = rows.indexOf(document.activeElement), next = rows[at < 0 ? (key === 'j' ? 0 : rows.length - 1) : (at + (key === 'j' ? 1 : -1) + rows.length) % rows.length];
    next.focus(); next.scrollIntoView({ block: 'nearest' });
  } else if (key === 'm' || key === 'd') {
    const id = v.kind === 'job' ? v.id : document.activeElement?.dataset?.job, j = S.jobs.find((x) => x.id === id);
    if (!j || !toMerge(j) || (key === 'm' && !j.changedFilesCount)) return;
    const ask = key === 'm' ? 'merge' : 'discard';
    if (v.kind === 'job' && v.id === id) { v.ask = ask; draw(); } else go({ kind: 'job', id, ask });
    $('confirm')?.focus();
  } else if (key === 'escape' && v.kind !== 'home') {
    if (v.ask) { v.ask = null; draw(); } else go({ kind: 'home' });
  } else if (key === '?') openPalette('key');
  else return;
  e.preventDefault();
});

const es = new EventSource('/api/events');
let dropped = false;
es.onopen = () => { $('live').textContent = 'Live'; $('live').dataset.on = 'true'; if (dropped) { dropped = false; load(); } };
es.onerror = () => { dropped = true; $('live').textContent = 'Reconnecting'; $('live').dataset.on = 'false'; };
es.addEventListener('roster_updated', (e) => { S.roster = JSON.parse(e.data); noteLevels(true); fillOrder(); draw(); });
const refreshQueue = soon(loadQueue), refreshInbox = soon(loadInbox);
es.addEventListener('merge_queue_updated', (e) => {
  const q = JSON.parse(e.data), from = S.scene?.world.beltAt[q.jobId], j = S.jobs.find((x) => x.id === q.jobId);
  if (q.status === 'merged' && from) { S.fx.push({ kind: 'merge', from, color: colorOf(j?.driver), safety: 'safe' }); if (j) notify('merged', j); }
  const i = S.queue.findIndex((x) => x.id === q.id);
  if (i < 0) S.queue.unshift(q); else S.queue[i] = q;
  draw();
  refreshQueue();
});
es.addEventListener('inbox_updated', refreshInbox);
es.addEventListener('job_updated', (e) => {
  const j = JSON.parse(e.data), i = S.jobs.findIndex((x) => x.id === j.id), old = S.jobs[i];
  const was = old && toMerge(old), from = S.scene?.world.crateAt[j.id];
  const wasFull = Boolean(was && old.changedFilesCount), nowFull = Boolean(toMerge(j) && j.changedFilesCount);
  if (i < 0) S.jobs.unshift(j); else S.jobs[i] = j;
  if (old?.status === j.status && wasFull === nowFull) return drawRoom();
  if (nowFull && !wasFull) {
    notify('ready', j);
    if (!calm.matches && S.scene?.world.deskAt[j.memberId]) {
      const until = Date.now() + WALK_MS;
      S.away.set(j.memberId, until); S.arriving.set(j.id, until); S.fx.push({ kind: 'deliver', job: j });
      setTimeout(drawRoom, WALK_MS + 30);
    }
  } else if (j.status === 'failed' && old?.status !== 'failed') notify('failed', j);
  if (was && (j.status === 'merged' || j.status === 'discarded')) {
    S.fx.push({ kind: j.status === 'merged' ? 'merge' : 'shred', from, color: colorOf(j.driver), safety: safetyOf(old) });
    if (j.status === 'merged') { notify('merged', j); for (const s of S.safety.values()) s.at = null; }
  }
  draw();
  if (j.status === 'completed' || j.status === 'merged') probeSafety();
});
es.addEventListener('job_event', (e) => {
  const evt = JSON.parse(e.data), key = CSS.escape(evt.jobId), j = S.jobs.find((x) => x.id === evt.jobId);
  hear(evt);
  if (!j) return;
  document.querySelectorAll(`[data-say="${key}"]`).forEach((n) => { n.textContent = saying(j); });
  document.querySelectorAll(`[data-log="${key}"]`).forEach((n) => { n.textContent = S.said.get(j.id).text; });
  const bubble = $('tags').querySelector(`[data-tag="${CSS.escape(j.memberId)}"] .bubble`);
  if (bubble && stateOf(memberOf(j.memberId) || {}).job?.id === j.id) bubble.textContent = tail(S.said.get(j.id).text, 80);
});
setInterval(() => { if (S.roster.length) tickTags(); }, 1000);
setInterval(() => { if (S.theme === 'auto') applyTheme(); if (S.roster.length) { drawRoom(); probeSafety(); } }, 20000);
load();
