#!/usr/bin/env node
/**
 * Z-Probe UX/UI Advisor Accuracy & Feasibility Experiment (U1–U4)
 * Benchmarks grounded UI signal detection (Recall vs False-Positive Rate),
 * cross-platform Design DNA transfer (desktop_erp -> web_saas) with ui_snapshot,
 * anti-bloat Skeptic gating, and cross-app learning persistence.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createProbeEngine } from '../plugins/z-probe/scripts/lib/probe-engine.mjs';
import { openDesignDnaStore } from '../plugins/z-probe/scripts/lib/design-dna.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function ok(cond, msg) {
  assert.ok(cond, msg);
  console.log(`  ok   ${msg}`);
}

const EXPECTED_V1_SIGNALS = [
  'MISSING_TABULAR_NUMS_ON_TABLE',
  'MODAL_FILTER_BOTTLENECK',
  'DESTRUCTIVE_WITHOUT_SAFE_RECOVERY',
  'ADJACENT_PRIMARY_DESTRUCTIVE_BUTTONS',
  'MISSING_4STATE_COVERAGE',
  'EXCESSIVE_CHROME_OR_DECORATION',
  'MISSING_KEYBOARD_ACCESS'
];

const REQUIRED_V1_ARCHETYPES = [
  'HIGH_VOLUME_GRID',
  'FILTER_TOOLBAR',
  'MODAL_DIALOG_FLOW',
  'DASHBOARD_METRICS',
  'DESTRUCTIVE_ACTION'
];

console.log('z-probe: UX/UI Advisor accuracy & feasibility experiment');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zprobe-ui-exp-'));
const prevDbEnv = process.env.ZPROBE_DB_PATH;
const prevDnaEnv = process.env.ZPROBE_DNA_PATH;

try {
  const localDbPath = path.join(tmpRoot, 'ui-exp-local.sqlite');
  const dnaPath = path.join(tmpRoot, 'ui-exp-dna.sqlite');
  process.env.ZPROBE_DB_PATH = localDbPath;
  process.env.ZPROBE_DNA_PATH = dnaPath;

  const v1Rel = 'bench/sample-ui/erp-orders-v1.html';
  const v2Rel = 'bench/sample-ui/erp-orders-v2-clean.html';
  const v1Lines = fs.readFileSync(path.join(root, v1Rel), 'utf8').split(/\r?\n/).length;

  // U1: Grounded UI Signal Accuracy (Recall on v1 vs False-Positive Rate on v2-clean)
  const engineU1 = createProbeEngine({ cwd: root, dnaPath });
  const surfV1 = await engineU1.surface({
    mode: 'advisor',
    files: [v1Rel],
    prompt: 'Audit ERP Order Management v1 UX/UI'
  });
  const surfV2 = await engineU1.surface({
    mode: 'advisor',
    files: [v2Rel],
    prompt: 'Audit ERP Order Management v2 clean reference UX/UI'
  });

  const v1SignalIds = surfV1.ui_signals.map((s) => s.signal_id);
  const v1Matched = EXPECTED_V1_SIGNALS.filter((id) => v1SignalIds.includes(id));
  const v1RefsValid = surfV1.ui_signals.every((s) => {
    const m = String(s.source_ref || '').match(/^(.+):(\d+)$/);
    if (!m) return false;
    const lineNo = Number(m[2]);
    return m[1] === v1Rel && lineNo >= 1 && lineNo <= v1Lines;
  });
  const v1Archetypes = surfV1.detected_archetypes.map((a) => a.archetype);
  const allArchMatched = REQUIRED_V1_ARCHETYPES.every((a) => v1Archetypes.includes(a));

  const recallPct = Math.round((v1Matched.length / EXPECTED_V1_SIGNALS.length) * 100);
  const fprPct = Math.round((surfV2.ui_signals.length / EXPECTED_V1_SIGNALS.length) * 100);

  ok(
    v1Matched.length === EXPECTED_V1_SIGNALS.length && v1RefsValid && allArchMatched,
    `U1a v1 UI recall=${recallPct}% (${v1Matched.length}/${EXPECTED_V1_SIGNALS.length}), all source_refs valid, 5 required UI archetypes detected`
  );
  ok(
    surfV2.ui_signals.length === 0,
    `U1b v2-clean UI false-positive rate=${fprPct}% (${surfV2.ui_signals.length}/${EXPECTED_V1_SIGNALS.length} signals)`
  );
  engineU1.close();

  // U2: Cross-Platform UI Design DNA Transfer (desktop_erp -> web_saas + ui_snapshot)
  const dnaSeed = openDesignDnaStore(dnaPath);
  const erpCtx = { platform: 'desktop_erp', audience: 'operator', risk_profile: 'financial' };
  const seededAtomInline = dnaSeed.recordDecision({
    workspace: 'winforms-warehouse-erp',
    session_id: 'erp_hist_1',
    node_id: 'erp_n1',
    archetype: 'FILTER_TOOLBAR',
    pattern_key: 'inline_filter_toolbar',
    title: 'Inline filter toolbar above grid with keyboard focus shortcut',
    rationale: 'Operators filter high-volume grids inline without modal popups',
    outcome: 'ACCEPTED',
    contextProfile: erpCtx,
    explicit_rule: true
  }).atom;
  dnaSeed.recordDecision({
    workspace: 'winforms-warehouse-erp',
    session_id: 'erp_hist_2',
    node_id: 'erp_n2',
    archetype: 'HIGH_VOLUME_GRID',
    pattern_key: 'compact_tabular_grid',
    title: 'Dense grid rows with right-aligned tabular numbers',
    rationale: 'Tabular numeric alignment speeds up scanning amounts and quantities',
    outcome: 'ACCEPTED',
    contextProfile: erpCtx,
    explicit_rule: true
  });
  dnaSeed.recordDecision({
    workspace: 'winforms-warehouse-erp',
    session_id: 'erp_hist_3',
    node_id: 'erp_n3',
    archetype: 'DESTRUCTIVE_ACTION',
    pattern_key: 'draft_undo_posted_confirm',
    title: 'Soft-delete Undo toast for drafts; explicit confirm only for posted records',
    rationale: 'Avoid modal fatigue on drafts while guarding financial ledger entries',
    outcome: 'ACCEPTED',
    contextProfile: erpCtx,
    explicit_rule: true
  });
  dnaSeed.recordDecision({
    workspace: 'winforms-warehouse-erp',
    session_id: 'erp_hist_4',
    node_id: 'erp_n4',
    archetype: 'FILTER_TOOLBAR',
    pattern_key: 'modal_filter_dialog',
    title: 'Modal popup dialog for table filtering',
    rationale: 'Modal filter interrupts operator keyboard flow',
    outcome: 'REJECTED_BLOAT',
    contextProfile: erpCtx,
    explicit_rule: true
  });
  dnaSeed.recordDecision({
    workspace: 'winforms-warehouse-erp',
    session_id: 'erp_hist_5',
    node_id: 'erp_n5',
    archetype: 'DASHBOARD_METRICS',
    pattern_key: 'decorative_kpi_gradient_cards',
    title: 'Large gradient KPI cards with emoji headers above order table',
    rationale: 'Decorative gradient hero cards push operational data below the fold',
    outcome: 'REJECTED_BLOAT',
    contextProfile: erpCtx,
    explicit_rule: true
  });
  dnaSeed.close();

  const engineU2 = createProbeEngine({ cwd: root, dnaPath });
  const uiSnapshot = {
    viewport: '1366x768',
    observed_issues: [
      'KPI gradient cards push table below fold',
      'Delete button touches Approve button'
    ]
  };
  const surfTransferred = await engineU2.surface({
    mode: 'advisor',
    files: [v1Rel],
    prompt: 'Improve ERP Order Management UX/UI on web SaaS',
    ui_snapshot: uiSnapshot
  });

  const transferredInline = surfTransferred.design_dna_priors.prefer.find(
    (p) => p.pattern_key === 'inline_filter_toolbar'
  );
  const transferredAvoidKpi = surfTransferred.design_dna_priors.avoid.find(
    (a) => a.pattern_key === 'decorative_kpi_gradient_cards'
  );

  ok(
    surfTransferred.context_profile.platform === 'web_saas' &&
    surfTransferred.context_profile.audience === 'operator' &&
    surfTransferred.context_profile.risk_profile === 'financial',
    `U2a web_saas context inferred (${surfTransferred.context_profile.platform}/${surfTransferred.context_profile.audience}/${surfTransferred.context_profile.risk_profile})`
  );
  ok(
    Boolean(transferredInline && transferredInline.compatibility === 'PRINCIPLE_TRANSFER' && transferredInline.transfer_score === 0.65) &&
    Boolean(transferredAvoidKpi && transferredAvoidKpi.compatibility === 'PRINCIPLE_TRANSFER') &&
    surfTransferred.advisor_briefs.ui_snapshot?.viewport === '1366x768',
    `U2b desktop_erp -> web_saas PRINCIPLE_TRANSFER verified (score=${transferredInline?.transfer_score}) and ui_snapshot preserved`
  );

  // U3: Full Advisory Workflow & Proposal Matrix Quality
  const branchU3 = engineU2.branch({
    session_id: surfTransferred.session_id,
    hypotheses: [
      {
        id: 'ui_inline_filter',
        title: 'Replace #filterModal with inline filter toolbar + F2/slash shortcut',
        mechanism: 'Removes modal interruption and enables instant keyboard lookup on order table.',
        axis_category: 'UX_EFFICIENCY',
        perspective: 'OPERATOR_EFFICIENCY',
        archetype: 'FILTER_TOOLBAR',
        pattern_key: 'inline_filter_toolbar',
        transferred_from_atom_id: seededAtomInline.id,
        trade_off: 'Uses 36px toolbar row above table; removes 2 modal clicks per filter.',
        source_ref: `${v1Rel}:104`,
        severity: 0.85,
        failure_chain: {
          t0_trigger: 'Operator filters orders by customer/status repeatedly',
          t1_fault_state: 'openFilterModal() forces modal open/close cycle',
          t2_cascading_impact: 'Slows daily order triage and breaks keyboard flow'
        },
        falsification_criterion: 'Replace popup filter with inline toolbar + F2 shortcut?'
      },
      {
        id: 'ui_tabular_compact',
        title: 'Flatten KPI strip and enforce tabular-nums + right-aligned Qty/Amount',
        mechanism: 'Replaces decorative gradient KPI cards with 1px bordered summary strip and aligns numbers.',
        axis_category: 'UI_VISUAL_HIERARCHY',
        perspective: 'UI_VISUAL_CRAFT',
        archetype: 'HIGH_VOLUME_GRID',
        pattern_key: 'compact_tabular_grid',
        trade_off: 'Less flashy visual hero; table fits cleanly above 1366x768 fold.',
        source_ref: `${v1Rel}:110`,
        severity: 0.83,
        failure_chain: {
          t0_trigger: 'Operator scans Qty and Total Amount across rows',
          t1_fault_state: 'Table lacks tabular-nums while gradient KPI cards consume vertical fold',
          t2_cascading_impact: 'Misread digits and unnecessary vertical scrolling'
        },
        falsification_criterion: 'Flatten KPI cards and apply right-aligned tabular-nums?'
      },
      {
        id: 'ui_action_sep_undo',
        title: 'Separate Approve/Delete buttons and use 8s Undo toast for Drafts',
        mechanism: 'Adds visual divider between primary/danger buttons and replaces blocking confirm on Drafts with soft-delete undo.',
        axis_category: 'UI_LAYOUT_DENSITY',
        perspective: 'RECOVERY_SAFETY',
        archetype: 'DESTRUCTIVE_ACTION',
        pattern_key: 'draft_undo_posted_confirm',
        trade_off: 'Requires soft-delete timer state; prevents misclick deletes and modal fatigue.',
        source_ref: `${v1Rel}:201`,
        severity: 0.84,
        failure_chain: {
          t0_trigger: 'Operator clicks Approve rapidly across draft rows',
          t1_fault_state: 'btn-primary and btn-danger sit 4px apart with window.confirm hard splice',
          t2_cascading_impact: 'Accidental deletion or confirm-prompt fatigue'
        },
        falsification_criterion: 'Separate action group and use Undo toast for Drafts?'
      },
      {
        id: 'ui_4state_focus',
        title: 'Implement 4-state view matrix (Skeleton/Empty/Error+Retry) and :focus-visible',
        mechanism: 'Distinguishes empty data vs no-filter-match and restores accessible keyboard focus rings.',
        axis_category: 'UX_FEEDBACK_VISIBILITY',
        perspective: 'FIRST_TIME_USER',
        archetype: 'HIGH_VOLUME_GRID',
        pattern_key: 'four_state_matrix_focus_ring',
        trade_off: 'Small state-panel markup overhead; prevents blank-table confusion.',
        source_ref: `${v1Rel}:110`,
        severity: 0.78,
        failure_chain: {
          t0_trigger: 'Network request fails or filter returns 0 rows',
          t1_fault_state: 'Table renders empty tbody with no message or retry, and focus outline is disabled',
          t2_cascading_impact: 'User assumes data is lost or loses keyboard position'
        },
        falsification_criterion: 'Add 4-state panels and :focus-visible ring?'
      },
      {
        id: 'ui_alt_split_pane',
        title: 'Master-detail side drawer for inline order inspection without page switch',
        mechanism: 'Clicking an order row opens a 360px right detail drawer with keyboard J/K stepping.',
        axis_category: 'UX_EFFICIENCY',
        perspective: 'ALT_PERSPECTIVE',
        archetype: 'CRUD_MASTER_DETAIL',
        pattern_key: 'master_detail_keyboard_drawer',
        is_wildcard: true,
        trade_off: 'Narrows table width by 360px when open; eliminates detail navigation.',
        source_ref: `${v1Rel}:110`,
        severity: 0.74,
        falsification_criterion: 'Want a collapsible master-detail side drawer?'
      },
      {
        id: 'ui_bloat_kpi_anim',
        title: 'Upgrade KPI cards with animated 3D gradient shimmer and emoji badges',
        mechanism: 'Add animated CSS gradient shimmer to KPI summary cards.',
        axis_category: 'UI_VISUAL_HIERARCHY',
        perspective: 'UI_VISUAL_CRAFT',
        archetype: 'DASHBOARD_METRICS',
        pattern_key: 'decorative_kpi_gradient_cards',
        trade_off: 'Visual flair at cost of vertical space and motion distraction.',
        source_ref: `${v1Rel}:86`,
        severity: 0.88
      }
    ]
  });

  const bloatNode = branchU3.accepted.find((n) => n.node_id === 'ui_bloat_kpi_anim');
  const inlineNode = branchU3.accepted.find((n) => n.node_id === 'ui_inline_filter');
  ok(
    branchU3.warnings.some((w) => w.warning === 'MATCHES_LEARNED_ANTI_PREFERENCE') &&
    bloatNode.dna_score_delta < 0 &&
    inlineNode.priority_score > bloatNode.priority_score,
    `U3a learned anti-preference warned and demoted bloat (${bloatNode.priority_score}) below grounded UI fix (${inlineNode.priority_score})`
  );

  const prepU3 = engineU2.challenge({ session_id: surfTransferred.session_id, action: 'prepare' });
  ok(
    prepU3.envelope_count === 6 &&
    prepU3.skeptic_dispatch_prompt.includes('decorative_kpi_gradient_cards'),
    'U3b blind Skeptic prompt includes learned AVOID patterns for anti-bloat review'
  );

  engineU2.challenge({
    session_id: surfTransferred.session_id,
    action: 'verdict',
    verdicts: [
      {
        node_id: 'ui_bloat_kpi_anim',
        verdict: 'FALSIFIED',
        broken_link: 'unstated_assumption',
        counterexample: 'Matches learned AVOID decorative_kpi_gradient_cards and worsens 1366x768 fold issue in ui_snapshot.'
      },
      { node_id: 'ui_inline_filter', verdict: 'SUPPORTED', skeptic_notes: 'Confirmed modal bottleneck at line 104.' },
      { node_id: 'ui_tabular_compact', verdict: 'SUPPORTED', skeptic_notes: 'Confirmed missing tabular-nums at line 110.' },
      { node_id: 'ui_action_sep_undo', verdict: 'SUPPORTED', skeptic_notes: 'Confirmed adjacent btn-primary/btn-danger and window.confirm.' },
      { node_id: 'ui_4state_focus', verdict: 'SUPPORTED', skeptic_notes: 'Confirmed missing Loading/Empty/Error states and outline:none.' }
    ]
  });

  const planU3 = engineU2.testplan({
    session_id: surfTransferred.session_id,
    format: 'markdown',
    max_proposals: 5
  });
  const wildcardCount = planU3.proposals.filter((p) => p.is_wildcard).length;
  ok(
    planU3.proposed_count <= 5 &&
    !planU3.proposals.some((p) => p.node_id === 'ui_bloat_kpi_anim') &&
    wildcardCount <= 1 &&
    planU3.markdown.includes('Design Proposal Matrix'),
    `U3c surviving Proposal Matrix has ${planU3.proposed_count} items (<=5), 0 falsified, ${wildcardCount} wildcard`
  );

  // U4: Cross-App Learning Loop (desktop_erp + web_saas)
  const recAccept = engineU2.record({
    session_id: surfTransferred.session_id,
    node_id: 'ui_inline_filter',
    outcome: 'ACCEPTED',
    notes: 'Applied inline filter toolbar in erp-orders-v2-clean.html'
  });
  engineU2.record({
    session_id: surfTransferred.session_id,
    node_id: 'ui_action_sep_undo',
    outcome: 'ACCEPTED_MODIFIED',
    user_delta: 'Also separate Void vs Remove label cleanly for Posted vs Draft rows',
    modified_pattern_key: 'draft_undo_posted_void_label',
    explicit_rule: true
  });
  engineU2.record({
    session_id: surfTransferred.session_id,
    node_id: 'ui_bloat_kpi_anim',
    outcome: 'REJECTED_BLOAT',
    notes: 'Rejected animated gradient KPI shimmer'
  });

  ok(
    recAccept.dna_stats.cross_app_atoms_count >= 1 &&
    recAccept.dna_update.atom.source_workspaces.length >= 2,
    `U4 cross-app Design DNA updated (cross_app_atoms=${recAccept.dna_stats.cross_app_atoms_count}, workspaces=${recAccept.dna_update.atom.source_workspaces.length})`
  );

  engineU2.close();

  // U5: P0 Multi-file + Comment + Proximity Anti-FP
  const splitDir = path.join(tmpRoot, 'split-react-ui');
  fs.mkdirSync(splitDir, { recursive: true });
  fs.writeFileSync(
    path.join(splitDir, 'OrdersTable.tsx'),
    [
      '// Note: previously used linear-gradient( and window.confirm before refactor',
      'export function OrdersTable({ rows }: { rows: any[] }) {',
      '  const onKey = (e: KeyboardEvent) => { if (e.key === "keydown") return; };',
      '  const header = <button className="btn-primary">Save</button>;',
      '  /* legacy comment: linear-gradient(135deg, #000, #fff) */',
      '  const states = ["skeleton", "empty-state", "no-results", "error-state", "onRetry"];',
      '  const table = (',
      '    <table className="orders-grid" onKeyDown={() => {}}>',
      '      <tbody>{rows.map((r) => <tr key={r.id}><td>{r.amount}</td><td>{r.qty}</td></tr>)}</tbody>',
      '    </table>',
      '  );',
      '  const spacer1 = 1;',
      '  const spacer2 = 2;',
      '  const spacer3 = 3;',
      '  const spacer4 = 4;',
      '  const spacer5 = 5;',
      '  const spacer6 = 6;',
      '  const spacer7 = 7;',
      '  const spacer8 = 8;',
      '  const dangerBtn = <button className="btn-danger">Delete</button>;',
      '  return { header, table, dangerBtn, states, onKey, spacer1, spacer2, spacer3, spacer4, spacer5, spacer6, spacer7, spacer8 };',
      '}'
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(splitDir, 'OrdersTable.css'),
    [
      '.orders-grid td { font-variant-numeric: tabular-nums; }',
      'button:focus { outline: none; }',
      'button:focus-visible { outline: 2px solid #2563eb; }'
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(splitDir, 'AdjacentButtons.tsx'),
    [
      'export function AdjacentButtons() {',
      '  return (',
      '    <div>',
      '      <button className="btn-primary">Save</button>',
      '      <button className="btn-danger">Delete</button>',
      '    </div>',
      '  );',
      '}'
    ].join('\n'),
    'utf8'
  );

  const engineU5 = createProbeEngine({
    cwd: splitDir,
    dnaPath: path.join(tmpRoot, 'u5-dna.sqlite')
  });
  process.env.ZPROBE_DB_PATH = path.join(tmpRoot, 'u5-local.sqlite');
  const surfSplitClean = await engineU5.surface({
    mode: 'advisor',
    files: ['OrdersTable.tsx', 'OrdersTable.css'],
    prompt: 'Audit split React TSX + CSS table',
    skip_craft_lint: true
  });
  ok(
    surfSplitClean.ui_signals.length === 0,
    `U5a multi-file split TSX+CSS with comments and distant buttons has 0% FP (got ${surfSplitClean.ui_signals.length})`
  );

  const surfAdjacent = await engineU5.surface({
    mode: 'advisor',
    files: ['AdjacentButtons.tsx'],
    prompt: 'Check proximity button detector',
    skip_craft_lint: true
  });
  const adjSig = surfAdjacent.ui_signals.find((s) => s.signal_id === 'ADJACENT_PRIMARY_DESTRUCTIVE_BUTTONS');
  ok(
    Boolean(adjSig && adjSig.source_ref === 'AdjacentButtons.tsx:5'),
    `U5b proximity detector caught adjacent Save+Delete at exact danger line (${adjSig?.source_ref})`
  );
  engineU5.close();

  // U6: P1 Synonym / Token-Overlap Anti-Drift Matching
  const driftDnaPath = path.join(tmpRoot, 'u6-drift-dna.sqlite');
  const driftStore = openDesignDnaStore(driftDnaPath);
  driftStore.recordDecision({
    workspace: 'app-erp-1',
    session_id: 's1',
    node_id: 'n1',
    archetype: 'HIGH_VOLUME_GRID',
    pattern_key: 'inline_filter_toolbar',
    title: 'Inline filter toolbar for grid',
    rationale: 'Keep filter controls inline above grid',
    outcome: 'ACCEPTED',
    contextProfile: { platform: 'web_saas', audience: 'operator', risk_profile: 'operational' },
    explicit_rule: true
  });
  const synMatch = driftStore.matchProposalAgainstDna({
    pattern_key: 'inline_table_search_bar',
    archetype: 'HIGH_VOLUME_GRID',
    title: 'Inline search bar for table',
    mechanism: 'Filter rows inline above the table',
    contextProfile: { platform: 'web_saas', audience: 'operator', risk_profile: 'operational' }
  });
  driftStore.close();
  ok(
    synMatch.matched_prefer.length === 1 &&
    synMatch.matched_prefer[0].match_type === 'TOKEN_OVERLAP' &&
    synMatch.score_delta > 0,
    `U6 synonym anti-drift matched inline_table_search_bar -> inline_filter_toolbar via ${synMatch.matched_prefer[0]?.match_type} (sim=${synMatch.matched_prefer[0]?.similarity}, delta=${synMatch.score_delta})`
  );

  // U7: P1 CLI DNA Management (add -> list -> forget)
  const cliPath = path.join(root, 'plugins', 'z-probe', 'scripts', 'cli.mjs');
  const cliDnaPath = path.join(tmpRoot, 'u7-cli-dna.sqlite');
  const cliEnv = {
    ...process.env,
    ZPROBE_DB_PATH: path.join(tmpRoot, 'u7-cli-local.sqlite'),
    ZPROBE_DNA_PATH: cliDnaPath
  };
  const addOut = JSON.parse(
    execFileSync(
      process.execPath,
      [cliPath, 'dna', 'add', 'compact_erp_row_density', '--prefer', '--archetype', 'HIGH_VOLUME_GRID', '--platform', 'desktop_erp', '--rationale', 'Prefer compact 26px ERP rows'],
      { cwd: root, env: cliEnv, encoding: 'utf8' }
    )
  );
  const listOut = JSON.parse(
    execFileSync(
      process.execPath,
      [cliPath, 'dna', 'list', '--polarity', 'PREFER'],
      { cwd: root, env: cliEnv, encoding: 'utf8' }
    )
  );
  const forgetOut = JSON.parse(
    execFileSync(
      process.execPath,
      [cliPath, 'dna', 'forget', 'compact_erp_row_density'],
      { cwd: root, env: cliEnv, encoding: 'utf8' }
    )
  );
  const listAfterForget = JSON.parse(
    execFileSync(
      process.execPath,
      [cliPath, 'dna', 'list'],
      { cwd: root, env: cliEnv, encoding: 'utf8' }
    )
  );
  ok(
    addOut.atom.status === 'ACTIVE' &&
    listOut.atoms.some((a) => a.pattern_key === 'compact_erp_row_density') &&
    forgetOut.deleted_count === 1 &&
    listAfterForget.atoms.length === 0,
    'U7 CLI dna add/list/forget lifecycle verified cleanly'
  );

  // U8: P2 Automatic z-craft Bridge (v1=0/100 -> v2=100/100)
  process.env.ZPROBE_DB_PATH = localDbPath;
  process.env.ZPROBE_DNA_PATH = dnaPath;
  const engineU8 = createProbeEngine({ cwd: root, dnaPath });
  const craftV1 = await engineU8.surface({ mode: 'advisor', files: [v1Rel], prompt: 'Verify craft_lint on v1' });
  const craftV2 = await engineU8.surface({ mode: 'advisor', files: [v2Rel], prompt: 'Verify craft_lint on v2' });
  engineU8.close();
  ok(
    Boolean(craftV1.craft_lint && craftV2.craft_lint) &&
    craftV1.craft_lint.error_count > 0 &&
    craftV2.craft_lint.avg_score === 100 &&
    craftV2.craft_lint.error_count === 0,
    `U8 z-craft bridge verified (v1 score=${craftV1.craft_lint?.avg_score} errs=${craftV1.craft_lint?.error_count}, v2 score=${craftV2.craft_lint?.avg_score} errs=${craftV2.craft_lint?.error_count})`
  );

  // U9: repeat_reject_count chronological accuracy + polarity contradiction resolution
  const u9DnaPath = path.join(tmpRoot, 'u9-dna.sqlite');
  const u9Store = openDesignDnaStore(u9DnaPath);
  const webCtx = { platform: 'web_saas', audience: 'operator', risk_profile: 'operational' };

  const rBloat1 = u9Store.recordDecision({
    workspace: 'app1',
    session_id: 's1',
    node_id: 'n1',
    archetype: 'FILTER_TOOLBAR',
    pattern_key: 'heavy_filter_wizard',
    outcome: 'REJECTED_BLOAT',
    contextProfile: webCtx
  });
  const statsAfter1 = u9Store.getStats();
  const rBloat2 = u9Store.recordDecision({
    workspace: 'app2',
    session_id: 's2',
    node_id: 'n2',
    archetype: 'FILTER_TOOLBAR',
    pattern_key: 'heavy_filter_wizard',
    outcome: 'REJECTED_BLOAT',
    contextProfile: webCtx
  });
  const statsAfter2 = u9Store.getStats();
  const rBloat3 = u9Store.recordDecision({
    workspace: 'app3',
    session_id: 's3',
    node_id: 'n3',
    archetype: 'FILTER_TOOLBAR',
    pattern_key: 'heavy_filter_wizard',
    outcome: 'REJECTED_BLOAT',
    contextProfile: webCtx
  });
  const statsAfter3 = u9Store.getStats();
  ok(
    rBloat1.atom.status === 'CANDIDATE' &&
    statsAfter1.repeat_reject_count === 0 &&
    rBloat2.atom.status === 'ACTIVE' &&
    statsAfter2.repeat_reject_count === 0 &&
    rBloat3.atom.status === 'ACTIVE' &&
    statsAfter3.repeat_reject_count === 1,
    `U9a repeat_reject_count chronological accuracy verified (0 -> 0 on promotion -> 1 on repeat)`
  );

  u9Store.recordDecision({
    workspace: 'app1',
    session_id: 's4',
    node_id: 'n4',
    archetype: 'MODAL_DIALOG_FLOW',
    pattern_key: 'modal_wizard_flip',
    title: 'Modal wizard flow',
    outcome: 'ACCEPTED',
    contextProfile: webCtx,
    explicit_rule: true
  });
  u9Store.recordDecision({
    workspace: 'app2',
    session_id: 's5',
    node_id: 'n5',
    archetype: 'MODAL_DIALOG_FLOW',
    pattern_key: 'modal_wizard_flip',
    title: 'Modal wizard flow',
    outcome: 'REJECTED_BLOAT',
    contextProfile: webCtx,
    explicit_rule: true
  });
  const flippedPriors = u9Store.queryDesignPriors({
    archetypes: ['MODAL_DIALOG_FLOW'],
    contextProfile: webCtx
  });
  u9Store.close();
  ok(
    flippedPriors.avoid.some((a) => a.pattern_key === 'modal_wizard_flip') &&
    !flippedPriors.prefer.some((p) => p.pattern_key === 'modal_wizard_flip'),
    'U9b polarity contradiction resolved cleanly (explicit REJECTED_BLOAT excludes conflicting PREFER for same context)'
  );

  // U10: Anti-FP regressions (React onKeyDown/TS union/template $, cross-file undo, >24KB file, static component)
  const u10Dir = path.join(tmpRoot, 'u10-regressions');
  fs.mkdirSync(u10Dir, { recursive: true });
  fs.writeFileSync(
    path.join(u10Dir, 'UserList.tsx'),
    [
      'import React from "react";',
      'export function UserList({ items }: { items: { id: string; name: string }[] }) {',
      '  const onKeyDown = (e: React.KeyboardEvent) => { if (e.key === "/") {} };',
      '  const actionType: "Save" | "Delete" = "Save";',
      '  return (',
      '    <div onKeyDown={onKeyDown} data-action={actionType}>',
      '      <div className="skeleton empty-state error-state" data-retry="retry" />',
      '      <table><tbody>{items.map((i) => <tr key={i.id} className={`row-${i.id}`}><td>{i.name}</td></tr>)}</tbody></table>',
      '    </div>',
      '  );',
      '}'
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(u10Dir, 'OrdersActions.tsx'),
    [
      'export function OrdersActions({ onDelete }: { onDelete: (id: string) => void }) {',
      '  const deleteRow = (id: string) => { if (window.confirm("Remove?")) onDelete(id); };',
      '  return <button className="btn-danger" onClick={() => deleteRow("1")}>Delete</button>;',
      '}'
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(u10Dir, 'UndoToast.tsx'),
    [
      'export function UndoToast({ onUndo }: { onUndo: () => void }) {',
      '  return <div className="undo-toast"><button onClick={onUndo}>Undo softDelete</button></div>;',
      '}'
    ].join('\n'),
    'utf8'
  );
  const paddingRows = Array.from({ length: 500 }, (_, idx) => `  const row${idx} = "padding_column_${idx}_data_value";`).join('\n');
  fs.writeFileSync(
    path.join(u10Dir, 'LargeOrdersGrid.tsx'),
    [
      'export function LargeOrdersGrid({ rows }: { rows: any[] }) {',
      paddingRows,
      '  const onKeyDown = (e: KeyboardEvent) => { if (e.key === "/") {} };',
      '  return (',
      '    <div onKeyDown={onKeyDown}>',
      '      <div className="skeleton empty-state error-state" data-retry="retry" />',
      '      <table style={{ fontVariantNumeric: "tabular-nums" }}><tbody>{rows.map((r) => <tr key={r.id}><td>{r.amount}</td></tr>)}</tbody></table>',
      '    </div>',
      '  );',
      '}'
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(u10Dir, 'StaticBanner.tsx'),
    'export function StaticBanner() { return <header className="brand">Orders Overview</header>; }\n',
    'utf8'
  );

  const engineU10 = createProbeEngine({ cwd: u10Dir, dnaPath: path.join(tmpRoot, 'u10-dna.sqlite') });
  process.env.ZPROBE_DB_PATH = path.join(tmpRoot, 'u10-local.sqlite');

  const surfU10a = await engineU10.surface({ mode: 'advisor', files: ['UserList.tsx'], skip_craft_lint: true });
  ok(surfU10a.ui_signals.length === 0, `U10a clean React TSX (onKeyDown, template \${}, TS union) has 0 FP (got ${surfU10a.ui_signals.length})`);

  const surfU10b = await engineU10.surface({ mode: 'advisor', files: ['OrdersActions.tsx', 'UndoToast.tsx'], skip_craft_lint: true });
  ok(
    !surfU10b.ui_signals.some((s) => s.signal_id === 'DESTRUCTIVE_WITHOUT_SAFE_RECOVERY'),
    'U10b cross-file UndoToast suppresses false DESTRUCTIVE_WITHOUT_SAFE_RECOVERY'
  );

  const largeBytes = fs.statSync(path.join(u10Dir, 'LargeOrdersGrid.tsx')).size;
  const surfU10c = await engineU10.surface({ mode: 'advisor', files: ['LargeOrdersGrid.tsx'], skip_craft_lint: true });
  ok(
    largeBytes > 24000 && surfU10c.ui_signals.length === 0,
    `U10c large UI file (${largeBytes} B > 24 KB) scanned past old truncation cap with 0 FP`
  );

  const surfU10d = await engineU10.surface({ mode: 'advisor', files: ['StaticBanner.tsx'], skip_craft_lint: true });
  ok(
    !surfU10d.ui_signals.some((s) => s.signal_id === 'MISSING_KEYBOARD_ACCESS'),
    'U10d static non-interactive banner does not emit MISSING_KEYBOARD_ACCESS'
  );
  engineU10.close();

  console.log('\n=== Accuracy & Feasibility Summary ===');
  console.log(`- v1 UI Signal Recall: ${recallPct}% (${v1Matched.length}/${EXPECTED_V1_SIGNALS.length})`);
  console.log(`- v2-clean False Positive Rate: ${fprPct}% (${surfV2.ui_signals.length}/${EXPECTED_V1_SIGNALS.length})`);
  console.log(`- Multi-file Split TSX+CSS False Positive Rate: 0% (${surfSplitClean.ui_signals.length})`);
  console.log(`- Cross-Platform Transfer (desktop_erp -> web_saas): ${transferredInline?.compatibility} (score=${transferredInline?.transfer_score})`);
  console.log(`- z-craft Bridge Score: v1=${craftV1.craft_lint?.avg_score} -> v2=${craftV2.craft_lint?.avg_score}`);
  console.log('\n' + planU3.markdown);
  console.log('\nall z-probe UX/UI experiment tests passed!');
} finally {
  if (prevDbEnv === undefined) delete process.env.ZPROBE_DB_PATH;
  else process.env.ZPROBE_DB_PATH = prevDbEnv;
  if (prevDnaEnv === undefined) delete process.env.ZPROBE_DNA_PATH;
  else process.env.ZPROBE_DNA_PATH = prevDnaEnv;
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch {}
}
