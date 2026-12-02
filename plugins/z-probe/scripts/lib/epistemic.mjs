/**
 * Z-Probe Epistemic Contract, Trigram Dedup & Tail-Risk Priority Engine
 * Enforces 6-class epistemic typing, blocks illegal LLM FACT promotion,
 * deduplicates overlapping risk hypotheses, and protects catastrophic tail risks.
 */

import crypto from 'node:crypto';
import { PERSPECTIVES, validateFailureChain } from './perspectives.mjs';

export const EPISTEMIC_CLASSES = Object.freeze([
  'FACT',
  'ASSUMPTION',
  'HYPOTHESIS',
  'INFERENCE',
  'SIMULATION',
  'UNKNOWN'
]);

export const PRODUCER_TYPES = Object.freeze([
  'STATIC_SCANNER',
  'EXTERNAL_TOOL',
  'HUMAN_VERIFIED',
  'LLM_OPERATOR'
]);

export const LIFECYCLE_STATES = Object.freeze([
  'PROPOSED',
  'DEDUP_MERGED',
  'UNDER_BLIND_REVIEW',
  'SUPPORTED',
  'CONTESTED',
  'FALSIFIED'
]);

export const EDGE_RELATIONS = Object.freeze([
  'BRANCHES_INTO',
  'CONJUNCTION_OF',
  'CONTRADICTS',
  'REQUIRES',
  'MERGES_WITH'
]);

export const SEVERITY_FLOOR = 0.75;
export const DEDUP_THRESHOLD = 0.82;

const FACT_ALLOWED_PRODUCERS = new Set(['STATIC_SCANNER', 'EXTERNAL_TOOL', 'HUMAN_VERIFIED']);

/**
 * Normalizes text and builds an L2-normalized character 3-gram frequency map.
 * @param {string} text
 * @returns {Record<string, number>}
 */
export function buildTrigrams(text) {
  const norm = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return {};
  const padded = ` ${norm} `;
  const counts = {};
  for (let i = 0; i <= padded.length - 3; i += 1) {
    const tri = padded.slice(i, i + 3);
    counts[tri] = (counts[tri] || 0) + 1;
  }
  let sqSum = 0;
  for (const val of Object.values(counts)) {
    sqSum += val * val;
  }
  const mag = Math.sqrt(sqSum) || 1;
  const normalized = {};
  for (const [k, v] of Object.entries(counts)) {
    normalized[k] = Number((v / mag).toFixed(6));
  }
  return normalized;
}

/**
 * Computes cosine similarity between two L2-normalized trigram maps.
 * @param {Record<string, number>} a
 * @param {Record<string, number>} b
 * @returns {number}
 */
export function trigramCosine(a, b) {
  if (!a || !b) return 0;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length === 0 || keysB.length === 0) return 0;
  const [small, large] = keysA.length <= keysB.length ? [a, b] : [b, a];
  let dot = 0;
  for (const [k, v] of Object.entries(small)) {
    if (k in large) dot += v * large[k];
  }
  return Math.max(0, Math.min(1, dot));
}

/**
 * Computes canonical structural signature for exact/near-exact duplicate detection.
 * @param {object} node
 * @returns {string}
 */
