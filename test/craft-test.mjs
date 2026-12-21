#!/usr/bin/env node
/**
 * Z-Craft Benchmark & Automated Test Suite
 * Tests Canonical Anti-Slop Linter (AS-01..AS-12, AS-C1..AS-C3, AS-I1, AS-D1..AS-D8, AS-S1),
 * WCAG 2.1 Token Auditor, Diff Scoping, Inline Suppressions, Spec Generator, Generative Canvas,
 * Scaffolder Dogfooding, and Time-Machine.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

import {
  lintDiff,
  lintUiContent,
  lintUiFiles,
  loadWorkspaceTokens,
  auditTokens,
  parseUnifiedDiff,
  resolveGitRoot
} from '../plugins/z-craft/scripts/lib/anti-slop-linter.mjs';
import {
  generateMicroSpec,
  persistDesignSystem,
  safeSlug
} from '../plugins/z-craft/scripts/lib/spec-generator.mjs';
import {
  EXPRESSIVE_ARCHETYPES,
  buildDesignTokens,
  formatTokensCss,
  formatTokensDtcg,
  resolveDials
} from '../plugins/z-craft/scripts/lib/design-tokens.mjs';
import { generateCanvasWidget, generateGraphCanvasWidget } from '../plugins/z-craft/scripts/lib/generative-canvas.mjs';
import { createCheckpoint, listCheckpoints, restoreCheckpoint } from '../plugins/z-craft/scripts/lib/time-machine.mjs';
import { scaffoldComponent } from '../plugins/z-craft/scripts/lib/scaffolder.mjs';

function ok(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    process.exit(1);
  }
  console.log('  ok  ', msg);
}

console.log('1. z-craft: design token bridge & canonical anti-slop linter');

// Token Bridge test
const tokens = loadWorkspaceTokens();
ok(Array.isArray(tokens) && tokens.length > 10, `loaded workspace tokens (got: ${tokens.length})`);
ok(tokens.includes('--brand-primary'), 'contains canonical --brand-primary token');
ok(tokens.includes('--bg-surface'), 'contains canonical --bg-surface token');
ok(tokens.includes('bg-primary'), 'contains Tailwind bg-primary token');

// Sloppy AI snippet (canonical rule coverage)
const sloppySnippet = `
export function BadComponent() {
  // Added by Agent on 2026-11-25
  // var oldPrice = 100;
  // get the title
  return (
    <div className="bg-gradient-to-r from-purple-500 to-indigo-500 shadow-2xl backdrop-blur-md p-6">
      <Card>
        <Card>
          <span className="rounded-full animate-pulse">🔥</span>
          <h1 style={{ color: "#7c3aed", textShadow: "0 0 10px #7c3aed" }}>Lorem ipsum dolor sit amet</h1>
          <button className="outline-none" onClick={() => {}}>Click me</button>
        </Card>
      </Card>
    </div>
  );
}
`;

const report = lintUiContent(sloppySnippet, 'BadComponent.tsx');
ok(!report.passed, 'detects failure on sloppy AI snippet');
ok(report.violations.some((v) => v.ruleId === 'AS-01'), 'caught arbitrary hex color (AS-01)');
const hexViolation = report.violations.find((v) => v.ruleId === 'AS-01');
ok(hexViolation.fixHint.includes('bg-primary') || hexViolation.fixHint.includes('--brand-primary'), 'smart token bridge suggests primary token for #7c3aed');
ok(report.violations.some((v) => v.ruleId === 'AS-02'), 'caught text-shadow / floaty shadow (AS-02)');
ok(report.violations.some((v) => v.ruleId === 'AS-03'), 'caught idle animate-pulse (AS-03)');
ok(report.violations.some((v) => v.ruleId === 'AS-04'), 'caught pill radius outside avatar/counter (AS-04)');
ok(report.violations.some((v) => v.ruleId === 'AS-05'), 'caught emoji in UI chrome (AS-05)');
ok(report.violations.some((v) => v.ruleId === 'AS-06'), 'caught gradient surface (AS-06)');
ok(report.violations.some((v) => v.ruleId === 'AS-08'), 'caught backdrop-blur glassmorphism (AS-08)');
ok(report.violations.some((v) => v.ruleId === 'AS-09'), 'caught removed outline without :focus-visible (AS-09)');
ok(report.violations.some((v) => v.ruleId === 'AS-11'), 'caught placeholder text (AS-11)');
ok(report.violations.some((v) => v.ruleId === 'AS-I1'), 'caught dead click handler (AS-I1)');
ok(report.violations.some((v) => v.ruleId === 'AS-S1'), 'caught nested <Card><Card> (AS-S1)');
ok(report.violations.some((v) => v.ruleId === 'AS-C1'), 'caught trivial verb narrating comment (AS-C1)');
ok(report.violations.some((v) => v.ruleId === 'AS-C2'), 'caught commented-out dead code (AS-C2)');
ok(report.violations.some((v) => v.ruleId === 'AS-C3'), 'caught AI agent attribution comment (AS-C3)');
ok(report.score === 0, `degraded craftsmanship score hits 0 (got: ${report.score})`);

// Clean enterprise snippet
const cleanSnippet = `
export function CleanComponent({ title, onAction }: CleanProps) {
  return (
    <div className="bg-surface border border-border rounded-md p-4 text-foreground">
      <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
      <a href="#bad" className="text-xs underline">Jump to section</a>
      <button onClick={onAction} className="mt-3 px-3 py-1.5 bg-primary text-primary-foreground text-xs rounded hover:opacity-90 focus-visible:outline-2">
        Thực hiện
      </button>
    </div>
  );
}
`;
const cleanReport = lintUiContent(cleanSnippet, 'CleanComponent.tsx');
ok(cleanReport.passed, 'passes clean enterprise component (and ignores href="#bad" anchor)');
ok(cleanReport.violations.length === 0, `zero violations in clean component (got: ${JSON.stringify(cleanReport.violations)})`);
ok(cleanReport.score === 100, 'craftsmanship score is 100/100');

// Comment sanitization & inline suppression tests
const suppressionSnippet = `
export function SuppressedComponent({ onAction }: CleanProps) {
  /* Refactored away from #7c3aed and shadow-2xl */
  const hero = "bg-gradient-to-r from-slate-800 to-slate-900"; // anti-slop-ignore AS-06: brand marketing hero
  const badSuppress = "bg-gradient-to-r from-slate-800 to-slate-900"; // anti-slop-ignore AS-06
  return <button onClick={onAction} className={hero}>{badSuppress}</button>;
}
`;
const suppressReport = lintUiContent(suppressionSnippet, 'SuppressedComponent.tsx');
ok(suppressReport.suppressions.length === 1 && suppressReport.suppressions[0].suppressed.includes('AS-06'), 'honors anti-slop-ignore with mandatory reason');
ok(suppressReport.violations.some((v) => v.ruleId === 'AS-SUPPRESS'), 'rejects anti-slop-ignore without a reason (AS-SUPPRESS)');

console.log('2. z-craft: GSAP motion profiles & WCAG 2.1 token contrast audit');

const gsapSnippet = `
import gsap from 'gsap';
import { ScrollSmoother } from 'gsap/ScrollSmoother';
export function MotionBox() {
  useEffect(() => {
    gsap.to('.box', { width: 200, repeat: -1 });
  }, []);
  return <div className="box" />;
}
`;
const gsapEnterprise = lintUiContent(gsapSnippet, 'MotionBox.tsx', { profile: 'enterprise' });
ok(gsapEnterprise.violations.some((v) => v.ruleId === 'AS-03a'), 'caught GSAP layout property animation (AS-03a)');
ok(gsapEnterprise.violations.some((v) => v.ruleId === 'AS-03b' && v.severity === 'error'), 'caught endless repeat:-1 as error in enterprise (AS-03b)');
ok(gsapEnterprise.violations.some((v) => v.ruleId === 'AS-03c'), 'caught missing reduced-motion gate for GSAP (AS-03c)');
ok(gsapEnterprise.violations.some((v) => v.ruleId === 'AS-03d'), 'caught missing useEffect cleanup for GSAP (AS-03d)');
ok(gsapEnterprise.violations.some((v) => v.ruleId === 'AS-03e'), 'caught forbidden ScrollSmoother in enterprise (AS-03e)');

const gsapExpressive = lintUiContent(gsapSnippet, 'MotionBox.tsx', { profile: 'expressive' });
ok(!gsapExpressive.violations.some((v) => v.ruleId === 'AS-03e'), 'allows ScrollSmoother in expressive profile');
ok(gsapExpressive.violations.some((v) => v.ruleId === 'AS-03b' && v.severity === 'warning'), 'downgrades repeat:-1 to warning in expressive profile');

// WCAG 2.1 contrast audit
const goodCssTokens = `
:root {
  --bg-canvas: #f4f6f9;
  --bg-surface: #ffffff;
  --border-input: #7f8ba0;
  --text-primary: #0f172a;
  --text-muted: #607085;
  --success-fg: #1f7a40;
  --success-bg: #e9f2ec;
}
[data-theme="dark"] {
  --bg-canvas: #0d0f13;
  --bg-surface: #151822;
  --border-input: #68728a;
  --text-primary: #e6e8ee;
  --text-muted: #868ea0;
  --success-fg: #5ba171;
  --success-bg: rgba(91, 161, 113, 0.12);
}
`;
const goodAudit = auditTokens(goodCssTokens);
ok(goodAudit.passed && goodAudit.checked.length >= 6, `WCAG 2.1 passes canonical tokens (${goodAudit.checked.length} pairs checked)`);

const badCssTokens = `
:root {
  --bg-surface: #ffffff;
  --text-muted: #a0aec0;
}
`;
const badAudit = auditTokens(badCssTokens);
ok(!badAudit.passed && badAudit.failures.length === 1, 'WCAG 2.1 catches low-contrast text token (< 4.5:1)');

// Diff parser test
const diffSample = `+++ b/src/App.tsx
@@ -10,0 +11,2 @@
+const x = 1;
+const y = 2;
`;
const diffMap = parseUnifiedDiff(diffSample);
ok(diffMap.get('src/App.tsx')?.has(11) && diffMap.get('src/App.tsx')?.has(12), 'parseUnifiedDiff extracts exact added line numbers');

console.log('3. z-craft: desktop ERP scoped rules (zero false positives)');

const sloppyDesktopSnippet = `
public class OrderForm : XtraForm {
    public async Task RefreshGrid() {
        foreach (var row in list) {
            gridView1.SetRowCellValue(row.Id, "Status", "Active");
        }
        await Task.Run(() => HeavyCalc());
        Dispatcher.Invoke(() => { lblCount.Text = "Done"; });
        var f = new Font("Segoe UI", 10);
    }
}
`;
const desktopReport = lintUiContent(sloppyDesktopSnippet, 'OrderForm.cs');
ok(desktopReport.violations.some((v) => v.ruleId === 'AS-D1'), 'caught DevExpress batch update without BeginUpdate (AS-D1)');
ok(desktopReport.violations.some((v) => v.ruleId === 'AS-D2'), 'caught WinForms Form Task.Run without SplashScreenManager (AS-D2)');
ok(desktopReport.violations.some((v) => v.ruleId === 'AS-D3'), 'caught WPF blocking Dispatcher.Invoke in async method (AS-D3)');
ok(desktopReport.violations.some((v) => v.ruleId === 'AS-D4'), 'caught hardcoded Font outside Theme file (AS-D4)');

const validDesktopSnippet = `
public class OrderForm : XtraForm {
    public async Task LoadAsync() {
        var rows = await FetchAsync();
        gridControl.BeginUpdate();
        try {
            foreach (var row in rows) {
                gridView1.SetRowCellValue(row.Id, "Status", "Active");
            }
        } finally {
            gridControl.EndUpdate();
        }
    }
    public void SyncUpdate() {
        Dispatcher.Invoke(() => { lblCount.Text = "Sync"; });
    }
}
`;
const validDesktopReport = lintUiContent(validDesktopSnippet, 'OrderForm.cs');
ok(validDesktopReport.passed && validDesktopReport.violations.length === 0,
  `zero false positives on wrapped BeginUpdate & sync Dispatcher.Invoke (got: ${JSON.stringify(validDesktopReport.violations)})`);

const themeFontReport = lintUiContent('public static readonly Font Primary = new Font("Segoe UI", 9.5f);', 'EnterpriseTheme.cs');
ok(themeFontReport.passed && themeFontReport.violations.length === 0, 'allows centralized Font instantiation inside *Theme.cs');

const beginAcrossAwait = `
public async Task BadAsync() {
    gridControl.BeginUpdate();
    var data = await FetchAsync();
    gridControl.DataSource = data;
    gridControl.EndUpdate();
}
`;
const beginAcrossAwaitReport = lintUiContent(beginAcrossAwait, 'BadForm.cs');
ok(beginAcrossAwaitReport.violations.some((v) => v.ruleId === 'AS-D1'), 'catches BeginUpdate() held across await (AS-D1)');

const sloppyDialogDesigner = `
partial class frmErrorDialog {
    private void InitializeComponent() {
        this.lblHint.Appearance.ForeColor = DevExpress.LookAndFeel.DXSkinColors.ForeColors.DisabledText;
        this.FormBorderStyle = System.Windows.Forms.FormBorderStyle.FixedDialog;
        this.MinimumSize = new System.Drawing.Size(460, 190);
        this.AutoScaleMode = System.Windows.Forms.AutoScaleMode.None;
    }
}
`;
const sloppyDialogReport = lintUiContent(sloppyDialogDesigner, 'frmErrorDialog.Designer.cs');
ok(sloppyDialogReport.violations.some((v) => v.ruleId === 'AS-D5'), 'catches MinimumSize height floor on FixedDialog (AS-D5)');
ok(sloppyDialogReport.violations.some((v) => v.ruleId === 'AS-D6'), 'catches DisabledText skin color on readable label (AS-D6)');
ok(sloppyDialogReport.violations.some((v) => v.ruleId === 'AS-D7'), 'catches FixedDialog without CancelButton/AcceptButton (AS-D7)');
ok(sloppyDialogReport.violations.some((v) => v.ruleId === 'AS-D8'), 'catches AutoScaleMode.None (AS-D8)');

const cleanDialogDesigner = `
partial class frmErrorDialog {
    private void InitializeComponent() {
        this.btnClose.Appearance.BackColor = DevExpress.LookAndFeel.DXSkinColors.FillColors.Primary;
        this.FormBorderStyle = System.Windows.Forms.FormBorderStyle.FixedDialog;
        this.ClientSize = new System.Drawing.Size(500, 232);
        this.AcceptButton = this.btnClose;
        this.CancelButton = this.btnClose;
        this.AutoScaleMode = System.Windows.Forms.AutoScaleMode.Dpi;
    }
}
`;
const cleanDialogReport = lintUiContent(cleanDialogDesigner, 'frmErrorDialog.Designer.cs');
const resizableFormReport = lintUiContent(`
public class frmResizable : XtraForm {
    public frmResizable() { MinimumSize = new Size(640, 480); }
}
`, 'frmResizable.cs');
ok(![...cleanDialogReport.violations, ...resizableFormReport.violations].some((v) => ['AS-D5', 'AS-D6', 'AS-D7', 'AS-D8'].includes(v.ruleId)),
  `zero AS-D5..AS-D8 false positives on content-sized dialog and resizable form (got: ${JSON.stringify([...cleanDialogReport.violations, ...resizableFormReport.violations])})`);

console.log('4. z-craft: UX micro-spec generator (inter-plugin mesh)');

const spec = generateMicroSpec('Màn hình kiểm kê kho vật tư thép có cảnh báo', { format: 'json' });
ok(spec.domain === 'Warehouse & Inventory', `correctly identified domain: ${spec.domain}`);
ok(Boolean(spec.stateMatrix.defaultState), 'contains default state');
ok(Boolean(spec.stateMatrix.loadingState), 'contains loading state (skeleton)');
ok(Boolean(spec.stateMatrix.emptyState), 'contains empty state');
ok(Boolean(spec.stateMatrix.errorState), 'contains error state with retry');
ok(!spec.stateMatrix.errorState.requirements.join(' ').includes('Thử lại (Retry)'), 'enforces single active language (no bilingual parenthetical)');
ok(spec.edgeCases.length >= 3, 'contains at least 3 edge case defenses');
ok(Array.isArray(spec.reusableAssets), 'mesh includes reusableAssets from z-gate');
ok(Array.isArray(spec.historicalGotchas), 'mesh includes historicalGotchas from z-brain');

const mdSpec = generateMicroSpec('Customer Billing Ledger with Excel export', { format: 'markdown' });
ok(typeof mdSpec === 'string' && mdSpec.includes('UX Micro-Contract'), 'generates markdown formatted spec');

console.log('5. z-craft: generative canvas preview & host CSP compliance');

const widget = generateCanvasWidget({ title: 'Warehouse Stock Grid', savePath: '/tmp/preview.html' });
ok(Boolean(widget.html), 'generates non-empty HTML canvas');
ok(widget.html.includes('Warehouse Stock Grid'), 'canvas contains safe title');
ok(widget.html.includes('gstatic.com/antigravity/web/dev/tailwindcss.min.js'), 'uses Antigravity CSP-allowlisted gstatic Tailwind');
ok(!widget.html.includes('cdn.tailwindcss.com'), 'does not reference blocked cdn.tailwindcss.com');
ok(widget.html.includes('var(--card)'), 'uses Antigravity host semantic tokens');
ok(widget.previewBlock.startsWith('<agent-embed src="file:///'), 'emits <agent-embed> when savePath is provided');
const previewLint = lintUiContent(widget.html, 'preview.html');
ok(previewLint.passed && previewLint.score === 100, `generated preview HTML passes canonical linter 100/100 (got: ${JSON.stringify(previewLint.violations)})`);

const graphWidget = generateGraphCanvasWidget({
  title: 'Enterprise Architecture Topology',
  nodes: [
    { id: 'OrderService', name: 'OrderService', kind: 'service', degree: 4, isGodNode: false },
    { id: 'CentralHub', name: 'CentralHub', kind: 'service', degree: 10, isGodNode: true }
  ],
  edges: [{ from: 'OrderService', to: 'CentralHub' }]
});
ok(Boolean(graphWidget.html), 'graph canvas generated non-empty HTML');
ok(graphWidget.nodeCount === 2, 'graph canvas contains 2 nodes');
ok(graphWidget.html.includes('God Node'), 'graph canvas highlights God Node');
ok(graphWidget.html.includes('gstatic.com/antigravity/web/dev/tailwindcss.min.js'), 'graph canvas uses allowlisted gstatic Tailwind');
ok(graphWidget.html.includes('DOMAINS:'), 'graph canvas includes domain community filter pills');
ok(graphWidget.html.includes('data-community='), 'graph canvas node cards have data-community attributes');
ok(graphWidget.html.includes('viewBtnForce'), 'graph canvas includes force graph view toggle');
ok(graphWidget.html.includes('id="forceSvg"'), 'graph canvas includes interactive SVG force canvas');
ok(graphWidget.html.includes('initForcePhysics'), 'graph canvas includes force physics simulation script');
const graphLint = lintUiContent(graphWidget.html, 'graph.html');
ok(graphLint.passed && graphLint.score === 100, `graph canvas HTML passes canonical linter 100/100 (got: ${JSON.stringify(graphLint.violations)})`);

console.log('6. z-craft: scaffolder dogfooding (all 3 frameworks pass 100/100)');

const reactScaffold = scaffoldComponent('InventoryReport', { framework: 'react' });
ok(reactScaffold.filename === 'InventoryReport.tsx', 'scaffolds React component filename');
ok(reactScaffold.states.length === 4, 'scaffold implements all 4 UX states');
const reactLint = lintUiContent(reactScaffold.code, reactScaffold.filename);
ok(reactLint.passed && reactLint.score === 100, `React scaffold passes canonical linter 100/100 (got: ${JSON.stringify(reactLint.violations)})`);

const wpfScaffold = scaffoldComponent('OrderViewer', { framework: 'wpf' });
ok(wpfScaffold.filename === 'OrderViewerView.xaml', 'scaffolds WPF XAML UserControl');
const wpfLint = lintUiContent(wpfScaffold.code, wpfScaffold.filename);
ok(wpfLint.passed && wpfLint.score === 100, `WPF scaffold passes canonical linter 100/100 (got: ${JSON.stringify(wpfLint.violations)})`);

const winformsScaffold = scaffoldComponent('StockLedger', { framework: 'winforms' });
ok(winformsScaffold.filename === 'StockLedgerControl.cs', 'scaffolds WinForms UserControl');
const winformsLint = lintUiContent(winformsScaffold.code, winformsScaffold.filename);
ok(winformsLint.passed && winformsLint.score === 100, `WinForms scaffold passes canonical linter 100/100 (got: ${JSON.stringify(winformsLint.violations)})`);

console.log('7. z-craft: directory linting & vibe time-machine');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zcraft-test-'));
const testFile = path.join(tmpDir, 'Component.tsx');
fs.writeFileSync(testFile, cleanSnippet, 'utf8');

// Verify lintUiFiles handles directory paths cleanly (fixes EISDIR)
const dirReports = lintUiFiles([tmpDir], tmpDir);
ok(dirReports.length === 1 && dirReports[0].passed, 'lintUiFiles recursively expands directory paths without EISDIR');

fs.writeFileSync(testFile, 'export const V1 = 1;', 'utf8');
const snapshotRes = createCheckpoint(tmpDir, 'v1_initial', ['Component.tsx']);
ok(snapshotRes.success && snapshotRes.fileCount === 1, 'snapshot created successfully');

fs.writeFileSync(testFile, 'export const V2_BROKEN = 2;', 'utf8');
const list = listCheckpoints(tmpDir);
ok(list.length >= 1 && list[0].name === 'v1_initial', 'listed correct checkpoint name');

const restoreRes = restoreCheckpoint(tmpDir, 'v1_initial');
ok(restoreRes.success && fs.readFileSync(testFile, 'utf8') === 'export const V1 = 1;', 'file successfully reverted to V1');

const escapeSnapshotDir = path.join(tmpDir, '.zero-craft', 'snapshots');
fs.writeFileSync(
  path.join(escapeSnapshotDir, 'evil.json'),
  JSON.stringify({ id: 'evil', name: 'evil', createdAt: new Date().toISOString(), files: [{ path: '../outside-escape.txt', content: 'pwn' }] }),
  'utf8'
);
let traversalBlocked = false;
try {
  restoreCheckpoint(tmpDir, 'evil');
} catch (err) {
  traversalBlocked = /Path traversal blocked/i.test(err.message);
}
ok(traversalBlocked && !fs.existsSync(path.resolve(tmpDir, '../outside-escape.txt')), 'restoreCheckpoint blocks path traversal outside workspace');

fs.rmSync(tmpDir, { recursive: true, force: true });

console.log('8. z-craft: consolidated references, design tokens, dials & persistence');

// Bundled SSoT references inside z-craft
const refsDir = path.resolve('plugins/z-craft/skills/z-craft/references');
for (const refFile of ['anti-slop-standard.md', 'tokens.md', 'components.md', 'platform-mapping.md', 'winforms-desktop-craft.md']) {
  ok(fs.existsSync(path.join(refsDir, refFile)), `bundled reference exists: ${refFile}`);
}
const renderScript = path.resolve('plugins/z-craft/scripts/render-winform.ps1');
ok(fs.existsSync(renderScript) && /-STA/.test(fs.readFileSync(renderScript, 'utf8')), 'bundled render-winform.ps1 exists and enforces STA');
const isolatedTokens = loadWorkspaceTokens(os.tmpdir());
ok(isolatedTokens.includes('--brand-primary-hover') && isolatedTokens.includes('--elevation-overlay'), 'loadWorkspaceTokens resolves bundled references/tokens.md without external skill');

// Token generation & WCAG 2.1 AA derivation
for (const brandHex of ['#005496', '#7c3aed', '#0f766e']) {
  const bundle = buildDesignTokens({ brandHex });
  const css = formatTokensCss(bundle);
  const tokenAudit = auditTokens(css);
  ok(tokenAudit.passed && tokenAudit.failures.length === 0, `generated CSS passes auditTokens for brand ${brandHex} (${tokenAudit.checked.length} pairs)`);
}

const dtcgJson = JSON.parse(formatTokensDtcg(buildDesignTokens({ density: 9 })));
ok(dtcgJson.color?.light?.['bg-surface']?.$type === 'color' && dtcgJson.color?.light?.['bg-surface']?.$value === '#ffffff', 'formatTokensDtcg emits valid W3C DTCG JSON');
ok(dtcgJson.dimension?.rowHeight?.['row-web']?.$value === '32px', 'dense dial (9) sets compact web row height 32px');

// Dial clamping & tier resolution
const clampedLow = resolveDials({ profile: 'enterprise', density: 0, motion: -5, variance: 99 });
ok(clampedLow.density === 1 && clampedLow.motion === 1 && clampedLow.variance === 10, 'resolveDials clamps values to 1..10');
const expressiveDials = resolveDials({ profile: 'expressive', variance: 9 });
ok(expressiveDials.archetype?.id === 'swiss-editorial', 'expressive variance 9 selects Swiss Editorial archetype');

// Declarative decision rules + Vietnamese IME + Ledger Immutability
const immspec = generateMicroSpec('Màn hình kiểm kê kho vật tư tìm kiếm theo lô', { format: 'json', density: 9 });
ok(immspec.activatedRules.some((r) => r.condition === 'if_ledger_immutable'), 'activates ledger immutability rule for inventory');
ok(immspec.activatedRules.some((r) => r.condition === 'if_vietnamese_input'), 'activates Vietnamese IME & layout resilience rules');
ok(immspec.edgeCases.some((e) => e.scenario.includes('IME') && e.mitigation.includes('isComposing')), 'adds Vietnamese IME isComposing edge-case defense');
ok(immspec.edgeCases.some((e) => e.scenario.includes('Ledger Immutability')), 'adds Ledger Immutability edge-case defense');

// Master + Page Override persistence
const persistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zcraft-persist-'));
ok(safeSlug('Kiểm kê kho 2026') === 'kiem-ke-kho-2026', 'safeSlug normalizes Vietnamese diacritics cleanly');
ok(safeSlug('..') === 'default', 'safeSlug rejects dot-dot traversal with fallback');

const firstPersist = persistDesignSystem(immspec, {
  outputDir: persistDir,
  projectName: 'ERP Kho',
  page: 'Kiểm kê',
  tokenFormat: 'both'
});
ok(firstPersist.masterStatus === 'created', 'creates design-system/erp-kho/MASTER.md on first run');
ok(firstPersist.pageStatus === 'written' && fs.existsSync(path.join(persistDir, firstPersist.pagePath)), 'writes pages/kiem-ke.md override');
ok(firstPersist.tokenFiles.length === 2 && fs.existsSync(path.join(persistDir, 'design-system', 'erp-kho', 'tokens.dtcg.json')), 'writes tokens.css and tokens.dtcg.json');

const secondPersist = persistDesignSystem(immspec, {
  outputDir: persistDir,
  projectName: 'ERP Kho',
  page: 'Tồn kho'
});
ok(secondPersist.masterStatus === 'skipped_exists', 'preserves existing MASTER.md when force is false');

const forcedPersist = persistDesignSystem(immspec, {
  outputDir: persistDir,
  projectName: 'ERP Kho',
  force: true
});
ok(forcedPersist.masterStatus === 'overwritten', 'overwrites MASTER.md when force is true');

const safeTraversalPersist = persistDesignSystem(immspec, {
  outputDir: persistDir,
  projectName: '../outside-escape',
  page: '../../bad-page'
});
ok(!fs.existsSync(path.resolve(persistDir, '../outside-escape')), 'persistDesignSystem never writes outside base outputDir');
ok(safeTraversalPersist.masterPath.startsWith('design-system/outside-escape/'), 'sanitizes traversal projectName inside design-system/');

fs.rmSync(persistDir, { recursive: true, force: true });

// Preview with WCAG swatch tab scores 100/100
const swatchPreview = generateCanvasWidget({ title: 'Token Audit Preview', includeTokens: true, brandHex: '#005496' });
ok(swatchPreview.html.includes('view-tokens') && swatchPreview.html.includes('AAA'), 'swatch preview renders WCAG contrast badges');
const swatchLint = lintUiContent(swatchPreview.html, 'preview.html');
ok(swatchLint.passed && swatchLint.score === 100, `swatch preview HTML passes canonical linter 100/100 (got: ${JSON.stringify(swatchLint.violations)})`);

console.log('9. z-craft: regression tests (expressive archetypes, single-language, inheritance, offline preview, CLI)');

// All 4 expressive archetypes emit distinct tokens and pass auditTokens
for (const archId of Object.keys(EXPRESSIVE_ARCHETYPES)) {
  const archBundle = buildDesignTokens({ profile: 'expressive', archetype: archId });
  const archAudit = auditTokens(formatTokensCss(archBundle));
  ok(archAudit.passed && archAudit.failures.length === 0, `expressive archetype '${archId}' passes auditTokens (${archAudit.checked.length} pairs)`);
}
ok(buildDesignTokens({ profile: 'expressive', archetype: 'swiss-editorial' }).light['--bg-canvas'] === '#faf8f5', 'swiss-editorial emits #faf8f5 canvas');

// SSoT dark preservation for #005496 & accessible --brand-on-primary for bright hexes
const defaultBrandBundle = buildDesignTokens({ brandHex: '#005496' });
ok(defaultBrandBundle.dark['--brand-primary'] === '#537bb4' && defaultBrandBundle.dark['--brand-fg'] === '#7595c3', 'preserves exact SSoT dark tokens for #005496');
for (const brightHex of ['#ffffff', '#ffff00', '#e0f2fe']) {
  const brightBundle = buildDesignTokens({ brandHex: brightHex });
  const onPrimarySwatch = brightBundle.swatches.find((s) => s.mode === 'light' && s.fgToken === '--brand-on-primary');
  ok(brightBundle.light['--brand-on-primary'] === '#0f172a' && onPrimarySwatch?.passed, `bright brand ${brightHex} selects dark #0f172a --brand-on-primary (>= 4.5:1)`);
}

