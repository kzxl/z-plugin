#!/usr/bin/env node
/**
 * Z-Probe Advisory User-Simulation & Cross-App Design DNA Test Suite (A1–A7)
 * Verifies archetype/context inference, bounded proposal matrix, 5-outcome learning,
 * cross-app Design DNA transfer, negative-transfer scope narrowing, live repo replay,
 * and live MCP JSON-RPC advisor execution — all in isolated temp DBs.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createProbeEngine } from '../plugins/z-probe/scripts/lib/probe-engine.mjs';
import { openStore } from '../plugins/z-probe/scripts/lib/store.mjs';
import {
  openDesignDnaStore,
  computeTransferScore
} from '../plugins/z-probe/scripts/lib/design-dna.mjs';
import {
  detectFeatureArchetypes,
  inferContextProfile,
  evaluateReplayExperiment
} from '../plugins/z-probe/scripts/lib/advisor-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const pluginDir = path.join(root, 'plugins', 'z-probe');

function ok(cond, msg) {
  assert.ok(cond, msg);
  console.log(`  ok   ${msg}`);
}

async function runAdvisorMcpSession(tmpDir, dnaPath, targetRelPath) {
  const serverPath = path.join(pluginDir, 'scripts', 'mcp-server.mjs');
  const child = spawn(process.execPath, [serverPath], {
    cwd: tmpDir,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      Z_PLUGIN_WORKSPACE: tmpDir,
      ZPROBE_DB_PATH: path.join(tmpDir, '.z-probe', 'mcp-advisor.sqlite'),
      ZPROBE_DNA_PATH: dnaPath
    }
  });

  let buf = '';
  const pending = new Map();
  let nextId = 1;

  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });

  const rpc = (method, params) => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), 10000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  };

  try {
    await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'probe-advisor-test', version: '1.0.0' }
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

    const listRes = await rpc('tools/list', {});
    const liveTools = (listRes.result?.tools || []).map((t) => t.name);

    const surfaceRes = await rpc('tools/call', {
      name: 'zprobe_surface',
      arguments: {
        mode: 'advisor',
        files: [targetRelPath],
        cwd: tmpDir,
        prompt: 'High-volume warehouse stock grid filtering and shortcut workflow'
      }
    });
    const surfaceData = JSON.parse(surfaceRes.result.content[0].text);

    const branchRes = await rpc('tools/call', {
      name: 'zprobe_branch',
      arguments: {
        session_id: surfaceData.session_id,
        hypotheses: [
          {
            id: 'adv_1',
            title: 'Inline column filter + F2 focus shortcut',
            mechanism: 'Operators filter 500+ rows using keyboard without modal popups.',
            axis_category: 'UX_EFFICIENCY',
            perspective: 'OPERATOR_EFFICIENCY',
            archetype: 'HIGH_VOLUME_GRID',
            pattern_key: 'inline_filter_keyboard_shortcut',
            trade_off: 'Uses 28px header space; saves 3 clicks per lookup.',
            source_ref: `${targetRelPath}:5`,
            severity: 0.82,
            failure_chain: {
              t0_trigger: 'Operator scans stock row by SKU during peak dispatch',
              t1_fault_state: 'Must click popup filter button and move hand to mouse',
              t2_cascading_impact: 'Slows throughput and induces input fatigue'
            },
            falsification_criterion: 'Prefer inline filter bar + F2 shortcut over modal filter?'
          }
        ]
      }
    });
    const branchData = JSON.parse(branchRes.result.content[0].text);

    const prepRes = await rpc('tools/call', {
      name: 'zprobe_challenge',
      arguments: { session_id: surfaceData.session_id, action: 'prepare' }
    });
    const prepData = JSON.parse(prepRes.result.content[0].text);

    const verdictRes = await rpc('tools/call', {
      name: 'zprobe_challenge',
      arguments: {
        session_id: surfaceData.session_id,
        action: 'verdict',
        verdicts: [
          {
            node_id: 'adv_1',
            verdict: 'SUPPORTED',
            skeptic_notes: 'Confirmed absent in GridView; fits desktop_erp operator.'
          }
        ]
      }
    });
    const verdictData = JSON.parse(verdictRes.result.content[0].text);

    const planRes = await rpc('tools/call', {
      name: 'zprobe_testplan',
      arguments: { session_id: surfaceData.session_id, format: 'json' }
    });
    const planData = JSON.parse(planRes.result.content[0].text);

    const recRes = await rpc('tools/call', {
      name: 'zprobe_record',
      arguments: {
        session_id: surfaceData.session_id,
        node_id: 'adv_1',
        outcome: 'ACCEPTED',
        explicit_rule: true,
        notes: 'Keep keyboard-first grid filtering'
      }
    });
    const recData = JSON.parse(recRes.result.content[0].text);

    return { liveTools, surfaceData, branchData, prepData, verdictData, planData, recData };
  } finally {
    child.kill();
  }
}

console.log('z-probe: advisory user-simulation & cross-app Design DNA test suite');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zprobe-adv-'));
const prevDbEnv = process.env.ZPROBE_DB_PATH;
const prevDnaEnv = process.env.ZPROBE_DNA_PATH;

try {
  // A1: Archetype & Context Inference across 3 distinct apps
  const erpCode = `
    using System.Windows.Forms;
    public class StockGridForm : Form {
      private DevExpress.XtraGrid.Views.Grid.GridView gridView1;
      public void DeleteRow() { /* Delete stock invoice */ }
    }
  `;
  const erpArch = detectFeatureArchetypes({
    targetFiles: ['Forms/StockGridForm.cs'],
    contentByFile: { 'Forms/StockGridForm.cs': erpCode },
    prompt: 'Improve stock lookup and delete flow'
  });
  const erpCtx = inferContextProfile({
    targetFiles: ['Forms/StockGridForm.cs'],
    contentByFile: { 'Forms/StockGridForm.cs': erpCode },
    prompt: 'Warehouse ERP stock grid'
  });
  ok(
    erpArch.some((a) => a.archetype === 'HIGH_VOLUME_GRID') &&
    erpCtx.platform === 'desktop_erp' &&
    erpCtx.audience === 'operator' &&
    erpCtx.risk_profile === 'financial',
    `A1a WinForms ERP inferred (${erpCtx.platform}/${erpCtx.audience}/${erpCtx.risk_profile})`
  );

  const cliCode = `
    const args = process.argv.slice(2);
    console.log('Usage: cli.mjs status');
  `;
  const cliArch = detectFeatureArchetypes({
    targetFiles: ['scripts/cli.mjs'],
    contentByFile: { 'scripts/cli.mjs': cliCode },
    prompt: 'CLI session inspect'
  });
  const cliCtx = inferContextProfile({
    targetFiles: ['scripts/cli.mjs'],
    contentByFile: { 'scripts/cli.mjs': cliCode },
    prompt: 'Developer CLI ergonomics'
  });
  ok(
    cliArch.some((a) => a.archetype === 'CLI_WORKFLOW') &&
    cliCtx.platform === 'cli' &&
    cliCtx.audience === 'developer',
    `A1b CLI app inferred (${cliCtx.platform}/${cliCtx.audience})`
  );

  const mobileCode = `
    import { BottomSheet, TextField } from 'react-native-ui';
    export function CheckoutScreen() { return null; }
  `;
  const mobileCtx = inferContextProfile({
    targetFiles: ['screens/CheckoutScreen.tsx'],
    contentByFile: { 'screens/CheckoutScreen.tsx': mobileCode },
    prompt: 'Mobile guest checkout form'
  });
  ok(
    mobileCtx.platform === 'mobile' && mobileCtx.audience === 'public_consumer',
    `A1c Mobile consumer inferred (${mobileCtx.platform}/${mobileCtx.audience})`
  );

  // Setup isolated App A (Warehouse ERP), App B (Accounting ERP), App C (Mobile Checkout)
  const appADir = path.join(tmpRoot, 'app-a-warehouse');
  const appBDir = path.join(tmpRoot, 'app-b-accounting');
  const appCDir = path.join(tmpRoot, 'app-c-mobile');
  const sharedDnaPath = path.join(tmpRoot, 'shared-dna.sqlite');
  fs.mkdirSync(path.join(appADir, 'Forms'), { recursive: true });
  fs.mkdirSync(path.join(appBDir, 'Forms'), { recursive: true });
  fs.mkdirSync(path.join(appCDir, 'screens'), { recursive: true });

  const appAFile = 'Forms/WarehouseStockForm.cs';
  fs.writeFileSync(
    path.join(appADir, appAFile),
    [
      'using System.Windows.Forms;',
      'public class WarehouseStockForm : Form {',
      '  private DevExpress.XtraGrid.Views.Grid.GridView gridView;',
      '  public void LoadRows() {',
      '    // TODO: load 500+ rows into GridView',
      '  }',
      '  public void DeleteSelectedRow() {',
      '    // deletes warehouse transfer record',
      '  }',
      '}'
    ].join('\n'),
    'utf8'
  );

  const appBFile = 'Forms/InvoiceLedgerForm.cs';
  fs.writeFileSync(
    path.join(appBDir, appBFile),
    [
      'using System.Windows.Forms;',
      'public class InvoiceLedgerForm : Form {',
      '  private DevExpress.XtraGrid.Views.Grid.GridView invoiceGrid;',
      '  public void SearchInvoices() {',
      '    // filter thousands of accounting ledger invoices',
      '  }',
      '  public void VoidInvoice() {',
      '    // destructive action on posted invoice',
      '  }',
      '}'
    ].join('\n'),
    'utf8'
  );

  const appCFile = 'screens/MobileCartScreen.tsx';
  fs.writeFileSync(
    path.join(appCDir, appCFile),
    [
      'import { BottomSheet, TextField } from "react-native-ui";',
      'export function MobileCartScreen() {',
      '  const rowsPerPage = 20;',
      '  return { rowsPerPage };',
      '}'
    ].join('\n'),
    'utf8'
  );

  // Also test idempotent store migration on a legacy probe.sqlite missing mode/context_json
  const legacyDir = path.join(tmpRoot, 'legacy-mig');
  fs.mkdirSync(path.join(legacyDir, '.z-probe'), { recursive: true });
  const { DatabaseSync } = await import('node:sqlite');
  const legacyDbPath = path.join(legacyDir, '.z-probe', 'probe.sqlite');
  const legacyDb = new DatabaseSync(legacyDbPath);
  legacyDb.exec(`
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY, workspace TEXT NOT NULL, title TEXT NOT NULL,
      target_files TEXT NOT NULL, framework TEXT NOT NULL, status TEXT NOT NULL,
      snapshot_hash TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);
  legacyDb.close();
  delete process.env.ZPROBE_DB_PATH;
  const migratedStore = openStore(legacyDir);
  const migratedSess = migratedStore.createSession({
    workspace: legacyDir,
    title: 'After migration',
    mode: 'advisor',
    context_profile: { platform: 'cli', audience: 'developer' }
  });
  ok(migratedSess.mode === 'advisor' && migratedSess.context_profile.platform === 'cli', 'A2-pre legacy probe.sqlite migrated cleanly');
  migratedStore.close();

  // A2: Full 5-step advisor workflow in App A (with 7 proposals -> cap 5, max 1 wildcard, FACT downgrade)
  const engineA = createProbeEngine({ cwd: appADir, dnaPath: sharedDnaPath });
  const surfA = await engineA.surface({
    mode: 'advisor',
    files: [appAFile],
    prompt: 'Optimize warehouse stock grid operator workflow'
  });
  ok(
    surfA.mode === 'advisor' &&
    surfA.advisor_briefs.personas.length === 5 &&
    surfA.advisor_briefs.personas.some((p) => p.perspective === 'UI_VISUAL_CRAFT') &&
    surfA.detected_archetypes.some((a) => a.archetype === 'HIGH_VOLUME_GRID'),
    'A2a advisor surface inferred archetype and generated 5 persona briefs (incl. UI_VISUAL_CRAFT)'
  );

  const branchA = engineA.branch({
    session_id: surfA.session_id,
    hypotheses: [
      {
        id: 'p_inline_filter',
        title: 'Inline filter row + F2 focus shortcut',
        mechanism: 'Let operators type immediately into grid header without modal popup.',
        axis_category: 'UX_EFFICIENCY',
        epistemic_class: 'FACT', // Should auto-downgrade
        perspective: 'OPERATOR_EFFICIENCY',
        archetype: 'HIGH_VOLUME_GRID',
        pattern_key: 'inline_filter_keyboard_shortcut',
        trade_off: 'Takes 28px vertical height; removes 3 clicks per lookup.',
        source_ref: `${appAFile}:4`,
        severity: 0.90,
        failure_chain: {
          t0_trigger: 'Operator looks up SKU 50+ times/day',
          t1_fault_state: 'No inline filter bar on GridView',
          t2_cascading_impact: 'Manual scrolling and mouse switching slows entry'
        },
        falsification_criterion: 'Want inline filter + F2 shortcut?'
      },
      {
        id: 'p_wizard_bloat',
        title: 'Multi-step modal wizard for stock filter',
        mechanism: 'Add a 3-step popup wizard to build filter criteria.',
        axis_category: 'UX_ONBOARDING',
        perspective: 'FIRST_TIME_USER',
        archetype: 'HIGH_VOLUME_GRID',
        pattern_key: 'multi_step_popup_wizard',
        trade_off: 'Guides beginners; interrupts repeat operators.',
        source_ref: `${appAFile}:5`,
        severity: 0.78
      },
      {
        id: 'p_undo_delete',
        title: 'Soft-delete with 10s Undo toast instead of blocking modal',
        mechanism: 'Allow undo after accidental delete without interrupting speed.',
        axis_category: 'UX_ERROR_RECOVERY',
        perspective: 'RECOVERY_SAFETY',
        archetype: 'DESTRUCTIVE_ACTION',
        pattern_key: 'soft_delete_undo_toast',
        trade_off: 'Requires temporary deleted flag; prevents data loss.',
        source_ref: `${appAFile}:7`,
        severity: 0.86
      },
      {
        id: 'p_bulk_paste',
        title: 'Direct Excel clipboard paste into grid rows',
        mechanism: 'Parse TSV clipboard directly into new rows.',
        axis_category: 'WORKFLOW_COMPLETENESS',
        perspective: 'OPERATOR_EFFICIENCY',
        archetype: 'HIGH_VOLUME_GRID',
        pattern_key: 'clipboard_tsv_bulk_paste',
        trade_off: 'Needs row validation; saves hours of manual typing.',
        source_ref: `${appAFile}:4`,
        severity: 0.80
      },
      {
        id: 'p_alt_1',
        title: 'Command palette (Ctrl+K) replacing toolbar buttons',
        mechanism: 'Expose all grid actions in searchable command palette.',
        axis_category: 'UX_EFFICIENCY',
        perspective: 'ALT_PERSPECTIVE',
        archetype: 'HIGH_VOLUME_GRID',
        pattern_key: 'command_palette_actions',
        is_wildcard: true,
        source_ref: `${appAFile}:3`,
        severity: 0.75
      },
      {
        id: 'p_alt_2',
        title: 'Voice-command grid navigation',
        mechanism: 'Speak SKU numbers into microphone.',
        axis_category: 'UX_EFFICIENCY',
        perspective: 'ALT_PERSPECTIVE',
        archetype: 'HIGH_VOLUME_GRID',
        pattern_key: 'voice_grid_nav',
        is_wildcard: true,
        source_ref: `${appAFile}:3`,
        severity: 0.72
      },
      {
        id: 'p_dup_extra',
        title: 'Row density toggle (Compact / Comfortable)',
        mechanism: 'Allow toggling row padding.',
        axis_category: 'UX_EFFICIENCY',
        perspective: 'OPERATOR_EFFICIENCY',
        archetype: 'HIGH_VOLUME_GRID',
        pattern_key: 'row_density_toggle',
        source_ref: `${appAFile}:3`,
        severity: 0.65
      }
    ]
  });
  ok(
    branchA.warnings.some((w) => w.warning === 'ILLEGAL_FACT_PROMOTION_DOWNGRADED') &&
    !branchA.warnings.some((w) => w.warning === 'MISSING_FAILURE_CHAIN_T0_T1_T2'),
    'A2b FACT downgrade enforced and advisor mode omits risk-only failure_chain warning'
  );

  const prepA = engineA.challenge({ session_id: surfA.session_id, action: 'prepare' });
  const firstEnvVars = prepA.blind_envelopes[0]?.variables || {};
  ok(
    prepA.skeptic_dispatch_prompt.includes('Anti-Bloat') &&
    !('_dna_score_delta' in firstEnvVars) &&
    !('_perspective' in firstEnvVars),
    'A2c blind prepare strips internal _* variables and uses Anti-Bloat Skeptic rubric'
  );

  engineA.challenge({
    session_id: surfA.session_id,
    action: 'verdict',
    verdicts: [
      { node_id: 'p_alt_2', verdict: 'FALSIFIED', counterexample: 'Noisy warehouse floor makes voice input unusable' },
      { node_id: 'p_inline_filter', verdict: 'SUPPORTED', skeptic_notes: 'Absent in WarehouseStockForm' }
    ]
  });

  const planA = engineA.testplan({ session_id: surfA.session_id, format: 'markdown' });
  const wildcardCountA = planA.proposals.filter((p) => p.is_wildcard).length;
  ok(
    planA.proposed_count <= 5 &&
    wildcardCountA <= 1 &&
    !planA.proposals.some((p) => p.node_id === 'p_alt_2') &&
    planA.markdown.includes('Design Proposal Matrix'),
    `A2d proposal matrix capped <=5 (got ${planA.proposed_count}), max 1 wildcard (got ${wildcardCountA}), falsified excluded`
  );

  // A3: All 5 feedback outcomes
  const r1 = engineA.record({
    session_id: surfA.session_id,
    node_id: 'p_inline_filter',
    outcome: 'ACCEPTED',
    notes: 'Confirmed in Warehouse'
  });
  const r2 = engineA.record({
    session_id: surfA.session_id,
    node_id: 'p_undo_delete',
    outcome: 'ACCEPTED_MODIFIED',
    user_delta: 'Keep confirmation dialog ONLY for posted records; use undo toast for drafts',
    modified_pattern_key: 'draft_undo_posted_confirm',
    explicit_rule: true
  });
  const r3 = engineA.record({
    session_id: surfA.session_id,
    node_id: 'p_bulk_paste',
    outcome: 'DEFERRED',
    notes: 'Good idea, will do in phase 2'
  });
  const r4 = engineA.record({
    session_id: surfA.session_id,
    node_id: 'p_wizard_bloat',
    outcome: 'REJECTED_BLOAT',
    explicit_rule: true,
    notes: 'Never suggest multi-step modal wizards on ERP grids'
  });

  // Reinforce p_inline_filter once more so it promotes CANDIDATE -> ACTIVE (evidence >= 2)
  const r1b = engineA.record({
    session_id: surfA.session_id,
    node_id: 'p_inline_filter',
    outcome: 'ACCEPTED',
    notes: 'Second confirmation'
  });

  ok(
    r1.dna_update.atom.status === 'CANDIDATE' &&
    r1b.dna_update.atom.status === 'ACTIVE' &&
    r2.dna_update.atom.pattern_key === 'draft_undo_posted_confirm' &&
    r2.dna_update.atom.status === 'ACTIVE' &&
    r3.dna_update.action === 'DEFERRED_NO_PENALTY_LOGGED' &&
    r4.dna_update.atom.polarity === 'AVOID' &&
    r4.dna_update.atom.status === 'ACTIVE',
    'A3 all feedback outcomes (CANDIDATE->ACTIVE, ACCEPTED_MODIFIED delta, DEFERRED no-penalty, REJECTED_BLOAT avoid) verified'
  );
  engineA.close();

  // A4: Cross-App Transfer: App A (Warehouse ERP) -> App B (Accounting ERP)
  const engineB = createProbeEngine({ cwd: appBDir, dnaPath: sharedDnaPath });
  const surfB = await engineB.surface({
    mode: 'advisor',
    files: [appBFile],
    prompt: 'Improve invoice ledger grid search and void workflow'
  });

  const preferInlineB = surfB.design_dna_priors.prefer.find((a) => a.pattern_key === 'inline_filter_keyboard_shortcut');
  const avoidWizardB = surfB.design_dna_priors.avoid.find((a) => a.pattern_key === 'multi_step_popup_wizard');
  ok(
    Boolean(preferInlineB && preferInlineB.compatibility === 'DIRECT_TRANSFER' && preferInlineB.transfer_score >= 0.75) &&
    Boolean(avoidWizardB && avoidWizardB.compatibility === 'DIRECT_TRANSFER'),
    `A4a App B retrieved App A PREFER (${preferInlineB?.compatibility}) and AVOID (${avoidWizardB?.compatibility})`
  );

  // Compare scoring in App B: preferred pattern vs bloat anti-preference pattern
  const branchB = engineB.branch({
    session_id: surfB.session_id,
    hypotheses: [
      {
        id: 'b_bloat',
        title: 'Multi-step modal wizard for invoice filter',
        mechanism: 'Add 3-step modal wizard to filter invoices.',
        axis_category: 'UX_ONBOARDING',
        perspective: 'FIRST_TIME_USER',
        archetype: 'HIGH_VOLUME_GRID',
        pattern_key: 'multi_step_popup_wizard',
        source_ref: `${appBFile}:4`,
        severity: 0.85
      },
      {
        id: 'b_prefer',
        title: 'Inline filter row + F2 focus shortcut on invoice grid',
        mechanism: 'Instant keyboard-driven invoice filter row.',
        axis_category: 'UX_EFFICIENCY',
        perspective: 'OPERATOR_EFFICIENCY',
        archetype: 'HIGH_VOLUME_GRID',
        pattern_key: 'inline_filter_keyboard_shortcut',
        source_ref: `${appBFile}:4`,
        severity: 0.80
      }
    ]
  });

  const bPreferNode = branchB.accepted.find((n) => n.node_id === 'b_prefer');
  const bBloatNode = branchB.accepted.find((n) => n.node_id === 'b_bloat');
  ok(
    branchB.warnings.some((w) => w.warning === 'MATCHES_LEARNED_ANTI_PREFERENCE') &&
    bPreferNode.dna_score_delta > 0 &&
    bBloatNode.dna_score_delta < 0 &&
    bPreferNode.priority_score > bBloatNode.priority_score,
    `A4b App B boosted preferred (${bPreferNode.priority_score}) and demoted learned bloat (${bBloatNode.priority_score})`
  );
  engineB.close();

  // A5: Negative Transfer Guard (Desktop ERP -> Mobile Public Consumer)
  const engineC = createProbeEngine({ cwd: appCDir, dnaPath: sharedDnaPath });
  const surfC1 = await engineC.surface({
    mode: 'advisor',
    files: [appCFile],
    prompt: 'Mobile cart item list filtering'
  });
  const transferredOnMobile = surfC1.design_dna_priors.prefer.find((a) => a.pattern_key === 'inline_filter_keyboard_shortcut');
  ok(
    Boolean(transferredOnMobile && transferredOnMobile.transfer_score <= 0.35 && transferredOnMobile.compatibility === 'WEAK_CONTEXT_FIT'),
    `A5a Desktop ERP -> Mobile Consumer decayed transfer score to ${transferredOnMobile?.transfer_score} (${transferredOnMobile?.compatibility})`
  );

  // Branch & reject by context on App C
  engineC.branch({
    session_id: surfC1.session_id,
    hypotheses: [
      {
        id: 'c_inline_kb',
        title: 'Inline filter row + F2 focus shortcut',
        mechanism: 'Keyboard F2 shortcut for cart items.',
        axis_category: 'UX_EFFICIENCY',
        archetype: 'HIGH_VOLUME_GRID',
        pattern_key: 'inline_filter_keyboard_shortcut',
        source_ref: `${appCFile}:2`,
        severity: 0.7
      }
    ]
  });
  const recContext = engineC.record({
    session_id: surfC1.session_id,
    node_id: 'c_inline_kb',
    outcome: 'REJECTED_CONTEXT',
    notes: 'Mobile touch users do not have F2 key'
  });
  ok(recContext.dna_update.action === 'NARROWED_SCOPE' && recContext.dna_update.atom.status === 'NARROWED', 'A5b REJECTED_CONTEXT narrowed atom scope');

  // Verify subsequent Mobile query blocks it while Desktop ERP still gets DIRECT_TRANSFER!
  const surfC2 = await engineC.surface({
    mode: 'advisor',
    files: [appCFile],
    prompt: 'Mobile cart filtering follow-up'
  });
  const stillOnMobile = surfC2.design_dna_priors.prefer.find((a) => a.pattern_key === 'inline_filter_keyboard_shortcut');
  ok(!stillOnMobile && surfC2.design_dna_priors.blocked_by_scope >= 1, 'A5c mobile:public_consumer now blocks F2 shortcut via excluded_contexts');
  engineC.close();

  const engineBVerify = createProbeEngine({ cwd: appBDir, dnaPath: sharedDnaPath });
  const surfBVerify = await engineBVerify.surface({ mode: 'advisor', files: [appBFile], prompt: 'Verify ERP scope preserved' });
  const stillOnErp = surfBVerify.design_dna_priors.prefer.find((a) => a.pattern_key === 'inline_filter_keyboard_shortcut');
  ok(
    Boolean(stillOnErp && stillOnErp.compatibility === 'DIRECT_TRANSFER'),
    'A5d desktop_erp:operator STILL receives DIRECT_TRANSFER unaffected by mobile narrowing'
  );
  engineBVerify.close();

  // Check time decay directly via computeTransferScore
  const oldMs = Date.now() - 365 * 24 * 60 * 60 * 1000;
  const freshScore = computeTransferScore(
    { scope_platform: 'desktop_erp', scope_audience: 'operator', status: 'ACTIVE', excluded_contexts: [], last_reinforced_at: new Date().toISOString() },
    { platform: 'desktop_erp', audience: 'operator' }
  );
  const agedScore = computeTransferScore(
    { scope_platform: 'desktop_erp', scope_audience: 'operator', status: 'ACTIVE', excluded_contexts: [], last_reinforced_at: new Date(oldMs).toISOString() },
    { platform: 'desktop_erp', audience: 'operator' }
  );
  ok(agedScore.score < freshScore.score && agedScore.score >= 0.4, `A5e time decay verified (fresh=${freshScore.score}, 365d=${agedScore.score})`);

  // A6: Live Replay & Ablation Experiment on real workspace file (plugins/z-probe/scripts/cli.mjs)
  process.env.ZPROBE_DB_PATH = path.join(tmpRoot, 'replay-base-local.sqlite');
  const realEngineBase = createProbeEngine({
    cwd: root,
    dnaPath: path.join(tmpRoot, 'replay-base-dna.sqlite')
  });
  process.env.ZPROBE_DB_PATH = path.join(tmpRoot, 'replay-guided-local.sqlite');
  const realEngineIso = createProbeEngine({
    cwd: root,
    dnaPath: path.join(tmpRoot, 'replay-guided-dna.sqlite')
  });

  // Seed historical CLI taste in replay-guided-dna (user prefers CLI terminal ergonomics, rejects Web UI bloat)
  const seedDna = openDesignDnaStore(path.join(tmpRoot, 'replay-guided-dna.sqlite'));
  seedDna.recordDecision({
    workspace: 'z-brain-repo',
    session_id: 'hist_1',
    node_id: 'h1',
    archetype: 'CLI_WORKFLOW',
    pattern_key: 'cli_terminal_view_table',
    title: 'Compact CLI terminal view over Web UI',
    rationale: 'Prefer fast terminal tables/JSON flags over heavy web dashboards',
    outcome: 'ACCEPTED',
    contextProfile: { platform: 'cli', audience: 'developer', risk_profile: 'operational' },
    explicit_rule: true
  });
  seedDna.recordDecision({
    workspace: 'z-brain-repo',
    session_id: 'hist_2',
    node_id: 'h2',
    archetype: 'CLI_WORKFLOW',
    pattern_key: 'bundled_web_dashboard',
    title: 'Add standalone Web UI server to CLI',
    rationale: 'Unnecessary web server bloat for CLI tool',
    outcome: 'REJECTED_BLOAT',
    contextProfile: { platform: 'cli', audience: 'developer', risk_profile: 'operational' },
    explicit_rule: true
  });
  seedDna.close();

  process.env.ZPROBE_DB_PATH = path.join(tmpRoot, 'replay-base-local.sqlite');
  const liveBaseSurf = await realEngineBase.surface({
    mode: 'advisor',
    files: ['plugins/z-probe/scripts/cli.mjs'],
    prompt: 'Improve CLI ergonomics for inspecting sessions and proposals'
  });
  process.env.ZPROBE_DB_PATH = path.join(tmpRoot, 'replay-guided-local.sqlite');
  const liveGuidedSurf = await realEngineIso.surface({
    mode: 'advisor',
    files: ['plugins/z-probe/scripts/cli.mjs'],
    prompt: 'Improve CLI ergonomics for inspecting sessions and proposals'
  });

  ok(
    liveGuidedSurf.detected_archetypes.some((a) => a.archetype === 'CLI_WORKFLOW') &&
    liveGuidedSurf.context_profile.platform === 'cli' &&
    liveGuidedSurf.design_dna_priors.prefer.some((p) => p.pattern_key === 'cli_terminal_view_table') &&
    liveGuidedSurf.design_dna_priors.avoid.some((a) => a.pattern_key === 'bundled_web_dashboard'),
    'A6a live workspace scan on cli.mjs detected CLI_WORKFLOW & retrieved Design DNA priors'
  );

  // Branch identical candidate pool in Baseline vs DNA-Guided and compare top-2 ranked output
  const candidatePool = [
    {
      id: 'cand_web',
      title: 'Launch Web UI dashboard for session inspection',
      mechanism: 'Spin up HTTP server and React dashboard.',
      axis_category: 'UX_FEEDBACK_VISIBILITY',
      archetype: 'CLI_WORKFLOW',
      pattern_key: 'bundled_web_dashboard',
      source_ref: 'plugins/z-probe/scripts/cli.mjs:67',
      severity: 0.85
    },
    {
      id: 'cand_cli_view',
      title: 'Compact CLI terminal summary table + --format flag',
      mechanism: 'Render compact tabular summary directly in terminal.',
      axis_category: 'ERGONOMICS_CLI_API',
      archetype: 'CLI_WORKFLOW',
      pattern_key: 'cli_terminal_view_table',
      source_ref: 'plugins/z-probe/scripts/cli.mjs:67',
      severity: 0.78
    },
    {
      id: 'cand_help',
      title: 'Actionable usage examples in CLI error/help output',
      mechanism: 'Print concrete flag examples on missing session_id.',
      axis_category: 'UX_ONBOARDING',
      archetype: 'CLI_WORKFLOW',
      pattern_key: 'cli_actionable_help_examples',
      source_ref: 'plugins/z-probe/scripts/cli.mjs:53',
      severity: 0.80
    }
  ];

  realEngineBase.branch({ session_id: liveBaseSurf.session_id, hypotheses: candidatePool });
  realEngineIso.branch({ session_id: liveGuidedSurf.session_id, hypotheses: candidatePool });

  const baseTop2 = realEngineBase.testplan({ session_id: liveBaseSurf.session_id, max_proposals: 2 }).proposals;
  const guidedTop2 = realEngineIso.testplan({ session_id: liveGuidedSurf.session_id, max_proposals: 2 }).proposals;

  const replayReport = evaluateReplayExperiment({
    baselineProposals: baseTop2,
    dnaProposals: guidedTop2,
    groundTruthPatterns: ['cli_terminal_view_table', 'cli_actionable_help_examples'],
    bloatPatterns: ['bundled_web_dashboard']
  });

  ok(
    replayReport.dna_guided.hit_rate > replayReport.baseline.hit_rate &&
    replayReport.dna_guided.bloat_rate < replayReport.baseline.bloat_rate,
    `A6b replay ablation improved HitRate (${replayReport.baseline.hit_rate} -> ${replayReport.dna_guided.hit_rate}) and cut BloatRate (${replayReport.baseline.bloat_rate} -> ${replayReport.dna_guided.bloat_rate})`
  );

  realEngineBase.close();
  realEngineIso.close();

  // A7: Live MCP JSON-RPC Advisor E2E
  const mcpDnaPath = path.join(tmpRoot, 'mcp-dna.sqlite');
  const mcpOut = await runAdvisorMcpSession(appADir, mcpDnaPath, appAFile);
  ok(
    mcpOut.liveTools.length === 5 &&
    mcpOut.surfaceData.mode === 'advisor' &&
    mcpOut.planData.mode === 'advisor' &&
    mcpOut.planData.proposed_count === 1 &&
    mcpOut.recData.dna_update.atom.status === 'ACTIVE',
    `A7 live MCP 5-tool advisor E2E passed (tools=${mcpOut.liveTools.length}, dna_status=${mcpOut.recData.dna_update.atom.status})`
  );

  // A8a: Re-accepting a previously rejected pattern unblocks PREFER and narrows conflicting AVOID
  const reacceptDna = openDesignDnaStore(path.join(tmpRoot, 'a8-reaccept-dna.sqlite'));
  const reacceptCtx = { platform: 'desktop_erp', audience: 'operator', risk_profile: 'financial' };
  reacceptDna.recordDecision({
    workspace: 'appA',
    session_id: 's1',
    node_id: 'n1',
    archetype: 'FILTER_TOOLBAR',
    pattern_key: 'inline_filter',
    title: 'Inline Filter',
    outcome: 'ACCEPTED',
    contextProfile: reacceptCtx,
    explicit_rule: true
  });
  reacceptDna.recordDecision({
    workspace: 'appA',
    session_id: 's2',
    node_id: 'n2',
    archetype: 'FILTER_TOOLBAR',
    pattern_key: 'inline_filter',
    title: 'Inline Filter',
    outcome: 'REJECTED_BLOAT',
    contextProfile: reacceptCtx,
    explicit_rule: true
  });
  reacceptDna.recordDecision({
    workspace: 'appA',
    session_id: 's3',
    node_id: 'n3',
    archetype: 'FILTER_TOOLBAR',
    pattern_key: 'inline_filter',
    title: 'Inline Filter',
    outcome: 'ACCEPTED',
    contextProfile: reacceptCtx,
    explicit_rule: true
  });
  const preferAfterReaccept = reacceptDna.getAtomByKey('inline_filter', 'FILTER_TOOLBAR', 'PREFER');
  const avoidAfterReaccept = reacceptDna.getAtomByKey('inline_filter', 'FILTER_TOOLBAR', 'AVOID');
  const preferTransfer = computeTransferScore(preferAfterReaccept, reacceptCtx);
  const avoidTransfer = computeTransferScore(avoidAfterReaccept, reacceptCtx);
  ok(
    preferAfterReaccept.status === 'ACTIVE' &&
    preferAfterReaccept.excluded_contexts.length === 0 &&
    preferTransfer.score > 0 &&
    avoidTransfer.compatibility === 'BLOCKED_BY_SCOPE',
    `A8a re-accept unblocks PREFER (status=${preferAfterReaccept.status}, score=${preferTransfer.score}) and narrows AVOID (${avoidTransfer.compatibility})`
  );

  // A8b: Cross-archetype exact pattern_key match works across related archetypes
  reacceptDna.recordDecision({
    workspace: 'appA',
    session_id: 's4',
    node_id: 'n4',
    archetype: 'HIGH_VOLUME_GRID',
    pattern_key: 'cross_arch_sticky_headers',
    title: 'Sticky Table Headers',
    outcome: 'ACCEPTED',
    contextProfile: reacceptCtx,
    explicit_rule: true
  });
  const crossArchMatch = reacceptDna.matchProposalAgainstDna({
    pattern_key: 'cross_arch_sticky_headers',
    archetype: 'FILTER_TOOLBAR',
    title: 'Sticky Table Headers',
    contextProfile: reacceptCtx
  });
  reacceptDna.close();
  ok(
    crossArchMatch.matched_prefer.length === 1 &&
    crossArchMatch.matched_prefer[0].match_type === 'EXACT_PATTERN_KEY' &&
    crossArchMatch.matched_prefer[0].archetype === 'HIGH_VOLUME_GRID' &&
    crossArchMatch.score_delta > 0,
    `A8b cross-archetype exact pattern_key match succeeded (delta=${crossArchMatch.score_delta})`
  );

  // A8c: CLI testplan forwards --max-proposals
  const cliPath = path.join(pluginDir, 'scripts', 'cli.mjs');
  const cliPlanOut = JSON.parse(
    execFileSync(
      process.execPath,
      [cliPath, 'testplan', liveGuidedSurf.session_id, '--max-proposals', '2'],
      {
        cwd: root,
        env: {
          ...process.env,
          ZPROBE_DB_PATH: path.join(tmpRoot, 'replay-guided-local.sqlite'),
          ZPROBE_DNA_PATH: path.join(tmpRoot, 'replay-guided-dna.sqlite')
        },
        encoding: 'utf8'
      }
    )
  );
  ok(
    cliPlanOut.proposed_count === 2 && cliPlanOut.proposals.length === 2,
    `A8c CLI testplan forwarded --max-proposals 2 (proposed_count=${cliPlanOut.proposed_count})`
  );

  console.log('\n[Replay Summary]', JSON.stringify(replayReport));
  console.log('\nall z-probe advisor tests passed!');
} finally {
  if (prevDbEnv === undefined) delete process.env.ZPROBE_DB_PATH;
  else process.env.ZPROBE_DB_PATH = prevDbEnv;
  if (prevDnaEnv === undefined) delete process.env.ZPROBE_DNA_PATH;
  else process.env.ZPROBE_DNA_PATH = prevDnaEnv;
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch {}
}
