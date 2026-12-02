/**
 * Z-Probe Falsification-First Test Plan Compiler
 * Converts surviving PDAG risk nodes into prioritized, framework-idiomatic
 * falsification test specifications (R_TDD: FailureTrigger + ExpectedRedSignal).
 */

import { SEVERITY_FLOOR } from './epistemic.mjs';

const AXIS_TO_TEST_KIND = {
  CONCURRENCY_LOCK: 'CONCURRENCY_RACE',
  DATA_BOUNDARY_PRECISION: 'BOUNDARY_PROPERTY',
  DB_TRANSACTION_CONSISTENCY: 'TRANSACTION_INVARIANT',
  EXTERNAL_IO_RETRY: 'FAULT_INJECTION',
  AUTH_SECURITY_INJECTION: 'ADVERSARIAL_SECURITY',
  STATE_LIFECYCLE_RESOURCE: 'STATE_TRANSITION_FAULT',
  UI_INTERACTION_EDGE: 'UI_4STATE_OR_E2E',
  COMPOUND_INTERACTION: 'COMPOUND_INTERACTION'
};

function sanitizeIdent(text) {
  const words = String(text || 'RiskScenario')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 8)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  const joined = words.join('') || 'RiskScenario';
  return /^[0-9]/.test(joined) ? `Test${joined}` : joined;
}

function defaultTrigger(node, testKind) {
  if (node.falsification_criterion) return node.falsification_criterion;
  const defaults = {
    CONCURRENCY_RACE: 'Spawn >= 2 concurrent tasks racing on the same target key/lock with barrier synchronization.',
    BOUNDARY_PROPERTY: 'Pass 0, negative, empty collection, null/whitespace, or decimal precision boundary inputs.',
    TRANSACTION_INVARIANT: 'Inject a mid-transaction fault after first write and assert full rollback with zero orphan state.',
    FAULT_INJECTION: 'Simulate downstream timeout/503 followed by retry and assert idempotency without duplicate writes.',
    ADVERSARIAL_SECURITY: 'Supply SQL/path/HTML payload or unauthorized actor context and assert rejection before sink execution.',
    STATE_TRANSITION_FAULT: 'Trigger exception during state transition and assert handle/BeginUpdate cleanup and valid state.',
    UI_4STATE_OR_E2E: 'Trigger double-click submit + delayed/failed response and verify loading, empty, or error recovery.',
    COMPOUND_INTERACTION: 'Trigger both coupled failure conditions concurrently and assert invariant preservation.'
  };
  return defaults[testKind] || `Exercise failure mechanism: ${node.mechanism}`;
}

function defaultRedSignal(node, testKind) {
  const defaults = {
    CONCURRENCY_RACE: 'Deadlock timeout, lost update, or duplicate key/stock allocation observed before fix.',
    BOUNDARY_PROPERTY: 'Unhandled DivideByZero/IndexOutOfRange, silent precision drift, or wrong truncation.',
    TRANSACTION_INVARIANT: 'Partial commit persists orphan rows or corrupts balance totals.',
    FAULT_INJECTION: 'Duplicate side effects created or caller hangs without CancellationToken abort.',
    ADVERSARIAL_SECURITY: 'Unsanitized payload reaches sink or unauthorized mutation succeeds.',
    STATE_TRANSITION_FAULT: 'Swallowed exception leaves corrupted state or leaked unmanaged resource.',
    UI_4STATE_OR_E2E: 'Stale async response overwrites newer UI state or button remains stuck disabled.',
    COMPOUND_INTERACTION: 'Cascading failure violates end-state consistency invariant.'
  };
  return defaults[testKind] || `Test fails reproducing: ${node.title}`;
}