// Expressive landing domain & non-table defaultState
const landingSpec = generateMicroSpec('Swiss editorial landing page for SaaS product launch', { format: 'json' });
ok(landingSpec.domain === 'Landing & Marketing', `classifies editorial landing cleanly (got: ${landingSpec.domain})`);
ok(landingSpec.profile === 'expressive', 'sets expressive profile for landing page');
ok(!landingSpec.stateMatrix.defaultState.requirements.join(' ').includes('pagination (default 20 items/page)'), 'expressive landing avoids ERP table pagination copy');

// English prompt enforces single active English language (AS-11)
const enSpec = generateMicroSpec('Customer billing invoice list with export', { format: 'json' });
ok(enSpec.language === 'en', 'detects English prompt language');
const enStateText = JSON.stringify(enSpec.stateMatrix);
ok(!enStateText.includes('Thử lại') && !enStateText.includes('Không tìm thấy'), 'English spec contains zero Vietnamese UI copy');

// MASTER.md inheritance for subsequent page specs
const inheritDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zcraft-inherit-'));
generateMicroSpec('Warehouse stock overview', {
  format: 'json',
  persist: true,
  outputDir: inheritDir,
  projectName: 'InheritedApp',
  density: 9,
  brandHex: '#0f766e'
});
const page2Spec = generateMicroSpec('Purchase order detail page', {
  format: 'json',
  persist: true,
  outputDir: inheritDir,
  projectName: 'InheritedApp',
  page: 'second-page'
});
ok(page2Spec.persistence?.inheritedFromMaster === true, 'page 2 marks inheritedFromMaster: true');
ok(page2Spec.dials.density === 9 && page2Spec.tokenSummary.brandPrimary === '#0f766e', 'page 2 inherits density=9 and brandPrimary=#0f766e from MASTER.md');
fs.rmSync(inheritDir, { recursive: true, force: true });

