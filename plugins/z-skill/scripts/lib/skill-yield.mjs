import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const INFRA_ERROR_KINDS = new Set([
  'quota', 'auth', 'timeout', 'network', 'rate_limit', 'sandbox', 'infra', 'cancelled',
]);

export function resolveYieldDbPath(override = null) {
  if (override && String(override).trim()) return path.resolve(String(override));
  if (process.env.ZSKILL_YIELD_DB && process.env.ZSKILL_YIELD_DB.trim()) {
    return path.resolve(process.env.ZSKILL_YIELD_DB.trim());
  }
  return path.join(os.homedir(), '.z-plugin', 'skill-yield.sqlite');
}

function getColumnNames(db) {
  try {
    return new Set(db.prepare('PRAGMA table_info(skill_outcomes)').all().map((c) => c.name));
  } catch {
    return new Set();
  }
}

function ensureMigrations(db) {
  const cols = getColumnNames(db);
  if (!cols.has('co_equipped_count')) {
    db.exec('ALTER TABLE skill_outcomes ADD COLUMN co_equipped_count INTEGER NOT NULL DEFAULT 1;');
  }
  if (!cols.has('credit_weight')) {
    db.exec('ALTER TABLE skill_outcomes ADD COLUMN credit_weight REAL;');
  }
  if (!cols.has('skill_set_key')) {
    db.exec('ALTER TABLE skill_outcomes ADD COLUMN skill_set_key TEXT;');
  }
  if (!cols.has('skill_version')) {
    db.exec('ALTER TABLE skill_outcomes ADD COLUMN skill_version TEXT;');
  }
  if (!cols.has('selection_mode')) {
    db.exec("ALTER TABLE skill_outcomes ADD COLUMN selection_mode TEXT DEFAULT 'auto';");
  }
}

function openYieldDb(dbPath, { create = false } = {}) {
  const abs = resolveYieldDbPath(dbPath);
  if (!create && !fs.existsSync(abs)) return null;
  if (create) {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
  }
  const db = create ? new DatabaseSync(abs) : new DatabaseSync(abs, { readOnly: true });
  if (create) {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 3000;');
    db.exec(`
      CREATE TABLE IF NOT EXISTS skill_outcomes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        skill_id TEXT NOT NULL,
        job_id TEXT,
        repo_name TEXT,
        role TEXT,
        ext TEXT,
        passed INTEGER NOT NULL,
        verify_exit_code INTEGER,
        tokens_used INTEGER,
        co_equipped_count INTEGER NOT NULL DEFAULT 1,
        credit_weight REAL,
        skill_set_key TEXT,
        skill_version TEXT,
        selection_mode TEXT DEFAULT 'auto',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_skill_outcomes_skill ON skill_outcomes(skill_id, id DESC);
    `);
    ensureMigrations(db);
  }
  return db;
}

/**
 * Asymmetric attribution weight:
 * - pass: 1 / sqrt(k) (all equipped skills helped keep task green)
 * - fail: 1 / k       (OR-like failure: avoid falsely blaming a good co-equipped skill)
 */
export function computeAttributionWeight(coEquippedCount, passed) {
  const k = Math.max(1, Number(coEquippedCount) || 1);
  const raw = passed ? 1 / Math.sqrt(k) : 1 / k;
  return Number(raw.toFixed(4));
}

export function computeYieldAdjustment({ totalRuns = 0, passes = 0, rawRuns = null } = {}) {
  const gate = rawRuns !== null && rawRuns !== undefined ? Number(rawRuns) : Number(totalRuns);
  if (gate < 3) return 0;
  // Laplace-smoothed rate centered at 0.5, scaled to [-1.8, +1.8]
  const smoothed = (passes + 1.5) / (totalRuns + 3.0);
  const raw = (smoothed - 0.5) * 3.6;
  const clamped = Math.max(-1.8, Math.min(1.8, raw));
  return Number(clamped.toFixed(2));
}