function buildSkeleton({ framework, testName, node, trigger, redSignal }) {
  const escapedTitle = String(node.title || testName).replace(/["'`]/g, '');
  const refNote = node.source_ref ? ` // Anchor: ${node.source_ref}` : '';

  switch (framework) {
    case 'xunit':
      return [
        `[Fact]${refNote}`,
        `public async Task ${testName}_ShouldNotFailUnderFault()`,
        '{',
        `    // FailureTrigger: ${trigger}`,
        `    // ExpectedRedSignal: ${redSignal}`,
        '    // Arrange: seed minimal state reproducing the preconditions',
        '    // Act: execute target operation under fault/boundary trigger',
        '    // Assert: verify invariant holds and no silent corruption occurs',
        '    throw new NotImplementedException("Implement falsification assertion for " + "' + escapedTitle + '");',
        '}'
      ].join('\n');

    case 'nunit':
      return [
        `[Test]${refNote}`,
        `public async Task ${testName}_ShouldNotFailUnderFault()`,
        '{',
        `    // FailureTrigger: ${trigger}`,
        `    // ExpectedRedSignal: ${redSignal}`,
        '    Assert.Fail("Implement falsification assertion for ' + escapedTitle + '");',
        '}'
      ].join('\n');

    case 'vitest':
    case 'jest':
      return [
        `test('${escapedTitle} — falsification check', async () => {${refNote}`,
        `  // FailureTrigger: ${trigger}`,
        `  // ExpectedRedSignal: ${redSignal}`,
        '  // Arrange -> Act -> Assert invariant',
        `  throw new Error('Implement falsification assertion: ${escapedTitle}');`,
        '});'
      ].join('\n');

    case 'pytest':
      return [
        `def test_${testName.toLowerCase()}():  # ${node.source_ref || 'risk'}`,
        `    # FailureTrigger: ${trigger}`,
        `    # ExpectedRedSignal: ${redSignal}`,
        `    raise NotImplementedError("Implement falsification assertion: ${escapedTitle}")`
      ].join('\n');

    case 'z-vision':
      return JSON.stringify({
        tool: 'zvision_plan',
        description: `Falsification UI check: ${escapedTitle}`,
        plan_batch: [
          { action: 'click', name: '<target-control>', expect_change: true },
          { assert_ocr: '<expected-error-or-state>', timeout_ms: 2000 }
        ]
      }, null, 2);

    default:
      return [
        `// ${escapedTitle}${refNote}`,
        `// FailureTrigger: ${trigger}`,
        `// ExpectedRedSignal: ${redSignal}`,
        `assert.fail('Implement falsification test for ${escapedTitle}');`
      ].join('\n');
  }
}

/**
 * Compiles surviving PDAG nodes into a prioritized falsification-first test plan.
 */
export function compileTestPlan({ session, nodes, edges = [], frameworkOverride = null, coverageMap = {} }) {
  const framework = frameworkOverride || session?.framework || 'node-assert';

  const conjunctionTargets = new Set(
    edges.filter((e) => e.relation === 'CONJUNCTION_OF').map((e) => e.target_id)
  );

  const lifecycleWeight = {
    SUPPORTED: 3,
    CONTESTED: 2,
    UNDER_BLIND_REVIEW: 1,
    PROPOSED: 1
  };

  const surviving = nodes
    .filter((n) => n.lifecycle !== 'FALSIFIED' && n.lifecycle !== 'DEDUP_MERGED')
    .sort((a, b) => {
      const aCat = Number(a.severity) >= SEVERITY_FLOOR ? 1 : 0;
      const bCat = Number(b.severity) >= SEVERITY_FLOOR ? 1 : 0;
      if (aCat !== bCat) return bCat - aCat;
      const aLife = lifecycleWeight[a.lifecycle] || 0;
      const bLife = lifecycleWeight[b.lifecycle] || 0;
      if (aLife !== bLife) return bLife - aLife;
      if (Number(b.severity) !== Number(a.severity)) {
        return Number(b.severity) - Number(a.severity);
      }
      return Number(b.priority_score) - Number(a.priority_score);
    });

  const testCases = surviving.map((node) => {
    const isCompound = conjunctionTargets.has(node.id) || (node.parent_ids && node.parent_ids.length >= 2);
    const effectiveAxis = isCompound ? 'COMPOUND_INTERACTION' : node.axis_category;
    const testKind = AXIS_TO_TEST_KIND[effectiveAxis] || 'BOUNDARY_PROPERTY';
    const specFramework =
      effectiveAxis === 'UI_INTERACTION_EDGE' && framework === 'xunit' && /winforms|wpf|xaml/i.test(node.source_ref || '')
        ? 'z-vision'
        : framework;

    const srcFile = String(node.source_ref || '').split(':')[0];
    const covInfo = coverageMap[srcFile] || { status: 'UNCOVERED', related_test_files: [] };
    const failureTrigger = defaultTrigger(node, testKind);
    const expectedRedSignal = defaultRedSignal(node, testKind);
    const testName = sanitizeIdent(node.title);

    return {
      node_id: node.id,
      title: node.title,
      risk_axis: node.axis_category,
      epistemic_class: node.epistemic_class,
      lifecycle: node.lifecycle,
      severity: Number(node.severity),
      tail_risk_protected: Number(node.severity) >= SEVERITY_FLOOR,
      test_kind: testKind,
      framework: specFramework,
      coverage_status: covInfo.status,
      target_test_file: covInfo.related_test_files?.[0] || '(new test file required)',
      failure_trigger: failureTrigger,
      arrange: `Preconditions from ${node.source_ref || 'session target'}; assumptions=${(node.assumptions || []).join('; ') || 'none'}`,
      act: `Execute operation triggering ${testKind}`,
      expected_red_signal: expectedRedSignal,
      skeleton: buildSkeleton({
        framework: specFramework,
        testName,
        node,
        trigger: failureTrigger,
        redSignal: expectedRedSignal
      })
    };
  });

  const filteredOut = nodes
    .filter((n) => n.lifecycle === 'FALSIFIED' || n.lifecycle === 'DEDUP_MERGED')
    .map((n) => ({ node_id: n.id, title: n.title, lifecycle: n.lifecycle }));

  return {
    session_id: session.id,
    framework,
    total_nodes: nodes.length,
    planned_count: testCases.length,
    filtered_out_count: filteredOut.length,
    filtered_out: filteredOut,
    test_cases: testCases
  };
}

/**
 * Formats a compiled test plan as concise Markdown.
 */
export function formatTestPlanMarkdown(plan) {
  const lines = [
    `# Z-Probe Test Plan (${plan.session_id})`,
    `- Framework: \`${plan.framework}\` | Planned: **${plan.planned_count}** | Filtered (Falsified/Merged): **${plan.filtered_out_count}**`,
    ''
  ];

  for (const [idx, tc] of plan.test_cases.entries()) {
    const tailBadge = tc.tail_risk_protected ? ' [CATASTROPHIC_FLOOR]' : '';
    lines.push(`## ${idx + 1}. ${tc.title}${tailBadge}`);
    lines.push(`- **Risk**: \`${tc.node_id}\` | Axis: \`${tc.risk_axis}\` | Severity: \`${tc.severity}\` | Lifecycle: \`${tc.lifecycle}\``);
    lines.push(`- **TestKind**: \`${tc.test_kind}\` | **Coverage**: \`${tc.coverage_status}\` | **Target File**: \`${tc.target_test_file}\``);
    lines.push(`- **FailureTrigger**: ${tc.failure_trigger}`);
    lines.push(`- **ExpectedRedSignal**: ${tc.expected_red_signal}`);
    lines.push('```');
    lines.push(tc.skeleton);
    lines.push('```');
    lines.push('');
  }
  return lines.join('\n');
}
