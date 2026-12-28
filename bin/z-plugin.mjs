#!/usr/bin/env node
/**
 * z-plugin CLI — Agent Engineering Operating System (AEOS)
 *
 * Universal developer command-line interface unifying all 7 core plugins + z-runtime:
 * - `z-plugin init [agent]`       Configure AI coding agent (cursor/claude/codex/qoder/antigravity/all)
 * - `z-plugin route "<prompt>"`   Run AEOS Cognitive Router & unified multi-plugin pre-flight brief
 * - `z-plugin review [--unstaged]` Run z-gate differential code review (security, NEV, anti-slop, gotchas)
 * - `z-plugin probe [files...]`   Run z-probe adversarial risk surface & coverage-gap scanner
 * - `z-plugin lint [path|--diff|--tokens <file>]` Run z-craft canonical anti-slop & WCAG 2.1 linter
 * - `z-plugin preflight <file>`   Run z-brain pre-edit brief (churn, blast radius, gotchas, invariants)
 * - `z-plugin doctor [dir]`       Run z-mind workspace compliance & architecture health audit
 * - `z-plugin graph <from> <to>`  Trace shortest invocation path across repo (<2ms BFS)
 * - `z-plugin blast <symbol>`     Inspect blast radius, upstream dependents, and God Node risk
 * - `z-plugin taint <entry>`      Trace untrusted parameter data-flow to sensitive sinks
 * - `z-plugin canvas [out.html]`  Generate interactive SVG topology canvas from real workspace symbols
 * - `z-plugin dashboard [opts]`   Generate zero-daemon telemetry & cost dashboard
 * - `z-plugin demo`               Run visual capability benchmark showcase
 */

import path from 'node:path';
import fs from 'node:fs';
import cp from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  exportAgentConfig,
  SUPPORTED_AGENTS,
  PLUGIN_PRESETS,
  resolvePluginSelection
} from '../tools/agent-bridge.mjs';
import {
  tracePath,
  traceDataFlow,
  getBlastRadius,
  indexWorkspace
} from '../plugins/z-token/scripts/lib/symbol-cache.mjs';
import { generateGraphCanvasWidget } from '../plugins/z-craft/scripts/lib/generative-canvas.mjs';
import {
  lintUiFiles,
  lintDiff,
  auditTokens
} from '../plugins/z-craft/scripts/lib/anti-slop-linter.mjs';
import { orchestrateTask } from '../packages/z-runtime/src/orchestrator.mjs';
import {
  loadHarnessState,
  resetHarnessState,
  readWorkspaceHandover,
  clearWorkspaceHandover,
  readHarnessTrace,
  listHarnessSessions,
  describeAcceptance,
} from '../packages/z-runtime/src/index.mjs';
import {
  collectDashboardMetrics,
  formatUsageTerminalSummary,
  renderDashboardHtml,
  startDashboardServer
} from '../tools/dashboard.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

let CLI_VERSION = '1.11.0';
try {
  CLI_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version || CLI_VERSION;
} catch {}

const args = process.argv.slice(2);
const command = args[0] ? args[0].toLowerCase() : 'help';

function showHelp() {
  console.log(`
\x1b[1m\x1b[36mz-plugin (AEOS)\x1b[0m — Agent Engineering Operating System (v${CLI_VERSION})
Universal Infrastructure for AI Coding Agents (Cursor, Claude Code, Antigravity, ZCode, Qoder, Codex)

\x1b[1mUsage:\x1b[0m
  z-plugin <command> [options]

\x1b[1mCommands:\x1b[0m
  \x1b[32minit [agent] [opts]\x1b[0m    Configure AI Coding Agent in current directory
                          Agents: \x1b[33mcursor, claude, windsurf, cline, copilot, codex, qoder, antigravity, all\x1b[0m
                          Options: \x1b[33m--preset core|quality|ui|desktop|full --only <csv>\x1b[0m
  \x1b[32mroute "<prompt>"\x1b[0m       Run AEOS Cognitive Router & unified multi-plugin pre-flight brief
                          Options: \x1b[33m--file <path> --symbol <name> --json\x1b[0m
  \x1b[32mreview [--unstaged]\x1b[0m    Run z-gate multi-dimensional diff review (Security, NEV, Anti-Slop, Gotchas)
  \x1b[32mprobe [files...]\x1b[0m       Run z-probe risk surface & coverage-gap scanner (\x1b[33m--diff --json\x1b[0m)
  \x1b[32mlint [target]\x1b[0m          Run z-craft canonical Anti-Slop & WCAG linter (\x1b[33m--diff | --tokens <css>\x1b[0m)
  \x1b[32mpreflight <file>\x1b[0m       Run z-brain token-capped pre-edit impact brief
  \x1b[32mdoctor [dir]\x1b[0m           Run z-mind workspace compliance & architecture doctor (\x1b[33m--arch\x1b[0m)
  \x1b[32mgraph <from> <to>\x1b[0m      Trace shortest invocation path across repo (<2ms BFS)
  \x1b[32mblast <symbol>\x1b[0m         Inspect blast radius, upstream dependents, and God Node risk
  \x1b[32mtaint <entry>\x1b[0m          Trace untrusted parameter data-flow to sensitive sinks
  \x1b[32mcanvas [output.html]\x1b[0m   Generate interactive SVG topology canvas from real indexed workspace symbols
  \x1b[32mwiki [subcommand]\x1b[0m      Repo Wiki & Architecture Diagram (\x1b[33minit|map|page|search|stale|sync|view\x1b[0m)
  \x1b[32mskill [subcommand]\x1b[0m     Portable Skill Library & Selector (\x1b[33mselect|list|view|validate|stats|yield|distill-candidates\x1b[0m)
  \x1b[32mharness [subcommand]\x1b[0m   Inspect harness state (\x1b[33mstatus|sessions|handover|reset|accept "<cmd>"\x1b[0m)
  \x1b[32meval [opts]\x1b[0m            Run A/B Evaluation Harness (\x1b[33m--json --write-baseline\x1b[0m)
  \x1b[32mdashboard [out.html]\x1b[0m   Generate visual token telemetry & cost dashboard (\x1b[33m--cli --serve --open\x1b[0m)
  \x1b[32musage [opts]\x1b[0m           Print compact CLI usage & token savings summary (\x1b[33m--window=d1|d7|d30|all --json\x1b[0m)
  \x1b[32mdemo\x1b[0m                   Run full visual benchmark and capability showcase
  \x1b[32mhelp\x1b[0m                   Display this help message
`);
}