export function recordSkillOutcome({
  skillIds = [],
  skillVersions = null,
  jobId = null,
  repoPath = '',
  role = '',
  allowedFiles = [],
  passed = false,
  verifyExitCode = null,
  tokensUsed = null,
  selectionMode = 'auto',
  errorKind = null,
  dbPath = null,
} = {}) {
  const cleanIds = [...new Set((skillIds || []).map((id) => String(id || '').trim().toLowerCase()).filter(Boolean))].sort();
  if (cleanIds.length === 0) return { recorded: 0, skillIds: [] };

  // Do not penalize skills for infrastructure failures (quota, auth, timeout, network, etc.)
  if (errorKind && INFRA_ERROR_KINDS.has(String(errorKind).trim().toLowerCase())) {
    return { recorded: 0, skillIds: cleanIds, skippedReason: `infra:${errorKind}` };
  }

  const repoName = repoPath ? path.basename(path.resolve(String(repoPath))) : '';
  const firstFile = Array.isArray(allowedFiles) && allowedFiles.length > 0 ? String(allowedFiles[0]) : '';
  const ext = firstFile ? path.extname(firstFile).toLowerCase() : '';
  const createdAt = new Date().toISOString();
  const passInt = passed ? 1 : 0;
  const k = cleanIds.length;
  const weight = computeAttributionWeight(k, Boolean(passed));
  const skillSetKey = cleanIds.join('+');
  const mode = selectionMode === 'explicit' ? 'explicit' : 'auto';

  let db;
  try {
    db = openYieldDb(dbPath, { create: true });
    const stmt = db.prepare(`
      INSERT INTO skill_outcomes (
        skill_id, job_id, repo_name, role, ext, passed, verify_exit_code, tokens_used,
        co_equipped_count, credit_weight, skill_set_key, skill_version, selection_mode, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    db.exec('BEGIN');
    try {
      for (const skillId of cleanIds) {
        const ver = skillVersions && typeof skillVersions === 'object' ? skillVersions[skillId] || null : null;
        stmt.run(
          skillId,
          jobId ? String(jobId) : null,
          repoName || null,
          role ? String(role).toLowerCase() : null,
          ext || null,
          passInt,
          verifyExitCode !== null && verifyExitCode !== undefined ? Number(verifyExitCode) : null,
          tokensUsed !== null && tokensUsed !== undefined ? Number(tokensUsed) : null,
          k,
          weight,
          skillSetKey,
          ver ? String(ver) : null,
          mode,
          createdAt,
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return { recorded: cleanIds.length, skillIds: cleanIds, coEquippedCount: k, weight };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close error
    }
  }
}

export function getSkillYieldStats({ dbPath = null, minRuns = 0 } = {}) {
  let db;
  try {
    db = openYieldDb(dbPath, { create: false });
    if (!db) {
      return { byId: new Map(), items: [], totalOutcomes: 0, topPerformers: [], needsTuning: [], toxicPairs: [] };
    }
    const tableRow = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'skill_outcomes'")
      .get();
    if (!tableRow) {
      return { byId: new Map(), items: [], totalOutcomes: 0, topPerformers: [], needsTuning: [], toxicPairs: [] };
    }

    const cols = getColumnNames(db);
    const hasWeight = cols.has('credit_weight');
    const hasSetKey = cols.has('skill_set_key') && cols.has('co_equipped_count');

    const rows = hasWeight
      ? db.prepare(`
          SELECT
            skill_id,
            COUNT(*) AS raw_runs,
            SUM(CASE WHEN passed = 1 THEN 1 ELSE 0 END) AS raw_passes,
            SUM(COALESCE(credit_weight, 1.0)) AS w_runs,
            SUM(CASE WHEN passed = 1 THEN COALESCE(credit_weight, 1.0) ELSE 0 END) AS w_passes,
            MAX(created_at) AS last_used_at
          FROM skill_outcomes
          GROUP BY skill_id
          ORDER BY raw_runs DESC, raw_passes DESC
        `).all()
      : db.prepare(`
          SELECT
            skill_id,
            COUNT(*) AS raw_runs,
            SUM(CASE WHEN passed = 1 THEN 1 ELSE 0 END) AS raw_passes,
            COUNT(*) AS w_runs,
            SUM(CASE WHEN passed = 1 THEN 1 ELSE 0 END) AS w_passes,
            MAX(created_at) AS last_used_at
          FROM skill_outcomes
          GROUP BY skill_id
          ORDER BY raw_runs DESC, raw_passes DESC
        `).all();

    const byId = new Map();
    const items = [];
    let totalOutcomes = 0;

    for (const r of rows) {
      const skillId = String(r.skill_id);
      const totalRuns = Number(r.raw_runs) || 0;
      const passes = Number(r.raw_passes) || 0;
      const fails = Math.max(0, totalRuns - passes);
      const weightedRuns = Number((Number(r.w_runs) || 0).toFixed(3));
      const weightedPasses = Number((Number(r.w_passes) || 0).toFixed(3));
      totalOutcomes += totalRuns;
      const passRate = totalRuns > 0 ? Math.round((passes / totalRuns) * 100) : 0;
      const weightedPassRate = weightedRuns > 0 ? Math.round((weightedPasses / weightedRuns) * 100) : 0;
      const yieldDelta = computeYieldAdjustment({ totalRuns: weightedRuns, passes: weightedPasses, rawRuns: totalRuns });
      const needsTuning = totalRuns >= 4 && passRate < 50;
      const item = {
        skillId,
        totalRuns,
        passes,
        fails,
        weightedRuns,
        weightedPasses,
        passRate,
        weightedPassRate,
        yieldDelta,
        needsTuning,
        lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
      };
      byId.set(skillId, item);
      if (totalRuns >= minRuns) {
        items.push(item);
      }
    }

    // Detect toxic pairs: pair co-fails >= 60% over >= 4 runs while each member passes >= 60% solo
    const toxicPairs = [];
    if (hasSetKey) {
      const soloRows = db.prepare(`
        SELECT skill_id, COUNT(*) AS runs, SUM(CASE WHEN passed = 1 THEN 1 ELSE 0 END) AS passes
        FROM skill_outcomes
        WHERE co_equipped_count = 1
        GROUP BY skill_id
      `).all();
      const soloRate = new Map();
      for (const s of soloRows) {
        const runs = Number(s.runs) || 0;
        if (runs > 0) soloRate.set(String(s.skill_id), (Number(s.passes) || 0) / runs);
      }

      const pairRows = db.prepare(`
        SELECT skill_set_key, COUNT(DISTINCT COALESCE(job_id, CAST(id AS TEXT))) AS runs,
               SUM(CASE WHEN passed = 0 THEN 1 ELSE 0 END) AS fail_rows,
               COUNT(*) AS total_rows
        FROM skill_outcomes
        WHERE co_equipped_count = 2 AND skill_set_key IS NOT NULL
        GROUP BY skill_set_key
      `).all();
      for (const pr of pairRows) {
        const runs = Number(pr.runs) || 0;
        const totalRows = Number(pr.total_rows) || 0;
        const failRate = totalRows > 0 ? (Number(pr.fail_rows) || 0) / totalRows : 0;
        if (runs >= 4 && failRate >= 0.6) {
          const [a, b] = String(pr.skill_set_key).split('+');
          if (a && b && (soloRate.get(a) ?? 0) >= 0.6 && (soloRate.get(b) ?? 0) >= 0.6) {
            toxicPairs.push({
              skills: [a, b],
              runs,
              failRate: Math.round(failRate * 100),
              suggestion: `Consider declaring conflicts_with between '${a}' and '${b}'.`,
            });
          }
        }
      }
    }

    const topPerformers = items
      .filter((i) => i.totalRuns >= 3 && i.yieldDelta > 0)
      .sort((a, b) => b.yieldDelta - a.yieldDelta || b.totalRuns - a.totalRuns)
      .slice(0, 10);

    const needsTuning = items
      .filter((i) => i.needsTuning)
      .sort((a, b) => a.passRate - b.passRate || b.totalRuns - a.totalRuns);

    return { byId, items, totalOutcomes, topPerformers, needsTuning, toxicPairs };
  } catch {
    return { byId: new Map(), items: [], totalOutcomes: 0, topPerformers: [], needsTuning: [], toxicPairs: [] };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close error
    }
  }
}
