/**
 * Z-Probe Engine Orchestrator
 * Coordinates surface scanning, epistemic PDAG branching, blind adversarial challenge,
 * falsification-first test plan compilation, and calibration recording.
 */

import { openStore } from './store.mjs';
import { scanSurface, findRelatedTestFiles } from './surface-scanner.mjs';
import {
  buildTrigrams,
  structuralSignature,
  enforceEpistemicContract,
  findDuplicate,
  computePriorityScore,
  buildBlindEnvelope,
  SEVERITY_FLOOR
} from './epistemic.mjs';
import { compileTestPlan, formatTestPlanMarkdown } from './test-compiler.mjs';

/**
 * Creates a workspace-scoped Z-Probe engine instance.
 * @param {{ cwd?: string }} options
 */
export function createProbeEngine(options = {}) {
  const cwd = options.cwd || process.cwd();
  const store = openStore(cwd);

  async function surface(args = {}) {
    const targetCwd = args.cwd || cwd;
    const scan = await scanSurface({
      cwd: targetCwd,
      files: args.files || [],
      diff: args.diff || '',
      use_git_diff: Boolean(args.use_git_diff),
      prompt: args.prompt || ''
    });

    const session = store.createSession({
      id: args.session_id,
      workspace: targetCwd,
      title: args.title || args.prompt || `Probe: ${scan.target_files.join(', ') || 'workspace'}`,
      target_files: scan.target_files,
      framework: args.framework || scan.framework
    });

    return {
      session_id: session.id,
      db_path: store.dbPath,
      snapshot_hash: session.snapshot_hash,
      ...scan
    };
  }

  function branch(args = {}) {
    const sessionId = args.session_id;
    const session = store.getSession(sessionId);
    if (!session) {
      throw new Error(`Unknown session_id: ${sessionId}`);
    }

    const hypotheses = Array.isArray(args.hypotheses) ? args.hypotheses : [];
    const existingNodes = store.listNodes(sessionId);
    const calStats = store.getCalibrationStats();

    const accepted = [];
    const merged = [];
    const warnings = [];

    for (const raw of hypotheses) {
      const contract = enforceEpistemicContract(raw);
      for (const w of contract.warnings) {
        warnings.push({ title: raw.title, warning: w });
      }

      const textForSim = `${raw.title || ''} ${raw.mechanism || ''} ${raw.axis_category || ''}`;
      const trigrams = buildTrigrams(textForSim);
      const signature = structuralSignature({
        axis_category: raw.axis_category || 'DATA_BOUNDARY_PRECISION',
        source_ref: contract.source_ref,
        mechanism: raw.mechanism || ''
      });

      const dupCheck = findDuplicate({ signature, trigrams }, existingNodes);
      const novelty = Number((1 - dupCheck.maxSimilarity).toFixed(4));
      const axis = raw.axis_category || 'DATA_BOUNDARY_PRECISION';
      const calWeight = calStats[axis]?.precision_weight ?? 1.0;

      const candidateRecord = {
        id: raw.id,
        session_id: sessionId,
        parent_ids: Array.isArray(raw.parent_ids) ? raw.parent_ids : [],
        title: String(raw.title || 'Untitled Risk').trim(),
        mechanism: String(raw.mechanism || '').trim(),
        axis_category: axis,
        epistemic_class: contract.epistemic_class,
        producer_type: contract.producer_type,
        source_ref: contract.source_ref,
        assumptions: contract.assumptions,
        variables: raw.variables || {},
        falsification_criterion: contract.falsification_criterion,
        severity: contract.severity,
        novelty,
        uncertainty_band: contract.uncertainty_band,
        lifecycle: dupCheck.isDuplicate ? 'DEDUP_MERGED' : 'PROPOSED',
        signature,
        trigrams
      };
      candidateRecord.priority_score = computePriorityScore(candidateRecord, calWeight);

      const saved = store.insertNode(candidateRecord);
      existingNodes.push(saved);

      if (dupCheck.isDuplicate && dupCheck.canonicalNodeId) {
        store.insertEdge({
          session_id: sessionId,
          source_id: saved.id,
          target_id: dupCheck.canonicalNodeId,
          relation: 'MERGES_WITH',
          rationale: `Dedup similarity=${dupCheck.similarity}`
        });
        merged.push({
          node_id: saved.id,
          merged_into: dupCheck.canonicalNodeId,
          similarity: dupCheck.similarity
        });
      } else {
        if (saved.parent_ids.length >= 2) {
          for (const pid of saved.parent_ids) {
            store.insertEdge({
              session_id: sessionId,
              source_id: pid,
              target_id: saved.id,
              relation: 'CONJUNCTION_OF',
              rationale: 'Compound multi-factor failure branch'
            });
          }
        } else if (saved.parent_ids.length === 1) {
          store.insertEdge({
            session_id: sessionId,
            source_id: saved.parent_ids[0],
            target_id: saved.id,
            relation: 'BRANCHES_INTO',
            rationale: 'Refined failure branch'
          });
        }
        accepted.push({
          node_id: saved.id,
          title: saved.title,
          epistemic_class: saved.epistemic_class,
          severity: saved.severity,
          tail_risk_protected: saved.severity >= SEVERITY_FLOOR,
          novelty: saved.novelty,
          priority_score: saved.priority_score,
          uncertainty_band: saved.uncertainty_band
        });
      }
    }

    const updatedSession = store.getSession(sessionId);
    return {
      session_id: sessionId,
      snapshot_hash: updatedSession.snapshot_hash,
      accepted_count: accepted.length,
      merged_count: merged.length,
      accepted,
      merged,
      warnings
    };
  }

  function challenge(args = {}) {
    const action = args.action || 'prepare';
    const sessionId = args.session_id;
    const session = store.getSession(sessionId);
    if (!session) {
      throw new Error(`Unknown session_id: ${sessionId}`);
    }

    if (action === 'prepare') {
      const nodes = store.listNodes(sessionId);
      const targets = args.node_ids?.length
        ? nodes.filter((n) => args.node_ids.includes(n.id))
        : nodes.filter((n) => n.lifecycle === 'PROPOSED' || n.lifecycle === 'CONTESTED');

      const envelopes = [];
      for (const n of targets) {
        if (n.lifecycle === 'DEDUP_MERGED') continue;
        store.updateNodeLifecycle(n.id, 'UNDER_BLIND_REVIEW');
        envelopes.push(buildBlindEnvelope(n));
      }
      return {
        session_id: sessionId,
        action: 'prepare',
        envelope_count: envelopes.length,
        blind_envelopes: envelopes
      };
    }

    if (action === 'verdict') {
      const verdicts = Array.isArray(args.verdicts) ? args.verdicts : [];
      const calStats = store.getCalibrationStats();
      const results = [];

      for (const v of verdicts) {
        const node = store.getNode(v.node_id);
        if (!node) {
          results.push({ node_id: v.node_id, error: 'NODE_NOT_FOUND' });
          continue;
        }
        const status = ['SUPPORTED', 'CONTESTED', 'FALSIFIED'].includes(v.verdict)
          ? v.verdict
          : 'CONTESTED';

        const envelope = buildBlindEnvelope(node);
        store.insertChallenge({
          session_id: sessionId,
          node_id: node.id,
          blind_envelope: envelope,
          hidden_assumption: v.hidden_assumption || '',
          counterexample: v.counterexample || '',
          skeptic_notes: v.skeptic_notes || '',
          verdict: status
        });

        const calWeight = calStats[node.axis_category]?.precision_weight ?? 1.0;
        const newScore = computePriorityScore({ ...node, lifecycle: status }, calWeight);
        const updated = store.updateNodeLifecycle(node.id, status, newScore);

        if (v.contradicts_node_id && store.getNode(v.contradicts_node_id)) {
          store.insertEdge({
            session_id: sessionId,
            source_id: node.id,
            target_id: v.contradicts_node_id,
            relation: 'CONTRADICTS',
            rationale: v.counterexample || v.skeptic_notes || 'Contradiction surfaced during blind challenge'
          });
        }

        results.push({
          node_id: updated.id,
          lifecycle: updated.lifecycle,
          priority_score: updated.priority_score,
          tail_risk_protected: updated.tail_risk_protected
        });
      }

      return {
        session_id: sessionId,
        action: 'verdict',
        snapshot_hash: store.getSession(sessionId).snapshot_hash,
        updated: results
      };
    }

    throw new Error(`Unsupported challenge action: ${action}`);
  }

  function testplan(args = {}) {
    const sessionId = args.session_id;
    const session = store.getSession(sessionId);
    if (!session) {
      throw new Error(`Unknown session_id: ${sessionId}`);
    }

    const nodes = store.listNodes(sessionId);
    const edges = store.listEdges(sessionId);
    const coverageMap = findRelatedTestFiles(session.workspace || cwd, session.target_files || []);
    const plan = compileTestPlan({
      session,
      nodes,
      edges,
      frameworkOverride: args.framework || null,
      coverageMap
    });

    for (const tc of plan.test_cases) {
      store.upsertTestCase({
        session_id: sessionId,
        ...tc
      });
    }

    if (args.format === 'markdown') {
      return {
        ...plan,
        markdown: formatTestPlanMarkdown(plan)
      };
    }
    return plan;
  }

  function record(args = {}) {
    const sessionId = args.session_id;
    const session = store.getSession(sessionId);
    if (!session) {
      throw new Error(`Unknown session_id: ${sessionId}`);
    }

    const node = store.getNode(args.node_id);
    if (!node) {
      throw new Error(`Unknown node_id: ${args.node_id}`);
    }

    const outcome = ['CAUGHT_BUG', 'PASSED', 'FALSE_POSITIVE'].includes(args.outcome)
      ? args.outcome
      : 'PASSED';

    const entry = store.recordCalibration({
      session_id: sessionId,
      node_id: node.id,
      axis_category: node.axis_category,
      outcome,
      notes: args.notes || ''
    });

    const stats = store.getCalibrationStats();
    return {
      recorded: entry,
      axis_calibration: stats[node.axis_category] || null,
      all_axes: stats
    };
  }

  function status() {
    return {
      db_path: store.dbPath,
      sessions: store.listSessions(10),
      calibration: store.getCalibrationStats()
    };
  }

  function close() {
    store.close();
  }

  return {
    surface,
    branch,
    challenge,
    testplan,
    record,
    status,
    close
  };
}