async function runInit(cliArgs = []) {
  const cwd = process.cwd();
  let targetAgent = 'all';
  let preset = null;
  let only = null;
  let mode = 'compact';
  let agentSet = false;

  for (let i = 0; i < cliArgs.length; i++) {
    const a = cliArgs[i];
    if (a === '--preset' && cliArgs[i + 1]) preset = cliArgs[++i];
    else if (a.startsWith('--preset=')) preset = a.slice('--preset='.length);
    else if (a === '--only' && cliArgs[i + 1]) only = cliArgs[++i];
    else if (a.startsWith('--only=')) only = a.slice('--only='.length);
    else if (a === '--mode' && cliArgs[i + 1]) mode = cliArgs[++i];
    else if (a.startsWith('--mode=')) mode = a.slice('--mode='.length);
    else if (!a.startsWith('--') && !agentSet) {
      targetAgent = a;
      agentSet = true;
    }
  }

  const hasFilter = Boolean(preset || only);
  const selectedPlugins = resolvePluginSelection(hasFilter ? { preset, only } : {});
  const presetLabel = preset || (only ? 'custom' : 'full');

  console.log(`\x1b[36m[AEOS INIT]\x1b[0m Agent: ${targetAgent} | Preset: ${presetLabel} | Plugins (${selectedPlugins.length}): ${selectedPlugins.join(', ')}`);
  console.log(`  Target dir: ${cwd}`);
  const agents = targetAgent === 'all' ? SUPPORTED_AGENTS : [targetAgent];

  for (const agent of agents) {
    try {
      const res = exportAgentConfig(agent, cwd, mode, hasFilter ? { preset, only } : {});
      console.log(`  \x1b[32m✓\x1b[0m Configured \x1b[1m${res.agent}\x1b[0m:`);
      for (const f of res.files) {
        console.log(`    - ${path.relative(cwd, f)}`);
      }
    } catch (err) {
      console.error(`  \x1b[31m✗\x1b[0m Failed configuring ${agent}: ${err.message}`);
    }
  }
  console.log(`\x1b[32m[SUCCESS]\x1b[0m AI Coding Agent is now paired with ${selectedPlugins.length} plugin(s)!`);
  if (!hasFilter) {
    console.log(`\x1b[90mTip: Start lighter with --preset core (${PLUGIN_PRESETS.core.join(' + ')}) or --only z-token.\x1b[0m`);
  }
  console.log('');
}

async function runRoute(cliArgs = []) {
  let file = null;
  let symbol = null;
  let asJson = false;
  const promptParts = [];

  for (let i = 0; i < cliArgs.length; i++) {
    const a = cliArgs[i];
    if (a === '--file') file = cliArgs[++i];
    else if (a === '--symbol') symbol = cliArgs[++i];
    else if (a === '--json') asJson = true;
    else promptParts.push(a);
  }
  const prompt = promptParts.join(' ').trim();
  if (!prompt) {
    console.error('\x1b[31mError:\x1b[0m Provide a task prompt. Example: z-plugin route "Fix stock deadlock"');
    process.exit(1);
  }
  const res = await orchestrateTask(prompt, { cwd: process.cwd(), targetFile: file, targetSymbol: symbol });
  if (asJson) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    console.log(res.briefMarkdown);
    console.log(`\n\x1b[90mRouted in ${res.durationMs}ms\x1b[0m`);
  }
}

