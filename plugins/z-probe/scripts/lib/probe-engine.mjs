/**
 * Z-Probe Engine Orchestrator
 * Coordinates surface scanning, epistemic PDAG branching, blind adversarial challenge,
 * falsification-first test plan compilation, and calibration recording.
 */

import fs from 'node:fs';
import path from 'node:path';
import { openStore, resolveDbPath } from './store.mjs';
import { scanSurface, findRelatedTestFiles } from './surface-scanner.mjs';
import { detectTestFramework } from './framework-detector.mjs';
import {
  buildTrigrams,
  structuralSignature,
  enforceEpistemicContract,
  findDuplicate,
  computePriorityScore,
  computeAdvisorPriorityScore,
  buildBlindEnvelope,
  SEVERITY_FLOOR
} from './epistemic.mjs';
import { compileTestPlan, formatTestPlanMarkdown } from './test-compiler.mjs';
import { buildQuickReport, detectVerificationRoute } from './quick-probe.mjs';
import { PERSPECTIVES, buildPerspectiveBriefs, buildSkepticDispatchPrompt } from './perspectives.mjs';
import {
  openDesignDnaStore,
  fetchOptionalBrainDesignDecisions
} from './design-dna.mjs';
import {
  ADVISOR_PERSPECTIVES,
  ADVISORY_OUTCOMES,
  detectFeatureArchetypes,
  inferContextProfile,
  extractUiStructuralSignals,
  extractBackendStructuralSignals,
  fetchOptionalCraftLint,
  buildAdvisorBriefs,
  buildAdvisorSkepticPrompt,
  compileAdvisorPlan,
  formatAdvisorPlanMarkdown
} from './advisor-engine.mjs';

function parseSourceRef(sourceRef) {
  const raw = String(sourceRef || '').trim().replace(/\\/g, '/');
  if (!raw) return null;
  const m = raw.match(/^(.+?):(\d+)(?:-(\d+))?$/);
  if (m) {
    return {
      file: m[1],
      line: Number(m[2]),
      endLine: m[3] ? Number(m[3]) : Number(m[2])
    };
  }
  return { file: raw, line: null, endLine: null };
}

const SENSITIVE_FILE_RE = /(?:^|[\\/])(\.env(?:\.[^\\/]+)?|id_rsa|id_ed25519)$|\.(pem|key|pfx|p12)$/i;