// Offline preview fallback + dynamic dark --link + 100/100 lint
const offlinePreview = generateCanvasWidget({ title: 'Offline Test', includeTokens: true, brandHex: '#0f766e' });
ok(offlinePreview.html.includes('.hidden { display: none !important; }'), 'preview includes offline .hidden CSS fallback');
ok(offlinePreview.html.includes(`--link: ${offlinePreview.tokenBundle.dark['--brand-fg']};`), 'preview sets dynamic dark --link from tokenBundle');
const offlineLint = lintUiContent(offlinePreview.html, 'preview.html');
ok(offlineLint.passed && offlineLint.score === 100, `offline fallback preview passes canonical linter 100/100 (got: ${JSON.stringify(offlineLint.violations)})`);

// CLI preview --tokens <out> flag order test
const cliTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zcraft-cli-'));
const cliOutPath = path.join(cliTmpDir, 'cli-preview.html');
const cliRes = spawnSync(process.execPath, ['plugins/z-craft/scripts/cli.mjs', 'preview', 'CLI Flag Test', '--tokens', cliOutPath], {
  encoding: 'utf8',
  windowsHide: true
});
ok(cliRes.status === 0 && fs.existsSync(cliOutPath), 'CLI preview --tokens <out> writes output file without swallowing path');
fs.rmSync(cliTmpDir, { recursive: true, force: true });

