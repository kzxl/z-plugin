export const PERSPECTIVES = Object.freeze([
  'ATTACKER',
  'CHAOS_CONCURRENCY',
  'DOMAIN_AUDITOR',
  'SKEPTIC'
]);

export const INVESTIGATOR_PERSPECTIVES = Object.freeze([
  'ATTACKER',
  'CHAOS_CONCURRENCY',
  'DOMAIN_AUDITOR'
]);

export const PERSPECTIVE_LENSES = Object.freeze({
  ATTACKER: Object.freeze({
    id: 'ATTACKER',
    role: 'Adversarial Attacker & Boundary Breaker',
    axes: ['AUTH_SECURITY_INJECTION', 'EXTERNAL_IO_RETRY', 'DATA_BOUNDARY_PRECISION'],
    mandate:
      'Assume hostile, malformed, reordered, or forged inputs across API/IPC/auth/path boundaries. Trace how validation gaps become privilege escalation, injection, or silent corruption.',
    dispatch_hint:
      'Focus on untrusted entry points, deserialization, SQL/shell formatting, auth bypass, and fail-open fallbacks.'
  }),
  CHAOS_CONCURRENCY: Object.freeze({
    id: 'CHAOS_CONCURRENCY',
    role: 'Chaos & Concurrency Stress Engineer',
    axes: ['CONCURRENCY_LOCK', 'STATE_LIFECYCLE_RESOURCE', 'EXTERNAL_IO_RETRY'],
    mandate:
      'Assume competing threads/processes, partial crashes, stale caches, retry storms, lock inversion, and out-of-order async callbacks. Trace race windows to deadlocks or split-brain state.',
    dispatch_hint:
      'Focus on TOCTOU windows, non-atomic read-modify-write, missing timeouts/cancellation, and retry non-idempotency.'
  }),
  DOMAIN_AUDITOR: Object.freeze({
    id: 'DOMAIN_AUDITOR',
    role: 'Domain Invariant & Data Integrity Auditor',
    axes: ['DB_TRANSACTION_CONSISTENCY', 'DATA_BOUNDARY_PRECISION', 'UI_INTERACTION_EDGE'],
    mandate:
      'Assume subtle business-rule drift, unit/timezone/rounding mismatch, dual-write drift, partial transaction commits, and cross-version schema regressions.',
    dispatch_hint:
      'Focus on financial/quantity invariants, state-machine illegal transitions, dual-store consistency, and migration edges.'
  }),
  SKEPTIC: Object.freeze({
    id: 'SKEPTIC',
    role: 'Independent Blind Falsification Skeptic',
    axes: [],
    mandate:
      'Operate strictly on blind envelopes without prior priority scores or scanner hints. Disprove risks via concrete guard conditions, contradictions, or identify the weakest link in T0 -> T1 -> T2.',
    dispatch_hint:
      'Invoke in a fresh isolated subagent (`research` or `self`) after `zprobe_challenge(action="prepare")`.'
  })
});

const CHAIN_KEYS = ['t0_trigger', 't1_fault_state', 't2_cascading_impact'];

/**
 * Validate a causal T0 -> T1 -> T2 failure chain.
 * @param {unknown} rawChain
 * @returns {{ valid: boolean, complete: boolean, partial: boolean, chain: object | null, missing_links: string[] }}
 */
export function validateFailureChain(rawChain) {
  if (!rawChain || typeof rawChain !== 'object' || Array.isArray(rawChain)) {
    return {
      valid: false,
      complete: false,
      partial: false,
      chain: null,
      missing_links: [...CHAIN_KEYS]
    };
  }

  const normalized = {};
  const missingLinks = [];
  let presentCount = 0;

  for (const key of CHAIN_KEYS) {
    const val = String(rawChain[key] ?? '').trim();
    if (val) {
      normalized[key] = val;
      presentCount += 1;
    } else {
      missingLinks.push(key);
    }
  }

  if (presentCount === 0) {
    return {
      valid: false,
      complete: false,
      partial: false,
      chain: null,
      missing_links: missingLinks
    };
  }

  const complete = missingLinks.length === 0;
  return {
    valid: complete,
    complete,
    partial: !complete,
    chain: normalized,
    missing_links: missingLinks
  };
}

function summarizeRefs(items, limit = 5) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const ref = typeof item === 'string' ? item : item?.source_ref;
    if (!ref || seen.has(ref)) continue;
    seen.add(ref);
    out.push(ref);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Derive structured multi-perspective exploration briefs from a surface scan.
 * @param {{ scan: object, sessionId?: string }} params
 */