async function runReview(cliArgs = []) {
  const cwd = process.cwd();
  const unstaged = cliArgs.includes('--unstaged');
  const asJson = cliArgs.includes('--json');
  let diff = '';
  try {
    diff = cp.execSync(unstaged ? 'git diff' : 'git diff --cached', {
      cwd,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore']
    });
    if (!diff.trim() && !unstaged) {
      diff = cp.execSync('git diff', { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
    }
  } catch {}

  if (!diff.trim()) {
    console.log('\x1b[32m[Z-GATE]\x1b[0m No staged or unstaged changes to review.');
    return;
  }
  const { reviewCode } = await import(pathToFileURL(path.join(ROOT_DIR, 'plugins', 'z-gate', 'scripts', 'lib', 'code-reviewer.mjs')).href);
  const { formatReviewReport } = await import(pathToFileURL(path.join(ROOT_DIR, 'plugins', 'z-gate', 'scripts', 'lib', 'review-formatter.mjs')).href);
  const report = await reviewCode({ diff, cwd });
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatReviewReport(report, 'markdown'));
  }
  if (report.status === 'FAIL') process.exit(1);
}

async function runLint(cliArgs = []) {
  const cwd = process.cwd();
  const asJson = cliArgs.includes('--json');
  const diffMode = cliArgs.includes('--diff');
  const tokensIdx = cliArgs.indexOf('--tokens');
  const profileIdx = cliArgs.indexOf('--profile');
  const profile = profileIdx >= 0 ? cliArgs[profileIdx + 1] : undefined;

  if (tokensIdx >= 0) {
    const tokensFile = cliArgs[tokensIdx + 1];
    if (!tokensFile || !fs.existsSync(path.resolve(cwd, tokensFile))) {
      console.error(`\x1b[31mError:\x1b[0m Token CSS file not found: ${tokensFile || '(missing)'}`);
      process.exit(2);
    }
    const audit = auditTokens(fs.readFileSync(path.resolve(cwd, tokensFile), 'utf8'));
    if (asJson) console.log(JSON.stringify(audit, null, 2));
    else {
      console.log(`[Z-CRAFT WCAG] ${tokensFile}: ${audit.checked.length} pairs checked, ${audit.failures.length} failure(s)`);
      for (const f of audit.failures) {
        console.log(`  ERROR AS-08 ${f.text} on ${f.surface}: ${f.ratio.toFixed(2)}:1 (needs ${f.minimum}:1) [${f.scope}]`);
      }
    }
    process.exit(audit.passed ? 0 : 1);
  }

  if (diffMode) {
    const report = lintDiff(cwd, { profile });
    if (asJson) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`[Z-CRAFT DIFF] ${report.source} (${report.profile}): ${report.errorCount} error(s), ${report.warningCount} warning(s) across ${report.fileCount} file(s)`);
      for (const f of report.files) {
        for (const v of f.violations) {
          console.log(`  [${v.severity.toUpperCase()}] ${f.file}:${v.line} [${v.ruleId}] ${v.message}`);
        }
      }
    }
    process.exit(report.passed ? 0 : 1);
  }

  const target = cliArgs.find((a, idx) => !a.startsWith('--') && idx !== profileIdx + 1) || '.';
  const results = lintUiFiles([path.resolve(cwd, target)], cwd, { profile });
  const errors = results.reduce((s, r) => s + r.errorCount, 0);
  const warnings = results.reduce((s, r) => s + r.warningCount, 0);
  if (asJson) console.log(JSON.stringify({ files: results, errorCount: errors, warningCount: warnings }, null, 2));
  else {
    console.log(`[Z-CRAFT LINT] ${results.length} file(s): ${errors} error(s), ${warnings} warning(s)`);
    for (const r of results) {
      for (const v of r.violations) {
        console.log(`  [${v.severity.toUpperCase()}] ${r.file}:${v.line} [${v.ruleId}] ${v.message}`);
      }
    }
  }
  process.exit(errors > 0 ? 1 : 0);
}

async function runPreflight(file) {
  if (!file) {
    console.error('\x1b[31mError:\x1b[0m Target file path is required. Example: z-plugin preflight src/OrderService.cs');
    process.exit(1);
  }
  const { buildPreflightBrief } = await import(pathToFileURL(path.join(ROOT_DIR, 'plugins', 'z-brain', 'scripts', 'lib', 'preflight.mjs')).href);
  const brief = await buildPreflightBrief({ file, cwd: process.cwd() });
  console.log(typeof brief === 'string' ? brief : (brief.markdown || JSON.stringify(brief, null, 2)));
}

async function runDoctor(cliArgs = []) {
  const arch = cliArgs.includes('--arch');
  const targetDir = cliArgs.find((a) => !a.startsWith('--')) || process.cwd();
  if (arch) {
    const { auditArchitecture } = await import(pathToFileURL(path.join(ROOT_DIR, 'plugins', 'z-mind', 'scripts', 'lib', 'arch-doctor.mjs')).href);
    console.log(JSON.stringify(auditArchitecture(targetDir), null, 2));
  } else {
    const { runDoctor: execDoctor } = await import(pathToFileURL(path.join(ROOT_DIR, 'plugins', 'z-mind', 'scripts', 'lib', 'doctor.mjs')).href);
    console.log(JSON.stringify(execDoctor(targetDir), null, 2));
  }
}

