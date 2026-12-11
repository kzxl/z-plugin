/**
 * Z-Probe SQLite WAL Store
 * Workspace-isolated Possibility DAG (PDAG), challenge ledger, test plans, and calibration logs.
 * Uses built-in node:sqlite (Node >= 22) with zero external dependencies.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { openSqlite, addMissingColumns } from './sqlite-store.mjs';

/**
 * Resolves the workspace-scoped SQLite path for z-probe without touching ~/.z-plugin/brain.sqlite.
 * @param {string} cwd
 * @returns {string}
 */
export function resolveDbPath(cwd = process.cwd()) {
  if (process.env.ZPROBE_DB_PATH) {
    return path.resolve(process.env.ZPROBE_DB_PATH);
  }
  if (process.env.ZPROBE_DATA_DIR) {
    return path.join(path.resolve(process.env.ZPROBE_DATA_DIR), 'probe.sqlite');
  }
  return path.join(path.resolve(cwd), '.z-probe', 'probe.sqlite');
}

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function safeParseJson(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    workspace TEXT NOT NULL,
    title TEXT NOT NULL,
    target_files TEXT NOT NULL,
    framework TEXT NOT NULL,
    status TEXT NOT NULL,
    snapshot_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    parent_ids TEXT NOT NULL,
    title TEXT NOT NULL,
    mechanism TEXT NOT NULL,
    axis_category TEXT NOT NULL,
    epistemic_class TEXT NOT NULL,
    producer_type TEXT NOT NULL,
    source_ref TEXT NOT NULL,
    assumptions TEXT NOT NULL,
    variables TEXT NOT NULL,
    falsification_criterion TEXT NOT NULL,
    severity REAL NOT NULL,
    novelty REAL NOT NULL,
    uncertainty_band TEXT NOT NULL,
    priority_score REAL NOT NULL,
    lifecycle TEXT NOT NULL,
    signature TEXT NOT NULL,
    trigrams TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS edges (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    relation TEXT NOT NULL,
    rationale TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS challenges (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    blind_envelope TEXT NOT NULL,
    hidden_assumption TEXT NOT NULL,
    counterexample TEXT NOT NULL,
    skeptic_notes TEXT NOT NULL,
    verdict TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS test_cases (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    framework TEXT NOT NULL,
    test_kind TEXT NOT NULL,
    title TEXT NOT NULL,
    failure_trigger TEXT NOT NULL,
    arrange TEXT NOT NULL,
    act TEXT NOT NULL,
    expected_red_signal TEXT NOT NULL,
    target_test_file TEXT NOT NULL,
    coverage_status TEXT NOT NULL,
    skeleton TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS calibration_log (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    axis_category TEXT NOT NULL,
    outcome TEXT NOT NULL,
    notes TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_nodes_session ON nodes(session_id);
  CREATE INDEX IF NOT EXISTS idx_edges_session ON edges(session_id);
  CREATE INDEX IF NOT EXISTS idx_challenges_node ON challenges(node_id);
  CREATE INDEX IF NOT EXISTS idx_tests_session ON test_cases(session_id);
  CREATE INDEX IF NOT EXISTS idx_cal_axis ON calibration_log(axis_category);
`;

function deserializeNode(row) {
  if (!row) return null;
  return {
    ...row,
    parent_ids: safeParseJson(row.parent_ids, []),
    assumptions: safeParseJson(row.assumptions, []),
    variables: safeParseJson(row.variables, {}),
    trigrams: safeParseJson(row.trigrams, {}),
    tail_risk_protected: Number(row.severity) >= 0.75 && row.lifecycle !== 'FALSIFIED'
  };
}

function ensureLocalGitExclude(cwd) {
  try {
    let dir = path.resolve(cwd);
    let repoRoot = null;
    let dotGit = null;
    while (true) {
      const candidate = path.join(dir, '.git');
      if (fs.existsSync(candidate)) {
        repoRoot = dir;
        dotGit = candidate;
        break;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    if (!dotGit || !repoRoot) return;

    let gitDir = dotGit;
    if (fs.statSync(dotGit).isFile()) {
      const content = fs.readFileSync(dotGit, 'utf8');
      const m = content.match(/^gitdir:\s*(.+)$/im);
      if (!m) return;
      gitDir = path.resolve(repoRoot, m[1].trim());
      const commonDirFile = path.join(gitDir, 'commondir');
      if (fs.existsSync(commonDirFile)) {
        const relCommon = fs.readFileSync(commonDirFile, 'utf8').trim();
        if (relCommon) gitDir = path.resolve(gitDir, relCommon);
      }
    }

    const entryRe = /^\s*\/?\.z-probe\/?\s*$/m;
    const gitignorePath = path.join(repoRoot, '.gitignore');
    if (fs.existsSync(gitignorePath) && entryRe.test(fs.readFileSync(gitignorePath, 'utf8'))) {
      return;
    }

    const infoDir = path.join(gitDir, 'info');
    const excludePath = path.join(infoDir, 'exclude');
    const existing = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, 'utf8') : '';
    if (entryRe.test(existing)) return;

    fs.mkdirSync(infoDir, { recursive: true });
    const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(excludePath, `${existing}${prefix}.z-probe/\n`, 'utf8');
  } catch {}
}

/**
 * Opens or initializes the workspace SQLite WAL database for z-probe.
 * @param {string} cwd
 */
export function openStore(cwd = process.cwd()) {
  const dbPath = resolveDbPath(cwd);
  if (!process.env.ZPROBE_DB_PATH && !process.env.ZPROBE_DATA_DIR) {
    ensureLocalGitExclude(cwd);
  }
  const db = openSqlite(dbPath, { busyTimeoutMs: 3000, foreignKeys: true });
  db.exec(SCHEMA_SQL);

  // Idempotent migration for advisor mode & context profile on existing probe.sqlite DBs
  addMissingColumns(db, 'sessions', {
    mode: "TEXT NOT NULL DEFAULT 'risk'",
    context_json: "TEXT NOT NULL DEFAULT '{}'"
  });

  function computeSnapshotHash(sessionId) {
    const nodes = listNodes(sessionId).map(({ trigrams, ...rest }) => rest);
    const edges = listEdges(sessionId);
    const canonical = JSON.stringify({ sessionId, nodes, edges });
    return crypto.createHash('sha256').update(canonical).digest('hex');
  }

  let txDepth = 0;
  let isClosed = false;
  const dirtySnapshots = new Set();

  function touchSessionSnapshot(sessionId) {
    if (txDepth > 0) {
      dirtySnapshots.add(sessionId);
      return null;
    }
    const hash = computeSnapshotHash(sessionId);
    db.prepare('UPDATE sessions SET snapshot_hash = ?, updated_at = ? WHERE id = ?')
      .run(hash, nowIso(), sessionId);
    return hash;
  }

  function transact(fn) {
    const isOuter = txDepth === 0;
    let committed = false;
    if (isOuter) {
      db.exec('BEGIN IMMEDIATE;');
    }
    txDepth += 1;
    try {
      const result = fn();
      if (isOuter) {
        const ts = nowIso();
        for (const sid of dirtySnapshots) {
          const hash = computeSnapshotHash(sid);
          db.prepare('UPDATE sessions SET snapshot_hash = ?, updated_at = ? WHERE id = ?')
            .run(hash, ts, sid);
        }
        dirtySnapshots.clear();
        db.exec('COMMIT;');
        committed = true;
      }
      return result;
    } catch (err) {
      if (isOuter && !committed) {
        dirtySnapshots.clear();
        try {
          db.exec('ROLLBACK;');
        } catch (rbErr) {
          if (!/no transaction is active/i.test(String(rbErr?.message || ''))) {
            throw rbErr;
          }
        }
      }
      throw err;
    } finally {
      txDepth = Math.max(0, txDepth - 1);
    }
  }

  function createSession({
    id,
    workspace,
    title,
    target_files = [],
    framework = 'node-assert',
    mode = 'risk',
    context_profile = {}
  }) {
    const sessionId = id || makeId('sess');
    const ts = nowIso();
    const sessionMode = mode === 'advisor' ? 'advisor' : 'risk';
    const contextJson = JSON.stringify(context_profile && typeof context_profile === 'object' ? context_profile : {});
    const initialHash = crypto.createHash('sha256').update(`${sessionId}:${ts}`).digest('hex');
    db.prepare(
      `INSERT INTO sessions (id, workspace, title, target_files, framework, status, snapshot_hash, mode, context_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`
    ).run(sessionId, workspace, title, JSON.stringify(target_files), framework, initialHash, sessionMode, contextJson, ts, ts);
    return getSession(sessionId);
  }

  function deserializeSession(row) {
    if (!row) return null;
    const { context_json, ...rest } = row;
    return {
      ...rest,
      mode: row.mode || 'risk',
      context_profile: safeParseJson(context_json, {}),
      target_files: safeParseJson(row.target_files, [])
    };
  }

  function getSession(sessionId) {
    const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
    return deserializeSession(row);
  }

  function listSessions(limit = 20) {
    const rows = db.prepare('SELECT * FROM sessions ORDER BY updated_at DESC LIMIT ?').all(limit);
    return rows.map(deserializeSession);
  }

  function insertNode(node) {
    const id = node.id || makeId('node');
    const ts = nowIso();
    db.prepare(
      `INSERT INTO nodes (
        id, session_id, parent_ids, title, mechanism, axis_category,
        epistemic_class, producer_type, source_ref, assumptions, variables,
        falsification_criterion, severity, novelty, uncertainty_band,
        priority_score, lifecycle, signature, trigrams, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      node.session_id,
      JSON.stringify(node.parent_ids || []),
      node.title,
      node.mechanism,
      node.axis_category,
      node.epistemic_class,
      node.producer_type,
      node.source_ref || '',
      JSON.stringify(node.assumptions || []),
      JSON.stringify(node.variables || {}),
      node.falsification_criterion || '',
      Number(node.severity ?? 0.5),
      Number(node.novelty ?? 1.0),
      node.uncertainty_band || 'MODERATE',
      Number(node.priority_score ?? 0.5),
      node.lifecycle || 'PROPOSED',
      node.signature || '',
      JSON.stringify(node.trigrams || {}),
      ts,
      ts
    );
    touchSessionSnapshot(node.session_id);
    return getNode(id);
  }

  function getNode(nodeId) {
    const row = db.prepare('SELECT * FROM nodes WHERE id = ?').get(nodeId);
    return deserializeNode(row);
  }

  function listNodes(sessionId) {
    const rows = db.prepare('SELECT * FROM nodes WHERE session_id = ? ORDER BY priority_score DESC, created_at ASC')
      .all(sessionId);
    return rows.map(deserializeNode);
  }

  function updateNodeLifecycle(nodeId, lifecycle, newPriorityScore = null) {
    const current = getNode(nodeId);
    if (!current) return null;
    const score = newPriorityScore === null ? current.priority_score : Number(newPriorityScore);
    db.prepare('UPDATE nodes SET lifecycle = ?, priority_score = ?, updated_at = ? WHERE id = ?')
      .run(lifecycle, score, nowIso(), nodeId);
    touchSessionSnapshot(current.session_id);
    return getNode(nodeId);
  }

  function insertEdge({ id, session_id, source_id, target_id, relation, rationale = '' }) {
    const edgeId = id || makeId('edge');
    const ts = nowIso();
    db.prepare(
      `INSERT INTO edges (id, session_id, source_id, target_id, relation, rationale, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(edgeId, session_id, source_id, target_id, relation, rationale, ts);
    touchSessionSnapshot(session_id);
    return db.prepare('SELECT * FROM edges WHERE id = ?').get(edgeId);
  }

  function listEdges(sessionId) {
    return db.prepare('SELECT * FROM edges WHERE session_id = ? ORDER BY created_at ASC').all(sessionId);
  }

  function insertChallenge({ session_id, node_id, blind_envelope, hidden_assumption = '', counterexample = '', skeptic_notes = '', verdict }) {
    const id = makeId('chal');
    const ts = nowIso();
    db.prepare(
      `INSERT INTO challenges (id, session_id, node_id, blind_envelope, hidden_assumption, counterexample, skeptic_notes, verdict, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, session_id, node_id, JSON.stringify(blind_envelope || {}), hidden_assumption, counterexample, skeptic_notes, verdict, ts);
    return {
      id,
      session_id,
      node_id,
      blind_envelope,
      hidden_assumption,
      counterexample,
      skeptic_notes,
      verdict,
      created_at: ts
    };
  }

  function listChallenges(sessionId, nodeId = null) {
    const rows = nodeId
      ? db.prepare('SELECT * FROM challenges WHERE session_id = ? AND node_id = ? ORDER BY created_at ASC').all(sessionId, nodeId)
      : db.prepare('SELECT * FROM challenges WHERE session_id = ? ORDER BY created_at ASC').all(sessionId);
    return rows.map((r) => ({ ...r, blind_envelope: safeParseJson(r.blind_envelope, {}) }));
  }

  function upsertTestCase(tc) {
    const id = tc.id || makeId('test');
    const ts = nowIso();
    db.prepare(
      `INSERT OR REPLACE INTO test_cases (
        id, session_id, node_id, framework, test_kind, title,
        failure_trigger, arrange, act, expected_red_signal,
        target_test_file, coverage_status, skeleton, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      tc.session_id,
      tc.node_id,
      tc.framework,
      tc.test_kind,
      tc.title,
      tc.failure_trigger,
      tc.arrange,
      tc.act,
      tc.expected_red_signal,
      tc.target_test_file || '',
      tc.coverage_status || 'UNCOVERED',
      tc.skeleton,
      tc.status || 'PLANNED',
      ts
    );
    return db.prepare('SELECT * FROM test_cases WHERE id = ?').get(id);
  }

  function listTestCases(sessionId) {
    return db.prepare('SELECT * FROM test_cases WHERE session_id = ? ORDER BY created_at ASC').all(sessionId);
  }

  function recordCalibration({ session_id, node_id, axis_category, outcome, notes = '' }) {
    const id = makeId('cal');
    const ts = nowIso();
    db.prepare(
      `INSERT INTO calibration_log (id, session_id, node_id, axis_category, outcome, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, session_id, node_id, axis_category, outcome, notes, ts);
    db.prepare('UPDATE test_cases SET status = ? WHERE session_id = ? AND node_id = ?')
      .run(outcome, session_id, node_id);
    return { id, session_id, node_id, axis_category, outcome, notes, created_at: ts };
  }

  function getCalibrationStats(axisCategory = null) {
    const rows = axisCategory
      ? db.prepare('SELECT axis_category, outcome, COUNT(*) as cnt FROM calibration_log WHERE axis_category = ? GROUP BY axis_category, outcome').all(axisCategory)
      : db.prepare('SELECT axis_category, outcome, COUNT(*) as cnt FROM calibration_log GROUP BY axis_category, outcome').all();
    const byAxis = {};
    for (const r of rows) {
      if (!byAxis[r.axis_category]) {
        byAxis[r.axis_category] = { caught_bug: 0, passed: 0, false_positive: 0, total: 0, precision_weight: 1.0 };
      }
      const entry = byAxis[r.axis_category];
      const key = String(r.outcome).toLowerCase();
      if (key in entry) entry[key] += Number(r.cnt);
      entry.total += Number(r.cnt);
    }
    for (const entry of Object.values(byAxis)) {
      const denom = entry.caught_bug + entry.false_positive;
      // Laplace-smoothed bug-yield weight in [0.6, 1.3]
      entry.precision_weight = denom === 0 ? 1.0 : Number((0.6 + 0.7 * ((entry.caught_bug + 1) / (denom + 2))).toFixed(3));
    }
    return byAxis;
  }

  function close() {
    if (isClosed) return;
    isClosed = true;
    if (db.isOpen !== false) {
      db.close();
    }
  }

  return {
    dbPath,
    createSession,
    getSession,
    listSessions,
    insertNode,
    getNode,
    listNodes,
    updateNodeLifecycle,
    insertEdge,
    listEdges,
    insertChallenge,
    listChallenges,
    upsertTestCase,
    listTestCases,
    recordCalibration,
    getCalibrationStats,
    computeSnapshotHash,
    transact,
    close
  };
}
