/**
 * Z-Probe Falsification-First Test Plan Compiler
 * Converts surviving PDAG risk nodes into prioritized, framework-idiomatic
 * falsification test specifications (R_TDD: FailureTrigger + ExpectedRedSignal)
 * anchored to real target method signatures and risk mechanisms.
 */

import fs from 'node:fs';
import path from 'node:path';
import { SEVERITY_FLOOR } from './epistemic.mjs';
import { detectDesktopUi } from './framework-detector.mjs';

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

const SIGNATURE_LINE_RE = /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\s+\w+|(?:const|let|var)\s+\w+\s*=\s*(?:async\s*)?(?:\([^)]*\)|[a-zA-Z_]\w*)\s*=>|(?:public|private|protected|internal)\s+(?:(?:static|virtual|override|sealed|async|partial)\s+)*[\w<>?[\],.\s]+\s+\w+\s*\(|(?:async\s+)?def\s+\w+\s*\(|func\s+(?:\([^)]+\)\s*)?\w+\s*\(|(?:pub\s+)?(?:async\s+)?fn\s+\w+\s*\()/;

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

function normalizeSourceFile(sourceRef) {
  return String(sourceRef || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/:\d+(?:-\d+)?$/, '')
    .trim();
}

/**
 * Resolves the enclosing function/method signature around a file:line reference when available on disk.
 * @param {string|null} workspace
 * @param {string} sourceRef
 * @returns {string|null}
 */
export function extractTargetSignature(workspace, sourceRef) {
  if (!workspace || !sourceRef) return null;
  const normalized = String(sourceRef).replace(/\\/g, '/');
  const m = normalized.match(/^(.+?):(\d+)(?:-\d+)?$/);
  const relFile = m ? m[1] : normalizeSourceFile(normalized);
  const lineNo = m ? Number(m[2]) : 1;
  if (!relFile || !Number.isFinite(lineNo) || lineNo < 1) return null;

  const absPath = path.isAbsolute(relFile) ? relFile : path.resolve(workspace, relFile);
  if (!fs.existsSync(absPath)) return null;

  let lines;
  try {
    lines = fs.readFileSync(absPath, 'utf8').split(/\r?\n/);
  } catch {
    return null;
  }

  const startIdx = Math.min(lines.length - 1, Math.max(0, lineNo - 1));
  const minIdx = Math.max(0, startIdx - 40);
  for (let i = startIdx; i >= minIdx; i -= 1) {
    const line = lines[i];
    if (SIGNATURE_LINE_RE.test(line)) {
      return line.trim().replace(/\s*\{?\s*$/, '').slice(0, 120);
    }
  }
  return null;
}

function defaultTrigger(node, testKind) {
  if (node.falsification_criterion) return node.falsification_criterion;
  if (node.variables?._failure_chain?.t0_trigger) return node.variables._failure_chain.t0_trigger;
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
  const axisSignal = defaults[testKind] || `Test fails reproducing: ${node.title}`;
  const mech = String(node.mechanism || '').trim();
  const chainImpact = String(node.variables?._failure_chain?.t2_cascading_impact || '').trim();
  if (chainImpact) {
    return mech ? `${chainImpact} — ${mech}` : chainImpact;
  }
  return mech ? `${mech} — ${axisSignal}` : axisSignal;
}

function buildSkeleton({ framework, testName, node, trigger, redSignal, targetSignature }) {
  const escapedTitle = String(node.title || testName).replace(/["'`]/g, '');
  const refNote = node.source_ref ? ` // Anchor: ${node.source_ref}` : '';
  const sigComment = targetSignature ? `Target: ${targetSignature}` : null;
  const chain = node.variables?._failure_chain || null;
  const chainText = chain
    ? `Chain: ${chain.t0_trigger || '?'} -> ${chain.t1_fault_state || '?'} -> ${chain.t2_cascading_impact || '?'}`
    : null;
  const withChainHeader = (code) => {
    if (!chainText || framework === 'z-vision') return code;
    const prefix = framework === 'pytest' || framework === 'unittest' ? `# ${chainText}` : `// ${chainText}`;
    return `${prefix}\n${code}`;
  };

  const body = (() => {
    switch (framework) {
    case 'xunit':
      return [
        `[Fact]${refNote}`,
        `public async Task ${testName}_ShouldNotFailUnderFault()`,
        '{',
        ...(sigComment ? [`    // ${sigComment}`] : []),
        `    // FailureTrigger: ${trigger}`,
        `    // ExpectedRedSignal: ${redSignal}`,
        '    // Arrange: seed minimal state reproducing preconditions',
        '    // Act: execute target operation under fault/boundary trigger',
        '    // Assert: verify invariant holds and no silent corruption occurs',
        `    throw new NotImplementedException("Implement falsification assertion for ${escapedTitle}");`,
        '}'
      ].join('\n');

    case 'nunit':
      return [
        `[Test]${refNote}`,
        `public async Task ${testName}_ShouldNotFailUnderFault()`,
        '{',
        ...(sigComment ? [`    // ${sigComment}`] : []),
        `    // FailureTrigger: ${trigger}`,
        `    // ExpectedRedSignal: ${redSignal}`,
        `    Assert.Fail("Implement falsification assertion for ${escapedTitle}");`,
        '}'
      ].join('\n');

    case 'mstest':
      return [
        `[TestMethod]${refNote}`,
        `public async Task ${testName}_ShouldNotFailUnderFault()`,
        '{',
        ...(sigComment ? [`    // ${sigComment}`] : []),
        `    // FailureTrigger: ${trigger}`,
        `    // ExpectedRedSignal: ${redSignal}`,
        `    Assert.Fail("Implement falsification assertion for ${escapedTitle}");`,
        '}'
      ].join('\n');

    case 'dotnet-custom':
      return [
        `// Custom .NET runner test method${refNote}`,
        `public static async Task ${testName}_ShouldNotFailUnderFault()`,
        '{',
        ...(sigComment ? [`    // ${sigComment}`] : []),
        `    // FailureTrigger: ${trigger}`,
        `    // ExpectedRedSignal: ${redSignal}`,
        `    throw new InvalidOperationException("Implement falsification check for ${escapedTitle}");`,
        '}'
      ].join('\n');

    case 'vitest':
    case 'jest':
      return [
        `test('${escapedTitle} — falsification check', async () => {${refNote}`,
        ...(sigComment ? [`  // ${sigComment}`] : []),
        `  // FailureTrigger: ${trigger}`,
        `  // ExpectedRedSignal: ${redSignal}`,
        '  // Arrange -> Act -> Assert invariant',
        `  throw new Error('Implement falsification assertion: ${escapedTitle}');`,
        '});'
      ].join('\n');

    case 'node-test':
      return [
        `test('${escapedTitle} — falsification check', async () => {${refNote}`,
        ...(sigComment ? [`  // ${sigComment}`] : []),
        `  // FailureTrigger: ${trigger}`,
        `  // ExpectedRedSignal: ${redSignal}`,
        `  assert.fail('Implement falsification assertion: ${escapedTitle}');`,
        '});'
      ].join('\n');

    case 'mocha':
      return [
        `it('${escapedTitle} — falsification check', async () => {${refNote}`,
        ...(sigComment ? [`  // ${sigComment}`] : []),
        `  // FailureTrigger: ${trigger}`,
        `  // ExpectedRedSignal: ${redSignal}`,
        `  throw new Error('Implement falsification assertion: ${escapedTitle}');`,
        '});'
      ].join('\n');

    case 'playwright':
      return [
        `test('${escapedTitle} — UI falsification check', async ({ page }) => {${refNote}`,
        ...(sigComment ? [`  // ${sigComment}`] : []),
        `  // FailureTrigger: ${trigger}`,
        `  // ExpectedRedSignal: ${redSignal}`,
        `  throw new Error('Implement Playwright falsification assertion: ${escapedTitle}');`,
        '});'
      ].join('\n');

    case 'pytest':
      return [
        `def test_${testName.toLowerCase()}():  # ${node.source_ref || 'risk'}`,
        ...(sigComment ? [`    # ${sigComment}`] : []),
        `    # FailureTrigger: ${trigger}`,
        `    # ExpectedRedSignal: ${redSignal}`,
        `    raise NotImplementedError("Implement falsification assertion: ${escapedTitle}")`
      ].join('\n');

    case 'unittest':
      return [
        `def test_${testName.toLowerCase()}(self):  # ${node.source_ref || 'risk'}`,
        ...(sigComment ? [`    # ${sigComment}`] : []),
        `    # FailureTrigger: ${trigger}`,
        `    # ExpectedRedSignal: ${redSignal}`,
        `    self.fail("Implement falsification assertion: ${escapedTitle}")`
      ].join('\n');

    case 'go-test':
      return [
        `func Test${testName}(t *testing.T) {${refNote}`,
        ...(sigComment ? [`\t// ${sigComment}`] : []),
        `\t// FailureTrigger: ${trigger}`,
        `\t// ExpectedRedSignal: ${redSignal}`,
        `\tt.Fatalf("Implement falsification assertion: ${escapedTitle}")`,
        '}'
      ].join('\n');

    case 'cargo-test':
      return [
        `#[test]${refNote}`,
        `fn test_${testName.toLowerCase()}() {`,
        ...(sigComment ? [`    // ${sigComment}`] : []),
        `    // FailureTrigger: ${trigger}`,
        `    // ExpectedRedSignal: ${redSignal}`,
        `    panic!("Implement falsification assertion: ${escapedTitle}");`,
        '}'
      ].join('\n');

    case 'junit':
      return [
        `@Test${refNote}`,
        `void ${testName.charAt(0).toLowerCase() + testName.slice(1)}ShouldNotFailUnderFault() {`,
        ...(sigComment ? [`    // ${sigComment}`] : []),
        `    // FailureTrigger: ${trigger}`,
        `    // ExpectedRedSignal: ${redSignal}`,
        `    fail("Implement falsification assertion: ${escapedTitle}");`,
        '}'
      ].join('\n');

    case 'z-vision':
      return JSON.stringify({
        tool: 'zvision_plan',
        description: `Falsification UI check: ${escapedTitle}`,
        ...(targetSignature ? { target_signature: targetSignature } : {}),
        ...(chain ? { failure_chain: chain } : {}),
        failure_trigger: trigger,
        expected_red_signal: redSignal,
        render_alternative: 'For isolated WinForms layout/state checks, run z-craft scripts/render-winform.ps1 and inspect PNGs.',
        plan_batch: [
          { action: 'click', name: '<target-control>', expect_change: true },
          { assert_ocr: '<expected-error-or-state>', timeout_ms: 2000 }
        ]
      }, null, 2);

    default:
      return [
        `// ${escapedTitle}${refNote}`,
        ...(sigComment ? [`// ${sigComment}`] : []),
        `// FailureTrigger: ${trigger}`,
        `// ExpectedRedSignal: ${redSignal}`,
        `assert.fail('Implement falsification test for ${escapedTitle}');`
      ].join('\n');
    }
  })();
  return withChainHeader(body);
}

/**
 * Compiles surviving PDAG nodes into a prioritized falsification-first test plan.
 */
export function compileTestPlan({
  session,
  nodes,
  edges = [],
  frameworkOverride = null,
  coverageMap = {},
  secondaryFrameworks = null
}) {
  const framework = frameworkOverride || session?.framework || 'node-assert';
  const secondary = Array.isArray(secondaryFrameworks)
    ? secondaryFrameworks
    : Array.isArray(session?.secondary_frameworks)
      ? session.secondary_frameworks
      : [];

  const conjunctionTargets = new Set(
    edges.filter((e) => e.relation === 'CONJUNCTION_OF').map((e) => e.target_id)
  );

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const perspSets = new Map();
  for (const n of nodes) {
    const set = new Set();
    if (n.variables?._perspective) set.add(n.variables._perspective);
    perspSets.set(n.id, set);
  }
  for (const e of edges) {
    if (e.relation !== 'MERGES_WITH') continue;
    const targetSet = perspSets.get(e.target_id);
    const srcPersp = nodeById.get(e.source_id)?.variables?._perspective;
    if (targetSet && srcPersp) targetSet.add(srcPersp);
  }
  const effectiveImpact = (n) => {
    const convBonus = Math.min(0.30, Math.max(0, (perspSets.get(n.id)?.size || 0) - 1) * 0.15);
    const isComp = conjunctionTargets.has(n.id) || (n.parent_ids && n.parent_ids.length >= 2);
    return Number((Number(n.severity || 0) + convBonus + (isComp ? 0.05 : 0)).toFixed(6));
  };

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
      const impactDiff = effectiveImpact(b) - effectiveImpact(a);
      if (impactDiff !== 0) return impactDiff;
      return Number(b.priority_score) - Number(a.priority_score);
    });

  const testCases = surviving.map((node) => {
    const isCompound = conjunctionTargets.has(node.id) || (node.parent_ids && node.parent_ids.length >= 2);
    const effectiveAxis = isCompound ? 'COMPOUND_INTERACTION' : node.axis_category;
    const testKind = AXIS_TO_TEST_KIND[effectiveAxis] || 'BOUNDARY_PROPERTY';
    const srcFile = normalizeSourceFile(node.source_ref);

    const isDesktopUiFile = Boolean(srcFile) && (
      /\.(xaml|xaml\.cs|Designer\.cs)$/i.test(srcFile) ||
      /(?:^|[\\/])(?:frm|uc|dlg)\w*\.cs$/i.test(srcFile) ||
      /(winforms|wpf|xaml|form\.cs|xtraform)/i.test(srcFile) ||
      detectDesktopUi(session?.workspace || process.cwd(), [srcFile])
    );

    const specFramework = !frameworkOverride && (
      isDesktopUiFile || (effectiveAxis === 'UI_INTERACTION_EDGE' && secondary.includes('z-vision'))
    )
      ? 'z-vision'
      : framework;

    const covInfo = coverageMap[srcFile] || { status: 'UNCOVERED', related_test_files: [] };
    const targetSignature = extractTargetSignature(session?.workspace || null, node.source_ref);
    const failureTrigger = defaultTrigger(node, testKind);
    const expectedRedSignal = defaultRedSignal(node, testKind);
    const testName = sanitizeIdent(node.title);
    const rawVars = node.variables && typeof node.variables === 'object' ? node.variables : {};
    const chain = rawVars._failure_chain || null;
    const perspective = rawVars._perspective || null;
    const cleanVars = Object.fromEntries(
      Object.entries(rawVars).filter(([k]) => k !== '_perspective' && k !== '_failure_chain')
    );
    const varSummary = Object.keys(cleanVars).length > 0
      ? `; variables=${JSON.stringify(cleanVars)}`
      : '';

    return {
      node_id: node.id,
      title: node.title,
      risk_axis: node.axis_category,
      epistemic_class: node.epistemic_class,
      lifecycle: node.lifecycle,
      ...(perspective ? { perspective } : {}),
      ...(chain ? { failure_chain: chain } : {}),
      severity: Number(node.severity),
      tail_risk_protected: Number(node.severity) >= SEVERITY_FLOOR,
      test_kind: testKind,
      framework: specFramework,
      coverage_status: covInfo.status,
      target_test_file: covInfo.related_test_files?.[0] || '(new test file required)',
      ...(targetSignature ? { target_signature: targetSignature } : {}),
      failure_trigger: failureTrigger,
      arrange: `Preconditions from ${node.source_ref || 'session target'}${targetSignature ? ` (${targetSignature})` : ''}; assumptions=${(node.assumptions || []).join('; ') || 'none'}${varSummary}`,
      act: chain?.t1_fault_state
        ? `Invoke ${targetSignature || 'target operation'} -> ${chain.t1_fault_state}`
        : `Invoke ${targetSignature || 'target operation'} triggering ${testKind}`,
      expected_red_signal: expectedRedSignal,
      skeleton: buildSkeleton({
        framework: specFramework,
        testName,
        node,
        trigger: failureTrigger,
        redSignal: expectedRedSignal,
        targetSignature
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
    lines.push(`- **TestKind**: \`${tc.test_kind}\` | **Framework**: \`${tc.framework}\` | **Coverage**: \`${tc.coverage_status}\` | **Target File**: \`${tc.target_test_file}\``);
    if (tc.target_signature) {
      lines.push(`- **TargetSignature**: \`${tc.target_signature}\``);
    }
    if (tc.failure_chain) {
      lines.push(`- **Chain**: \`${tc.failure_chain.t0_trigger}\` -> \`${tc.failure_chain.t1_fault_state || '?'}\` -> \`${tc.failure_chain.t2_cascading_impact || '?'}\``);
    }
    lines.push(`- **FailureTrigger**: ${tc.failure_trigger}`);
    lines.push(`- **ExpectedRedSignal**: ${tc.expected_red_signal}`);
    lines.push('```');
    lines.push(tc.skeleton);
    lines.push('```');
    lines.push('');
  }
  return lines.join('\n');
}