async function runGraph(from, to) {
  if (!from || !to) {
    console.error('\x1b[31mError:\x1b[0m Both <from> and <to> symbol names are required.');
    console.log('Example: z-plugin graph HandleCheckout AuditLogEntry');
    process.exit(1);
  }
  const cwd = process.cwd();
  console.log(`\x1b[36m[GRAPHIFY]\x1b[0m Tracing path from \x1b[33m${from}\x1b[0m -> \x1b[33m${to}\x1b[0m...`);
  const t0 = performance.now();
  const res = tracePath(cwd, from, to);
  const dur = performance.now() - t0;

  if (res.found) {
    console.log(`  \x1b[32m✓ Path Discovered (${res.depth} hops, ${dur.toFixed(2)}ms):\x1b[0m`);
    console.log(`    ${res.path.join(' \x1b[36m→\x1b[0m ')}`);
  } else {
    console.log(`  \x1b[33m- No call path found between '${from}' and '${to}'\x1b[0m (${dur.toFixed(2)}ms)`);
  }
}

async function runBlast(sym) {
  if (!sym) {
    console.error('\x1b[31mError:\x1b[0m Target symbol is required.');
    process.exit(1);
  }
  const cwd = process.cwd();
  console.log(`\x1b[36m[BLAST RADIUS]\x1b[0m Analyzing impact for \x1b[33m${sym}\x1b[0m...`);
  const b = getBlastRadius(cwd, sym);

  console.log(`  Total Degree: \x1b[1m${b.totalDegree}\x1b[0m (In: ${b.inDegree}, Out: ${b.outDegree})`);
  console.log(`  God Node: ${b.isGodNode ? '\x1b[31mYES (High Centrality)\x1b[0m' : '\x1b[32mNO\x1b[0m'}`);
  console.log(`  Dynamic Risk Score: \x1b[1m${b.riskScore}/100\x1b[0m`);
  console.log(`  Impacted Files (${b.impactedFiles.length}): ${b.impactedFiles.slice(0, 5).join(', ')}${b.impactedFiles.length > 5 ? '...' : ''}`);
}

