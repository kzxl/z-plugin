import { els, STORAGE_RECENT_REPOS_KEY, STORAGE_REPO_KEY } from './state.js';

export const SVG_NS = 'http://www.w3.org/2000/svg';

export function isImeComposing(e) {
  return Boolean(e && (e.isComposing || e.keyCode === 229));
}

export function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

export function showToast(message, isError = false) {
  const toast = document.createElement('div');
  toast.className = `toast${isError ? ' is-error' : ''}`;
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

export async function withButtonBusy(btn, busyLabel, fn) {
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

export async function api(url, init) {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export function syncJobUrlParam(jobId) {
  try {
    const url = new URL(window.location.href);
    if (jobId) url.searchParams.set('job', jobId);
    else url.searchParams.delete('job');
    window.history.replaceState(null, '', url.toString());
  } catch {
    // Ignore history API restrictions
  }
}

export function formatDuration(job) {
  if (!job?.startedAt) return '--';
  const start = Date.parse(job.startedAt);
  const end = job.finishedAt ? Date.parse(job.finishedAt) : Date.now();
  const sec = Math.max(0, Math.round((end - start) / 1000));
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

export function formatTime(iso) {
  if (!iso) return '--';
  return new Date(iso).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatCooldownRemaining(cooldownUntil) {
  if (!cooldownUntil) return '';
  const remainMs = Date.parse(cooldownUntil) - Date.now();
  if (!Number.isFinite(remainMs) || remainMs <= 0) return '';
  const totalSec = Math.ceil(remainMs / 1000);
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function fileBasename(p) {
  const parts = String(p || '').replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : String(p || '');
}

export function repoBasename(p) {
  return fileBasename(p) || 'Set repo';
}

export function getRecentRepos() {
  try {
    const raw = localStorage.getItem(STORAGE_RECENT_REPOS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x.trim()) : [];
    const last = localStorage.getItem(STORAGE_REPO_KEY);
    if (last && !list.includes(last)) list.unshift(last);
    return list.slice(0, 5);
  } catch {
    return [];
  }
}

export function rememberRepo(repoPath) {
  const clean = String(repoPath || '').trim();
  if (!clean) return;
  localStorage.setItem(STORAGE_REPO_KEY, clean);
  const next = [clean, ...getRecentRepos().filter((r) => r !== clean)].slice(0, 5);
  localStorage.setItem(STORAGE_RECENT_REPOS_KEY, JSON.stringify(next));
}

export function createStageBars(stages, verifying = false) {
  const bars = document.createElement('div');
  bars.className = 'pod-stage-bars';
  bars.title = 'Queued | Coding | Verify | Merge';
  stages.forEach((s, idx) => {
    const seg = document.createElement('span');
    let cls = 'pod-stage-seg';
    if (s === 'done') cls += ' is-done';
    else if (s === 'fail') cls += ' is-fail';
    else if (s === 'skipped') cls += ' is-skipped';
    else if (s === 'active') cls += verifying && idx === 2 ? ' is-verify' : ' is-active';
    seg.className = cls;
    bars.appendChild(seg);
  });
  return bars;
}
