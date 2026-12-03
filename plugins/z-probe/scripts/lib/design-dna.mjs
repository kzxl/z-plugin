/**
 * Z-Probe Cross-App Design DNA Store
 * Persists learned design preferences, anti-preferences, scope narrowings, and
 * decision telemetry in an isolated SQLite WAL database (~/.z-plugin/z-probe-design-dna.sqlite).
 * Zero external dependencies; never modifies brain.sqlite.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { buildTrigrams, trigramCosine } from './epistemic.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS dna_atoms (
    id TEXT PRIMARY KEY,
    pattern_key TEXT NOT NULL,
    archetype TEXT NOT NULL,
    polarity TEXT NOT NULL,
    title TEXT NOT NULL,
    rationale TEXT NOT NULL,
    scope_platform TEXT NOT NULL,
    scope_audience TEXT NOT NULL,
    scope_risk TEXT NOT NULL,
    excluded_contexts TEXT NOT NULL,
    status TEXT NOT NULL,
    evidence_count INTEGER NOT NULL,
    accept_count INTEGER NOT NULL,
    modify_count INTEGER NOT NULL,
    defer_count INTEGER NOT NULL,
    reject_bloat_count INTEGER NOT NULL,
    reject_context_count INTEGER NOT NULL,
    source_workspaces TEXT NOT NULL,
    trigrams TEXT NOT NULL,
    last_reinforced_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_dna_atom_unique
    ON dna_atoms(pattern_key, archetype, polarity);
  CREATE INDEX IF NOT EXISTS idx_dna_atom_archetype ON dna_atoms(archetype);
  CREATE INDEX IF NOT EXISTS idx_dna_atom_polarity ON dna_atoms(polarity);
  CREATE INDEX IF NOT EXISTS idx_dna_atom_status ON dna_atoms(status);

  CREATE TABLE IF NOT EXISTS dna_events (
    id TEXT PRIMARY KEY,
    atom_id TEXT,
    workspace TEXT NOT NULL,
    session_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    archetype TEXT NOT NULL,
    pattern_key TEXT NOT NULL,
    outcome TEXT NOT NULL,
    context_key TEXT NOT NULL,
    user_delta TEXT NOT NULL,
    notes TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_dna_events_atom ON dna_events(atom_id);
  CREATE INDEX IF NOT EXISTS idx_dna_events_outcome ON dna_events(outcome);
`;

const COMPATIBLE_PLATFORM_PAIRS = new Set([
  'desktop_erp:web_saas',
  'web_saas:desktop_erp',
  'cli:api_lib',
  'api_lib:cli',
  'web_saas:mobile',
  'mobile:web_saas'
]);

const COMPATIBLE_AUDIENCE_PAIRS = new Set([
  'operator:developer',
  'developer:operator'
]);

const CONFLICT_AUDIENCE_PAIRS = new Set([
  'operator:public_consumer',
  'public_consumer:operator',
  'developer:public_consumer',
  'public_consumer:developer'
]);

const TOKEN_SYNONYMS = Object.freeze({
  search: 'filter',
  table: 'grid',
  popup: 'modal',
  dialog: 'modal',
  shortcut: 'keyboard',
  hotkey: 'keyboard',
  bar: 'toolbar',
  row: 'grid',
  rows: 'grid',
  toast: 'undo',
  confirm: 'confirm'
});

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'add', 'use', 'on', 'in',
  'to', 'of', 'a', 'an', 'by', 'from', 'over', 'into'
]);

/**
 * Normalizes design pattern text/keys into a canonical token Set for synonym-tolerant matching.
 * @param {string} text
 * @returns {Set<string>}
 */
export function tokenizeDesignText(text) {
  const parts = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const out = new Set();
  for (const raw of parts) {
    if (raw.length < 2 || STOP_WORDS.has(raw)) continue;
    out.add(TOKEN_SYNONYMS[raw] || raw);
  }
  return out;
}

/**
 * Computes Jaccard similarity in [0, 1] between two token sets.
 * @param {Set<string>} setA
 * @param {Set<string>} setB
 * @returns {number}
 */