// Scaffolder single-language support (EN & VI) both 100/100
const enScaffold = scaffoldComponent('OrderViewer', { framework: 'react' });
ok(enScaffold.language === 'en' && !enScaffold.code.includes('Thử lại') && enScaffold.code.includes('Retry'), 'English component scaffold uses single English language');
const enScaffoldLint = lintUiContent(enScaffold.code, enScaffold.filename);
ok(enScaffoldLint.passed && enScaffoldLint.score === 100, `English React scaffold passes linter 100/100 (got: ${JSON.stringify(enScaffoldLint.violations)})`);

const viScaffold = scaffoldComponent('Báo cáo tồn kho', { framework: 'react' });
ok(viScaffold.language === 'vi' && viScaffold.code.includes('Thử lại') && !viScaffold.code.includes('>Retry<') && !viScaffold.code.includes("'Retry'"), 'Vietnamese component scaffold uses single Vietnamese language');
const viScaffoldLint = lintUiContent(viScaffold.code, viScaffold.filename);
ok(viScaffoldLint.passed && viScaffoldLint.score === 100, `Vietnamese React scaffold passes linter 100/100 (got: ${JSON.stringify(viScaffoldLint.violations)})`);

console.log('10. z-craft: static A11y (AS-09a..c), responsive (AS-07r) & 4-state fetch (AS-12)');

