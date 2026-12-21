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

export function resolveSessionKey(ev = {}) {
  const raw = ev?.conversationId || ev?.session_id || ev?.sessionId || ev?.conversation_id;
  if (!raw) return null;
  return String(raw).replace(/[^\w.-]/g, '_');
}

export function emptyContract() {
  return { scope: [], acceptance: [], evidence: [], touched: {} };
}

const MAX_TOUCHED = 60;

export function fileMatchesAcceptancePaths(file, paths) {
  if (!Array.isArray(paths) || paths.length === 0) return true;
  const ci = process.platform === 'win32';
  const norm = (value) => {
    const clean = String(value || '').trim().replaceAll('\\', '/').replace(/^(\.\/)+/, '');
    return ci ? clean.toLowerCase() : clean;
  };
  const target = norm(file);
  if (!target) return false;
  return paths.some((rawPat) => {
    const pat = norm(rawPat);
    if (!pat) return false;
    if (pat.endsWith('/**')) return target.startsWith(pat.slice(0, -2));
    if (pat.endsWith('/')) return target.startsWith(pat);
    if (pat.includes('*')) {
      const escaped = pat
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*/g, '\0GLOBSTAR\0')
        .replace(/\*/g, '[^/]*')
        .replace(/\0GLOBSTAR\0/g, '.*');
      return new RegExp(`^${escaped}$`).test(target);
    }
    return target === pat;
  });
}