export function structuralSignature(node) {
  const normMech = String(node.mechanism || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const payload = JSON.stringify({
    axis: String(node.axis_category || '').toUpperCase(),
    src: String(node.source_ref || '').toLowerCase().trim(),
    mech: normMech
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Enforces 6-class epistemic typing and prevents LLMs from minting FACT claims.
 * @param {object} input
 * @param {{ mode?: 'risk' | 'advisor', allowedPerspectives?: string[] }} [options]
 */
export function enforceEpistemicContract(input, options = {}) {
  const warnings = [];
  const isAdvisor = options.mode === 'advisor';
  const allowedPerspectives = Array.isArray(options.allowedPerspectives) && options.allowedPerspectives.length > 0
    ? options.allowedPerspectives
    : PERSPECTIVES;

  const producerType = PRODUCER_TYPES.includes(input.producer_type)
    ? input.producer_type
    : 'LLM_OPERATOR';

  let epistemicClass = EPISTEMIC_CLASSES.includes(input.epistemic_class)
    ? input.epistemic_class
    : 'HYPOTHESIS';

  if (epistemicClass === 'FACT' && !FACT_ALLOWED_PRODUCERS.has(producerType)) {
    epistemicClass = 'HYPOTHESIS';
    warnings.push('ILLEGAL_FACT_PROMOTION_DOWNGRADED');
  }

  const assumptions = Array.isArray(input.assumptions) ? input.assumptions.filter(Boolean) : [];
  const sourceRef = String(input.source_ref || '').trim();
  const falsification = String(input.falsification_criterion || '').trim();

  let uncertaintyBand = 'MODERATE';
  if (!sourceRef && !falsification) {
    uncertaintyBand = 'UNQUANTIFIABLE';
  } else if (assumptions.length === 0 && sourceRef) {
    uncertaintyBand = 'LOW';
  } else if (assumptions.length > 4) {
    uncertaintyBand = 'UNQUANTIFIABLE';
  } else if (assumptions.length > 2) {
    uncertaintyBand = 'HIGH';
  }

  const rawSeverity = Number(input.severity);
  const severity = Number.isFinite(rawSeverity) ? Math.max(0, Math.min(1, rawSeverity)) : 0.5;

  const rawPerspective = String(input.perspective || '').trim();
  let perspective = null;
  if (rawPerspective) {
    if (allowedPerspectives.includes(rawPerspective)) {
      perspective = rawPerspective;
    } else {
      warnings.push('INVALID_PERSPECTIVE');
    }
  }

  const chainCheck = validateFailureChain(input.failure_chain);
  const isCompound = Array.isArray(input.parent_ids) && input.parent_ids.length >= 2;
  if (!isAdvisor && (severity >= SEVERITY_FLOOR || isCompound) && !chainCheck.complete) {
    warnings.push('MISSING_FAILURE_CHAIN_T0_T1_T2');
  } else if (chainCheck.partial) {
    warnings.push('PARTIAL_FAILURE_CHAIN');
  }

  return {
    producer_type: producerType,
    epistemic_class: epistemicClass,
    assumptions,
    source_ref: sourceRef,
    falsification_criterion: falsification,
    uncertainty_band: uncertaintyBand,
    severity,
    perspective,
    failure_chain: chainCheck.chain,
    failure_chain_complete: chainCheck.complete,
    warnings
  };
}

/**
 * Finds semantic or structural duplicate against non-merged existing nodes.
 * @param {object} candidate
 * @param {Array<object>} existingNodes
 * @returns {{ isDuplicate: boolean, canonicalNodeId: string|null, similarity: number, maxSimilarity: number }}
 */
export function findDuplicate(candidate, existingNodes) {
  const activeNodes = existingNodes.filter((n) => n.lifecycle !== 'DEDUP_MERGED');
  let maxSimilarity = 0;

  for (const existing of activeNodes) {
    if (candidate.signature && existing.signature === candidate.signature) {
      return {
        isDuplicate: true,
        canonicalNodeId: existing.id,
        similarity: 1.0,
        maxSimilarity: 1.0
      };
    }
    const sim = trigramCosine(candidate.trigrams, existing.trigrams);
    if (sim > maxSimilarity) {
      maxSimilarity = sim;
    }
    if (sim >= DEDUP_THRESHOLD) {
      return {
        isDuplicate: true,
        canonicalNodeId: existing.id,
        similarity: Number(sim.toFixed(4)),
        maxSimilarity: Number(sim.toFixed(4))
      };
    }
  }

  return {
    isDuplicate: false,
    canonicalNodeId: null,
    similarity: Number(maxSimilarity.toFixed(4)),
    maxSimilarity: Number(maxSimilarity.toFixed(4))
  };
}

/**
 * Computes priority score with Catastrophic Severity Floor protection (>= 0.75)
 * and cross-lens convergence bonus (+0.15 per additional converging perspective, capped at +0.30).
 * @param {object} node
 * @param {number} calibrationWeight
 * @param {number} [extraConvergenceCount]
 * @returns {number}
 */
export function computePriorityScore(node, calibrationWeight = 1.0, extraConvergenceCount = 0) {
  const severity = Number(node.severity ?? 0.5);
  const novelty = Number(node.novelty ?? 1.0);
  const hasSource = node.source_ref ? 1 : 0;
  const hasFalsifier = node.falsification_criterion ? 1 : 0;
  const calNorm = Math.max(0, Math.min(1, (calibrationWeight - 0.6) / 0.7));

  let score =
    0.40 * severity +
    0.25 * novelty +
    0.15 * hasSource +
    0.10 * hasFalsifier +
    0.10 * calNorm;

  if (severity >= SEVERITY_FLOOR && node.lifecycle !== 'FALSIFIED') {
    score += 0.50;
  }
  const convCount = Math.max(0, Number(extraConvergenceCount ?? node.convergence_count ?? 0));
  if (convCount > 0 && node.lifecycle !== 'FALSIFIED' && node.lifecycle !== 'DEDUP_MERGED') {
    score += Math.min(0.30, convCount * 0.15);
  }
  if (node.lifecycle === 'FALSIFIED' || node.lifecycle === 'DEDUP_MERGED') {
    score = 0;
  }
  return Number(score.toFixed(4));
}

/**
 * Computes priority score for advisor-mode proposals (no catastrophic floor; integrates Design DNA priors).
 * @param {object} node
 * @param {number} [dnaScoreDelta]
 * @param {number} [extraConvergenceCount]
 * @returns {number}
 */
export function computeAdvisorPriorityScore(node, dnaScoreDelta = 0, extraConvergenceCount = 0) {
  if (node.lifecycle === 'FALSIFIED' || node.lifecycle === 'DEDUP_MERGED') {
    return 0;
  }
  const impact = Number(node.severity ?? 0.5);
  const novelty = Number(node.novelty ?? 1.0);
  const hasSource = node.source_ref ? 1 : 0;
  const hasVerifier = node.falsification_criterion ? 1 : 0;
  const clampedDelta = Math.max(-0.45, Math.min(0.30, Number(dnaScoreDelta || 0)));

  let score =
    0.40 * impact +
    0.20 * novelty +
    0.15 * hasSource +
    0.10 * hasVerifier +
    clampedDelta;

  const convCount = Math.max(0, Number(extraConvergenceCount ?? node.convergence_count ?? 0));
  if (convCount > 0) {
    score += Math.min(0.30, convCount * 0.15);
  }
  return Number(Math.max(0, score).toFixed(4));
}

/**
 * Builds a stripped Blind Review Envelope for Skeptic falsification (anti-sycophancy).
 * Intentionally omits producer_type, severity, priority_score, novelty, lifecycle, and internal `_` variables.
 * @param {object} node
 */
export function buildBlindEnvelope(node) {
  const rawVars = node.variables && typeof node.variables === 'object' ? node.variables : {};
  const cleanVars = {};
  for (const [k, v] of Object.entries(rawVars)) {
    if (k.startsWith('_')) continue;
    cleanVars[k] = v;
  }
  const failureChain = rawVars._failure_chain || null;

  return {
    node_id: node.id,
    title: node.title,
    axis_category: node.axis_category,
    epistemic_class: node.epistemic_class,
    source_ref: node.source_ref || '(unanchored)',
    mechanism: node.mechanism,
    ...(failureChain ? { failure_chain: failureChain } : {}),
    assumptions: node.assumptions || [],
    variables: cleanVars,
    falsification_criterion: node.falsification_criterion || '(unspecified)',
    review_mandate: [
      'Identify the strongest unstated hidden assumption required for this failure to happen.',
      'Provide a concrete counterexample, guard condition, or contradiction if this risk cannot happen.',
      'Specify the cheapest empirical test or assertion that would decisively falsify this branch.'
    ]
  };
}