// AS-09a: img alt
const badImg = lintUiContent('export const A = () => <img src="/logo.png" />;', 'ImgBad.tsx');
ok(badImg.violations.some((v) => v.ruleId === 'AS-09a' && v.severity === 'error'), 'AS-09a catches <img> without alt');
const goodImg = lintUiContent('export const A = () => <div><img src="/logo.png" alt="Company logo" /><img src="/decor.png" alt="" /></div>;', 'ImgGood.tsx');
ok(goodImg.passed && goodImg.violations.length === 0, 'AS-09a allows alt="text" and decorative alt=""');

// AS-09b: icon-only button (including arrow-function onClick with =>)
const badIconBtn = lintUiContent('export const B = ({ onClose }: Props) => <button type="button" onClick={() => onClose()}><svg viewBox="0 0 24 24"><path d="M6 6l12 12"/></svg></button>;', 'IconBtnBad.tsx');
ok(badIconBtn.violations.some((v) => v.ruleId === 'AS-09b' && v.severity === 'error'), 'AS-09b catches icon-only <button> without aria-label even with arrow onClick');
const goodIconBtn = lintUiContent('export const B = ({ onClose }: Props) => <div><button type="button" aria-label="Close" onClick={() => onClose()}><svg viewBox="0 0 24 24"><path d="M6 6l12 12"/></svg></button><button type="button" onClick={onClose}><CloseIcon /> Close</button></div>;', 'IconBtnGood.tsx');
ok(goodIconBtn.passed && goodIconBtn.violations.length === 0, 'AS-09b allows aria-label and icon + visible text');