function resolveWorkspaceFile(workspace, rawFile) {
  if (!workspace || !rawFile) return null;
  const root = path.resolve(workspace);
  const absPath = path.isAbsolute(rawFile) ? path.resolve(rawFile) : path.resolve(root, rawFile);
  const rel = path.relative(root, absPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return absPath;
}

function verifySourceRef(workspace, sourceRef) {
  const parsed = parseSourceRef(sourceRef);
  if (!parsed) return null;
  const absPath = resolveWorkspaceFile(workspace, parsed.file);
  if (!absPath || !fs.existsSync(absPath)) return false;
  if (parsed.line === null) return true;
  if (!Number.isFinite(parsed.line) || parsed.line < 1) return false;
  try {
    const lineCount = fs.readFileSync(absPath, 'utf8').split(/\r?\n/).length;
    return parsed.line <= lineCount;
  } catch {
    return false;
  }
}

function extractCodeExcerpt(workspace, sourceRef) {
  const parsed = parseSourceRef(sourceRef);
  if (!parsed || !workspace) return null;
  const absPath = resolveWorkspaceFile(workspace, parsed.file);
  if (!absPath || SENSITIVE_FILE_RE.test(absPath) || !fs.existsSync(absPath)) return null;
  try {
    const lines = fs.readFileSync(absPath, 'utf8').split(/\r?\n/);
    const center = parsed.line ? Math.max(1, Math.min(lines.length, parsed.line)) : 1;
    const from = Math.max(1, center - 3);
    const to = Math.min(lines.length, center + 3);
    const excerpt = lines
      .slice(from - 1, to)
      .map((txt, idx) => `${from + idx}: ${txt}`)
      .join('\n');
    return excerpt.slice(0, 400);
  } catch {
    return null;
  }
}

function getConvergingPerspectives(activeStore, sessionId, canonicalNode, edgesCache = null, nodeMap = null) {
  const seen = new Set();
  const basePersp = canonicalNode?.variables?._perspective;
  if (basePersp) seen.add(basePersp);
  const edges = edgesCache || activeStore.listEdges(sessionId);
  for (const edge of edges) {
    if (edge.relation !== 'MERGES_WITH' || edge.target_id !== canonicalNode?.id) continue;
    const srcNode = nodeMap ? nodeMap.get(edge.source_id) : activeStore.getNode(edge.source_id);
    const srcPersp = srcNode?.variables?._perspective;
    if (srcPersp) seen.add(srcPersp);
  }
  return [...seen];
}

/**
 * Creates a workspace-scoped Z-Probe engine instance.
 * @param {{ cwd?: string, dnaPath?: string }} options
 */
export function createProbeEngine(options = {}) {
  const cwd = options.cwd || process.cwd();
  const dnaPath = options.dnaPath || null;
  const stores = new Map();
  const sessionSecondaryCache = new Map();
  let dnaStore = null;

  let defaultStore = null;

  function getDefaultStore() {
    if (!defaultStore) {
      defaultStore = getStoreForCwd(cwd);
    }
    return defaultStore;
  }

  function getDnaStore() {
    if (!dnaStore) {
      dnaStore = openDesignDnaStore(dnaPath);
    }
    return dnaStore;
  }

  function readAdvisorFileContents(targetCwd, targetFiles = []) {
    const out = {};
    for (const relFile of targetFiles) {
      const absPath = resolveWorkspaceFile(targetCwd, relFile);
      if (!absPath || SENSITIVE_FILE_RE.test(absPath) || !fs.existsSync(absPath)) continue;
      try {
        out[relFile] = fs.readFileSync(absPath, 'utf8').slice(0, 200000);
      } catch {}
    }
    return out;
  }

  function extractDiffContentByFile(diffText) {
    const byFile = {};
    let currentFile = null;
    for (const line of String(diffText || '').split(/\r?\n/)) {
      if (line.startsWith('+++ ')) {
        const raw = line.slice(4).trim();
        currentFile = raw === '/dev/null' ? null : raw.replace(/^b\//, '');
        if (currentFile && !(currentFile in byFile)) {
          byFile[currentFile] = [];
        }
        continue;
      }
      if (!currentFile || line.startsWith('--- ') || line.startsWith('@@ ') || line.startsWith('diff --git ') || line.startsWith('-')) {
        continue;
      }
      if (line.startsWith('+') || line.startsWith(' ')) {
        byFile[currentFile].push(line.slice(1));
      } else {
        byFile[currentFile].push(line);
      }
    }
    const out = {};
    for (const [file, lines] of Object.entries(byFile)) {
      out[file] = lines.join('\n').slice(0, 200000);
    }
    return out;
  }

  function getStoreForCwd(targetCwd) {
    const resolvedDir = targetCwd || cwd;
    const dbPath = resolveDbPath(resolvedDir);
    if (stores.has(dbPath)) return stores.get(dbPath);
    const st = openStore(resolvedDir);
    stores.set(dbPath, st);
    return st;
  }

  function findStoreForSession(sessionId) {
    for (const st of stores.values()) {
      const sess = st.getSession(sessionId);
      if (sess) return { store: st, session: sess };
    }
    const defStore = getDefaultStore();
    const defSess = defStore.getSession(sessionId);
    if (defSess) return { store: defStore, session: defSess };
    return { store: null, session: null };
  }

  async function surface(args = {}) {
    const targetCwd = args.cwd || cwd;
    const mode = args.mode === 'advisor' ? 'advisor' : 'risk';
    const scan = await scanSurface({
      cwd: targetCwd,
      files: args.files || [],
      diff: args.diff || '',
      use_git_diff: Boolean(args.use_git_diff),
      prompt: args.prompt || '',
      deep: Boolean(args.deep)
    });

    if (args.quick && mode !== 'advisor') {
      const route = detectVerificationRoute(targetCwd, scan.target_files, args.framework || scan.framework);
      return buildQuickReport(scan, route);
    }

    const activeStore = getStoreForCwd(targetCwd);

    if (mode === 'advisor') {
      const contentByFile = readAdvisorFileContents(targetCwd, scan.target_files);
      if (args.diff) {
        const diffByFile = extractDiffContentByFile(args.diff);
        for (const [file, diffBody] of Object.entries(diffByFile)) {
          if (!contentByFile[file] && diffBody) {
            contentByFile[file] = diffBody;
          }
        }
      }
      const contextProfile = inferContextProfile({
        cwd: targetCwd,
        targetFiles: scan.target_files,
        contentByFile,
        prompt: args.prompt || '',
        explicitContext: args.context || {}
      });
      const detectedArchetypes = detectFeatureArchetypes({
        targetFiles: scan.target_files,
        contentByFile,
        prompt: args.prompt || ''
      });
      const uiSignals = extractUiStructuralSignals({
        targetFiles: scan.target_files,
        contentByFile
      });
      const backendSignals = extractBackendStructuralSignals({
        targetFiles: scan.target_files,
        contentByFile
      });
      const uiSnapshot = typeof args.ui_snapshot === 'string'
        ? { summary: args.ui_snapshot }
        : (args.ui_snapshot || null);
      const craftLint = args.skip_craft_lint
        ? null
        : await fetchOptionalCraftLint(targetCwd, scan.target_files);
      const activeDna = getDnaStore();
      const dnaPriors = activeDna.queryDesignPriors({
        archetypes: detectedArchetypes.map((a) => a.archetype),
        contextProfile
      });
      const brainDecisions = await fetchOptionalBrainDesignDecisions(targetCwd, args.prompt || '');

      const session = activeStore.createSession({
        id: args.session_id,
        workspace: targetCwd,
        title: args.title || args.prompt || `Advisor: ${scan.target_files.join(', ') || 'workspace'}`,
        target_files: scan.target_files,
        framework: args.framework || scan.framework,
        mode: 'advisor',
        context_profile: contextProfile
      });

      sessionSecondaryCache.set(session.id, scan.secondary_frameworks || []);

      return {
        session_id: session.id,
        mode: 'advisor',
        db_path: activeStore.dbPath,
        dna_db_path: activeDna.dbPath,
        snapshot_hash: session.snapshot_hash,
        target_files: scan.target_files,
        framework: session.framework,
        context_profile: contextProfile,
        detected_archetypes: detectedArchetypes,
        grounded_anchors: scan.anchors,
        ui_signals: uiSignals,
        ...(backendSignals.length ? { backend_signals: backendSignals } : {}),
        ...(uiSnapshot ? { ui_snapshot: uiSnapshot } : {}),
        ...(craftLint ? { craft_lint: craftLint } : {}),
        design_dna_priors: dnaPriors,
        advisor_briefs: buildAdvisorBriefs({
          scan,
          contextProfile,
          detectedArchetypes,
          dnaPriors,
          brainDecisions,
          uiSignals,
          backendSignals,
          uiSnapshot,
          craftLint,
          sessionId: session.id,
          compact: args.brief_detail !== 'full'
        })
      };
    }

    const session = activeStore.createSession({
      id: args.session_id,
      workspace: targetCwd,
      title: args.title || args.prompt || `Probe: ${scan.target_files.join(', ') || 'workspace'}`,
      target_files: scan.target_files,
      framework: args.framework || scan.framework
    });

    sessionSecondaryCache.set(session.id, scan.secondary_frameworks || []);

    const route = detectVerificationRoute(targetCwd, scan.target_files, session.framework);
    const response = {
      session_id: session.id,
      db_path: activeStore.dbPath,
      snapshot_hash: session.snapshot_hash,
      ...scan,
      ...(route.route === 'desktop-ui' ? { verification: route } : {})
    };
    if (args.perspectives) {
      response.perspective_briefs = buildPerspectiveBriefs({ scan, sessionId: session.id });
    }
    return response;
  }

  function branch(args = {}) {
    const sessionId = args.session_id;
    const { store: activeStore, session } = findStoreForSession(sessionId);
    if (!session || !activeStore) {
      throw new Error(`Unknown session_id: ${sessionId}`);
    }

    const hypotheses = Array.isArray(args.hypotheses) ? args.hypotheses : [];
    const accepted = [];
    const merged = [];
    const warnings = [];
    const byPerspective = {};
    let crossLensConvergences = 0;

    const isAdvisor = session.mode === 'advisor';
    const activeDna = isAdvisor ? getDnaStore() : null;
    const allowedPerspectives = isAdvisor ? [...PERSPECTIVES, ...ADVISOR_PERSPECTIVES] : PERSPECTIVES;

    activeStore.transact(() => {
      const existingNodes = activeStore.listNodes(sessionId);
      const existingEdges = activeStore.listEdges(sessionId);
      const nodeMap = new Map(existingNodes.map((n) => [n.id, n]));
      const calStats = activeStore.getCalibrationStats();

      for (const raw of hypotheses) {
        const contract = enforceEpistemicContract(raw, {
          mode: isAdvisor ? 'advisor' : 'risk',
          allowedPerspectives
        });
        for (const w of contract.warnings) {
          warnings.push({ title: raw.title, warning: w });
        }
        if (contract.perspective) {
          byPerspective[contract.perspective] = (byPerspective[contract.perspective] || 0) + 1;
        }

        const sourceVerified = contract.source_ref
          ? verifySourceRef(session.workspace || cwd, contract.source_ref)
          : null;
        if (sourceVerified === false) {
          warnings.push({ title: raw.title, warning: 'UNVERIFIED_SOURCE_REF' });
        }

        const textForSim = `${raw.title || ''} ${raw.mechanism || ''} ${raw.axis_category || ''}`;
        const trigrams = buildTrigrams(textForSim);
        const signature = structuralSignature({
          axis_category: raw.axis_category || (isAdvisor ? 'UX_EFFICIENCY' : 'DATA_BOUNDARY_PRECISION'),
          source_ref: contract.source_ref,
          mechanism: raw.mechanism || ''
        });

        const dupCheck = findDuplicate({ signature, trigrams }, existingNodes);
        const novelty = Number((1 - dupCheck.maxSimilarity).toFixed(4));
        const axis = raw.axis_category || (isAdvisor ? 'UX_EFFICIENCY' : 'DATA_BOUNDARY_PRECISION');
        const calWeight = calStats[axis]?.precision_weight ?? 1.0;

        const vars = { ...(raw.variables && typeof raw.variables === 'object' ? raw.variables : {}) };
        if (contract.perspective) {
          vars._perspective = contract.perspective;
        }
        if (contract.failure_chain) {
          vars._failure_chain = contract.failure_chain;
        }

        let dnaScoreDelta = 0;
        let dnaMatch = null;
        if (isAdvisor) {
          if (raw.archetype) vars.archetype = String(raw.archetype).trim().toUpperCase();
          if (raw.pattern_key) vars.pattern_key = String(raw.pattern_key).trim().toLowerCase();
          if (raw.trade_off) vars.trade_off = String(raw.trade_off).trim();
          if (raw.is_wildcard !== undefined) vars.is_wildcard = Boolean(raw.is_wildcard);
          if (raw.transferred_from_atom_id) vars.transferred_from_atom_id = String(raw.transferred_from_atom_id);

          dnaMatch = activeDna.matchProposalAgainstDna({
            pattern_key: vars.pattern_key || '',
            archetype: vars.archetype || 'GENERAL',
            title: raw.title || '',
            mechanism: raw.mechanism || '',
            contextProfile: session.context_profile || {}
          });
          dnaScoreDelta = dnaMatch.score_delta;
          vars._dna_score_delta = dnaScoreDelta;
          vars._dna_matched_prefer = dnaMatch.matched_prefer;
          vars._dna_matched_avoid = dnaMatch.matched_avoid;
          for (const dw of dnaMatch.warnings) {
            warnings.push({ title: raw.title, warning: dw });
          }
        }

        const candidateRecord = {
          id: raw.id,
          session_id: sessionId,
          parent_ids: Array.isArray(raw.parent_ids) ? raw.parent_ids : [],
          title: String(raw.title || (isAdvisor ? 'Untitled Proposal' : 'Untitled Risk')).trim(),
          mechanism: String(raw.mechanism || '').trim(),
          axis_category: axis,
          epistemic_class: contract.epistemic_class,
          producer_type: contract.producer_type,
          source_ref: contract.source_ref,
          assumptions: contract.assumptions,
          variables: vars,
          falsification_criterion: contract.falsification_criterion,
          severity: contract.severity,
          novelty,
          uncertainty_band: contract.uncertainty_band,
          lifecycle: dupCheck.isDuplicate ? 'DEDUP_MERGED' : 'PROPOSED',
          signature,
          trigrams
        };
        candidateRecord.priority_score = isAdvisor
          ? computeAdvisorPriorityScore(candidateRecord, dnaScoreDelta)
          : computePriorityScore(candidateRecord, calWeight);

        const saved = activeStore.insertNode(candidateRecord);
        existingNodes.push(saved);
        nodeMap.set(saved.id, saved);

        if (dupCheck.isDuplicate && dupCheck.canonicalNodeId) {
          const canonical = nodeMap.get(dupCheck.canonicalNodeId)
            || activeStore.getNode(dupCheck.canonicalNodeId);
          const candidatePerspective = contract.perspective || null;
          const priorPerspectives = canonical
            ? getConvergingPerspectives(activeStore, sessionId, canonical, existingEdges, nodeMap)
            : [];
          const isCrossLens = Boolean(
            canonical &&
            candidatePerspective &&
            priorPerspectives.length > 0 &&
            !priorPerspectives.includes(candidatePerspective)
          );

          let boostedPriorityScore = canonical?.priority_score ?? null;
          let convergingPerspectives = null;
          if (isCrossLens) {
            crossLensConvergences += 1;
            convergingPerspectives = [...priorPerspectives, candidatePerspective];
            const canonicalCalWeight = calStats[canonical.axis_category]?.precision_weight ?? 1.0;
            boostedPriorityScore = isAdvisor
              ? computeAdvisorPriorityScore(
                  canonical,
                  canonical.variables?._dna_score_delta || 0,
                  convergingPerspectives.length - 1
                )
              : computePriorityScore(
                  canonical,
                  canonicalCalWeight,
                  convergingPerspectives.length - 1
                );
            activeStore.updateNodeLifecycle(canonical.id, canonical.lifecycle, boostedPriorityScore);
            canonical.priority_score = boostedPriorityScore;
          }

          const rationaleBase = `Dedup similarity=${dupCheck.similarity}`;
          const rationale = isCrossLens
            ? `${rationaleBase} [cross_lens_convergence: ${convergingPerspectives.join('+')}]`
            : rationaleBase;

          const edge = activeStore.insertEdge({
            session_id: sessionId,
            source_id: saved.id,
            target_id: dupCheck.canonicalNodeId,
            relation: 'MERGES_WITH',
            rationale
          });
          existingEdges.push(edge);

          merged.push({
            node_id: saved.id,
            merged_into: dupCheck.canonicalNodeId,
            similarity: dupCheck.similarity,
            ...(isCrossLens
              ? {
                  cross_lens_convergence: true,
                  converging_perspectives: convergingPerspectives,
                  boosted_canonical_priority: boostedPriorityScore
                }
              : {})
          });
        } else {
          if (saved.parent_ids.length >= 2) {
            for (const pid of saved.parent_ids) {
              const edge = activeStore.insertEdge({
                session_id: sessionId,
                source_id: pid,
                target_id: saved.id,
                relation: 'CONJUNCTION_OF',
                rationale: 'Compound multi-factor failure branch'
              });
              existingEdges.push(edge);
            }
          } else if (saved.parent_ids.length === 1) {
            const edge = activeStore.insertEdge({
              session_id: sessionId,
              source_id: saved.parent_ids[0],
              target_id: saved.id,
              relation: 'BRANCHES_INTO',
              rationale: 'Refined failure branch'
            });
            existingEdges.push(edge);
          }
          accepted.push({
            node_id: saved.id,
            title: saved.title,
            ...(contract.perspective ? { perspective: contract.perspective } : {}),
            ...(contract.failure_chain ? { failure_chain_complete: contract.failure_chain_complete } : {}),
            epistemic_class: saved.epistemic_class,
            severity: saved.severity,
            tail_risk_protected: isAdvisor ? false : saved.severity >= SEVERITY_FLOOR,
            novelty: saved.novelty,
            priority_score: saved.priority_score,
            uncertainty_band: saved.uncertainty_band,
            ...(isAdvisor && dnaMatch ? { dna_score_delta: dnaScoreDelta } : {}),
            ...(sourceVerified !== null ? { source_verified: sourceVerified } : {})
          });
        }
      }
    });

    const updatedSession = activeStore.getSession(sessionId);
    const result = {
      session_id: sessionId,
      snapshot_hash: updatedSession.snapshot_hash,
      accepted_count: accepted.length,
      merged_count: merged.length,
      accepted,
      merged,
      warnings
    };
    if (Object.keys(byPerspective).length > 0) {
      result.perspective_summary = {
        by_perspective: byPerspective,
        cross_lens_convergences: crossLensConvergences
      };
    }
    return result;
  }

  function challenge(args = {}) {
    const action = args.action || 'prepare';
    const sessionId = args.session_id;
    const { store: activeStore, session } = findStoreForSession(sessionId);
    if (!session || !activeStore) {
      throw new Error(`Unknown session_id: ${sessionId}`);
    }

    if (action === 'prepare') {
      const envelopes = [];
      activeStore.transact(() => {
        const nodes = activeStore.listNodes(sessionId);
        const targets = args.node_ids?.length
          ? nodes.filter((n) => args.node_ids.includes(n.id))
          : nodes.filter((n) => n.lifecycle === 'PROPOSED' || n.lifecycle === 'CONTESTED');

        for (const n of targets) {
          if (n.lifecycle === 'DEDUP_MERGED') continue;
          activeStore.updateNodeLifecycle(n.id, 'UNDER_BLIND_REVIEW');
          const env = buildBlindEnvelope(n);
          const excerpt = extractCodeExcerpt(session.workspace || cwd, n.source_ref);
          if (excerpt) {
            env.code_excerpt = excerpt;
          }
          envelopes.push(env);
        }
      });
      const isAdvisor = session.mode === 'advisor';
      let dispatchPrompt;
      if (isAdvisor) {
        const sessionArchetypes = [
          ...new Set(envelopes.map((e) => e.variables?.archetype).filter(Boolean))
        ];
        const priors = getDnaStore().queryDesignPriors({
          archetypes: sessionArchetypes,
          contextProfile: session.context_profile || {},
          limit: 10
        });
        dispatchPrompt = buildAdvisorSkepticPrompt({
          sessionId,
          blindEnvelopes: envelopes,
          contextProfile: session.context_profile || {},
          avoidAtoms: priors.avoid,
          embedEnvelopes: Boolean(args.embed_envelopes)
        });
      } else {
        dispatchPrompt = buildSkepticDispatchPrompt({
          sessionId,
          blindEnvelopes: envelopes,
          embedEnvelopes: Boolean(args.embed_envelopes)
        });
      }

      return {
        session_id: sessionId,
        action: 'prepare',
        skeptic_isolation_hint: 'Delegate blind_envelopes to an isolated subagent (reviewer/investigator) rather than self-grading in the proposer context.',
        envelope_count: envelopes.length,
        blind_envelopes: envelopes,
        skeptic_dispatch_prompt: dispatchPrompt
      };
    }

    if (action === 'verdict') {
      const verdicts = Array.isArray(args.verdicts) ? args.verdicts : [];
      const results = [];
      const warnings = [];

      activeStore.transact(() => {
        const calStats = activeStore.getCalibrationStats();
        const edges = activeStore.listEdges(sessionId);
        const nodeMap = new Map(activeStore.listNodes(sessionId).map((n) => [n.id, n]));

        for (const v of verdicts) {
          const node = nodeMap.get(v.node_id) || activeStore.getNode(v.node_id);
          if (!node) {
            results.push({ node_id: v.node_id, error: 'NODE_NOT_FOUND' });
            continue;
          }
          const status = ['SUPPORTED', 'CONTESTED', 'FALSIFIED'].includes(v.verdict)
            ? v.verdict
            : 'CONTESTED';

          if (node.lifecycle === 'PROPOSED') {
            warnings.push({ node_id: node.id, warning: 'SKIPPED_BLIND_PREPARE' });
          }
          if (status === 'FALSIFIED' && !String(v.counterexample || '').trim()) {
            warnings.push({ node_id: node.id, warning: 'MISSING_FALSIFICATION_COUNTEREXAMPLE' });
          }

          const baseNotes = String(v.skeptic_notes || '').trim();
          const combinedNotes = [
            baseNotes,
            v.broken_link ? `[broken_link: ${String(v.broken_link).trim()}]` : '',
            v.evidence_ref ? `[evidence: ${String(v.evidence_ref).trim()}]` : ''
          ].filter(Boolean).join(' ');

          const envelope = buildBlindEnvelope(node);
          activeStore.insertChallenge({
            session_id: sessionId,
            node_id: node.id,
            blind_envelope: envelope,
            hidden_assumption: v.hidden_assumption || '',
            counterexample: v.counterexample || '',
            skeptic_notes: combinedNotes,
            verdict: status
          });

          const calWeight = calStats[node.axis_category]?.precision_weight ?? 1.0;
          const convPerspectives = getConvergingPerspectives(activeStore, sessionId, node, edges, nodeMap);
          const extraConvCount = Math.max(0, convPerspectives.length - 1);
          const newScore = session.mode === 'advisor'
            ? computeAdvisorPriorityScore(
                { ...node, lifecycle: status },
                node.variables?._dna_score_delta || 0,
                extraConvCount
              )
            : computePriorityScore({ ...node, lifecycle: status }, calWeight, extraConvCount);
          const updated = activeStore.updateNodeLifecycle(node.id, status, newScore);

          if (v.contradicts_node_id && (nodeMap.get(v.contradicts_node_id) || activeStore.getNode(v.contradicts_node_id))) {
            activeStore.insertEdge({
              session_id: sessionId,
              source_id: node.id,
              target_id: v.contradicts_node_id,
              relation: 'CONTRADICTS',
              rationale: v.counterexample || combinedNotes || 'Contradiction surfaced during blind challenge'
            });
          }

          results.push({
            node_id: updated.id,
            lifecycle: updated.lifecycle,
            priority_score: updated.priority_score,
            tail_risk_protected: updated.tail_risk_protected
          });
        }
      });

      const payload = {
        session_id: sessionId,
        action: 'verdict',
        snapshot_hash: activeStore.getSession(sessionId).snapshot_hash,
        updated: results
      };
      if (warnings.length > 0) {
        payload.warnings = warnings;
      }
      return payload;
    }

    throw new Error(`Unsupported challenge action: ${action}`);
  }

  function testplan(args = {}) {
    const sessionId = args.session_id;
    const { store: activeStore, session } = findStoreForSession(sessionId);
    if (!session || !activeStore) {
      throw new Error(`Unknown session_id: ${sessionId}`);
    }

    const nodes = activeStore.listNodes(sessionId);
    const edges = activeStore.listEdges(sessionId);

    if (session.mode === 'advisor') {
      const plan = compileAdvisorPlan({
        session,
        nodes,
        edges,
        contextProfile: session.context_profile || {},
        maxProposals: args.max_proposals || 5
      });
      if (args.format === 'markdown') {
        return {
          ...plan,
          markdown: formatAdvisorPlanMarkdown(plan)
        };
      }
      return plan;
    }

    const workspace = session.workspace || cwd;
    const coverageMap = findRelatedTestFiles(workspace, session.target_files || []);
    const secondaryFrameworks = sessionSecondaryCache.get(sessionId)
      || detectTestFramework(workspace, session.target_files || []).secondary_frameworks;

    const plan = compileTestPlan({
      session,
      nodes,
      edges,
      frameworkOverride: args.framework || null,
      coverageMap,
      secondaryFrameworks
    });

    activeStore.transact(() => {
      for (const tc of plan.test_cases) {
        activeStore.upsertTestCase({
          session_id: sessionId,
          ...tc
        });
      }
    });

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
    const { store: activeStore, session } = findStoreForSession(sessionId);
    if (!session || !activeStore) {
      throw new Error(`Unknown session_id: ${sessionId}`);
    }

    const node = activeStore.getNode(args.node_id);
    if (!node) {
      throw new Error(`Unknown node_id: ${args.node_id}`);
    }

    if (session.mode === 'advisor') {
      const outcome = ADVISORY_OUTCOMES.includes(args.outcome)
        ? args.outcome
        : 'DEFERRED';
      const entry = activeStore.recordCalibration({
        session_id: sessionId,
        node_id: node.id,
        axis_category: node.axis_category,
        outcome,
        notes: args.notes || ''
      });
      const vars = node.variables && typeof node.variables === 'object' ? node.variables : {};
      const activeDna = getDnaStore();
      const dnaUpdate = activeDna.recordDecision({
        workspace: session.workspace || cwd,
        session_id: sessionId,
        node_id: node.id,
        archetype: args.archetype || vars.archetype || 'GENERAL',
        pattern_key: args.pattern_key || vars.pattern_key || node.title,
        title: node.title,
        rationale: node.mechanism,
        outcome,
        contextProfile: session.context_profile || {},
        user_delta: args.user_delta || '',
        modified_pattern_key: args.modified_pattern_key || '',
        explicit_rule: Boolean(args.explicit_rule),
        notes: args.notes || ''
      });
      return {
        recorded: entry,
        dna_update: dnaUpdate,
        dna_stats: activeDna.getStats(),
        // Everything a harness needs to track this decision as a deliverable (see harness-proposals.mjs).
        proposal: {
          session_id: sessionId,
          node_id: node.id,
          title: node.title,
          source_ref: node.source_ref || '',
          archetype: args.archetype || vars.archetype || 'GENERAL',
          pattern_key: args.pattern_key || vars.pattern_key || '',
          outcome,
          verify: typeof args.verify === 'string' ? args.verify : '',
          workspace: session.workspace || cwd
        }
      };
    }

    const outcome = ['CAUGHT_BUG', 'PASSED', 'FALSE_POSITIVE'].includes(args.outcome)
      ? args.outcome
      : 'PASSED';

    const entry = activeStore.recordCalibration({
      session_id: sessionId,
      node_id: node.id,
      axis_category: node.axis_category,
      outcome,
      notes: args.notes || ''
    });

    const stats = activeStore.getCalibrationStats();
    return {
      recorded: entry,
      axis_calibration: stats[node.axis_category] || null,
      all_axes: stats
    };
  }

  function dna(args = {}) {
    const activeDna = getDnaStore();
    const action = String(args.action || 'stats').toLowerCase();

    if (action === 'list') {
      return {
        db_path: activeDna.dbPath,
        atoms: activeDna.listAtoms({
          polarity: args.polarity || null,
          status: args.status || null,
          archetype: args.archetype || null
        })
      };
    }

    if (action === 'forget') {
      return {
        db_path: activeDna.dbPath,
        ...activeDna.forgetAtom(args.target)
      };
    }

    if (action === 'add') {
      if (!args.pattern_key) {
        throw new Error('pattern_key is required for dna add');
      }
      const outcome = String(args.polarity || 'PREFER').toUpperCase() === 'AVOID'
        ? 'REJECTED_BLOAT'
        : 'ACCEPTED';
      const res = activeDna.recordDecision({
        workspace: args.cwd || cwd,
        session_id: 'cli_manual',
        node_id: 'manual',
        archetype: args.archetype || 'GENERAL',
        pattern_key: args.pattern_key,
        title: args.title || args.pattern_key,
        rationale: args.rationale || '',
        outcome,
        contextProfile: {
          platform: args.platform || 'any',
          audience: args.audience || 'any',
          risk_profile: args.risk_profile || 'operational'
        },
        explicit_rule: true,
        notes: args.rationale || 'Explicit CLI rule'
      });
      return {
        db_path: activeDna.dbPath,
        ...res
      };
    }

    return activeDna.getStats();
  }

  function status(args = {}) {
    const activeStore = getDefaultStore();
    const out = {
      db_path: activeStore.dbPath,
      sessions: activeStore.listSessions(10),
      calibration: activeStore.getCalibrationStats()
    };
    if (args.include_dna || dnaStore) {
      out.design_dna = getDnaStore().getStats();
    }
    return out;
  }

  function close() {
    for (const st of stores.values()) {
      st.close();
    }
    stores.clear();
    defaultStore = null;
    if (dnaStore) {
      dnaStore.close();
      dnaStore = null;
    }
  }

  return {
    surface,
    branch,
    challenge,
    testplan,
    record,
    dna,
    status,
    close
  };
}
