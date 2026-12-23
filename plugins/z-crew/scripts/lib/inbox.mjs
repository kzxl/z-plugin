import fs from 'node:fs';
import path from 'node:path';

export const INBOX_HINT_FILENAME = 'inbox-hint.json';
const MAX_HINT_ITEMS = 50;

/**
 * Normalize a path across Antigravity, Claude Code, ZCode, and Cursor/Git-bash formats.
 * Handles file:// URIs and `/e:/foo/bar` Windows paths from Cursor hooks.
 */
export function canonicalPath(rawPath) {
  let value = String(rawPath || '').trim();
  if (!value) return '';
  if (value.startsWith('file://')) {
    try {
      const url = new URL(value);
      value = decodeURIComponent(url.pathname);
    } catch {
      value = value.replace(/^file:\/+/i, '');
    }
  }
  if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(value)) {
    value = value.slice(1);
  }
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function repoMatchesCwd(entryRepoPath, cwd) {
  const entry = canonicalPath(entryRepoPath);
  const current = canonicalPath(cwd);
  if (!entry || !current) return false;
  if (current === entry) return true;
  const sep = path.sep;
  return current.startsWith(entry.endsWith(sep) ? entry : entry + sep);
}

function toCompactHintItem(row) {
  return {
    id: row.id,
    repoPath: canonicalPath(row.repoPath),
    sessionKey: row.sessionKey ?? null,
    waveId: row.waveId ?? null,
    jobId: row.jobId ?? null,
    mergeItemId: row.mergeItemId ?? null,
    kind: row.kind,
    title: String(row.title || '').slice(0, 120),
    summary: String(row.summary || '').slice(0, 240),
    decisionId: row.decisionId ?? null,
    createdAt: row.createdAt,
  };
}

export function syncInboxHintFile(db) {
  if (!db?.dataDir || typeof db.listInbox !== 'function') return null;
  const unacked = db.listInbox({ unackedOnly: true, limit: MAX_HINT_ITEMS });
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    items: unacked.map(toCompactHintItem),
  };
  const target = path.join(db.dataDir, INBOX_HINT_FILENAME);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  const serialized = JSON.stringify(payload);
  try {
    fs.writeFileSync(tmp, serialized, 'utf8');
    try {
      fs.renameSync(tmp, target);
    } catch {
      fs.writeFileSync(target, serialized, 'utf8');
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // ignore temp cleanup failure
      }
    }
  } catch {
    try {
      fs.writeFileSync(target, serialized, 'utf8');
    } catch {
      // fail-open hint write
    }
  }
  return payload;
}

/**
 * Pure filesystem read (<2ms when idle, zero SQLite/HTTP overhead).
 * Fail-open: returns [] when hint file is missing or malformed.
 */
export function readInboxHintFile(dataDir, { repoPath, sessionKey, waveId, jobId } = {}) {
  if (!dataDir) return [];
  const target = path.join(dataDir, INBOX_HINT_FILENAME);
  let parsed;
  try {
    if (!fs.existsSync(target)) return [];
    const raw = fs.readFileSync(target, 'utf8');
    if (!raw.trim()) return [];
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  if (items.length === 0) return [];
  return items.filter((item) => {
    if (!item || typeof item !== 'object') return false;
    if (repoPath && !repoMatchesCwd(item.repoPath, repoPath)) return false;
    if (sessionKey !== undefined && sessionKey !== null) {
      if (item.sessionKey !== sessionKey) return false;
    }
    if (waveId && item.waveId !== waveId) return false;
    if (jobId && item.jobId !== jobId) return false;
    return true;
  });
}

export function formatInboxBanner(items, { maxItems = 4, maxChars = 420 } = {}) {
  if (!Array.isArray(items) || items.length === 0) return '';
  const parts = [];
  for (const item of items.slice(0, maxItems)) {
    const ref = item.jobId || item.waveId || item.mergeItemId || 'crew';
    const decisionTag = item.decisionId ? ` [decision:${item.decisionId}]` : '';
    const summary = String(item.summary || item.title || '').replace(/\s+/g, ' ').trim();
    const shortSummary = summary.length > 140 ? `${summary.slice(0, 137)}...` : summary;
    parts.push(`${item.kind} ${ref}${decisionTag}${shortSummary ? ` (${shortSummary})` : ''}`);
  }
  const overflow = items.length > maxItems ? `; +${items.length - maxItems} more` : '';
  const line = `[z-crew inbox] ${items.length} update(s): ${parts.join('; ')}${overflow}`;
  return line.length <= maxChars ? line : `${line.slice(0, maxChars - 3)}...`;
}