// AS-09c: placeholder-only input
const badInput = lintUiContent('export const C = () => <input type="text" placeholder="Search orders..." />;', 'InputBad.tsx');
ok(badInput.violations.some((v) => v.ruleId === 'AS-09c' && v.severity === 'warning'), 'AS-09c catches placeholder-only <input> without label or id');
const goodInput = lintUiContent('export const C = () => <div><input id="search" placeholder="Search orders..." /><input aria-label="Search" placeholder="Search..." /><label>Email <input placeholder="a@b.co" /></label></div>;', 'InputGood.tsx');
ok(goodInput.passed && goodInput.violations.length === 0, 'AS-09c allows id, aria-label, and enclosing <label>');

// AS-12: async fetch missing loading/error states
const badFetch = lintUiContent('export function Orders() { const [rows, setRows] = useState([]); useEffect(() => { fetch("/api/orders").then(r => r.json()).then(setRows); }, []); return <ul>{rows.map(r => <li key={r.id}>{r.id}</li>)}</ul>; }', 'OrdersBad.tsx');
ok(badFetch.violations.some((v) => v.ruleId === 'AS-12' && v.severity === 'warning'), 'AS-12 catches fetch() component missing loading & error states');
const goodFetch = lintUiContent('export function Orders() { const { data, isLoading, error } = useQuery({ queryKey: ["orders"], queryFn: () => fetch("/api/orders") }); if (isLoading) return <div aria-busy="true" />; if (error) return <div role="alert">Failed</div>; return <div>{data?.length}</div>; }', 'OrdersGood.tsx');
ok(goodFetch.passed && goodFetch.violations.length === 0, 'AS-12 passes when loading and error states are handled');
const mutationOnly = lintUiContent('export function SaveBtn() { const onSave = () => axios.post("/api/orders", {}); return <button type="button" onClick={onSave}>Save</button>; }', 'MutationOnly.tsx');
ok(mutationOnly.passed && mutationOnly.violations.length === 0, 'AS-12 does not trigger on mutation-only axios.post');

