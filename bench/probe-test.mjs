#!/usr/bin/env node
/**
 * Z-Probe Standalone Test Suite (T1–T10)
 * Verifies isolation, Manifest v2 parity, static 7-axis extraction, epistemic guards,
 * trigram deduplication, Catastrophic Severity Floor, compound branches, blind challenge,
 * falsification-first test compilation, calibration persistence, and live MCP JSON-RPC.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createProbeEngine } from '../plugins/z-probe/scripts/lib/probe-engine.mjs';
import { openStore } from '../plugins/z-probe/scripts/lib/store.mjs';
import { SEVERITY_FLOOR } from '../plugins/z-probe/scripts/lib/epistemic.mjs';
import { scanSurface } from '../plugins/z-probe/scripts/lib/surface-scanner.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const pluginDir = path.join(root, 'plugins', 'z-probe');

function ok(cond, msg) {
  assert.ok(cond, msg);
  console.log(`  ok   ${msg}`);
}

async function runMcpSession(tmpDir, csRelPath) {
  const serverPath = path.join(pluginDir, 'scripts', 'mcp-server.mjs');
  const child = spawn(process.execPath, [serverPath], {
    cwd: tmpDir,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      Z_PLUGIN_WORKSPACE: tmpDir,
      ZPROBE_DB_PATH: path.join(tmpDir, '.z-probe', 'mcp-probe.sqlite')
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
    const initRes = await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'probe-test', version: '1.0.0' }
    });
    assert.equal(initRes.result?.serverInfo?.name, 'z-probe');
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

    const listRes = await rpc('tools/list', {});
    const liveTools = (listRes.result?.tools || []).map((t) => t.name);

    const surfaceRes = await rpc('tools/call', {
      name: 'zprobe_surface',
      arguments: { files: [csRelPath], cwd: tmpDir, prompt: 'Stock transfer concurrency' }
    });
    const surfaceData = JSON.parse(surfaceRes.result.content[0].text);

    const branchRes = await rpc('tools/call', {
      name: 'zprobe_branch',
      arguments: {
        session_id: surfaceData.session_id,
        hypotheses: [
          {
            id: 'h_lock',
            title: 'Missing UPDLOCK on stock row causes double deduction',
            mechanism: 'Two async transfers read same stock quantity before ExecuteNonQuery updates balance.',
            axis_category: 'CONCURRENCY_LOCK',
            epistemic_class: 'HYPOTHESIS',
            source_ref: `${csRelPath}:8`,
            assumptions: ['Concurrent calls arrive for same idKho'],
            falsification_criterion: 'Run 2 parallel transfers with barrier and assert negative stock',
            severity: 0.90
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
            node_id: 'h_lock',
            verdict: 'SUPPORTED',
            hidden_assumption: 'Isolation level is READ COMMITTED',
            counterexample: 'None unless UPDLOCK is held inside active transaction'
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
        node_id: 'h_lock',
        outcome: 'CAUGHT_BUG',
        notes: 'Parallel xUnit test reproduced negative stock'
      }
    });
    const recData = JSON.parse(recRes.result.content[0].text);

    return { liveTools, surfaceData, branchData, prepData, verdictData, planData, recData };
  } finally {
    child.stdin.end();
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        child.kill();
        resolve();
      }, 2000);
      child.once('close', () => {
        clearTimeout(t);
        resolve();
      });
    });
  }
}

console.log('z-probe: isolated adversarial risk & test-matrix test suite');

// T1: Manifest v2, compiled manifests, mcp_config, and rules/AGENTS.md SSOT checks
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'z-plugin.manifest.json'), 'utf8'));
const agyManifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'plugin.json'), 'utf8'));
const zcodeManifest = JSON.parse(fs.readFileSync(path.join(pluginDir, '.zcode-plugin', 'plugin.json'), 'utf8'));
const mcpCfg = JSON.parse(fs.readFileSync(path.join(pluginDir, 'mcp_config.json'), 'utf8'));
const agentsMd = fs.readFileSync(path.join(pluginDir, 'rules', 'AGENTS.md'), 'utf8');

ok(manifest.id === 'z-probe' && manifest.version === rootPkg.version, `T1a manifest version matches ${rootPkg.version}`);
ok(agyManifest.version === rootPkg.version && zcodeManifest.version === rootPkg.version, 'T1b compiled Antigravity and ZCode manifests match release version');
ok(mcpCfg.mcpServers?.['z-probe']?.command === 'node', 'T1c mcp_config.json uses node command');
ok(!fs.existsSync(path.join(pluginDir, 'hooks.json')), 'T1d zero global hooks.json isolation verified');
ok(
  agentsMd.includes('<!-- z-probe:begin -->') &&
  agentsMd.includes('<!-- z-probe:end -->') &&
  Buffer.byteLength(agentsMd, 'utf8') <= 550 &&
  !/\b(R_CACHE|R_REUSE|R_GIT)\b/.test(agentsMd),
  `T1e rules/AGENTS.md within <=550 B budget (${Buffer.byteLength(agentsMd, 'utf8')} B) without SSOT duplication`
);

// Setup isolated temp workspace
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zprobe-test-'));
const oldDbEnv = process.env.ZPROBE_DB_PATH;
process.env.ZPROBE_DB_PATH = path.join(tmpDir, '.z-probe', 'probe.sqlite');

try {
  // Synthetic C# project fixture
  fs.writeFileSync(
    path.join(tmpDir, 'App.csproj'),
    '<Project><ItemGroup><PackageReference Include="xunit" Version="2.9.0" /></ItemGroup></Project>\n',
    'utf8'
  );
  fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
  const csRelPath = 'src/StockTransferService.cs';
  fs.writeFileSync(
    path.join(tmpDir, csRelPath),
    [
      'public class StockTransferService {',
      '  public async Task<decimal> TransferAsync(string idKho, double amount) {',
      '    var sql = $"SELECT Qty FROM tbINV WHERE idKho = \'{idKho}\'";',
      '    var conn = new SqlCommand(sql);',
      '    var first = items[0];',
      '    try {',
      '      var t = ExecuteNonQueryAsync().Result;',
      '      await SaveChangesAsync();',
      '    } catch (Exception) {}',
      '    return (decimal)amount / first;',
      '  }',
      '}'
    ].join('\n'),
    'utf8'
  );

  const engine = createProbeEngine({ cwd: tmpDir });
  try {
    // T2: Static 7-axis surface scan & coverage gap
    const surf = await engine.surface({ cwd: tmpDir, files: [csRelPath], prompt: 'Fix stock transfer' });
    ok(surf.framework === 'xunit', `T2a auto-detected xunit framework (got ${surf.framework})`);
    ok(surf.anchors.length >= 4 && surf.anchors.every((a) => a.epistemic_class === 'FACT'), 'T2b extracted line-anchored FACTs');
    ok(surf.coverage_gaps.includes(csRelPath), 'T2c flagged UNCOVERED source file in coverage_gaps');
    ok(surf.compound_pairs.length >= 1 && surf.compound_pairs[0].relation === 'CONJUNCTION_OF', 'T2d synthesized CONJUNCTION_OF compound pairs');

    // T3: Anti-hallucination guard (LLM FACT downgraded to HYPOTHESIS)
    // T4: Trigram dedup merging
    // T5: Catastrophic Severity Floor
    // T6: Compound CONJUNCTION_OF branch
    const br = engine.branch({
      session_id: surf.session_id,
      hypotheses: [
        {
          id: 'n_llm_fact',
          title: 'Sync-over-async Result deadlock on UI thread',
          mechanism: 'Calling ExecuteNonQueryAsync().Result blocks SynchronizationContext and deadlocks.',
          axis_category: 'CONCURRENCY_LOCK',
          epistemic_class: 'FACT',
          producer_type: 'LLM_OPERATOR',
          source_ref: `${csRelPath}:7`,
          assumptions: ['Called from UI or ASP.NET context'],
          falsification_criterion: 'Invoke under SingleThreadSynchronizationContext with 1s timeout',
          severity: 0.90
        },
        {
          id: 'n_dup',
          title: 'Sync-over-async Result deadlock on UI thread copy',
          mechanism: 'Calling ExecuteNonQueryAsync().Result blocks SynchronizationContext and deadlocks.',
          axis_category: 'CONCURRENCY_LOCK',
          epistemic_class: 'HYPOTHESIS',
          source_ref: `${csRelPath}:7`,
          severity: 0.85
        },
        {
          id: 'n_cosmetic',
          title: 'Minor naming casing inconsistency in local variable',
          mechanism: 'Variable naming does not follow camelCase rule.',
          axis_category: 'STATE_LIFECYCLE_RESOURCE',
          epistemic_class: 'HYPOTHESIS',
          source_ref: `${csRelPath}:5`,
          assumptions: [],
          falsification_criterion: 'Run linter',
          severity: 0.20
        },
        {
          id: 'n_swallow',
          title: 'Empty catch swallows SaveChanges failure leaving partial state',
          mechanism: 'Empty catch block hides SQL failure and returns stale decimal.',
          axis_category: 'DB_TRANSACTION_CONSISTENCY',
          epistemic_class: 'HYPOTHESIS',
          source_ref: `${csRelPath}:9`,
          assumptions: ['Outer transaction absent'],
          falsification_criterion: 'Throw DbUpdateException from SaveChangesAsync and assert exception propagates',
          severity: 0.88
        }
      ]
    });

    ok(
      br.warnings.some((w) => w.warning === 'ILLEGAL_FACT_PROMOTION_DOWNGRADED'),
      'T3a illegal LLM FACT promotion auto-downgraded with warning'
    );
    const llmNode = br.accepted.find((n) => n.node_id === 'n_llm_fact');
    ok(llmNode && llmNode.epistemic_class === 'HYPOTHESIS', 'T3b downgraded epistemic_class is HYPOTHESIS');
    ok(br.merged_count === 1 && br.merged[0].merged_into === 'n_llm_fact', 'T4 trigram/signature dedup merged duplicate node into canonical');
    ok(llmNode.tail_risk_protected === true && llmNode.priority_score > br.accepted.find((n) => n.node_id === 'n_cosmetic').priority_score,
      'T5 Catastrophic Severity Floor (>=0.75) protects & outranks low-severity branch'
    );

    const comp = engine.branch({
      session_id: surf.session_id,
      hypotheses: [
        {
          id: 'n_compound',
          parent_ids: ['n_llm_fact', 'n_swallow'],
          title: 'Deadlock retry triggers silent swallowed partial write',
          mechanism: 'ThreadPool block times out while empty catch discards rollback notification.',
          axis_category: 'DB_TRANSACTION_CONSISTENCY',
          epistemic_class: 'HYPOTHESIS',
          source_ref: `${csRelPath}:7`,
          falsification_criterion: 'Simulate timeout + DB write fault concurrently',
          severity: 0.95
        }
      ]
    });
    ok(comp.accepted_count === 1, 'T6a compound branch accepted');

    // T7: Blind review envelope & adversarial falsification
    const prep = engine.challenge({ session_id: surf.session_id, action: 'prepare' });
    ok(prep.envelope_count === 4, `T7a prepared 4 blind envelopes (got ${prep.envelope_count})`);
    const env0 = prep.blind_envelopes[0];
    ok(
      !('producer_type' in env0) && !('priority_score' in env0) && !('severity' in env0) && Array.isArray(env0.review_mandate),
      'T7b blind envelope strips producer_type, priority_score, and severity'
    );

    const verd = engine.challenge({
      session_id: surf.session_id,
      action: 'verdict',
      verdicts: [
        {
          node_id: 'n_cosmetic',
          verdict: 'FALSIFIED',
          hidden_assumption: 'Not a runtime failure',
          counterexample: 'Purely stylistic; zero runtime impact',
          contradicts_node_id: 'n_swallow'
        },
        {
          node_id: 'n_llm_fact',
          verdict: 'SUPPORTED',
          hidden_assumption: 'Caller uses SynchronizationContext'
        },
        {
          node_id: 'n_swallow',
          verdict: 'SUPPORTED',
          hidden_assumption: 'No ambient TransactionScope'
        },
        {
          node_id: 'n_compound',
          verdict: 'SUPPORTED',
          hidden_assumption: 'Retry policy active'
        }
      ]
    });
    ok(verd.updated.find((u) => u.node_id === 'n_cosmetic')?.lifecycle === 'FALSIFIED', 'T7c falsified node lifecycle updated');

    // T8: Falsification-first test compilation
    const plan = engine.testplan({ session_id: surf.session_id, format: 'markdown' });
    ok(plan.planned_count === 3 && plan.filtered_out_count === 2, 'T8a testplan excludes FALSIFIED and DEDUP_MERGED nodes');
    ok(plan.test_cases[0].node_id === 'n_compound', 'T8b catastrophic compound risk ranked first');
    ok(
      plan.test_cases.every((tc) => tc.failure_trigger && tc.expected_red_signal && tc.skeleton.includes('[Fact]')),
      'T8c xunit skeletons include FailureTrigger and ExpectedRedSignal'
    );
    ok(plan.markdown.includes('[CATASTROPHIC_FLOOR]'), 'T8d markdown format renders catastrophic badge');

    // T9: Calibration feedback persistence across DB reopen
    engine.record({ session_id: surf.session_id, node_id: 'n_llm_fact', outcome: 'CAUGHT_BUG', notes: 'Deadlock confirmed' });
    engine.record({ session_id: surf.session_id, node_id: 'n_swallow', outcome: 'FALSE_POSITIVE', notes: 'Guarded by caller' });
  } finally {
    engine.close();
  }

  const reopened = openStore(tmpDir);
  try {
    const stats = reopened.getCalibrationStats();
    const edges = reopened.listEdges(reopened.listSessions(1)[0].id);
    ok(stats.CONCURRENCY_LOCK?.caught_bug === 1 && stats.CONCURRENCY_LOCK.precision_weight > 1.0, 'T9a calibration CAUGHT_BUG persists & boosts axis weight');
    ok(stats.DB_TRANSACTION_CONSISTENCY?.false_positive === 1 && stats.DB_TRANSACTION_CONSISTENCY.precision_weight < 1.0, 'T9b FALSE_POSITIVE reduces axis weight');
    ok(edges.some((e) => e.relation === 'CONJUNCTION_OF') && edges.some((e) => e.relation === 'CONTRADICTS') && edges.some((e) => e.relation === 'MERGES_WITH'),
      'T9c PDAG edges persist (CONJUNCTION_OF, CONTRADICTS, MERGES_WITH)'
    );
  } finally {
    reopened.close();
  }

  // T10: Live MCP JSON-RPC end-to-end
  const mcpOut = await runMcpSession(tmpDir, csRelPath);
  const declaredTools = manifest.mcp.server.tools;
  ok(
    mcpOut.liveTools.length === declaredTools.length && declaredTools.every((t) => mcpOut.liveTools.includes(t)),
    `T10a live MCP tools/list matches manifest (${mcpOut.liveTools.length} tools)`
  );
  ok(mcpOut.planData.planned_count === 1 && mcpOut.recData.recorded.outcome === 'CAUGHT_BUG', 'T10b full 5-tool MCP workflow completed cleanly');
  ok(SEVERITY_FLOOR === 0.75, 'T10c Catastrophic Severity Floor constant verified');

  // T11: Zero false-positive noise on comments, imports, and non-sink Error templates
  const noiseRelPath = 'src/noise-only.mjs';
  fs.writeFileSync(
    path.join(tmpDir, noiseRelPath),
    [
      '// Asynchronous backoff & retry comment mentioning SQLITE_BUSY',
      "import { helper } from './sub/helper.mjs';",
      'export function formatMsg(n) {',
      '  return new Error(`Failed after ${n} attempts`);',
      '}'
    ].join('\n'),
    'utf8'
  );
  const noiseScan = await scanSurface({ cwd: tmpDir, files: [noiseRelPath] });
  ok(noiseScan.active_axes.length === 0 && noiseScan.anchors.length === 0, 'T11 comments, imports, and plain Error templates produce zero false-positive anchors');

  // T12: Structural detectors (MISSING_FINALLY_GUARD and TOCTOU_CHECK_THEN_ACT)
  const structRelPath = 'src/structural-risks.mjs';
  fs.writeFileSync(
    path.join(tmpDir, structRelPath),
    [
      'export class Worker {',
      '  async run() {',
      '    this.processing = true;',
      '    await stepOne();',
      '    this.processing = false;',
      '  }',
      '}',
      'export function claimSlot(db, key) {',
      '  const current = getMeta(db, key);',
      '  if (current && current.active) return false;',
      '  setMeta(db, key, { active: true });',
      '  return true;',
      '}'
    ].join('\n'),
    'utf8'
  );
  const structScan = await scanSurface({ cwd: tmpDir, files: [structRelPath] });
  ok(
    structScan.structural_findings.some((f) => f.pattern_id === 'MISSING_FINALLY_GUARD'),
    'T12a detects MISSING_FINALLY_GUARD structural risk'
  );
  ok(
    structScan.structural_findings.some((f) => f.pattern_id === 'TOCTOU_CHECK_THEN_ACT'),
    'T12b detects TOCTOU_CHECK_THEN_ACT structural risk'
  );

  // T13: Behavioral coverage gap & dead mock detection
  const workerRelPath = 'src/worker.mjs';
  fs.writeFileSync(
    path.join(tmpDir, workerRelPath),
    'export function run() { return 1; }\nexport function clear() { return 0; }\n',
    'utf8'
  );
  fs.mkdirSync(path.join(tmpDir, 'tests'), { recursive: true });
  fs.writeFileSync(
    path.join(tmpDir, 'tests', 'worker-test.mjs'),
    [
      "import { run } from '../src/worker.mjs';",
      'class MockFailWorker {}',
      '// Fail with SQLITE_BUSY only in comment',
      'if (run() !== 1) throw new Error("unexpected");'
    ].join('\n'),
    'utf8'
  );
  const covScan = await scanSurface({ cwd: tmpDir, files: [workerRelPath] });
  const workerCov = covScan.coverage[workerRelPath];
  ok(workerCov.status === 'HAPPY_PATH_ONLY', 'T13a flags test suite lacking real fault paths/coverage as HAPPY_PATH_ONLY');
  ok(workerCov.untested_methods.includes('clear'), 'T13b detects untested public method clear()');
  ok(workerCov.suspicious_dead_mocks.includes('MockFailWorker'), 'T13c detects unused MockFailWorker declaration');
  ok(covScan.coverage_gaps.includes(workerRelPath), 'T13d includes HAPPY_PATH_ONLY file in coverage_gaps');

  // T14: Real dogfood regression on post-fix harvest-queue.mjs + leader.mjs
  const dogfoodScan = await scanSurface({
    cwd: root,
    files: [
      'plugins/z-brain/scripts/lib/harvest-queue.mjs',
      'plugins/z-brain/scripts/lib/leader.mjs'
    ],
    prompt: 'concurrency lock retry'
  });
  const dogfoodBytes = Buffer.byteLength(JSON.stringify(dogfoodScan, null, 2), 'utf8');
  ok(
    !dogfoodScan.active_axes.some((a) => a.axis === 'AUTH_SECURITY_INJECTION'),
    'T14a zero false AUTH_SECURITY_INJECTION on Error template strings'
  );
  ok(
    !dogfoodScan.structural_findings.some((f) => f.pattern_id === 'MISSING_FINALLY_GUARD' && f.source_ref.includes('harvest-queue.mjs')),
    'T14b harvest-queue.mjs is clean of MISSING_FINALLY_GUARD after fix'
  );
  ok(
    !dogfoodScan.structural_findings.some((f) => f.pattern_id === 'TOCTOU_CHECK_THEN_ACT' && f.source_ref.includes('leader.mjs')),
    'T14c leader.mjs is clean of TOCTOU_CHECK_THEN_ACT after BEGIN IMMEDIATE fix'
  );
  const hqCov = dogfoodScan.coverage['plugins/z-brain/scripts/lib/harvest-queue.mjs'];
  const ldCov = dogfoodScan.coverage['plugins/z-brain/scripts/lib/leader.mjs'];
  ok(
    hqCov?.status === 'COVERED_WITH_FAULTS' &&
    hqCov?.tests_fault_paths === true &&
    hqCov?.suspicious_dead_mocks?.length === 0 &&
    ldCov?.status === 'COVERED_WITH_FAULTS' &&
    ldCov?.tests_fault_paths === true,
    'T14d harvest-queue.mjs and leader.mjs reach COVERED_WITH_FAULTS with 0 dead mocks'
  );
  ok(dogfoodBytes < 6500, `T14e compact surface payload < 6500 B (got ${dogfoodBytes} B)`);

  // T15: v0.3 false-positive precision tuning
  const v3RelPath = 'src/v3-precision.mjs';
  fs.writeFileSync(
    path.join(tmpDir, v3RelPath),
    [
      'export const DESC = "Wrap grid mutations in BeginUpdate()/EndUpdate()";',
      'export function validateAndSave(sessionId) {',
      '  const s = getSession(sessionId);',
      '  if (!s) throw new Error("missing");',
      '  insertNode(s);',
      '}',
      'export function atomicUpdate(db, k, v) {',
      '  return transact(db, () => {',
      '    const cur = getMeta(db, k);',
      '    if (!cur) setMeta(db, k, v);',
      '  });',
      '}'
    ].join('\n'),
    'utf8'
  );
  const v3Scan = await scanSurface({ cwd: tmpDir, files: [v3RelPath] });
  ok(v3Scan.structural_findings.length === 0, 'T15a ignores string-literal BeginUpdate, validation throws, and transact()-wrapped blocks');

  const fixedBrainScan = await scanSurface({
    cwd: root,
    files: [
      'plugins/z-brain/scripts/lib/compaction.mjs',
      'plugins/z-brain/scripts/lib/harvest.mjs'
    ]
  });
  ok(
    fixedBrainScan.structural_findings.length === 0,
    `T15b fixed compaction.mjs & harvest.mjs report 0 structural findings (got ${fixedBrainScan.structural_findings.length})`
  );

  console.log('\nall z-probe tests passed!');
} finally {
  if (oldDbEnv === undefined) delete process.env.ZPROBE_DB_PATH;
  else process.env.ZPROBE_DB_PATH = oldDbEnv;
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
