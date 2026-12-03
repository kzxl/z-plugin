/**
 * Z-Runtime Execution Harness State & Trace Store
 * Zero-daemon, atomic file-backed session contract & JSONL trace under os.tmpdir()/z-plugin-harness (or Z_HARNESS_DIR).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const MAX_DIRTY_FILES = 200;
const MAX_TRACE_BYTES = 524288; // 512 KB cap
const HANDOVER_TTL_MS = 72 * 60 * 60 * 1000;

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  } catch {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {}
  }
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function resolveHarnessDir(opts = {}) {
  return opts.harnessDir || process.env.Z_HARNESS_DIR || path.join(os.tmpdir(), 'z-plugin-harness');
}

export function workspaceKey(cwd) {
  const resolved = path.resolve(cwd || process.cwd());
  const normalized = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  return crypto.createHash('sha1').update(normalized).digest('hex').slice(0, 12);
}

export function resolveSessionKey(ev = {}, cwd = process.cwd()) {
  const raw =
    ev?.conversationId ||
    ev?.session_id ||
    ev?.sessionId ||
    ev?.conversation_id ||
    workspaceKey(cwd);
  return String(raw).replace(/[^\w.-]/g, '_');
}

export function createEmptyState(sessionId, cwd = process.cwd()) {
  return {
    version: 1,
    sessionId: String(sessionId || 'default'),
    cwd: path.resolve(cwd || process.cwd()),
    dirtyFiles: {},
    lastTest: null,
    editFailCycles: {},
    thrashWarned: {},
    stopGate: {
      blocks: 0,
      lastDecision: 'allow',
      lastReason: '',
    },
    updatedAt: Date.now(),
  };
}

function stateFilePath(sessionId, opts = {}) {
  const dir = resolveHarnessDir(opts);
  const safe = String(sessionId || 'default').replace(/[^\w.-]/g, '_');
  return path.join(dir, `state-${safe}.json`);
}

function traceFilePath(sessionId, opts = {}) {
  const dir = resolveHarnessDir(opts);
  const safe = String(sessionId || 'default').replace(/[^\w.-]/g, '_');
  return path.join(dir, `trace-${safe}.jsonl`);
}

function handoverFilePath(cwd, opts = {}) {
  const dir = resolveHarnessDir(opts);
  return path.join(dir, `handover-${workspaceKey(cwd)}.json`);
}

export function loadHarnessState(sessionId, cwd = process.cwd(), opts = {}) {
  const parsed = readJsonSafe(stateFilePath(sessionId, opts));
  if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) {
    return createEmptyState(sessionId, cwd);
  }
  return {
    ...createEmptyState(sessionId, cwd),
    ...parsed,
    dirtyFiles: parsed.dirtyFiles && typeof parsed.dirtyFiles === 'object' ? parsed.dirtyFiles : {},
    editFailCycles: parsed.editFailCycles && typeof parsed.editFailCycles === 'object' ? parsed.editFailCycles : {},
    thrashWarned: parsed.thrashWarned && typeof parsed.thrashWarned === 'object' ? parsed.thrashWarned : {},
    stopGate: {
      blocks: 0,
      lastDecision: 'allow',
      lastReason: '',
      ...(parsed.stopGate || {}),
    },
  };
}

export function saveHarnessState(state, opts = {}) {
  if (!state || !state.sessionId) return;
  state.updatedAt = Date.now();
  writeJsonAtomic(stateFilePath(state.sessionId, opts), state);
}

export function resetHarnessState(sessionId, cwd = process.cwd(), opts = {}) {
  const fresh = createEmptyState(sessionId, cwd);
  saveHarnessState(fresh, opts);
  try {
    fs.rmSync(traceFilePath(sessionId, opts), { force: true });
  } catch {}
  return fresh;
}

export function normalizeTargetPath(filePath, cwd = process.cwd()) {
  if (!filePath) return '';
  const msys = String(filePath).match(/^\/([a-zA-Z])\/(.*)$/);
  const candidate = msys ? `${msys[1].toUpperCase()}:/${msys[2]}` : String(filePath);
  const absCwd = path.resolve(cwd || process.cwd());
  const absFile = path.isAbsolute(candidate) ? path.resolve(candidate) : path.resolve(absCwd, candidate);
  const rel = path.relative(absCwd, absFile).replace(/\\/g, '/');
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel;
  return absFile.replace(/\\/g, '/');
}

export function recordEditEvent(state, filePath, cwd = process.cwd(), now = Date.now()) {
  const next = state || createEmptyState('default', cwd);
  const rel = normalizeTargetPath(filePath, cwd || next.cwd);
  if (!rel) return next;

  const prev = next.dirtyFiles[rel] || { edits: 0, lastEditAt: 0 };
  next.dirtyFiles[rel] = {
    edits: prev.edits + 1,
    lastEditAt: now,
  };

  // Cap dirtyFiles map to avoid unbounded growth in huge sessions
  const keys = Object.keys(next.dirtyFiles);
  if (keys.length > MAX_DIRTY_FILES) {
    keys.sort((a, b) => (next.dirtyFiles[a].lastEditAt || 0) - (next.dirtyFiles[b].lastEditAt || 0));
    for (const k of keys.slice(0, keys.length - MAX_DIRTY_FILES)) {
      delete next.dirtyFiles[k];
      delete next.editFailCycles[k];
      delete next.thrashWarned[k];
    }
  }

  // Reset stopGate block counter when new edits arrive so agent gets a fresh verification budget
  next.stopGate.blocks = 0;
  next.updatedAt = now;
  return next;
}

export function recordTestEvent(state, testOutcome = {}) {
  const next = state || createEmptyState('default');
  const now = typeof testOutcome.at === 'number' ? testOutcome.at : Date.now();
  const passed = Boolean(testOutcome.passed);
  const exitCode = typeof testOutcome.exitCode === 'number' ? testOutcome.exitCode : (passed ? 0 : 1);

  next.lastTest = {
    command: String(testOutcome.command || '').slice(0, 180),
    passed,
    exitCode,
    at: now,
  };

  if (passed) {
    for (const [file, meta] of Object.entries(next.dirtyFiles)) {
      if ((meta?.lastEditAt || 0) <= now) {
        delete next.dirtyFiles[file];
        delete next.editFailCycles[file];
        delete next.thrashWarned[file];
      }
    }
    next.stopGate.blocks = 0;
  } else {
    for (const file of Object.keys(next.dirtyFiles)) {
      next.editFailCycles[file] = (next.editFailCycles[file] || 0) + 1;
    }
  }

  next.updatedAt = now;
  return next;
}

export function appendHarnessTrace(sessionId, entry, opts = {}) {
  const file = traceFilePath(sessionId, opts);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) {
      const st = fs.statSync(file);
      if (st.size > MAX_TRACE_BYTES) {
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
        const kept = lines.slice(Math.floor(lines.length / 2));
        fs.writeFileSync(file, kept.join('\n') + (kept.length ? '\n' : ''), 'utf8');
      }
    }
    const line = JSON.stringify({ ts: Date.now(), ...entry }) + '\n';
    fs.appendFileSync(file, line, 'utf8');
  } catch {}
}

export function readHarnessTrace(sessionId, opts = {}) {
  const file = traceFilePath(sessionId, opts);
  try {
    const raw = fs.readFileSync(file, 'utf8');
    return raw
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function buildHandoverSummary(state, issues = []) {
  const dirty = Object.keys(state?.dirtyFiles || {});
  const parts = [];
  if (dirty.length > 0) {
    const preview = dirty.slice(0, 3).join(', ');
    const more = dirty.length > 3 ? ` (+${dirty.length - 3})` : '';
    parts.push(`Pending edits: ${preview}${more}`);
  }
  if (state?.lastTest && state.lastTest.passed === false) {
    parts.push(`Last test failed (exit=${state.lastTest.exitCode})`);
  }
  if (issues.includes('GATE_P0_FINDINGS')) {
    parts.push('P0 gate findings unresolved');
  }
  const summary = parts.join('; ') || 'Unverified session state';
  return summary.length > 180 ? `${summary.slice(0, 177)}...` : summary;
}

export function writeWorkspaceHandover(cwd, payload = {}, opts = {}) {
  const file = handoverFilePath(cwd, opts);
  const record = {
    version: 1,
    cwd: path.resolve(cwd || process.cwd()),
    summary: String(payload.summary || '').slice(0, 180),
    pendingFiles: Array.isArray(payload.pendingFiles) ? payload.pendingFiles.slice(0, 20) : [],
    issues: Array.isArray(payload.issues) ? payload.issues : [],
    updatedAt: Date.now(),
  };
  writeJsonAtomic(file, record);
  return record;
}

export function readWorkspaceHandover(cwd, opts = {}) {
  const data = readJsonSafe(handoverFilePath(cwd, opts));
  if (!data || typeof data !== 'object') return null;
  if (Date.now() - (data.updatedAt || 0) > HANDOVER_TTL_MS) {
    clearWorkspaceHandover(cwd, opts);
    return null;
  }
  return data;
}

export function clearWorkspaceHandover(cwd, opts = {}) {
  try {
    fs.rmSync(handoverFilePath(cwd, opts), { force: true });
  } catch {}
}