export function buildPerspectiveBriefs({ scan, sessionId = '' }) {
  const targetFiles = Array.isArray(scan?.target_files) ? scan.target_files : [];
  const findings = Array.isArray(scan?.structural_findings) ? scan.structural_findings : [];
  const activeAxes = Array.isArray(scan?.active_axes) ? scan.active_axes : [];
  const compoundPairs = Array.isArray(scan?.compound_pairs) ? scan.compound_pairs : [];
  const coverageGaps = Array.isArray(scan?.coverage_gaps) ? scan.coverage_gaps : [];
  const hotspots = Array.isArray(scan?.hotspots) ? scan.hotspots : [];

  const briefs = INVESTIGATOR_PERSPECTIVES.map((perspectiveId) => {
    const lens = PERSPECTIVE_LENSES[perspectiveId];
    const axisSet = new Set(lens.axes);

    const matchingAxes = activeAxes
      .filter((a) => axisSet.has(a.axis))
      .map((a) => ({
        axis: a.axis,
        anchor_count: a.anchor_count,
        severity_hint: a.severity_hint,
        sample_refs: a.sample_refs
      }));

    const matchingFindings = findings
      .filter((f) => axisSet.has(f.axis_category))
      .slice(0, 5)
      .map((f) => ({
        axis_category: f.axis_category,
        pattern_id: f.pattern_id,
        source_ref: f.source_ref,
        detail: f.detail
      }));

    const matchingCompound = compoundPairs
      .filter((cp) => Array.isArray(cp.axes) && cp.axes.some((ax) => axisSet.has(ax)))
      .slice(0, 3);

    const priorityRefs = summarizeRefs([
      ...matchingFindings,
      ...matchingAxes.flatMap((a) => a.sample_refs || []),
      ...coverageGaps.map((g) => g.file),
      ...hotspots.map((h) => h.file),
      ...targetFiles
    ]);

    return {
      perspective: perspectiveId,
      role: lens.role,
      focus_axes: [...lens.axes],
      mandate: lens.mandate,
      dispatch_hint: lens.dispatch_hint,
      priority_refs: priorityRefs,
      active_axis_signals: matchingAxes,
      structural_seeds: matchingFindings,
      compound_signals: matchingCompound
    };
  });

  const skeptic = PERSPECTIVE_LENSES.SKEPTIC;
  return {
    session_id: sessionId || null,
    recommended_fanout: briefs.length,
    output_contract: {
      required_fields: [
        'perspective',
        'title',
        'mechanism',
        'axis_category',
        'source_ref',
        'severity',
        'failure_chain'
      ],
      failure_chain_schema: {
        t0_trigger: 'Concrete external input, timing window, or state precondition',
        t1_fault_state: 'Intermediate corrupted invariant, lock contention, or unchecked state',
        t2_cascading_impact: 'Observable failure mode, data loss, or security breach'
      }
    },
    investigators: briefs,
    skeptic_protocol: {
      perspective: skeptic.id,
      role: skeptic.role,
      mandate: skeptic.mandate,
      next_step:
        'After submitting investigator branches via zprobe_branch, call zprobe_challenge(action="prepare") and pass the blind_envelopes + skeptic_dispatch_prompt to an isolated subagent.'
    }
  };
}

/**
 * Build a clean, zero-leakage prompt for dispatching an independent Skeptic subagent.
 * Defaults to compact node_id references to avoid duplicating blind_envelopes JSON;
 * set embedEnvelopes=true to inline the full JSON envelopes.
 * @param {{ sessionId: string, blindEnvelopes: object[], embedEnvelopes?: boolean }} params
 */
export function buildSkepticDispatchPrompt({ sessionId, blindEnvelopes, embedEnvelopes = false }) {
  const envelopes = blindEnvelopes || [];
  const targetIds = envelopes.map((e) => e.node_id).filter(Boolean);
  const envelopeSection = embedEnvelopes
    ? ['Blind Envelopes:', JSON.stringify(envelopes, null, 2)]
    : [`Target node_ids: [${targetIds.join(', ')}] — inspect the accompanying blind_envelopes array.`];

  return [
    'You are the independent SKEPTIC reviewer in a blinded adversarial falsification protocol.',
    'You MUST NOT rely on prior severity rankings or scanner hints (none are provided).',
    'Inspect ONLY the referenced code locations (`source_ref`) and evaluate each blind envelope on concrete evidence:',
    '',
    'For each branch envelope:',
    '1. Identify the strongest hidden assumption or verify the T0 -> T1 -> T2 causal chain step by step.',
    '2. Try to DISPROVE the risk with a concrete guard condition, invariant, or unreachable branch in the codebase.',
    '3. If a step in T0 -> T1 -> T2 cannot actually execute, specify `broken_link` (one of: "t0_trigger", "t1_fault_state", "t2_cascading_impact", or "unstated_assumption").',
    '4. Choose verdict:',
    '   - "FALSIFIED": you found a concrete guard/invariant that prevents T0->T1->T2 (provide `counterexample`, `evidence_ref`, `broken_link`).',
    '   - "SUPPORTED": the causal chain holds against the code (confirm `hidden_assumption` and `skeptic_notes`).',
    '   - "CONTESTED": insufficient evidence or partial guard without runtime proof (provide `hidden_assumption` and `skeptic_notes`).',
    '',
    `Session ID: ${sessionId}`,
    '',
    'Return ONLY a JSON object matching the `zprobe_challenge` verdict contract:',
    '{',
    `  "session_id": "${sessionId}",`,
    '  "action": "verdict",',
    '  "verdicts": [',
    '    {',
    '      "node_id": "...",',
    '      "verdict": "FALSIFIED | SUPPORTED | CONTESTED",',
    '      "broken_link": "t0_trigger | t1_fault_state | t2_cascading_impact | unstated_assumption",',
    '      "hidden_assumption": "...",',
    '      "counterexample": "...",',
    '      "evidence_ref": "relative/path.ext:line",',
    '      "skeptic_notes": "..."',
    '    }',
    '  ]',
    '}',
    '',
    ...envelopeSection
  ].join('\n');
}