function normalizeAcceptancePaths(paths) {
  if (!Array.isArray(paths)) return undefined;
  const cleaned = paths
    .filter((p) => typeof p === 'string' && p.trim())
    .map((p) => p.trim().replaceAll('\\', '/').replace(/^(\.\/)+/, ''))
    .slice(0, 16);
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeContract(raw) {
  const base = emptyContract();
  if (!raw || typeof raw !== 'object') return base;
  base.scope = Array.isArray(raw.scope) ? raw.scope.map((f) => String(f)).slice(0, MAX_DIRTY_FILES) : [];
  base.acceptance = Array.isArray(raw.acceptance)
    ? raw.acceptance
        .map((item) => {
          const paths = normalizeAcceptancePaths(item?.paths);
          return {
            id: String(item?.id || 'tests').slice(0, 40),
            cmd: String(item?.cmd || item?.command || '').trim().slice(0, 180),
            ...(paths ? { paths } : {}),
          };
        })
        .filter((item) => item.cmd)
        .slice(0, 8)
    : [];
  base.evidence = Array.isArray(raw.evidence)
    ? raw.evidence
        .map((item) => ({
          acceptanceId: String(item?.acceptanceId || ''),
          command: String(item?.command || '').slice(0, 180),
          passed: Boolean(item?.passed),
          at: Number(item?.at) || 0,
          source: item?.source === 'verifier' ? 'verifier' : 'observed_shell',
          ...(item?.treeHash ? { treeHash: String(item.treeHash).slice(0, 64) } : {}),
        }))
        .slice(-20)
    : [];
  if (raw.touched && typeof raw.touched === 'object') {
    for (const [file, at] of Object.entries(raw.touched).slice(-MAX_TOUCHED)) {
      if (Number.isFinite(Number(at))) base.touched[String(file)] = Number(at);
    }
  }
  return base;
}

export function matchAcceptance(command, acceptance = []) {
  const actual = String(command || '').trim();
  if (!actual) return '';
  for (const item of acceptance) {
    const expected = String(item?.cmd || item?.command || '').trim();
    if (!expected) continue;
    const escaped = expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|[\\s;&|])${escaped}(?:$|[\\s;&|])`, 'i');
    if (re.test(actual)) return String(item.id || 'tests');
  }
  return '';
}

export function mergeAcceptance(state, configured = []) {
  const next = state || createEmptyState('default');
  if (!next.contract) next.contract = emptyContract();
  const list = Array.isArray(configured) ? configured : [];
  // The config file is the source of truth: when it declares acceptance, the session mirrors it
  // (so removing or changing a command in .zero-token.json takes effect immediately).
  const fresh = [];
  for (const item of list) {
    const cmd = String(item?.cmd || item?.command || '').trim().slice(0, 180);
    if (!cmd) continue;
    const id = String(item?.id || 'tests').slice(0, 40);
    const paths = normalizeAcceptancePaths(item?.paths);
    if (!fresh.some((entry) => entry.id === id && entry.cmd === cmd) && fresh.length < 8) {
      fresh.push({ id, cmd, ...(paths ? { paths } : {}) });
    }
  }
  if (fresh.length) next.contract.acceptance = fresh;
  return next;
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
      warns: 0,
      lastDecision: 'allow',
      lastReason: '',
    },
    contract: emptyContract(),
    pendingHint: '',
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
      warns: 0,
      lastDecision: 'allow',
      lastReason: '',
      ...(parsed.stopGate || {}),
    },
    contract: normalizeContract(parsed.contract),
    pendingHint: typeof parsed.pendingHint === 'string' ? parsed.pendingHint.slice(0, 240) : '',
  };
}

export function listHarnessSessions(opts = {}) {
  const dir = resolveHarnessDir(opts);
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const sessions = [];
  for (const name of names) {
    if (!name.startsWith('state-') || !name.endsWith('.json')) continue;
    const data = readJsonSafe(path.join(dir, name));
    if (!data || !data.sessionId) continue;
    sessions.push({
      sessionId: String(data.sessionId),
      cwd: String(data.cwd || ''),
      updatedAt: Number(data.updatedAt) || 0,
    });
  }
  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return sessions;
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
  const msys = String(filePath).match(/^\/([a-zA-Z]):?\/(.*)$/);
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
  next.stopGate.warns = 0;
  if (!next.contract) next.contract = emptyContract();
  next.contract.scope = Object.keys(next.dirtyFiles);
  // `touched` outlives proof: it remembers every file this chat edited, so accepted design proposals
  // anchored to that file can be tied to this chat even after the dirty flag is cleared.
  if (!next.contract.touched) next.contract.touched = {};
  next.contract.touched[rel] = now;
  const touchedKeys = Object.keys(next.contract.touched);
  if (touchedKeys.length > MAX_TOUCHED) {
    touchedKeys.sort((a, b) => next.contract.touched[a] - next.contract.touched[b]);
    for (const k of touchedKeys.slice(0, touchedKeys.length - MAX_TOUCHED)) delete next.contract.touched[k];
  }
  next.updatedAt = now;
  return next;
}

export function recordTestEvent(state, testOutcome = {}) {
  const next = state || createEmptyState('default');
  const now = typeof testOutcome.at === 'number' ? testOutcome.at : Date.now();
  const passed = Boolean(testOutcome.passed);
  const exitCode = typeof testOutcome.exitCode === 'number' ? testOutcome.exitCode : (passed ? 0 : 1);

  const command = String(testOutcome.command || '').slice(0, 180);
  next.lastTest = {
    command,
    passed,
    exitCode,
    at: now,
  };

  if (!next.contract) next.contract = emptyContract();
  const acceptanceId = String(testOutcome.acceptanceId || matchAcceptance(command, next.contract.acceptance) || '');
  const source = testOutcome.source === 'verifier' ? 'verifier' : 'observed_shell';
  const conclusive = testOutcome.conclusive !== false;
  const treeHash = testOutcome.treeHash ? String(testOutcome.treeHash).slice(0, 64) : '';
  next.contract.evidence.push({
    acceptanceId,
    command,
    passed: passed && conclusive,
    at: now,
    source,
    ...(treeHash ? { treeHash } : {}),
  });
  if (next.contract.evidence.length > 20) {
    next.contract.evidence.splice(0, next.contract.evidence.length - 20);
  }

  if (!conclusive) {
    next.lastTest.passed = false;
    next.lastTest.exitCode = exitCode == null ? null : exitCode;
    next.updatedAt = now;
    return next;
  }

  if (passed && acceptanceId) {
    const matched = (next.contract.acceptance || []).find((entry) => entry?.id === acceptanceId);
    const scope = next.contract.scope.length ? next.contract.scope : Object.keys(next.dirtyFiles);
    for (const file of scope) {
      const meta = next.dirtyFiles[file];
      if (meta && (meta.lastEditAt || 0) <= now && fileMatchesAcceptancePaths(file, matched?.paths)) {
        delete next.dirtyFiles[file];
        delete next.editFailCycles[file];
        delete next.thrashWarned[file];
      }
    }
    next.contract.scope = Object.keys(next.dirtyFiles);
    next.stopGate.blocks = 0;
    next.stopGate.warns = 0;
  } else if (!passed) {
    // Only files edited after the previous conclusive evidence count toward thrash.
    // Avoids attributing unrelated suite failures (e.g. flaky vision) to an earlier YAML edit.
    const prior = next.contract.evidence.slice(0, -1).filter((e) => e && e.at != null);
    const lastConclusiveAt = prior.reduce((max, e) => Math.max(max, e.at || 0), 0);
    for (const file of Object.keys(next.dirtyFiles)) {
      const meta = next.dirtyFiles[file];
      if ((meta?.lastEditAt || 0) > lastConclusiveAt) {
        next.editFailCycles[file] = (next.editFailCycles[file] || 0) + 1;
      }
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
    ...(payload.lastVerifiedTree ? { lastVerifiedTree: String(payload.lastVerifiedTree).slice(0, 64) } : {}),
    ...(payload.lastVerifiedCmd ? { lastVerifiedCmd: String(payload.lastVerifiedCmd).slice(0, 180) } : {}),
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
