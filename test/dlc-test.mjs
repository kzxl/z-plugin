#!/usr/bin/env node
/**
 * Extension DLC-ERP Automated Test Suite
 * Validates manifest v2 schema compliance, domain rule packaging,
 * ERP synonyms, and dynamic quality gate hook integration.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import cp from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  ZRuntime,
  parseWorkspaceExtensions,
  discoverDlcExtensions,
  loadDlcRules,
  loadDlcSynonyms,
  loadDlcConcepts,
} from '../packages/z-runtime/src/index.mjs';
import { registerLineReviewer, reviewCode, clearCustomLineReviewers } from '../plugins/z-gate/scripts/lib/code-reviewer.mjs';
import { evaluateGitGuard } from '../plugins/z-gate/scripts/git-guard.mjs';
import { scaffoldDlc, validateDlc, listDlcs } from '../tools/dlc-cli.mjs';
import dlcErp, { rules, synonyms, concepts, gateChecks, activateDlc } from '../extensions/dlc-erp/index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

function ok(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    process.exit(1);
  }
  console.log('  ok  ', msg);
}

console.log('dlc-erp: manifest v2 & packaging compliance');

const manifestPath = path.join(root, 'extensions', 'dlc-erp', 'z-plugin.manifest.json');
ok(fs.existsSync(manifestPath), 'extensions/dlc-erp/z-plugin.manifest.json exists');

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const expectedVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
ok(manifest.id === 'dlc-erp', 'manifest id matches dlc-erp');
ok(manifest.version === expectedVersion, `manifest version matches release version (${expectedVersion})`);
ok(manifest.kind === 'extension-dlc', 'manifest kind is extension-dlc');
ok(manifest.extends && manifest.extends.plugin === 'z-mind', 'extends z-mind plugin');
ok(manifest.extends.slot === 'domain-rules', 'extends domain-rules slot');
ok(manifest.contributions && Array.isArray(manifest.contributions.rules), 'declares contributed rules');
ok(manifest.contributions.synonyms, 'declares contributed synonyms');
ok(manifest.contributions.concepts, 'declares contributed concepts');
ok(manifest.contributions.gateChecks.length === 2, 'declares 2 contributed gate checks');
ok(Array.isArray(concepts) && concepts.length === 7, `contains 7 canonical ERP concepts (got: ${concepts.length})`);

console.log('dlc-erp: domain rules and bilingual synonyms dictionary');

ok(Object.keys(rules).length === 6, `contains 6 canonical ERP rules (got: ${Object.keys(rules).length})`);
ok(Boolean(rules.R_DOMAIN_FIN), 'contains R_DOMAIN_FIN finance rule');
ok(Boolean(rules.R_DOMAIN_WMS), 'contains R_DOMAIN_WMS warehouse rule');
ok(Boolean(rules.R_DOMAIN_INV), 'contains R_DOMAIN_INV inventory rule');
ok(Boolean(rules.R_DOMAIN_PROD), 'contains R_DOMAIN_PROD production rule');
ok(Boolean(rules.R_DOMAIN_SALES), 'contains R_DOMAIN_SALES sales rule');
ok(Boolean(rules.R_DOMAIN_AUTH), 'contains R_DOMAIN_AUTH tenancy rule');

ok(Array.isArray(synonyms['tồn kho']) && synonyms['tồn kho'].includes('inventory'), 'synonyms maps tồn kho to inventory');
ok(Array.isArray(synonyms['công nợ']) && synonyms['công nợ'].includes('ar_ap'), 'synonyms maps công nợ to ar_ap');
ok(Array.isArray(synonyms['phiếu xuất']), 'synonyms contains phiếu xuất');

console.log('dlc-erp: domain gate checkers (ERP-DECIMAL & ERP-LOCK)');

const decimalFinding = gateChecks.checkDecimalPrecision('public double UnitPrice { get; set; }', 'OrderLine.cs', 12);
ok(decimalFinding !== null, 'caught double UnitPrice violation');
ok(decimalFinding.rule.includes('ERP Financial Precision'), 'finding references financial precision invariant');

const cleanDecimal = gateChecks.checkDecimalPrecision('public decimal UnitPrice { get; set; }', 'OrderLine.cs', 12);
ok(cleanDecimal === null, 'passes valid decimal currency field');

const lockFinding = gateChecks.checkInventoryLock('UPDATE Inventory SET Quantity = Quantity - 1 WHERE Id = 1', 'StockRepo.cs', 45);
ok(lockFinding !== null, 'caught UPDATE Inventory without UPDLOCK');
ok(lockFinding.rule.includes('Inventory Lock Protection'), 'finding references row-level lock invariant');

const cleanLock = gateChecks.checkInventoryLock('UPDATE Inventory WITH (UPDLOCK, ROWLOCK) SET Quantity = Quantity - 1', 'StockRepo.cs', 45);
ok(cleanLock === null, 'passes inventory update with UPDLOCK');

console.log('dlc-erp: dynamic runtime activation & z-gate hook integration');

const runtime = new ZRuntime();
let dlcActivatedEvent = false;

runtime.eventBus.on('dlc:activated', (evt) => {
  if (evt.id === 'dlc-erp') dlcActivatedEvent = true;
});

const activated = activateDlc(runtime);
ok(activated === true, 'activateDlc returned true');
ok(dlcActivatedEvent === true, 'emitted dlc:activated event on EventBus');

// Register DLC gate check into z-gate review engine
registerLineReviewer((code, file, line) => gateChecks.checkDecimalPrecision(code, file, line));

const testDiff = `
diff --git a/src/InvoiceItem.cs b/src/InvoiceItem.cs
index 1111111..2222222 100644
--- a/src/InvoiceItem.cs
+++ b/src/InvoiceItem.cs
@@ -10,3 +10,4 @@
+    public double SubTotal { get; set; }
`;

const reviewResult = await reviewCode({ diff: testDiff, commitMessage: 'feat: add subtotal' });
ok(reviewResult.findings.length > 0, 'reviewCode caught ERP decimal violation via DLC hook');
ok(reviewResult.findings.some(f => f.category === 'DOMAIN_ERP'), 'review findings include DOMAIN_ERP category');
ok(reviewResult.score < 100, `score was deducted due to ERP violation (got: ${reviewResult.score})`);

console.log('dlc-cli: scaffolding, validation, and listing tooling');

// 1. List installed DLCs
const installedDlcs = listDlcs();
ok(installedDlcs.length >= 1, `found at least 1 installed DLC (got: ${installedDlcs.length})`);
ok(installedDlcs.some(d => d.id === 'dlc-erp'), 'listDlcs includes dlc-erp');

// 2. Validate existing dlc-erp package
const erpValidation = validateDlc(path.join(root, 'extensions', 'dlc-erp'));
ok(erpValidation.valid === true, 'validateDlc passes on dlc-erp');
ok(erpValidation.dlcId === 'dlc-erp', 'validated DLC ID matches dlc-erp');

// 3. Test scaffolding new DLC in temporary folder
const tempDlcDir = path.join(os.tmpdir(), `test-dlc-sec-${Date.now()}`);
const scaffoldRes = scaffoldDlc('security', {
  targetDir: tempDlcDir,
  slot: 'security-linters',
  desc: 'Security auditing linters and secrets scanner.'
});

ok(scaffoldRes.success === true, 'scaffoldDlc created DLC successfully');
ok(scaffoldRes.dlcId === 'dlc-security', 'scaffoldDlc assigned dlc-security ID');
ok(fs.existsSync(path.join(tempDlcDir, 'z-plugin.manifest.json')), 'scaffolded manifest exists on disk');
ok(fs.existsSync(path.join(tempDlcDir, 'rules', 'security-rules.json')), 'scaffolded rules file exists');
ok(fs.existsSync(path.join(tempDlcDir, 'index.mjs')), 'scaffolded entrypoint index.mjs exists');

// Validate scaffolded DLC against schema
const scaffoldValidation = validateDlc(tempDlcDir);
ok(scaffoldValidation.valid === true, 'validateDlc passes on freshly scaffolded DLC');
ok(scaffoldValidation.dlcId === 'dlc-security', 'scaffolded DLC validated as dlc-security');

// Cleanup temporary folder
fs.rmSync(tempDlcDir, { recursive: true, force: true });

console.log('dlc-loader: workspace scoping & git-guard pre-commit DLC integration');

const scopeWsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dlc-scope-ws-'));
try {
  // Missing .project-rule.md -> null (allow all installed)
  ok(parseWorkspaceExtensions(scopeWsRoot) === null, 'missing .project-rule.md returns null');

  // extensions: [dlc-erp]
  const wsAllowed = path.join(scopeWsRoot, 'ws-erp');
  fs.mkdirSync(wsAllowed, { recursive: true });
  fs.writeFileSync(path.join(wsAllowed, '.project-rule.md'), '---\nextensions: [dlc-erp]\n---\n', 'utf8');
  const setAllowed = parseWorkspaceExtensions(wsAllowed);
  ok(setAllowed instanceof Set && setAllowed.has('dlc-erp') && setAllowed.size === 1, 'parses extensions: [dlc-erp]');
  ok(discoverDlcExtensions({ cwd: wsAllowed }).some((e) => e.id === 'dlc-erp'), 'discovers dlc-erp when allowed');
  ok(Object.keys(loadDlcRules({ cwd: wsAllowed })).length === 6, 'loads 6 ERP rules when allowed');
  ok(Boolean(loadDlcSynonyms({ cwd: wsAllowed })['tồn kho']), 'loads ERP synonyms when allowed');
  ok(loadDlcConcepts({ cwd: wsAllowed }).length === 7, 'loads 7 ERP concepts when allowed');

  // extensions: [] and extensions: none -> empty Set
  const wsDisabled = path.join(scopeWsRoot, 'ws-empty');
  fs.mkdirSync(wsDisabled, { recursive: true });
  fs.writeFileSync(path.join(wsDisabled, '.project-rule.md'), 'extensions: []\n', 'utf8');
  const setDisabled = parseWorkspaceExtensions(wsDisabled);
  ok(setDisabled instanceof Set && setDisabled.size === 0, 'parses extensions: [] as empty Set');
  ok(discoverDlcExtensions({ cwd: wsDisabled }).length === 0, 'discovers 0 DLCs when extensions: []');
  ok(Object.keys(loadDlcRules({ cwd: wsDisabled })).length === 0, 'loads 0 DLC rules when extensions: []');
  ok(Object.keys(loadDlcSynonyms({ cwd: wsDisabled })).length === 0, 'loads 0 DLC synonyms when extensions: []');
  ok(loadDlcConcepts({ cwd: wsDisabled }).length === 0, 'loads 0 DLC concepts when extensions: []');

  const wsNone = path.join(scopeWsRoot, 'ws-none');
  fs.mkdirSync(wsNone, { recursive: true });
  fs.writeFileSync(path.join(wsNone, '.project-rule.md'), 'extensions: none\n', 'utf8');
  const setNone = parseWorkspaceExtensions(wsNone);
  ok(setNone instanceof Set && setNone.size === 0, 'parses extensions: none as empty Set');

  const wsAll = path.join(scopeWsRoot, 'ws-all');
  fs.mkdirSync(wsAll, { recursive: true });
  fs.writeFileSync(path.join(wsAll, '.project-rule.md'), 'extensions: all\n', 'utf8');
  ok(parseWorkspaceExtensions(wsAll) === null, 'parses extensions: all as null');

  // git-guard evaluateGitGuard on staged ERP-DECIMAL diff
  const gitRepo = path.join(scopeWsRoot, 'git-erp');
  fs.mkdirSync(gitRepo, { recursive: true });
  const git = (...args) => cp.execFileSync('git', args, { cwd: gitRepo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  git('init');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test User');
  fs.writeFileSync(path.join(gitRepo, 'OrderLine.cs'), 'public class OrderLine {}\n', 'utf8');
  git('add', 'OrderLine.cs');
  git('commit', '-m', 'chore: init');

  fs.writeFileSync(
    path.join(gitRepo, 'OrderLine.cs'),
    'public class OrderLine {\n    public double UnitPrice { get; set; }\n}\n',
    'utf8'
  );
  git('add', 'OrderLine.cs');

  fs.writeFileSync(path.join(gitRepo, '.project-rule.md'), 'extensions: [dlc-erp]\n', 'utf8');
  const guardWithErp = await evaluateGitGuard(
    { cwd: gitRepo },
    'run_command',
    { CommandLine: 'git commit -m "feat(order): add unit price"' }
  );
  ok(
    guardWithErp?.decision === 'ask' &&
      guardWithErp.reason.includes('ERP Financial Precision'),
    'git-guard catches staged ERP-DECIMAL violation when dlc-erp is enabled'
  );

  fs.writeFileSync(path.join(gitRepo, '.project-rule.md'), 'extensions: []\n', 'utf8');
  const guardWithoutErp = await evaluateGitGuard(
    { cwd: gitRepo },
    'run_command',
    { CommandLine: 'git commit -m "feat(order): add unit price"' }
  );
  clearCustomLineReviewers();
  ok(guardWithoutErp === null, 'git-guard emits 0 ERP warnings when extensions: []');

  console.log('dlc-desktop-devexpress & dlc-security: manifest, checkers & workspace scoping');
  const dxDir = path.join(root, 'extensions', 'dlc-desktop-devexpress');
  const secDir = path.join(root, 'extensions', 'dlc-security');
  const dxValidation = validateDlc(dxDir);
  const secValidation = validateDlc(secDir);
  ok(dxValidation.valid === true && dxValidation.dlcId === 'dlc-desktop-devexpress', 'validateDlc passes on dlc-desktop-devexpress');
  ok(secValidation.valid === true && secValidation.dlcId === 'dlc-security', 'validateDlc passes on dlc-security');

  const allInstalled = listDlcs();
  ok(allInstalled.some((d) => d.id === 'dlc-erp'), 'listDlcs includes dlc-erp');
  ok(allInstalled.some((d) => d.id === 'dlc-desktop-devexpress'), 'listDlcs includes dlc-desktop-devexpress');
  ok(allInstalled.some((d) => d.id === 'dlc-security'), 'listDlcs includes dlc-security');

  const dxMod = await import('../extensions/dlc-desktop-devexpress/index.mjs');
  const secMod = await import('../extensions/dlc-security/index.mjs');

  ok(dxMod.gateChecks.checkNoBindingSource('private BindingSource _bs = new BindingSource();', 'OrderForm.cs', 10)?.category === 'DOMAIN_DESKTOP', 'DX-BINDING-SOURCE catches BindingSource');
  ok(dxMod.gateChecks.checkNoBindingSource('PopulateControls(dto);', 'OrderForm.cs', 11) === null, 'DX-BINDING-SOURCE allows manual mapping');
  ok(dxMod.gateChecks.checkApplicationDoEvents('Application.DoEvents();', 'OrderForm.cs', 20)?.rule.includes('DX-DO-EVENTS'), 'DX-DO-EVENTS catches Application.DoEvents()');
  ok(dxMod.gateChecks.checkApplicationDoEvents('await Task.Yield();', 'OrderForm.cs', 21) === null, 'DX-DO-EVENTS allows async await');
  ok(dxMod.gateChecks.checkCrossThreadUiBypass('Control.CheckForIllegalCrossThreadCalls = false;', 'OrderForm.cs', 30)?.severity === 'P0', 'DX-CROSS-THREAD-BYPASS catches cross-thread bypass as P0');
  ok(dxMod.gateChecks.checkCrossThreadUiBypass('await Dispatcher.InvokeAsync(() => RefreshGrid());', 'OrderForm.cs', 31) === null, 'DX-CROSS-THREAD-BYPASS allows Dispatcher.InvokeAsync');

  ok(secMod.gateChecks.checkUnsafeDeserialization('var bf = new BinaryFormatter();', 'AuthService.cs', 12)?.severity === 'P0', 'SEC-UNSAFE-DESER catches BinaryFormatter');
  ok(secMod.gateChecks.checkUnsafeDeserialization('JsonSerializer.Deserialize<UserDto>(body);', 'AuthService.cs', 13) === null, 'SEC-UNSAFE-DESER allows System.Text.Json');
  ok(secMod.gateChecks.checkTlsBypass('const agent = new https.Agent({ rejectUnauthorized: false });', 'HttpClient.js', 18)?.severity === 'P0', 'SEC-TLS-BYPASS catches rejectUnauthorized: false');
  ok(secMod.gateChecks.checkTlsBypass('const agent = new https.Agent({ rejectUnauthorized: true });', 'HttpClient.js', 19) === null, 'SEC-TLS-BYPASS allows strict TLS');
  ok(secMod.gateChecks.checkWeakCrypto('const h = crypto.createHash("md5").update(v).digest("hex");', 'AuthService.js', 25)?.rule.includes('SEC-WEAK-CRYPTO'), 'SEC-WEAK-CRYPTO catches MD5');
  ok(secMod.gateChecks.checkWeakCrypto('const h = crypto.createHash("sha256").update(v).digest("hex");', 'AuthService.js', 26) === null, 'SEC-WEAK-CRYPTO allows SHA-256');
  ok(secMod.gateChecks.checkDynamicExec('subprocess.run(cmd, shell=True)', 'Loader.py', 40)?.severity === 'P0', 'SEC-EXEC-INJECTION catches shell=True');
  ok(secMod.gateChecks.checkDynamicExec('subprocess.run(["git", "status"], shell=False)', 'Loader.py', 41) === null, 'SEC-EXEC-INJECTION allows shell=False');

  const wsDxSec = path.join(scopeWsRoot, 'ws-dx-sec');
  fs.mkdirSync(wsDxSec, { recursive: true });
  fs.writeFileSync(path.join(wsDxSec, '.project-rule.md'), 'extensions: [dlc-desktop-devexpress, dlc-security]\n', 'utf8');
  const scopedRules = loadDlcRules({ cwd: wsDxSec });
  ok(Object.keys(scopedRules).length === 8, `loads 8 rules for [dlc-desktop-devexpress, dlc-security] (got: ${Object.keys(scopedRules).length})`);
  ok(Boolean(scopedRules.R_DESKTOP_DEVEXPRESS_GRID) && Boolean(scopedRules.R_SEC_OWASP_INPUT), 'includes desktop + security rules');
  ok(!scopedRules.R_DOMAIN_INV, 'excludes dlc-erp when not listed in workspace extensions');
} finally {
  fs.rmSync(scopeWsRoot, { recursive: true, force: true });
}

console.log('\nall dlc extension and dlc-cli tests passed!');