async function runTaint(entry) {
  if (!entry) {
    console.error('\x1b[31mError:\x1b[0m Entry symbol is required.');
    process.exit(1);
  }
  const cwd = process.cwd();
  console.log(`\x1b[36m[TAINT FLOW]\x1b[0m Tracing data-flow from \x1b[33m${entry}\x1b[0m to sensitive sinks...`);
  const report = traceDataFlow(cwd, entry);

  console.log(`  Reachable Sinks: ${report.reachableSinksCount}`);
  console.log(`  Tainted (Untrusted): ${report.taintedSinksCount > 0 ? `\x1b[31m${report.taintedSinksCount}\x1b[0m` : '\x1b[32m0 (Safe/Sanitized)\x1b[0m'}`);
  for (const s of report.sinks) {
    const icon = s.isTainted ? '\x1b[31m[HAZARD]\x1b[0m' : '\x1b[32m[SANITIZED]\x1b[0m';
    console.log(`  ${icon} ${s.sinkType} at ${s.sinkMethod} (depth ${s.depth})`);
    console.log(`    Path: ${s.path.join(' → ')}`);
  }
}

async function runCanvas(outFile = 'architecture-graph.html') {
  const cwd = process.cwd();
  console.log(`\x1b[36m[CANVAS]\x1b[0m Indexing workspace and generating interactive topology canvas...`);
  const outPath = path.resolve(cwd, outFile);

  indexWorkspace(cwd);
  // Let generateGraphCanvasWidget load real indexed symbols from .z-plugin/cache/symbols/
  const res = generateGraphCanvasWidget({
    title: `${path.basename(cwd)} — Architecture Topology`,
    workspaceRoot: cwd,
    savePath: outPath
  });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, res.html, 'utf8');
  console.log(`  \x1b[32m✓ Saved Interactive Canvas (${res.nodeCount} nodes, ${res.edgeCount} edges, ${res.communities.length} domains):\x1b[0m ${outPath}`);
}

async function openTargetInBrowser(target) {
  const { spawn, spawnSync } = await import('node:child_process');
  if (process.platform === 'win32') {
    const escaped = String(target).replace(/'/g, "''");
    spawnSync('powershell', ['-NoProfile', '-Command', `Start-Process -FilePath '${escaped}'`], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else if (process.platform === 'darwin') {
    spawn('open', [target], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }).unref();
  }
}

async function runDashboard(cliArgs = []) {
  const cwd = process.cwd();
  const cliMode = cliArgs.includes('--cli') || cliArgs.includes('--summary');
  const asJson = cliArgs.includes('--json');
  const winArg = cliArgs.find((a) => a.startsWith('--window='));
  const windowKey = winArg ? winArg.slice('--window='.length) : 'd7';

  if (cliMode) {
    const metrics = collectDashboardMetrics({ cwd });
    if (asJson) {
      console.log(JSON.stringify({ window: windowKey, usage: metrics.usage, ledger: metrics.windows[windowKey] || metrics.windows.d7, diet: metrics.diet, brain: metrics.brain }, null, 2));
    } else {
      console.log(formatUsageTerminalSummary(metrics, { window: windowKey }));
    }
    return;
  }

  const serve = cliArgs.includes('--serve');
  const openBrowser = cliArgs.includes('--open') && !cliArgs.includes('--no-open');
  const portArg = cliArgs.find((a) => a.startsWith('--port='));
  const port = portArg ? parseInt(portArg.slice('--port='.length), 10) : 0;
  const outFlagEq = cliArgs.find((a) => a.startsWith('--out='));
  const outFlagIdx = cliArgs.indexOf('--out');
  const outFromFlag = outFlagEq
    ? outFlagEq.slice('--out='.length)
    : outFlagIdx >= 0 && cliArgs[outFlagIdx + 1]
      ? cliArgs[outFlagIdx + 1]
      : null;
  const positional = outFromFlag || cliArgs.find((a, idx) => !a.startsWith('--') && idx !== outFlagIdx + 1);

  if (serve) {
    const srv = await startDashboardServer({ cwd, port });
    console.log(`\x1b[36m[DASHBOARD]\x1b[0m Live Ephemeral Telemetry Server running at: \x1b[1m\x1b[32m${srv.url}\x1b[0m`);
    console.log(`  Zero permanent daemon — press Ctrl+C to stop cleanly.`);
    if (openBrowser) {
      await openTargetInBrowser(srv.url);
    }
    await new Promise((resolve) => {
      process.on('SIGINT', async () => {
        await srv.close();
        resolve();
      });
    });
    return;
  }

  const outFile = positional || path.join(cwd, '.token-diet', 'z-dashboard.html');
  const outPath = path.resolve(cwd, outFile);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const t0 = performance.now();
  const metrics = collectDashboardMetrics({ cwd });
  const html = renderDashboardHtml(metrics, { title: 'Z-Plugin Telemetry & Token Economics' });
  fs.writeFileSync(outPath, html, 'utf8');
  const dur = (performance.now() - t0).toFixed(1);

  const w30 = metrics.windows.d30;
  const u30 = metrics.usage?.available ? metrics.usage.windows.d30 : null;
  console.log(`\x1b[36m[DASHBOARD]\x1b[0m Generated Zero-Daemon Visual Telemetry in \x1b[1m${dur}ms\x1b[0m`);
  if (u30) {
    console.log(`  • 30d Actual:    \x1b[36m~${u30.totalTokens.toLocaleString()} tokens\x1b[0m (${(u30.cacheHitRate * 100).toFixed(1)}% cache hit, ${u30.sessions} sessions, ~$${u30.estCostUsd.toFixed(2)})`);
  }
  console.log(`  • 30d Saved:     \x1b[32m~${w30.savedTokens.toLocaleString()} tokens\x1b[0m (${w30.blockedCalls} blocked calls)`);
  console.log(`  • 30d MCP Calls: \x1b[36m${w30.toolCalls.toLocaleString()} calls\x1b[0m (Search/Symbol ratio: ${w30.searchToSymbolRatio}x)`);
  console.log(`  • Session Tax:   \x1b[33m~${metrics.diet.estTokens.toLocaleString()} tokens/turn\x1b[0m (${metrics.diet.skills} skills)`);
  console.log(`  • Z-Brain Atoms: \x1b[35m${metrics.brain.totalAtoms.toLocaleString()} atoms\x1b[0m (${metrics.brain.verifiedFacts} verified)`);
  console.log(`  \x1b[32m✓ Saved Dashboard HTML:\x1b[0m ${outPath}`);
  console.log(`  Tip: Run \x1b[33mz-plugin dashboard --serve --open\x1b[0m for live browser refresh.\n`);

  if (openBrowser) {
    await openTargetInBrowser(outPath);
  }
}

async function runProbe(cliArgs = []) {
  const cwd = process.cwd();
  const useDiff = cliArgs.includes('--diff');
  const asJson = cliArgs.includes('--json');
  const files = [];
  let framework = null;

  for (let i = 0; i < cliArgs.length; i += 1) {
    const a = cliArgs[i];
    if (a === '--diff' || a === '--json') continue;
    if (a === '--framework') {
      framework = cliArgs[++i] || null;
      continue;
    }
    files.push(a);
  }

  const probeUrl = pathToFileURL(path.join(ROOT_DIR, 'plugins', 'z-probe', 'scripts', 'lib', 'surface-scanner.mjs')).href;
  const { scanSurface } = await import(probeUrl);
  const res = await scanSurface({
    cwd,
    files,
    use_git_diff: useDiff || files.length === 0
  });
  if (framework) res.framework = framework;

  if (asJson) {
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  console.log(`\x1b[36m[Z-PROBE SURFACE]\x1b[0m Framework: \x1b[1m${res.framework}\x1b[0m | Files: ${res.target_files.length} | Structural: ${res.structural_findings.length} | Coverage gaps: ${res.coverage_gaps.length}`);
  if (res.structural_findings.length > 0) {
    console.log('\nStructural Findings:');
    for (const sf of res.structural_findings) {
      console.log(`  - [${sf.pattern_id}] ${sf.source_ref}: ${sf.detail}`);
    }
  }
  if (res.active_axes.length > 0) {
    console.log('\nActive Risk Axes:');
    for (const ax of res.active_axes) {
      console.log(`  - ${ax.axis} (${ax.anchor_count} anchors) -> ${ax.sample_refs.join(', ')}`);
    }
  }
  if (res.coverage_gaps.length > 0) {
    console.log(`\nCoverage Gaps: ${res.coverage_gaps.join(', ')}`);
  }
}

async function runWiki(cliArgs = []) {
  const cwd = process.cwd();
  const asJson = cliArgs.includes('--json');
  const openBrowser = cliArgs.includes('--open') && !cliArgs.includes('--no-open');
  const serve = cliArgs.includes('--serve');
  const portArg = cliArgs.find((a) => a.startsWith('--port='));
  const port = portArg ? parseInt(portArg.slice('--port='.length), 10) : 0;
  const outEq = cliArgs.find((a) => a.startsWith('--out='));
  const outIdx = cliArgs.indexOf('--out');
  const outPath = outEq ? outEq.slice('--out='.length) : (outIdx >= 0 ? cliArgs[outIdx + 1] : null);
  const direction = cliArgs.includes('--import') ? 'import' : (cliArgs.includes('--export') ? 'export' : 'both');

  const positionals = [];
  for (let i = 0; i < cliArgs.length; i++) {
    const a = cliArgs[i];
    if (a === '--out' && i + 1 < cliArgs.length) { i++; continue; }
    if (a.startsWith('--')) continue;
    positionals.push(a);
  }
  const sub = (positionals[0] || 'map').toLowerCase();
  const target = positionals.slice(1).join(' ').trim();

  const { getDb } = await import(pathToFileURL(path.join(ROOT_DIR, 'plugins', 'z-brain', 'scripts', 'lib', 'db.mjs')).href);
  const { resolveWorkspace } = await import(pathToFileURL(path.join(ROOT_DIR, 'plugins', 'z-brain', 'scripts', 'lib', 'workspace.mjs')).href);
  const wikiMod = await import(pathToFileURL(path.join(ROOT_DIR, 'plugins', 'z-brain', 'scripts', 'lib', 'wiki.mjs')).href);
  const viewerMod = await import(pathToFileURL(path.join(ROOT_DIR, 'plugins', 'z-brain', 'scripts', 'lib', 'wiki-viewer.mjs')).href);

  const db = getDb();
  const workspace = resolveWorkspace(cwd);

  if (sub === 'init') {
    const res = await wikiMod.initWiki(db, workspace, { outDir: outPath || '.z-wiki' });
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else {
      console.log(`\x1b[36m[WIKI INIT]\x1b[0m ${res.project}: ${res.totalPages} pages (${res.created} created, ${res.updated} updated, ${res.preserved} preserved, ${res.staleCount} stale) in ${res.durationMs}ms`);
      if (res.markdownDir) console.log(`  Markdown synced: ${res.markdownDir}`);
    }
    return;
  }

  if (sub === 'page') {
    if (!target) {
      console.error('\x1b[31mError:\x1b[0m Module slug is required. Example: z-plugin wiki page plugins/z-token');
      process.exit(1);
    }
    console.log(wikiMod.getWikiPageView(db, workspace, target));
    return;
  }

  if (sub === 'search') {
    const hits = wikiMod.searchWikiPages(db, { query: target, workspace, limit: 8 });
    if (asJson) console.log(JSON.stringify(hits, null, 2));
    else if (hits.length === 0) console.log(`[WIKI] No pages matching "${target}".`);
    else for (const h of hits) console.log(`- ${h.slug} [${h.stale ? 'STALE' : 'FRESH'}] — ${h.summary_l0}`);
    return;
  }

  if (sub === 'stale') {
    const res = await wikiMod.checkWikiStale(db, workspace);
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else {
      console.log(`\x1b[36m[WIKI STALE]\x1b[0m ${res.staleCount} stale / ${res.totalPages} pages (${res.newModules.length} new modules)`);
      for (const p of res.stalePages) console.log(`  - ${p.slug}: ${p.stale_reason}`);
    }
    return;
  }

  if (sub === 'sync') {
    const res = wikiMod.syncWikiMarkdown(db, workspace, { direction, outDir: outPath || '.z-wiki' });
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else console.log(`\x1b[36m[WIKI SYNC]\x1b[0m ${res.direction}: imported ${res.imported}, exported ${res.exported} -> ${res.outDir}`);
    return;
  }

  if (sub === 'view') {
    if (serve) {
      const srv = await viewerMod.startWikiViewerServer(db, workspace, { port });
      console.log(`\x1b[36m[WIKI VIEWER]\x1b[0m Live Repo Wiki running at: \x1b[1m\x1b[32m${srv.url}\x1b[0m`);
      console.log(`  Zero permanent daemon — press Ctrl+C to stop.`);
      if (openBrowser) await openTargetInBrowser(srv.url);
      await new Promise((resolve) => {
        process.on('SIGINT', async () => {
          await srv.close();
          resolve();
        });
      });
      return;
    }
    const res = await viewerMod.writeWikiViewer(db, workspace, { outPath, open: openBrowser, autoInit: true });
    if (asJson) console.log(JSON.stringify({ outPath: res.outPath, project: res.project, modules: res.moduleCount, edges: res.edgeCount }, null, 2));
    else {
      console.log(`\x1b[36m[WIKI VIEWER]\x1b[0m Generated interactive diagram (${res.moduleCount} modules, ${res.edgeCount} edges): ${res.outPath}`);
      console.log(`  Tip: Run \x1b[33mz-plugin wiki view --serve --open\x1b[0m for live browser refresh.`);
    }
    return;
  }

  // Default: map
  const text = wikiMod.getWikiL0Map(db, workspace);
  if (asJson) console.log(JSON.stringify({ map: text, stats: wikiMod.getWikiStats(db, workspace) }, null, 2));
  else console.log(text);
}

function sessionsForCwd(cwd) {
  const resolved = path.resolve(cwd);
  return listHarnessSessions().filter((entry) => entry.cwd && path.resolve(entry.cwd) === resolved);
}

function latestSessionForCwd(cwd) {
  return sessionsForCwd(cwd)[0]?.sessionId || null;
}

function describeSession(entry) {
  const state = loadHarnessState(entry.sessionId, entry.cwd);
  const dirty = Object.keys(state.dirtyFiles || {}).length;
  const latest = state.contract?.evidence?.at(-1);
  return {
    sessionId: entry.sessionId,
    updatedAt: entry.updatedAt ? new Date(entry.updatedAt).toISOString() : null,
    dirtyFiles: dirty,
    latestEvidence: latest ? `${latest.passed ? 'PASS' : 'FAIL'} ${latest.acceptanceId || 'unscoped'}` : 'none',
    blocks: state.stopGate?.blocks || 0,
  };
}

function writeAcceptance(cwd, cmd, id = 'tests') {
  const file = path.join(cwd, '.zero-token.json');
  let current = {};
  try {
    current = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  const harness = current.harness && typeof current.harness === 'object' ? current.harness : {};
  const acceptance = Array.isArray(harness.acceptance) ? harness.acceptance.filter((item) => item?.cmd !== cmd) : [];
  acceptance.push({ id, cmd });
  current.harness = { ...harness, acceptance };
  fs.writeFileSync(file, JSON.stringify(current, null, 2) + '\n', 'utf8');
  return file;
}

async function runHarness(cliArgs = []) {
  const cwd = process.cwd();
  const asJson = cliArgs.includes('--json');
  let sub = 'status';
  let sessionArg = null;
  let acceptCmd = null;
  for (let i = 0; i < cliArgs.length; i++) {
    const a = cliArgs[i];
    if (a === '--session' && cliArgs[i + 1]) sessionArg = cliArgs[++i];
    else if (a.startsWith('--session=')) sessionArg = a.slice('--session='.length);
    else if (!a.startsWith('--') && ['status', 'handover', 'reset', 'accept', 'sessions'].includes(a.toLowerCase())) {
      sub = a.toLowerCase();
      if (sub === 'accept') acceptCmd = cliArgs[++i] || null;
    }
  }
  const sessionId = sessionArg || latestSessionForCwd(cwd);

  if (sub === 'accept') {
    const cmd = String(acceptCmd || '').trim();
    if (!cmd) {
      console.error('\x1b[31m[HARNESS]\x1b[0m Usage: z-plugin harness accept "<command>"');
      process.exitCode = 1;
      return;
    }
    const file = writeAcceptance(cwd, cmd);
    if (asJson) console.log(JSON.stringify({ file, cmd }, null, 2));
    else console.log(`\x1b[32m[HARNESS]\x1b[0m Acceptance "tests" = ${cmd}\n  Wrote ${file}`);
    return;
  }

  if (sub === 'sessions') {
    const rows = sessionsForCwd(cwd).map(describeSession);
    if (asJson) console.log(JSON.stringify({ cwd, sessions: rows }, null, 2));
    else if (rows.length === 0) console.log('\x1b[36m[HARNESS SESSIONS]\x1b[0m No sessions recorded for this workspace.');
    else {
      console.log(`\x1b[36m[HARNESS SESSIONS]\x1b[0m ${rows.length} in ${cwd}`);
      for (const row of rows) {
        console.log(`  ${row.sessionId}  dirty=${row.dirtyFiles}  evidence=${row.latestEvidence}  blocks=${row.blocks}  updated=${row.updatedAt || 'n/a'}`);
      }
    }
    return;
  }

  if (!sessionId && sub !== 'handover') {
    if (asJson) console.log(JSON.stringify({ sessionId: null, state: null }, null, 2));
    else console.log('\x1b[36m[HARNESS STATUS]\x1b[0m No conversation session recorded for this workspace yet.');
    return;
  }

  if (sub === 'reset') {
    const fresh = resetHarnessState(sessionId, cwd);
    clearWorkspaceHandover(cwd);
    if (asJson) console.log(JSON.stringify({ reset: true, sessionId, state: fresh }, null, 2));
    else console.log(`\x1b[32m[HARNESS]\x1b[0m Reset state & handover for session "${sessionId}".`);
    return;
  }

  if (sub === 'handover') {
    const handover = readWorkspaceHandover(cwd);
    if (asJson) console.log(JSON.stringify({ handover }, null, 2));
    else if (handover) {
      console.log(`\x1b[36m[HARNESS HANDOVER]\x1b[0m ${handover.summary}`);
      if (handover.pendingFiles?.length) console.log(`  Pending: ${handover.pendingFiles.join(', ')}`);
    } else {
      console.log('\x1b[36m[HARNESS HANDOVER]\x1b[0m No pending handover for current workspace.');
    }
    return;
  }

  const state = loadHarnessState(sessionId, cwd);
  const trace = readHarnessTrace(sessionId);
  const handover = readWorkspaceHandover(cwd);
  if (asJson) {
    console.log(JSON.stringify({ sessionId, state, handover, traceCount: trace.length }, null, 2));
    return;
  }
  const dirty = Object.keys(state.dirtyFiles || {});
  console.log(`\x1b[36m[HARNESS STATUS]\x1b[0m Session: ${sessionId}`);
  console.log(`  Dirty files (${dirty.length}): ${dirty.length ? dirty.join(', ') : 'none'}`);
  const acceptance = state.contract?.acceptance || [];
  const latest = state.contract?.evidence?.at(-1);
  console.log(`  Acceptance: ${acceptance.length ? acceptance.map((item) => `${item.id}=${item.cmd}`).join('; ') : 'none'}`);
  console.log(`  Last test: ${state.lastTest ? `${state.lastTest.passed ? 'PASS' : 'FAIL'} (exit=${state.lastTest.exitCode})` : 'none'}`);
  if (latest) console.log(`  Latest evidence: ${latest.passed ? 'PASS' : 'FAIL'} ${latest.acceptanceId || 'unscoped'} (${latest.command})`);
  console.log(`  Stop gate blocks: ${state.stopGate?.blocks || 0} (last=${state.stopGate?.lastDecision || 'allow'})`);
  console.log(`  Trace events: ${trace.length}`);
  if (handover) console.log(`  Pending handover: ${handover.summary}`);
  const others = sessionsForCwd(cwd).filter((entry) => entry.sessionId !== sessionId);
  if (others.length) console.log(`  Other sessions in this workspace: ${others.length} (run \`z-plugin harness sessions\`)`);
  if (!acceptance.length) {
    let cfg = {};
    try {
      cfg = JSON.parse(fs.readFileSync(path.join(cwd, '.zero-token.json'), 'utf8'));
    } catch {}
    const { configured, suggestions } = describeAcceptance(cwd, cfg);
    if (!configured.length && suggestions.length) {
      console.log(`  Suggested acceptance: ${suggestions[0].cmd}  ->  z-plugin harness accept "${suggestions[0].cmd}"`);
    }
  }
}

async function runSkill(cliArgs = []) {
  const skillCliPath = path.join(ROOT_DIR, 'plugins', 'z-skill', 'scripts', 'cli.mjs');
  const res = cp.spawnSync(process.execPath, [skillCliPath, ...cliArgs], {
    stdio: 'inherit',
    cwd: process.cwd(),
  });
  process.exitCode = res.status ?? 1;
}

async function runEval(cliArgs = []) {
  // `z-plugin eval advisor` runs the z-probe advisor evaluation; anything else is the harness A/B eval.
  const isAdvisor = cliArgs[0] === 'advisor';
  const evalPath = path.join(ROOT_DIR, 'bench', isAdvisor ? 'eval-advisor.mjs' : 'eval-harness.mjs');
  const res = cp.spawnSync(process.execPath, [evalPath, ...(isAdvisor ? cliArgs.slice(1) : cliArgs)], {
    stdio: 'inherit',
    cwd: process.cwd(),
  });
  process.exitCode = res.status ?? 1;
}

async function main() {
  switch (command) {
    case 'init':
      await runInit(args.slice(1));
      break;
    case 'route':
      await runRoute(args.slice(1));
      break;
    case 'review':
      await runReview(args.slice(1));
      break;
    case 'probe':
      await runProbe(args.slice(1));
      break;
    case 'lint':
      await runLint(args.slice(1));
      break;
    case 'preflight':
      await runPreflight(args[1]);
      break;
    case 'doctor':
      await runDoctor(args.slice(1));
      break;
    case 'graph':
      await runGraph(args[1], args[2]);
      break;
    case 'blast':
      await runBlast(args[1]);
      break;
    case 'taint':
      await runTaint(args[1]);
      break;
    case 'canvas':
      await runCanvas(args[1]);
      break;
    case 'wiki':
      await runWiki(args.slice(1));
      break;
    case 'skill':
      await runSkill(args.slice(1));
      break;
    case 'harness':
      await runHarness(args.slice(1));
      break;
    case 'eval':
      await runEval(args.slice(1));
      break;
    case 'dashboard':
      await runDashboard(args.slice(1));
      break;
    case 'usage':
      await runDashboard(['--cli', ...args.slice(1)]);
      break;
    case 'demo': {
      const demoPath = path.join(ROOT_DIR, 'tools', 'visual-demo.mjs');
      const { runDemo } = await import(pathToFileURL(demoPath).href);
      await runDemo();
      break;
    }
    case 'help':
    case '--help':
    case '-h':
    default:
      showHelp();
      break;
  }
}

main().catch((err) => {
  console.error(`\x1b[31m[ERROR]\x1b[0m ${err.message}`);
  process.exit(1);
});
