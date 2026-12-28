import assert from 'node:assert/strict';
import cp from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  ALL_PLUGINS,
  PLUGIN_PRESETS,
  resolvePluginSelection,
  generateMcpServerConfigs,
  generateUniversalRules,
  generateCursorHooks,
  exportAgentConfig
} from '../tools/agent-bridge.mjs';
import { IntentClassifier, INTENT_CATEGORIES } from '../packages/z-runtime/src/cognitive-router.mjs';
import { calculateSemanticSimilarity, searchKnowledge } from '../plugins/z-brain/scripts/lib/search.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR_FOR_TEST = path.resolve(__dirname, '..');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeos-bridge-test-'));
// Never let a test suite touch the real per-user z-brain database.
process.env.ZBRAIN_DB_PATH = path.join(tempDir, 'zbrain.sqlite');

let passed = 0;
function testAssert(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}

console.log('🧪 Starting Universal Agent Bridge & Bottlenecks Test Suite...\n');

async function runTests() {
  // 1. Universal MCP Generation
  const mcp = generateMcpServerConfigs();
  testAssert(mcp['z-token'] && mcp['z-token'].command, 'z-token MCP entry generated');
  testAssert(mcp['z-brain'] && mcp['z-brain'].args.length > 0, 'z-brain MCP entry generated');
  testAssert(mcp['z-mind'] && mcp['z-mind'].command, 'z-mind MCP entry generated');
  testAssert(mcp['z-gate'] && mcp['z-gate'].command, 'z-gate MCP entry generated');
  testAssert(mcp['z-craft'] && mcp['z-craft'].command, 'z-craft MCP entry generated');
  testAssert(mcp['z-vision'] && mcp['z-vision'].command, 'z-vision MCP entry generated');
  testAssert(mcp['z-probe'] && mcp['z-probe'].command, 'z-probe MCP entry generated');
  testAssert(mcp['z-crew'] && mcp['z-crew'].command, 'z-crew MCP entry generated');

  // 2. Universal Rules Generation (Compact Diet & Full Unabridged)
  const compactRules = generateUniversalRules('compact');
  testAssert(compactRules.includes('# AEOS Universal Engineering Invariants'), 'Compact rules header generated');
  testAssert(compactRules.includes('[R_CORE]'), 'R_CORE invariant present in compact rules');
  testAssert(compactRules.includes('[R_TDD]'), 'R_TDD invariant present in compact rules');
  testAssert(compactRules.length < 2000, `Compact rules are <2000 chars for token diet (got: ${compactRules.length})`);

  const fullRules = generateUniversalRules('full');
  testAssert(fullRules.includes('# AEOS Universal Agent Engineering Rules'), 'Full rules header generated');
  testAssert(fullRules.length > 20000, 'Full rules contain complete specifications');

  // 3. Export Configurations for Cursor, Claude, Windsurf, Copilot
  const cursorExport = exportAgentConfig('cursor', tempDir);
  testAssert(fs.existsSync(cursorExport.files[0]), '.cursorrules exists');
  testAssert(fs.existsSync(cursorExport.files[1]), '.cursor/mcp.json exists');

  const claudeExport = exportAgentConfig('claude', tempDir);
  testAssert(fs.existsSync(claudeExport.files[0]), 'CLAUDE.md exists');
  testAssert(fs.existsSync(claudeExport.files[1]), '.mcp.json exists');

  const windsurfExport = exportAgentConfig('windsurf', tempDir);
  testAssert(fs.existsSync(windsurfExport.files[0]), '.windsurfrules exists');

  const copilotExport = exportAgentConfig('copilot', tempDir);
  testAssert(fs.existsSync(copilotExport.files[0]), 'copilot-instructions.md exists');

  // 3b. Codex: TOML MCP servers + hook file + AGENTS.md
  fs.mkdirSync(path.join(tempDir, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(tempDir, '.codex', 'config.toml'), '[mcp_servers.custom]\ncommand = "node"\nargs = ["custom.mjs"]\n', 'utf8');

  const codexExport = exportAgentConfig('codex', tempDir);
  testAssert(fs.existsSync(codexExport.files[0]), 'codex AGENTS.md exists');
  const codexToml = fs.readFileSync(path.join(tempDir, '.codex', 'config.toml'), 'utf8');
  testAssert(codexToml.includes('[mcp_servers.custom]'), 'codex preserves existing MCP server');
  testAssert(codexToml.includes('[mcp_servers.z-brain]'), 'codex registers z-brain MCP server');
  const codexHooks = JSON.parse(fs.readFileSync(path.join(tempDir, '.codex', 'hooks.json'), 'utf8'));
  testAssert(codexHooks.hooks?.PostToolUse?.[0]?.hooks?.[0]?.command?.includes('observe.mjs'), 'codex hooks record edits');

  // 3c. Qoder: merge settings without clobbering user config
  fs.mkdirSync(path.join(tempDir, '.qoder'), { recursive: true });
  fs.writeFileSync(path.join(tempDir, '.qoder', 'settings.json'), JSON.stringify({
    mcpServers: { custom: { command: 'node', args: ['custom.mjs'] } },
    hooks: { PostToolUse: [{ matcher: 'User', hooks: [{ type: 'command', command: 'echo user' }] }] },
  }), 'utf8');

  const qoderExport = exportAgentConfig('qoder', tempDir);
  testAssert(fs.existsSync(qoderExport.files[0]), 'qoder AGENTS.md exists');
  const qoderSettings = JSON.parse(fs.readFileSync(path.join(tempDir, '.qoder', 'settings.json'), 'utf8'));
  testAssert(qoderSettings.mcpServers.custom, 'qoder preserves existing MCP server');
  testAssert(qoderSettings.mcpServers['z-brain'], 'qoder registers z-brain MCP server');
  testAssert(qoderSettings.hooks.PostToolUse.length === 2, 'qoder appends observer hook group');
  exportAgentConfig('qoder', tempDir);
  const qoderAgain = JSON.parse(fs.readFileSync(path.join(tempDir, '.qoder', 'settings.json'), 'utf8'));
  testAssert(qoderAgain.hooks.PostToolUse.length === 2, 'qoder re-export does not duplicate hooks');

  // 3d. Antigravity: named hook group + MCP config
  fs.mkdirSync(path.join(tempDir, '.agents'), { recursive: true });
  fs.writeFileSync(path.join(tempDir, '.agents', 'hooks.json'), JSON.stringify({
    other: { PostToolUse: [{ matcher: 'X', hooks: [{ type: 'command', command: 'echo other' }] }] },
  }), 'utf8');

  const antigravityExport = exportAgentConfig('antigravity', tempDir);
  testAssert(fs.existsSync(antigravityExport.files[0]), 'antigravity AGENTS.md exists');
  const agyHooks = JSON.parse(fs.readFileSync(path.join(tempDir, '.agents', 'hooks.json'), 'utf8'));
  testAssert(agyHooks.other && agyHooks['z-brain'], 'antigravity preserves existing groups and adds z-brain');
  testAssert(agyHooks['z-brain'].PostToolUse?.[0]?.hooks?.[0]?.command?.includes('observe.mjs'), 'antigravity hooks record edits');
  const agyMcp = JSON.parse(fs.readFileSync(path.join(tempDir, '.agents', 'mcp_config.json'), 'utf8'));
  testAssert(agyMcp.mcpServers['z-brain'], 'antigravity registers z-brain MCP server');

  // 3e. Universal /wiki slash command exported across IDEs
  const wikiCommandTargets = [
    path.join(tempDir, '.cursor', 'commands', 'wiki.md'),
    path.join(tempDir, '.claude', 'commands', 'wiki.md'),
    path.join(tempDir, '.windsurf', 'workflows', 'wiki.md'),
    path.join(tempDir, '.github', 'prompts', 'wiki.prompt.md'),
    path.join(tempDir, '.qoder', 'commands', 'wiki.md'),
    path.join(tempDir, '.agents', 'workflows', 'wiki.md'),
  ];
  for (const cmdFile of wikiCommandTargets) {
    testAssert(fs.existsSync(cmdFile), `wiki slash command exported: ${path.relative(tempDir, cmdFile)}`);
    testAssert(fs.readFileSync(cmdFile, 'utf8').includes('zbrain_wiki'), `wiki command invokes zbrain_wiki: ${path.relative(tempDir, cmdFile)}`);
  }

  // 4. Semantic Trigram Similarity
  const sim1 = calculateSemanticSimilarity('ton kho', 'kiem tra ton kho');
  testAssert(sim1 > 0.4, `Semantic similarity is high for related Vietnamese phrases (got: ${sim1})`);
  const sim2 = calculateSemanticSimilarity('deadlock database query', 'async deadlock in sql query');
  testAssert(sim2 > 0.4, `Semantic similarity is high for related English technical phrases (got: ${sim2})`);

  // 6. Colloquial Intent Classification
  const bugRes = IntentClassifier.classify('chỗ này bị tạch test rồi sửa giùm');
  testAssert(bugRes.category === INTENT_CATEGORIES.BUGFIX, `Classified colloquial Vietnamese bugfix (got: ${bugRes.category})`);

  const refactorRes = IntentClassifier.classify('dọn dẹp bớt mấy cái code thừa thãi');
  testAssert(refactorRes.category === INTENT_CATEGORIES.REFACTOR, `Classified colloquial Vietnamese refactor (got: ${refactorRes.category})`);

  const reviewRes = IntentClassifier.classify('soát lại code xem có bị thủng bảo mật không');
  testAssert(reviewRes.category === INTENT_CATEGORIES.REVIEW, `Classified colloquial Vietnamese review (got: ${reviewRes.category})`);

  // 7. Plugin Preset & Selective Export Verification
  testAssert(
    JSON.stringify(resolvePluginSelection({ preset: 'core' })) === JSON.stringify(['z-token', 'z-brain']),
    'preset=core resolves to z-token, z-brain'
  );
  testAssert(
    JSON.stringify(resolvePluginSelection({ preset: 'quality' })) === JSON.stringify(['z-token', 'z-brain', 'z-mind', 'z-gate', 'z-probe', 'z-skill']),
    'preset=quality resolves to 6 engineering plugins'
  );
  testAssert(
    JSON.stringify(resolvePluginSelection({ preset: 'ui' })) === JSON.stringify(['z-token', 'z-brain', 'z-craft']),
    'preset=ui resolves to z-token, z-brain, z-craft'
  );
  testAssert(
    JSON.stringify(resolvePluginSelection({ preset: 'desktop' })) === JSON.stringify(['z-vision']),
    'preset=desktop resolves to z-vision only'
  );
  testAssert(
    JSON.stringify(resolvePluginSelection({ preset: 'all' })) === JSON.stringify(ALL_PLUGINS),
    'preset=all resolves to all 9 plugins'
  );
  testAssert(
    JSON.stringify(resolvePluginSelection({ only: 'token,vision' })) === JSON.stringify(['z-token', 'z-vision']),
    'only=token,vision resolves shorthand names in canonical order'
  );
  testAssert(
    JSON.stringify(resolvePluginSelection({ preset: 'desktop', only: 'z-token' })) === JSON.stringify(['z-token', 'z-vision']),
    'preset + only computes canonical union'
  );
  assert.throws(() => resolvePluginSelection({ preset: 'unknown-preset' }), /Unknown preset/);
  assert.throws(() => resolvePluginSelection({ only: 'nonexistent-plugin' }), /Unknown plugin/);

  const subsetMcp = generateMcpServerConfigs(undefined, ['z-token', 'z-brain']);
  testAssert(
    JSON.stringify(Object.keys(subsetMcp)) === JSON.stringify(['z-token', 'z-brain']),
    'generateMcpServerConfigs filters strictly to selected plugins'
  );

  // 7a. Cursor preset=core: only z-token & z-brain, wiki exists, rules omit z-mind/z-gate instructions
  const subDir1 = path.join(tempDir, 'preset-core');
  fs.mkdirSync(subDir1, { recursive: true });
  const coreExport = exportAgentConfig('cursor', subDir1, 'compact', { preset: 'core' });
  const coreMcp = JSON.parse(fs.readFileSync(path.join(subDir1, '.cursor', 'mcp.json'), 'utf8'));
  testAssert(
    JSON.stringify(Object.keys(coreMcp.mcpServers)) === JSON.stringify(['z-token', 'z-brain']),
    'cursor preset=core writes only z-token and z-brain MCP servers'
  );
  testAssert(fs.existsSync(path.join(subDir1, '.cursor', 'commands', 'wiki.md')), 'cursor preset=core writes wiki.md');
  const coreRules = fs.readFileSync(path.join(subDir1, '.cursorrules'), 'utf8');
  testAssert(!coreRules.includes('zmind_rules') && !coreRules.includes('zgate_review'), 'cursor preset=core rules omit inactive z-mind/z-gate instructions');
  testAssert(coreRules.length < 2000, `cursor preset=core rules stay <2000 chars (got: ${coreRules.length})`);
  testAssert(coreExport.plugins.length === 2, 'cursor preset=core returns selected plugins list');

  // 7b. Cursor preset=desktop: only z-vision, no wiki.md
  const subDir2 = path.join(tempDir, 'preset-desktop');
  fs.mkdirSync(subDir2, { recursive: true });
  exportAgentConfig('cursor', subDir2, 'compact', { preset: 'desktop' });
  const desktopMcp = JSON.parse(fs.readFileSync(path.join(subDir2, '.cursor', 'mcp.json'), 'utf8'));
  testAssert(
    JSON.stringify(Object.keys(desktopMcp.mcpServers)) === JSON.stringify(['z-vision']),
    'cursor preset=desktop writes only z-vision MCP server'
  );
  testAssert(!fs.existsSync(path.join(subDir2, '.cursor', 'commands', 'wiki.md')), 'cursor preset=desktop skips wiki.md');

  // 7c. Antigravity only=[z-token]: no z-brain hooks.json and no wiki.md
  const subDir3 = path.join(tempDir, 'only-token-agy');
  fs.mkdirSync(subDir3, { recursive: true });
  exportAgentConfig('antigravity', subDir3, 'compact', { only: ['z-token'] });
  const tokenAgyMcp = JSON.parse(fs.readFileSync(path.join(subDir3, '.agents', 'mcp_config.json'), 'utf8'));
  testAssert(
    JSON.stringify(Object.keys(tokenAgyMcp.mcpServers)) === JSON.stringify(['z-token']),
    'antigravity only=[z-token] registers only z-token MCP server'
  );
  testAssert(!fs.existsSync(path.join(subDir3, '.agents', 'hooks.json')), 'antigravity only=[z-token] skips z-brain hooks.json');
  testAssert(!fs.existsSync(path.join(subDir3, '.agents', 'workflows', 'wiki.md')), 'antigravity only=[z-token] skips wiki.md');

  // 7d. End-to-end CLI check: node bin/z-plugin.mjs init cursor --preset core
  const cliDir = path.join(tempDir, 'cli-init-core');
  fs.mkdirSync(cliDir, { recursive: true });
  const cliPath = path.resolve(__dirname, '..', 'bin', 'z-plugin.mjs');
  cp.execFileSync(process.execPath, [cliPath, 'init', 'cursor', '--preset', 'core'], { cwd: cliDir, stdio: 'pipe' });
  const cliMcp = JSON.parse(fs.readFileSync(path.join(cliDir, '.cursor', 'mcp.json'), 'utf8'));
  testAssert(
    JSON.stringify(Object.keys(cliMcp.mcpServers)) === JSON.stringify(PLUGIN_PRESETS.core),
    'CLI `z-plugin init cursor --preset core` configures only core MCP servers'
  );

  // 8. Cursor hooks: installed with z-token, merged with user hooks, idempotent, portable inside the repo
  const hooksDir = path.join(tempDir, 'cursor-hooks');
  fs.mkdirSync(path.join(hooksDir, '.cursor'), { recursive: true });
  fs.writeFileSync(
    path.join(hooksDir, '.cursor', 'hooks.json'),
    JSON.stringify({ version: 1, hooks: { stop: [{ command: 'echo user-stop' }], preCompact: [{ command: 'echo keep' }] } }),
    'utf8'
  );
  exportAgentConfig('cursor', hooksDir, 'compact', { preset: 'core' });
  exportAgentConfig('cursor', hooksDir, 'compact', { preset: 'core' });
  const cursorHooks = JSON.parse(fs.readFileSync(path.join(hooksDir, '.cursor', 'hooks.json'), 'utf8'));
  const ours = (entries) => (entries || []).filter((e) => String(e.command).includes('cursor-hook.mjs'));
  for (const event of ['beforeShellExecution', 'beforeReadFile', 'afterFileEdit', 'afterShellExecution', 'stop', 'sessionStart']) {
    testAssert(ours(cursorHooks.hooks[event]).length === 1, `cursor hooks: exactly one z-harness entry for ${event} after two installs`);
  }
  testAssert(
    cursorHooks.hooks.stop.some((e) => e.command === 'echo user-stop'),
    'cursor hooks: a user-defined stop hook is preserved'
  );
  testAssert(
    cursorHooks.hooks.preCompact?.[0]?.command === 'echo keep',
    'cursor hooks: an unrelated user event is preserved'
  );
  testAssert(
    ours(cursorHooks.hooks.stop)[0].loop_limit === 2 && !('failClosed' in ours(cursorHooks.hooks.stop)[0]),
    'cursor hooks: stop loop_limit is 2 and hooks stay fail-open'
  );

  const noTokenDir = path.join(tempDir, 'cursor-hooks-desktop');
  fs.mkdirSync(noTokenDir, { recursive: true });
  exportAgentConfig('cursor', noTokenDir, 'compact', { preset: 'desktop' });
  testAssert(!fs.existsSync(path.join(noTokenDir, '.cursor', 'hooks.json')), 'cursor hooks: not written when z-token is not selected');

  const insideRepo = generateCursorHooks(ROOT_DIR_FOR_TEST, ROOT_DIR_FOR_TEST);
  testAssert(
    insideRepo.hooks.stop[0].command === 'node plugins/z-token/scripts/cursor-hook.mjs',
    'cursor hooks: a script inside the project is written as a relative `node` command'
  );
  const outsideRepo = generateCursorHooks(ROOT_DIR_FOR_TEST, hooksDir);
  testAssert(
    outsideRepo.hooks.stop[0].command.includes(path.join('plugins', 'z-token', 'scripts', 'cursor-hook.mjs')) &&
      path.isAbsolute(outsideRepo.hooks.stop[0].command.replace(/^"?[^"]*node(?:\.exe)?"?\s+/, '').replace(/"/g, '')),
    'cursor hooks: a script outside the project keeps an absolute path'
  );

  console.log(`\n✅ Universal Agent Bridge & Bottlenecks Test Suite PASSED (${passed} assertions verified).\n`);
}

runTests().catch(err => {
  console.error('❌ Test failed:', err);
  process.exit(1);
}).finally(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {}
});