export function tokenJaccard(setA, setB) {
  if (!setA || !setB || setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const tok of setA) {
    if (setB.has(tok)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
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

function normalizeContextProfile(contextProfile = {}) {
  return {
    platform: String(contextProfile?.platform || 'any').trim().toLowerCase() || 'any',
    audience: String(contextProfile?.audience || 'any').trim().toLowerCase() || 'any',
    risk_profile: String(contextProfile?.risk_profile || 'operational').trim().toLowerCase() || 'operational'
  };
}

function normalizePatternKey(rawKey, fallbackTitle = '') {
  const base = String(rawKey || fallbackTitle || 'unnamed_pattern')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base || 'unnamed_pattern';
}

function normalizeArchetype(raw) {
  const clean = String(raw || 'GENERAL').trim().toUpperCase();
  return clean || 'GENERAL';
}

/**
 * Resolves the global cross-app Design DNA SQLite database path.
 * Never touches ~/.z-plugin/brain.sqlite.
 * @param {string} [overridePath]
 * @returns {string}
 */
export function resolveDnaDbPath(overridePath = null) {
  if (overridePath) {
    return path.resolve(overridePath);
  }
  if (process.env.ZPROBE_DNA_PATH) {
    return path.resolve(process.env.ZPROBE_DNA_PATH);
  }
  return path.join(os.homedir(), '.z-plugin', 'z-probe-design-dna.sqlite');
}

function deserializeAtom(row) {
  if (!row) return null;
  return {
    ...row,
    excluded_contexts: safeParseJson(row.excluded_contexts, []),
    source_workspaces: safeParseJson(row.source_workspaces, []),
    trigrams: safeParseJson(row.trigrams, {})
  };
}

function computePlatformFactor(sourcePlatform, targetPlatform) {
  const src = String(sourcePlatform || 'any').toLowerCase();
  const dst = String(targetPlatform || 'any').toLowerCase();
  if (src === 'any' || dst === 'any' || src === dst) return 1.0;
  if (COMPATIBLE_PLATFORM_PAIRS.has(`${src}:${dst}`)) return 0.65;
  return 0.35;
}

function computeAudienceFactor(sourceAudience, targetAudience) {
  const src = String(sourceAudience || 'any').toLowerCase();
  const dst = String(targetAudience || 'any').toLowerCase();
  if (src === 'any' || dst === 'any' || src === dst) return 1.0;
  if (COMPATIBLE_AUDIENCE_PAIRS.has(`${src}:${dst}`)) return 0.7;
  if (CONFLICT_AUDIENCE_PAIRS.has(`${src}:${dst}`)) return 0.25;
  return 0.5;
}

/**
 * Computes context-aware transfer score and compatibility classification for a Design DNA atom.
 * @param {object} atom
 * @param {object} targetContext
 * @param {number} [nowMs]
 */
export function computeTransferScore(atom, targetContext = {}, nowMs = Date.now()) {
  const target = normalizeContextProfile(targetContext);
  const contextKey = `${target.platform}:${target.audience}`;
  const excluded = Array.isArray(atom?.excluded_contexts) ? atom.excluded_contexts : [];

  if (excluded.includes(contextKey)) {
    return {
      score: 0,
      compatibility: 'BLOCKED_BY_SCOPE',
      reason: 'Explicitly narrowed out for this platform/audience'
    };
  }

  const platformFactor = computePlatformFactor(atom?.scope_platform, target.platform);
  const audienceFactor = computeAudienceFactor(atom?.scope_audience, target.audience);
  const statusFactor = atom?.status === 'CANDIDATE' ? 0.55 : 1.0;

  const reinforcedMs = Date.parse(atom?.last_reinforced_at || atom?.updated_at || '') || nowMs;
  const daysSinceReinforced = Math.max(0, (nowMs - reinforcedMs) / (1000 * 60 * 60 * 24));
  const timeDecay = Math.max(0.4, Math.exp(-daysSinceReinforced / 180));

  const score = Number((platformFactor * audienceFactor * statusFactor * timeDecay).toFixed(4));
  const compatibility =
    score >= 0.75 ? 'DIRECT_TRANSFER' : score >= 0.4 ? 'PRINCIPLE_TRANSFER' : 'WEAK_CONTEXT_FIT';

  return {
    score,
    compatibility,
    reason: `platform=${platformFactor}, audience=${audienceFactor}, status=${statusFactor}, decay=${timeDecay.toFixed(2)}`
  };
}

/**
 * Optionally reads design/architecture decisions from z-brain for cold-start priors.
 * Degrades cleanly to [] when z-brain is absent or uninitialized.
 * @param {string} cwd
 * @param {string} query
 */
export async function fetchOptionalBrainDesignDecisions(cwd, query = '') {
  try {
    const searchUrl = pathToFileURL(
      path.resolve(__dirname, '..', '..', '..', 'z-brain', 'scripts', 'lib', 'search.mjs')
    ).href;
    const mod = await import(searchUrl);
    if (typeof mod.searchKnowledge === 'function') {
      const combinedQuery = `${String(query || '').trim()} decision design UI CLI`.trim();
      const atoms = mod.searchKnowledge({ query: combinedQuery, limit: 3, workspace: cwd }) || [];
      return atoms.slice(0, 3).map((a) => ({
        id: a.id,
        question: String(a.question || '').slice(0, 120),
        answer: String(a.gotcha_fix || a.answer || '').slice(0, 160),
        tags: Array.isArray(a.tags) ? a.tags.slice(0, 5) : []
      }));
    }
  } catch {}
  return [];
}

/**
 * Opens or initializes the cross-app Design DNA SQLite store.
 * @param {string} [overridePath]
 */
export function openDesignDnaStore(overridePath = null) {
  const dbPath = resolveDnaDbPath(overridePath);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 3000;');
  db.exec(SCHEMA_SQL);

  let isClosed = false;
  let txDepth = 0;

  function transact(fn) {
    const isOuter = txDepth === 0;
    let committed = false;
    if (isOuter) db.exec('BEGIN IMMEDIATE;');
    txDepth += 1;
    try {
      const res = fn();
      if (isOuter) {
        db.exec('COMMIT;');
        committed = true;
      }
      return res;
    } catch (err) {
      if (isOuter && !committed) {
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

  function getAtomByKey(patternKey, archetype, polarity) {
    const row = db
      .prepare('SELECT * FROM dna_atoms WHERE pattern_key = ? AND archetype = ? AND polarity = ?')
      .get(patternKey, archetype, polarity);
    return deserializeAtom(row);
  }

  function getAtomById(id) {
    const row = db.prepare('SELECT * FROM dna_atoms WHERE id = ?').get(id);
    return deserializeAtom(row);
  }

  function listAllAtoms() {
    return db.prepare('SELECT * FROM dna_atoms ORDER BY updated_at DESC').all().map(deserializeAtom);
  }

  function upsertAtom({
    pattern_key,
    archetype,
    polarity,
    title,
    rationale,
    contextProfile,
    workspace,
    explicit_rule = false,
    countField = null
  }) {
    const normKey = normalizePatternKey(pattern_key, title);
    const normArch = normalizeArchetype(archetype);
    const normCtx = normalizeContextProfile(contextProfile);
    const contextKey = `${normCtx.platform}:${normCtx.audience}`;
    const ts = nowIso();
    const existing = getAtomByKey(normKey, normArch, polarity);

    if (!existing) {
      const id = makeId('dna');
      const evidenceCount = 1;
      const status = explicit_rule ? 'ACTIVE' : 'CANDIDATE';
      const workspaces = workspace ? [workspace] : [];
      const trigrams = buildTrigrams(`${normKey} ${title || ''} ${rationale || ''}`);

      const counts = {
        accept_count: countField === 'accept_count' ? 1 : 0,
        modify_count: countField === 'modify_count' ? 1 : 0,
        defer_count: countField === 'defer_count' ? 1 : 0,
        reject_bloat_count: countField === 'reject_bloat_count' ? 1 : 0,
        reject_context_count: countField === 'reject_context_count' ? 1 : 0
      };

      db.prepare(
        `INSERT INTO dna_atoms (
          id, pattern_key, archetype, polarity, title, rationale,
          scope_platform, scope_audience, scope_risk, excluded_contexts, status,
          evidence_count, accept_count, modify_count, defer_count, reject_bloat_count, reject_context_count,
          source_workspaces, trigrams, last_reinforced_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        normKey,
        normArch,
        polarity,
        String(title || normKey).trim(),
        String(rationale || '').trim(),
        normCtx.platform,
        normCtx.audience,
        normCtx.risk_profile,
        JSON.stringify([]),
        status,
        evidenceCount,
        counts.accept_count,
        counts.modify_count,
        counts.defer_count,
        counts.reject_bloat_count,
        counts.reject_context_count,
        JSON.stringify(workspaces),
        JSON.stringify(trigrams),
        ts,
        ts,
        ts
      );
      return getAtomById(id);
    }

    const nextEvidence = existing.evidence_count + 1;
    const prevExcluded = Array.isArray(existing.excluded_contexts) ? existing.excluded_contexts : [];
    const nextExcluded = prevExcluded.filter((c) => c !== contextKey);
    let nextStatus = existing.status;
    if (nextStatus === 'CANDIDATE' && (nextEvidence >= 2 || explicit_rule === true)) {
      nextStatus = 'ACTIVE';
    } else if (nextStatus === 'NARROWED' && nextExcluded.length === 0 && (nextEvidence >= 2 || explicit_rule === true)) {
      nextStatus = 'ACTIVE';
    }
    const nextWorkspaces = Array.isArray(existing.source_workspaces) ? [...existing.source_workspaces] : [];
    if (workspace && !nextWorkspaces.includes(workspace)) {
      nextWorkspaces.push(workspace);
    }

    const nextTitle = String(title || existing.title).trim();
    const nextRationale = String(rationale || existing.rationale).trim();
    const nextTrigrams = buildTrigrams(`${normKey} ${nextTitle} ${nextRationale}`);

    const nextCounts = {
      accept_count: existing.accept_count + (countField === 'accept_count' ? 1 : 0),
      modify_count: existing.modify_count + (countField === 'modify_count' ? 1 : 0),
      defer_count: existing.defer_count + (countField === 'defer_count' ? 1 : 0),
      reject_bloat_count: existing.reject_bloat_count + (countField === 'reject_bloat_count' ? 1 : 0),
      reject_context_count: existing.reject_context_count + (countField === 'reject_context_count' ? 1 : 0)
    };

    db.prepare(
      `UPDATE dna_atoms SET
        title = ?, rationale = ?, excluded_contexts = ?, status = ?, evidence_count = ?,
        accept_count = ?, modify_count = ?, defer_count = ?, reject_bloat_count = ?, reject_context_count = ?,
        source_workspaces = ?, trigrams = ?, last_reinforced_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextTitle,
      nextRationale,
      JSON.stringify(nextExcluded),
      nextStatus,
      nextEvidence,
      nextCounts.accept_count,
      nextCounts.modify_count,
      nextCounts.defer_count,
      nextCounts.reject_bloat_count,
      nextCounts.reject_context_count,
      JSON.stringify(nextWorkspaces),
      JSON.stringify(nextTrigrams),
      ts,
      ts,
      existing.id
    );
    return getAtomById(existing.id);
  }

  function queryDesignPriors({ archetypes = [], contextProfile = {}, limit = 5 } = {}) {
    const archList = [...new Set([...(Array.isArray(archetypes) ? archetypes : []).map(normalizeArchetype), 'GENERAL'])];
    const placeholders = archList.map(() => '?').join(', ');
    const rows = db
      .prepare(`SELECT * FROM dna_atoms WHERE archetype IN (${placeholders})`)
      .all(...archList)
      .map(deserializeAtom);

    const prefer = [];
    const avoid = [];
    let blockedByScope = 0;

    for (const atom of rows) {
      const transfer = computeTransferScore(atom, contextProfile);
      if (transfer.compatibility === 'BLOCKED_BY_SCOPE' || transfer.score <= 0) {
        blockedByScope += 1;
        continue;
      }
      const item = {
        atom_id: atom.id,
        pattern_key: atom.pattern_key,
        archetype: atom.archetype,
        polarity: atom.polarity,
        title: atom.title,
        rationale: atom.rationale,
        status: atom.status,
        scope: {
          platform: atom.scope_platform,
          audience: atom.scope_audience,
          risk_profile: atom.scope_risk
        },
        evidence_count: atom.evidence_count,
        source_workspaces_count: atom.source_workspaces.length,
        transfer_score: transfer.score,
        compatibility: transfer.compatibility
      };
      if (atom.polarity === 'AVOID') {
        avoid.push(item);
      } else {
        prefer.push(item);
      }
    }

    prefer.sort((a, b) => b.transfer_score - a.transfer_score || b.evidence_count - a.evidence_count);
    avoid.sort((a, b) => b.transfer_score - a.transfer_score || b.evidence_count - a.evidence_count);

    return {
      prefer: prefer.slice(0, limit),
      avoid: avoid.slice(0, limit),
      blocked_by_scope: blockedByScope
    };
  }

  function matchProposalAgainstDna({
    pattern_key = '',
    archetype = 'GENERAL',
    title = '',
    mechanism = '',
    contextProfile = {}
  } = {}) {
    const normKey = pattern_key ? normalizePatternKey(pattern_key, title) : '';
    const normArch = normalizeArchetype(archetype);
    const archCandidates = normArch === 'GENERAL' ? ['GENERAL'] : [normArch, 'GENERAL'];
    const placeholders = archCandidates.map(() => '?').join(', ');
    const atoms = normKey
      ? db
          .prepare(`SELECT * FROM dna_atoms WHERE archetype IN (${placeholders}) OR pattern_key = ?`)
          .all(...archCandidates, normKey)
          .map(deserializeAtom)
      : db
          .prepare(`SELECT * FROM dna_atoms WHERE archetype IN (${placeholders})`)
          .all(...archCandidates)
          .map(deserializeAtom);

    const candidateTrigrams = buildTrigrams(`${normKey} ${title || ''} ${mechanism || ''}`);
    const candidateTokens = tokenizeDesignText(`${normKey} ${title || ''}`);
    const matchedPrefer = [];
    const matchedAvoid = [];

    for (const atom of atoms) {
      const exactKey = Boolean(normKey && atom.pattern_key === normKey);
      const sim = exactKey ? 1.0 : trigramCosine(candidateTrigrams, atom.trigrams);
      const jaccard = exactKey
        ? 1.0
        : tokenJaccard(candidateTokens, tokenizeDesignText(`${atom.pattern_key} ${atom.title}`));
      if (!exactKey && sim < 0.65 && jaccard < 0.5) continue;

      const transfer = computeTransferScore(atom, contextProfile);
      if (transfer.score <= 0) continue;

      const matchType = exactKey
        ? 'EXACT_PATTERN_KEY'
        : sim >= 0.65
          ? 'TRIGRAM_SIMILARITY'
          : 'TOKEN_OVERLAP';

      const hit = {
        atom_id: atom.id,
        pattern_key: atom.pattern_key,
        archetype: atom.archetype,
        polarity: atom.polarity,
        title: atom.title,
        match_type: matchType,
        similarity: Number(Math.max(sim, jaccard).toFixed(4)),
        transfer_score: transfer.score,
        compatibility: transfer.compatibility
      };
      if (atom.polarity === 'AVOID') {
        matchedAvoid.push(hit);
      } else {
        matchedPrefer.push(hit);
      }
    }

    matchedPrefer.sort((a, b) => b.transfer_score - a.transfer_score);
    matchedAvoid.sort((a, b) => b.transfer_score - a.transfer_score);

    const warnings = [];
    let scoreDelta = 0;

    const bestAvoid = matchedAvoid[0];
    if (bestAvoid && bestAvoid.transfer_score >= 0.3) {
      warnings.push('MATCHES_LEARNED_ANTI_PREFERENCE');
      scoreDelta -= 0.45 * bestAvoid.transfer_score;
    }

    const bestPrefer = matchedPrefer[0];
    if (bestPrefer && bestPrefer.transfer_score >= 0.3) {
      scoreDelta += 0.25 * bestPrefer.transfer_score;
    }

    return {
      matched_prefer: matchedPrefer,
      matched_avoid: matchedAvoid,
      score_delta: Number(scoreDelta.toFixed(4)),
      warnings
    };
  }

  function insertEvent({
    atom_id = null,
    workspace = '',
    session_id = '',
    node_id = '',
    archetype = 'GENERAL',
    pattern_key = '',
    outcome,
    context_key = 'any:any',
    user_delta = '',
    notes = ''
  }) {
    const id = makeId('dna_evt');
    const ts = nowIso();
    db.prepare(
      `INSERT INTO dna_events (
        id, atom_id, workspace, session_id, node_id, archetype, pattern_key,
        outcome, context_key, user_delta, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      atom_id,
      String(workspace || ''),
      String(session_id || ''),
      String(node_id || ''),
      normalizeArchetype(archetype),
      normalizePatternKey(pattern_key),
      outcome,
      context_key,
      String(user_delta || ''),
      String(notes || ''),
      ts
    );
    return db.prepare('SELECT * FROM dna_events WHERE id = ?').get(id);
  }

  function excludeContextOnAtom(atom, contextKey) {
    if (!atom) return null;
    const excluded = Array.isArray(atom.excluded_contexts) ? [...atom.excluded_contexts] : [];
    if (!excluded.includes(contextKey)) {
      excluded.push(contextKey);
    }
    const ts = nowIso();
    db.prepare(
      `UPDATE dna_atoms SET
        excluded_contexts = ?,
        status = 'NARROWED',
        updated_at = ?
       WHERE id = ?`
    ).run(JSON.stringify(excluded), ts, atom.id);
    return getAtomById(atom.id);
  }

  function recordDecision({
    workspace = '',
    session_id = '',
    node_id = '',
    archetype = 'GENERAL',
    pattern_key = '',
    title = '',
    rationale = '',
    outcome = 'ACCEPTED',
    contextProfile = {},
    user_delta = '',
    modified_pattern_key = '',
    explicit_rule = false,
    notes = ''
  } = {}) {
    const normArch = normalizeArchetype(archetype);
    const normKey = normalizePatternKey(pattern_key, title);
    const normCtx = normalizeContextProfile(contextProfile);
    const contextKey = `${normCtx.platform}:${normCtx.audience}`;

    return transact(() => {
      let updatedAtom = null;
      let action = 'EVENT_ONLY';

      if (outcome === 'ACCEPTED') {
        updatedAtom = upsertAtom({
          pattern_key: normKey,
          archetype: normArch,
          polarity: 'PREFER',
          title: title || normKey,
          rationale: rationale || notes,
          contextProfile: normCtx,
          workspace,
          explicit_rule,
          countField: 'accept_count'
        });
        if (updatedAtom && updatedAtom.status !== 'CANDIDATE') {
          const conflictingAvoid = getAtomByKey(normKey, normArch, 'AVOID');
          if (conflictingAvoid) {
            excludeContextOnAtom(conflictingAvoid, contextKey);
          }
        }
        action = 'REINFORCED_PREFER';
      } else if (outcome === 'ACCEPTED_MODIFIED') {
        const origPrefer = getAtomByKey(normKey, normArch, 'PREFER');
        if (origPrefer) {
          const ts = nowIso();
          db.prepare('UPDATE dna_atoms SET modify_count = modify_count + 1, updated_at = ? WHERE id = ?')
            .run(ts, origPrefer.id);
        }
        const refinedKey = normalizePatternKey(modified_pattern_key || `${normKey}_refined`, title);
        const deltaRationale = String(user_delta || notes || rationale || '').trim();
        updatedAtom = upsertAtom({
          pattern_key: refinedKey,
          archetype: normArch,
          polarity: 'PREFER',
          title: title ? `${title} (Refined)` : refinedKey,
          rationale: deltaRationale,
          contextProfile: normCtx,
          workspace,
          explicit_rule,
          countField: 'accept_count'
        });
        action = 'LEARNED_REFINED_PREFER';
      } else if (outcome === 'DEFERRED') {
        const existingPrefer = getAtomByKey(normKey, normArch, 'PREFER');
        if (existingPrefer) {
          const ts = nowIso();
          db.prepare('UPDATE dna_atoms SET defer_count = defer_count + 1, updated_at = ? WHERE id = ?')
            .run(ts, existingPrefer.id);
          updatedAtom = getAtomById(existingPrefer.id);
          action = 'DEFERRED_WITHOUT_PENALTY';
        } else {
          action = 'DEFERRED_NO_PENALTY_LOGGED';
        }
      } else if (outcome === 'REJECTED_CONTEXT') {
        const existingPrefer = getAtomByKey(normKey, normArch, 'PREFER');
        if (existingPrefer) {
          const excluded = Array.isArray(existingPrefer.excluded_contexts)
            ? [...existingPrefer.excluded_contexts]
            : [];
          if (!excluded.includes(contextKey)) {
            excluded.push(contextKey);
          }
          const ts = nowIso();
          db.prepare(
            `UPDATE dna_atoms SET
              excluded_contexts = ?,
              reject_context_count = reject_context_count + 1,
              status = 'NARROWED',
              updated_at = ?
             WHERE id = ?`
          ).run(JSON.stringify(excluded), ts, existingPrefer.id);
          updatedAtom = getAtomById(existingPrefer.id);
          action = 'NARROWED_SCOPE';
        } else {
          action = 'CONTEXT_MISMATCH_LOGGED';
        }
      } else if (outcome === 'REJECTED_BLOAT') {
        updatedAtom = upsertAtom({
          pattern_key: normKey,
          archetype: normArch,
          polarity: 'AVOID',
          title: title || normKey,
          rationale: rationale || notes || 'Rejected as bloat/over-engineering',
          contextProfile: normCtx,
          workspace,
          explicit_rule,
          countField: 'reject_bloat_count'
        });
        if (updatedAtom && updatedAtom.status !== 'CANDIDATE') {
          const conflictingPrefer = getAtomByKey(normKey, normArch, 'PREFER');
          if (conflictingPrefer) {
            excludeContextOnAtom(conflictingPrefer, contextKey);
          }
        }
        action = 'LEARNED_ANTI_PREFERENCE';
      }

      const event = insertEvent({
        atom_id: updatedAtom?.id || null,
        workspace,
        session_id,
        node_id,
        archetype: normArch,
        pattern_key: updatedAtom?.pattern_key || normKey,
        outcome,
        context_key: contextKey,
        user_delta,
        notes
      });

      return {
        action,
        atom: updatedAtom,
        event
      };
    });
  }

  function getStats() {
    const atoms = listAllAtoms();
    const events = db.prepare('SELECT * FROM dna_events ORDER BY created_at ASC, rowid ASC').all();

    let activePrefer = 0;
    let activeAvoid = 0;
    let narrowed = 0;
    let candidate = 0;
    let crossAppAtoms = 0;

    for (const a of atoms) {
      if (a.status === 'CANDIDATE') candidate += 1;
      if (a.status === 'NARROWED') narrowed += 1;
      if (a.status === 'ACTIVE' && a.polarity === 'PREFER') activePrefer += 1;
      if (a.status === 'ACTIVE' && a.polarity === 'AVOID') activeAvoid += 1;
      if (a.source_workspaces.length >= 2) crossAppAtoms += 1;
    }

    const eventCounts = {
      ACCEPTED: 0,
      ACCEPTED_MODIFIED: 0,
      DEFERRED: 0,
      REJECTED_CONTEXT: 0,
      REJECTED_BLOAT: 0
    };
    let repeatRejectCount = 0;
    const seenBloatCounts = new Map();

    for (const ev of events) {
      if (ev.outcome in eventCounts) {
        eventCounts[ev.outcome] += 1;
      }
      if (ev.outcome === 'REJECTED_BLOAT') {
        const key = `${ev.archetype}::${ev.pattern_key}`;
        const priorCount = seenBloatCounts.get(key) || 0;
        if (priorCount >= 2) {
          repeatRejectCount += 1;
        }
        seenBloatCounts.set(key, priorCount + 1);
      }
    }

    const totalEvents = events.length;
    const positiveOrDefer = eventCounts.ACCEPTED + eventCounts.ACCEPTED_MODIFIED + eventCounts.DEFERRED;

    const topPrefer = atoms
      .filter((a) => a.polarity === 'PREFER')
      .sort((a, b) => b.evidence_count - a.evidence_count)
      .slice(0, 5)
      .map(({ trigrams, ...rest }) => rest);

    const topAvoid = atoms
      .filter((a) => a.polarity === 'AVOID')
      .sort((a, b) => b.evidence_count - a.evidence_count)
      .slice(0, 5)
      .map(({ trigrams, ...rest }) => rest);

    return {
      db_path: dbPath,
      total_atoms: atoms.length,
      active_prefer_count: activePrefer,
      active_avoid_count: activeAvoid,
      narrowed_count: narrowed,
      candidate_count: candidate,
      cross_app_atoms_count: crossAppAtoms,
      total_events: totalEvents,
      event_breakdown: eventCounts,
      acceptance_plus_defer_rate: totalEvents > 0 ? Number((positiveOrDefer / totalEvents).toFixed(4)) : 0,
      bloat_rejection_rate: totalEvents > 0 ? Number((eventCounts.REJECTED_BLOAT / totalEvents).toFixed(4)) : 0,
      repeat_reject_count: repeatRejectCount,
      top_prefer: topPrefer,
      top_avoid: topAvoid
    };
  }

  function listAtoms({ polarity = null, status = null, archetype = null } = {}) {
    const clauses = [];
    const params = [];
    if (polarity) {
      clauses.push('polarity = ?');
      params.push(String(polarity).toUpperCase());
    }
    if (status) {
      clauses.push('status = ?');
      params.push(String(status).toUpperCase());
    }
    if (archetype) {
      clauses.push('archetype = ?');
      params.push(normalizeArchetype(archetype));
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM dna_atoms ${where} ORDER BY evidence_count DESC, updated_at DESC`)
      .all(...params);
    return rows.map((row) => {
      const { trigrams, ...rest } = deserializeAtom(row);
      return rest;
    });
  }

  function forgetAtom(target) {
    const cleanTarget = String(target || '').trim();
    if (!cleanTarget) {
      return { deleted_count: 0, deleted_ids: [] };
    }
    const normTarget = normalizePatternKey(cleanTarget);
    return transact(() => {
      const rows = db
        .prepare('SELECT id FROM dna_atoms WHERE id = ? OR pattern_key = ? OR pattern_key = ?')
        .all(cleanTarget, cleanTarget, normTarget);
      if (rows.length === 0) {
        return { deleted_count: 0, deleted_ids: [] };
      }
      const deletedIds = rows.map((r) => r.id);
      const placeholders = deletedIds.map(() => '?').join(', ');
      db.prepare(`DELETE FROM dna_atoms WHERE id IN (${placeholders})`).run(...deletedIds);
      return { deleted_count: deletedIds.length, deleted_ids: deletedIds };
    });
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
    queryDesignPriors,
    matchProposalAgainstDna,
    recordDecision,
    listAtoms,
    forgetAtom,
    getStats,
    getAtomByKey,
    close
  };
}