// AS-07r: fixed width >= 768px without overflow-x-auto / max-w-*
const badWidth = lintUiContent('export const W = () => <div className="w-[1024px]">Wide</div>;', 'WidthBad.tsx');
ok(badWidth.violations.some((v) => v.ruleId === 'AS-07r' && v.severity === 'warning'), 'AS-07r catches unguarded fixed width >= 768px');
const goodWidth = lintUiContent('export const W = () => <div className="overflow-x-auto"><div className="w-[1024px] max-w-[1024px]">Wide</div></div>;', 'WidthGood.tsx');
ok(goodWidth.passed && goodWidth.violations.length === 0, 'AS-07r allows fixed width inside overflow-x-auto or max-w-*');

// Inline suppression via parent ID AS-09 covers AS-09a
const suppressedImg = lintUiContent('export const S = () => <img src="/decor.png" />; // anti-slop-ignore AS-09: decorative preview', 'ImgSuppressed.tsx');
ok(suppressedImg.passed && suppressedImg.violations.length === 0 && suppressedImg.suppressions[0]?.suppressed.includes('AS-09a'), 'anti-slop-ignore AS-09 suppresses AS-09a cleanly');

console.log('11. z-craft: lintDiff explicit repoPath, upward git root discovery & baseRef');
const diffTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zcraft-diff-'));
try {
  const repoDir = path.join(diffTmp, 'repo');
  const nestedDir = path.join(repoDir, 'src', 'ui');
  fs.mkdirSync(nestedDir, { recursive: true });
  const git = (...args) => spawnSync('git', args, { cwd: repoDir, encoding: 'utf8', windowsHide: true });
  git('init', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@local');
  const uiFile = path.join(nestedDir, 'view.css');
  fs.writeFileSync(uiFile, '.old { background: linear-gradient(red, blue); }\n', 'utf8');
  git('add', '.');
  git('commit', '-m', 'chore: initial');
  const baseCommit = git('rev-parse', 'HEAD').stdout.trim();
  ok(resolveGitRoot(uiFile) === path.resolve(repoDir), 'resolveGitRoot walks upward from file path to repo root');

  // Unstaged clean line should pass even though line 1 has pre-existing gradient
  fs.appendFileSync(uiFile, '.clean { border: 1px solid var(--border-default); }\n', 'utf8');
  const cleanDiffReport = lintDiff(os.tmpdir(), { repoPath: nestedDir });
  ok(cleanDiffReport.passed && cleanDiffReport.errorCount === 0 && cleanDiffReport.repoRoot === path.resolve(repoDir), 'lintDiff with explicit repoPath works from non-git cwd and ignores untouched lines');

  // Committed sloppy line caught via baseRef
  fs.appendFileSync(uiFile, '.bad { background: linear-gradient(to right, red, blue); }\n', 'utf8');
  git('add', '.');
  git('commit', '-m', 'feat: add bad gradient');
  const baseRefReport = lintDiff(os.tmpdir(), { repoPath: repoDir, baseRef: baseCommit });
  ok(!baseRefReport.passed && baseRefReport.source === 'baseRef' && baseRefReport.errorCount >= 1, 'lintDiff baseRef catches newly committed UI violations');
} finally {
  fs.rmSync(diffTmp, { recursive: true, force: true });
}

console.log('\nall z-craft canonical tests passed!');
