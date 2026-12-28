/**
 * Universal Agent Bridge & MCP Configuration Exporter
 * Agent Engineering Operating System (AEOS)
 *
 * Enables ANY AI Coding Agent (Cursor, Claude Code, Windsurf, Cline, Roo Code,
 * Aider, Zed, Continue, Copilot, OpenHands) to leverage AEOS plugins seamlessly.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { ENGINEERING_RULES } from '../plugins/z-mind/scripts/lib/rules.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

export const SUPPORTED_AGENTS = ['cursor', 'claude', 'windsurf', 'cline', 'copilot', 'codex', 'qoder', 'antigravity'];

export const ALL_PLUGINS = ['z-token', 'z-brain', 'z-mind', 'z-gate', 'z-craft', 'z-vision', 'z-probe', 'z-crew', 'z-skill'];

export const PLUGIN_PRESETS = Object.freeze({
  core: ['z-token', 'z-brain'],
  quality: ['z-token', 'z-brain', 'z-mind', 'z-gate', 'z-probe', 'z-skill'],
  ui: ['z-token', 'z-brain', 'z-craft'],
  desktop: ['z-vision'],
  crew: ['z-token', 'z-brain', 'z-crew', 'z-skill'],
  full: [...ALL_PLUGINS]
});

const PLUGIN_COMPACT_RULES = Object.freeze({
  'z-token': '**Context Diet (`z-token`):** Prefer `outline`, `read_symbol`, and `search` over full file reads or unbounded grep.',
  'z-brain': '**Episodic Memory (`z-brain`):** Run `zbrain_fetch` or `zbrain_impact(brief: true)` before edits and `zbrain_harvest` after verified fixes.',
  'z-mind': '**Engineering Discipline (`z-mind`):** Enforce SOLID, TDD reproduction-first, and query `zmind_rules` / `zmind_audit` on demand.',
  'z-gate': '**Quality & Reuse Gate (`z-gate`):** Check `zgate_find_helpers` before writing utilities and run `zgate_review` before committing.',
  'z-craft': '**UI Craftsmanship (`z-craft`):** Enforce design tokens, 4-state UX matrix, and verify UI diffs via `zcraft_lint_ui`.',
  'z-vision': '**Desktop Vision (`z-vision`):** Use `zvision_windows`, `zvision_observe`, and `zvision_act` (`mode: "auto"`) with `confirm_sensitive` safety guards.',
  'z-probe': '**Risk & Test Matrix (`z-probe`):** Surface structural risks via `zprobe_surface` and compile falsification-first specs via `zprobe_testplan`.',
  'z-crew': '**Crew (`z-crew`):** Default Boss mode — auto-delegate `>=2`-file coding/review slices via `zcrew_dispatch` with worktrees.',
  'z-skill': '**Skill Router (`z-skill`):** Auto-select 1–3 complementary portable skills via `zskill_select` (L1 cards) before coding/reviewing; read L2 only on demand.'
});

function normalizePluginName(raw) {
  const norm = String(raw || '').trim().toLowerCase();
  if (!norm) return null;
  if (ALL_PLUGINS.includes(norm)) return norm;
  const prefixed = norm.startsWith('z-') ? norm : `z-${norm}`;
  if (ALL_PLUGINS.includes(prefixed)) return prefixed;
  throw new Error(`Unknown plugin '${raw}'. Valid plugins: ${ALL_PLUGINS.join(', ')}`);
}

/**
 * Resolve a deterministic ordered list of plugins from preset and/or explicit selection.
 * Defaults to all plugins when no filter options are supplied.
 */
export function resolvePluginSelection(options = {}) {
  const { preset, only, plugins } = options || {};
  const hasPreset = typeof preset === 'string' && preset.trim().length > 0;
  const rawList = only !== undefined ? only : plugins;
  const hasExplicit = Array.isArray(rawList)
    ? rawList.length > 0
    : typeof rawList === 'string' && rawList.trim().length > 0;

  if (!hasPreset && !hasExplicit) {
    return [...ALL_PLUGINS];
  }

  const chosen = new Set();

  if (hasPreset) {
    const key = preset.trim().toLowerCase() === 'all' ? 'full' : preset.trim().toLowerCase();
    const presetList = PLUGIN_PRESETS[key];
    if (!presetList) {
      throw new Error(`Unknown preset '${preset}'. Valid presets: ${Object.keys(PLUGIN_PRESETS).join(', ')}`);
    }
    for (const p of presetList) chosen.add(p);
  }

  if (hasExplicit) {
    const items = Array.isArray(rawList) ? rawList : rawList.split(',');
    for (const item of items) {
      const normalized = normalizePluginName(item);
      if (normalized) chosen.add(normalized);
    }
  }

  if (chosen.size === 0) {
    throw new Error(`No plugins selected. Valid presets: ${Object.keys(PLUGIN_PRESETS).join(', ')}`);
  }

  return ALL_PLUGINS.filter((p) => chosen.has(p));
}

const EDIT_TOOL_MATCHER = 'Edit|Write|MultiEdit|edit_file|write_file|write_to_file|create_file|search_replace|apply_patch|replace_file_content|multi_replace_file_content|multi_edit';

function resolvePluginScript(pluginName, rootDir = ROOT_DIR) {
  const local = path.join(rootDir, "plugins", pluginName, "scripts", "mcp-server.mjs");
  if (fs.existsSync(local)) return local;

  const home = os.homedir();
  const agy = path.join(home, ".gemini", "config", "plugins", pluginName, "scripts", "mcp-server.mjs");
  if (fs.existsSync(agy)) return agy;

  const zcode = path.join(home, ".zcode", "plugins", pluginName, "scripts", "mcp-server.mjs");
  if (fs.existsSync(zcode)) return zcode;

  return local;
}

export function resolveObserverScript(rootDir = ROOT_DIR) {
  const local = path.join(rootDir, "plugins", "z-brain", "scripts", "observe.mjs");
  if (fs.existsSync(local)) return local;

  const home = os.homedir();
  for (const dir of [".gemini/config/plugins", ".zcode/plugins", ".qoder/plugins"]) {
    const candidate = path.join(home, ...dir.split("/"), "z-brain", "scripts", "observe.mjs");
    if (fs.existsSync(candidate)) return candidate;
  }

  return local;
}

function quoteArg(value) {
  return /\s/.test(value) ? `"${value}"` : value;
}

function nodeCommand(scriptPath, ...extra) {
  return [process.execPath, scriptPath, ...extra].map(quoteArg).join(" ");
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}

function loadWikiCommandMarkdown(rootDir = ROOT_DIR) {
  const candidates = [
    path.join(rootDir, "plugins", "z-brain", "commands", "wiki.md"),
    path.join(os.homedir(), ".gemini", "config", "plugins", "z-brain", "commands", "wiki.md"),
    path.join(os.homedir(), ".zcode", "plugins", "z-brain", "commands", "wiki.md"),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      try {
        return fs.readFileSync(cand, "utf8");
      } catch {}
    }
  }
  return [
    "---",
    "description: Open, initialize, check, or sync the Repo Wiki and interactive architecture diagram.",
    'argument-hint: "[view|init|map|page <slug>|stale|sync|update]"',
    "---",
    "Execute the requested Repo Wiki action using `zbrain_wiki` (`view` with `open: true` by default, or `init|map|page|stale|sync|update`).",
    "",
  ].join("\n");
}

function writeSlashCommand(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
  return filePath;
}

function mergeMcpServers(filePath, servers) {
  const config = readJson(filePath) || {};
  config.mcpServers = { ...(config.mcpServers || {}), ...servers };
  writeJson(filePath, config);
}

function mergeHookEventList(list, groups) {
  const target = Array.isArray(list) ? list : [];
  for (const group of groups) {
    const commands = (group.hooks || []).map((h) => h.command || "").filter(Boolean);
    const already = target.some((existing) =>
      (existing.hooks || []).some((h) => commands.includes(h.command))
    );
    if (!already) target.push(group);
  }
  return target;
}

/**
 * Merge hook events into a Claude/Qoder/Codex-style `{ hooks: { Event: [...] } }` object.
 * Existing user hooks are preserved; ours are only appended once.
 */
function mergeHookEvents(config, hooks) {
  const target = config && typeof config === "object" ? config : {};
  target.hooks = target.hooks && typeof target.hooks === "object" ? target.hooks : {};
  for (const [event, groups] of Object.entries(hooks || {})) {
    target.hooks[event] = mergeHookEventList(target.hooks[event], groups);
  }
  return target;
}

/**
 * Antigravity keys hooks by group name: `{ "z-brain": { "PostToolUse": [...] } }`.
 */
function mergeNamedHookGroup(config, groupName, events) {
  const target = config && typeof config === "object" ? config : {};
  const group = target[groupName] && typeof target[groupName] === "object" ? target[groupName] : {};
  for (const [event, groups] of Object.entries(events)) {
    group[event] = mergeHookEventList(group[event], groups);
  }
  target[groupName] = group;
  return target;
}

export function resolveCursorHookScript(rootDir = ROOT_DIR) {
  const local = path.join(rootDir, "plugins", "z-token", "scripts", "cursor-hook.mjs");
  if (fs.existsSync(local)) return local;
  const home = os.homedir();
  for (const dir of [".gemini/config/plugins", ".zcode/plugins"]) {
    const candidate = path.join(home, ...dir.split("/"), "z-token", "scripts", "cursor-hook.mjs");
    if (fs.existsSync(candidate)) return candidate;
  }
  return local;
}

/**
 * Cursor runs project hooks from the project root, so a script that lives inside the project is
 * written as a relative `node <path>` (portable, committable). A script installed elsewhere keeps
 * the absolute node + script path, the same way the MCP entries do.
 */
function cursorHookCommand(scriptPath, targetDir) {
  if (targetDir) {
    const rel = path.relative(targetDir, scriptPath);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
      return `node ${quoteArg(rel.replace(/\\/g, "/"))}`;
    }
  }
  return nodeCommand(scriptPath);
}

/**
 * Hooks are fail-open on purpose (no `failClosed`): a crashed or missing hook must not block every
 * shell command. Permission hooks still always print a valid `permission` (see cursor-hook.mjs).
 */
export function generateCursorHooks(rootDir = ROOT_DIR, targetDir = null) {
  const command = cursorHookCommand(resolveCursorHookScript(rootDir), targetDir);
  const hook = { command, timeout: 10 };
  return {
    version: 1,
    hooks: {
      beforeShellExecution: [{ ...hook }],
      beforeReadFile: [{ ...hook }],
      afterFileEdit: [{ ...hook }],
      afterShellExecution: [{ ...hook }],
      afterMCPExecution: [{ ...hook }],
      stop: [{ ...hook, loop_limit: 2 }],
      sessionStart: [{ ...hook }],
    },
  };
}

export function mergeCursorHooks(existing, generated) {
  const base = existing && typeof existing === "object" ? existing : {};
  const hooks = base.hooks && typeof base.hooks === "object" ? { ...base.hooks } : {};
  const isOurs = (item) => String(item?.command || "").includes("cursor-hook.mjs");
  for (const [event, entries] of Object.entries(generated.hooks)) {
    const current = Array.isArray(hooks[event]) ? hooks[event] : [];
    hooks[event] = [...current.filter((item) => !isOurs(item)), ...entries];
  }
  return { ...base, version: 1, hooks };
}

export function writeCursorHooks(targetDir, rootDir = ROOT_DIR) {
  const hooksPath = path.join(targetDir, ".cursor", "hooks.json");
  fs.mkdirSync(path.dirname(hooksPath), { recursive: true });
  writeJson(hooksPath, mergeCursorHooks(readJson(hooksPath), generateCursorHooks(rootDir, targetDir)));
  return hooksPath;
}

export function generateHostHooks(rootDir = ROOT_DIR, timeout = 10) {
  const script = resolveObserverScript(rootDir);
  const record = nodeCommand(script, "record");
  const flush = nodeCommand(script, "flush", "--quiet");
  return {
    PostToolUse: [
      {
        matcher: EDIT_TOOL_MATCHER,
        hooks: [{ type: "command", command: record, timeout }]
      }
    ],
    SessionEnd: [
      {
        hooks: [{ type: "command", command: flush, timeout }]
      }
    ]
  };
}

function tomlString(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function mcpTomlBlocks(servers) {
  return Object.entries(servers)
    .map(([name, cfg]) => {
      const args = (cfg.args || []).map(tomlString).join(", ");
      return `[mcp_servers.${name}]\ncommand = ${tomlString(cfg.command)}\nargs = [${args}]\n`;
    })
    .join("\n");
}

export function generateMcpServerConfigs(rootDir = ROOT_DIR, selectedPlugins = null) {
  const nodeBin = process.execPath;
  const active = selectedPlugins ? resolvePluginSelection({ plugins: selectedPlugins }) : ALL_PLUGINS;
  const configs = {};
  for (const pluginName of active) {
    configs[pluginName] = {
      command: nodeBin,
      args: [resolvePluginScript(pluginName, rootDir)]
    };
  }
  return configs;
}

export function generateUniversalRules(mode = 'compact', selectedPlugins = null) {
  if (mode === 'full') {
    const ruleEntries = Object.entries(ENGINEERING_RULES);
    const header = `# AEOS Universal Agent Engineering Rules\n# Generated automatically from z-mind SSoT (Full Unabridged)\n\n`;

    let body = '';
    for (const [code, r] of ruleEntries) {
      body += `## [${code}] ${r.title}\n`;
      body += `- Category: ${r.category}\n`;
      if (r.tags && r.tags.length) {
        body += `- Tags: ${r.tags.join(', ')}\n`;
      }
      body += `- Invariant: ${r.summary}\n\n`;
    }

    return header + body;
  }

  const active = selectedPlugins ? resolvePluginSelection({ plugins: selectedPlugins }) : null;
  if (active && active.length < ALL_PLUGINS.length) {
    const lines = active.map((p) => `- ${PLUGIN_COMPACT_RULES[p]}`).filter(Boolean);
    const footerParts = [];
    if (active.includes('z-mind')) footerParts.push('query `zmind_rules(topic)` or `zmind_audit`');
    if (active.includes('z-gate')) footerParts.push('run `zgate_review` before committing');
    const footer = footerParts.length
      ? `\n> **Instruction to AI Agent:** Prefer active \`z-*\` MCP tools over raw dumps; ${footerParts.join(' and ')}.\n`
      : `\n> **Instruction to AI Agent:** Prefer active \`z-*\` MCP tools configured for this workspace.\n`;
    return `# AEOS Universal Engineering Invariants\n# Active Plugins: ${active.join(', ')}\n\n${lines.join('\n')}\n${footer}`;
  }

  // Default: Context Diet Compact Index (~300 tokens instead of ~6,500 tokens)
  return `# AEOS Universal Engineering Invariants
# Generated automatically from z-mind SSoT (Progressive Disclosure Mode)

Canonical invariants are strictly enforced via the \`z-mind\` and \`z-gate\` MCP servers:
- **Core & Invariants:** [R_CORE] SOLID & Deep Modules, [R_TDD] Bugfix Reproduction Test First, [R_NEV] Net Engineering Value & Deletion Test, [R_PERF] Zero-Waste Allocations, [R_PROOF] Level 3+ Empirical Verification, [R_REUSE] Asset-First Discovery, [R_GIT] Conventional Commits & Targeted Staging.
- **Languages & Frameworks:** [R_CSHARP], [R_NODE], [R_REACT], [R_TS], [R_WPF], [R_WINFORMS], [R_GO], [R_PY], [R_RUST], [R_PHP].
- **UI & Software Craftsmanship:** [R_ANTI_SLOP] Zero AI Slop & Token Discipline, [R_UX_MATRIX] 4-State UX (Default, Loading skeleton, Empty data, Error with retry).
- **Domain Invariants (ERP & WMS):** [R_DOMAIN_FIN] Accounting Period Lock, [R_DOMAIN_WMS] Two-Step Handover, [R_DOMAIN_INV] Physical Stock Sync.

> **Instruction to AI Agent:** Adhere to canonical invariants during execution. Fetch full invariant details, rationale, and examples dynamically on-demand using MCP tool \`mcp__z-mind__zmind_rules(topic: "<rule_or_topic>")\`. Audit plans or diffs via \`mcp__z-mind__zmind_audit\`.
`;
}

export function exportAgentConfig(agentName, targetDir = process.cwd(), mode = 'compact', options = {}) {
  const norm = String(agentName || '').trim().toLowerCase();
  const hasFilter = Boolean(options && (options.preset || options.only || options.plugins));
  const selectedPlugins = hasFilter ? resolvePluginSelection(options) : [...ALL_PLUGINS];
  const mcpServers = generateMcpServerConfigs(ROOT_DIR, selectedPlugins);
  const rulesContent = generateUniversalRules(mode, hasFilter ? selectedPlugins : null);
  const includeBrain = selectedPlugins.includes('z-brain');
  const wikiCommand = includeBrain ? loadWikiCommandMarkdown() : null;

  if (norm === 'cursor') {
    const cursorRulesPath = path.join(targetDir, '.cursorrules');
    fs.writeFileSync(cursorRulesPath, rulesContent, 'utf8');

    const cursorMcpDir = path.join(targetDir, '.cursor');
    if (!fs.existsSync(cursorMcpDir)) fs.mkdirSync(cursorMcpDir, { recursive: true });
    const cursorMcpPath = path.join(cursorMcpDir, 'mcp.json');
    fs.writeFileSync(cursorMcpPath, JSON.stringify({ mcpServers }, null, 2), 'utf8');

    const files = [cursorRulesPath, cursorMcpPath];
    if (selectedPlugins.includes("z-token")) {
      files.push(writeCursorHooks(targetDir, ROOT_DIR));
    }
    if (includeBrain) {
      files.push(writeSlashCommand(path.join(cursorMcpDir, 'commands', 'wiki.md'), wikiCommand));
    }
    return { agent: 'cursor', plugins: selectedPlugins, files };
  }

  if (norm === 'claude') {
    const claudeMdPath = path.join(targetDir, 'CLAUDE.md');
    fs.writeFileSync(claudeMdPath, rulesContent, 'utf8');

    const claudeMcpPath = path.join(targetDir, '.mcp.json');
    fs.writeFileSync(claudeMcpPath, JSON.stringify({ mcpServers }, null, 2), 'utf8');

    const files = [claudeMdPath, claudeMcpPath];
    if (includeBrain) {
      files.push(writeSlashCommand(path.join(targetDir, '.claude', 'commands', 'wiki.md'), wikiCommand));
    }
    return { agent: 'claude', plugins: selectedPlugins, files };
  }

  if (norm === 'windsurf') {
    const windsurfRulesPath = path.join(targetDir, '.windsurfrules');
    fs.writeFileSync(windsurfRulesPath, rulesContent, 'utf8');

    const windsurfMcpPath = path.join(targetDir, '.codeium_mcp.json');
    fs.writeFileSync(windsurfMcpPath, JSON.stringify({ mcpServers }, null, 2), 'utf8');

    const files = [windsurfRulesPath, windsurfMcpPath];
    if (includeBrain) {
      files.push(writeSlashCommand(path.join(targetDir, '.windsurf', 'workflows', 'wiki.md'), wikiCommand));
    }
    return { agent: 'windsurf', plugins: selectedPlugins, files };
  }

  if (norm === 'cline') {
    const clineMcpPath = path.join(targetDir, 'cline_mcp_settings.json');
    fs.writeFileSync(clineMcpPath, JSON.stringify({ mcpServers }, null, 2), 'utf8');
    return { agent: 'cline', plugins: selectedPlugins, files: [clineMcpPath] };
  }

  if (norm === 'copilot') {
    const githubDir = path.join(targetDir, '.github');
    if (!fs.existsSync(githubDir)) fs.mkdirSync(githubDir, { recursive: true });
    const copilotPath = path.join(githubDir, 'copilot-instructions.md');
    fs.writeFileSync(copilotPath, rulesContent, 'utf8');
    const files = [copilotPath];
    if (includeBrain) {
      files.push(writeSlashCommand(path.join(githubDir, 'prompts', 'wiki.prompt.md'), wikiCommand));
    }
    return { agent: 'copilot', plugins: selectedPlugins, files };
  }

  if (norm === 'codex') {
    const agentsPath = path.join(targetDir, 'AGENTS.md');
    fs.writeFileSync(agentsPath, rulesContent, 'utf8');

    const codexDir = path.join(targetDir, '.codex');
    if (!fs.existsSync(codexDir)) fs.mkdirSync(codexDir, { recursive: true });
    const configPath = path.join(codexDir, 'config.toml');
    const existing = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
    const missing = Object.entries(mcpServers).filter(([name]) => !existing.includes(`[mcp_servers.${name}]`));
    if (missing.length) {
      const blocks = mcpTomlBlocks(Object.fromEntries(missing));
      fs.writeFileSync(configPath, `${existing.trimEnd()}\n\n${blocks}`.trimStart(), 'utf8');
    }

    const files = [agentsPath, configPath];
    if (includeBrain) {
      const hooksPath = path.join(codexDir, 'hooks.json');
      writeJson(hooksPath, mergeHookEvents(readJson(hooksPath), generateHostHooks()));
      files.push(hooksPath);
    }

    return { agent: 'codex', plugins: selectedPlugins, files };
  }

  if (norm === 'qoder') {
    const agentsPath = path.join(targetDir, 'AGENTS.md');
    fs.writeFileSync(agentsPath, rulesContent, 'utf8');

    const settingsPath = path.join(targetDir, '.qoder', 'settings.json');
    const baseSettings = readJson(settingsPath) || {};
    const settings = includeBrain ? mergeHookEvents(baseSettings, generateHostHooks()) : baseSettings;
    settings.mcpServers = { ...(settings.mcpServers || {}), ...mcpServers };
    writeJson(settingsPath, settings);

    const files = [agentsPath, settingsPath];
    if (includeBrain) {
      files.push(writeSlashCommand(path.join(targetDir, '.qoder', 'commands', 'wiki.md'), wikiCommand));
    }
    return { agent: 'qoder', plugins: selectedPlugins, files };
  }

  if (norm === 'antigravity') {
    const agentsPath = path.join(targetDir, 'AGENTS.md');
    fs.writeFileSync(agentsPath, rulesContent, 'utf8');

    const agentsDir = path.join(targetDir, '.agents');
    if (!fs.existsSync(agentsDir)) fs.mkdirSync(agentsDir, { recursive: true });

    const files = [agentsPath];
    if (includeBrain) {
      const hooksPath = path.join(agentsDir, 'hooks.json');
      writeJson(hooksPath, mergeNamedHookGroup(readJson(hooksPath), 'z-brain', generateHostHooks()));
      files.push(hooksPath);
    }

    const mcpPath = path.join(agentsDir, 'mcp_config.json');
    mergeMcpServers(mcpPath, mcpServers);
    files.push(mcpPath);

    if (includeBrain) {
      files.push(writeSlashCommand(path.join(agentsDir, 'workflows', 'wiki.md'), wikiCommand));
    }
    return { agent: 'antigravity', plugins: selectedPlugins, files };
  }

  throw new Error(`Unsupported agent '${agentName}'. Supported: ${SUPPORTED_AGENTS.join(', ')}`);
}

// CLI Execution Support
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const rawArgs = process.argv.slice(2);
  const command = rawArgs[0] || 'list';

  if (command === 'list') {
    console.log('AEOS Universal Agent Bridge');
    console.log('Supported AI Coding Agents:', SUPPORTED_AGENTS.join(', '));
    console.log('Available Presets:', Object.keys(PLUGIN_PRESETS).join(', '));
    console.log('Available Plugins:', ALL_PLUGINS.join(', '));
    console.log('\nUsage:');
    console.log('  node tools/agent-bridge.mjs export <agent|all> [targetDir] [--preset <name>] [--only <csv>]');
  } else if (command === 'export') {
    const rest = rawArgs.slice(1);
    let preset = null;
    let only = null;
    const pos = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === '--preset' && rest[i + 1]) preset = rest[++i];
      else if (a.startsWith('--preset=')) preset = a.slice('--preset='.length);
      else if (a === '--only' && rest[i + 1]) only = rest[++i];
      else if (a.startsWith('--only=')) only = a.slice('--only='.length);
      else pos.push(a);
    }
    const target = pos[0] || 'all';
    const targetDir = pos[1] || process.cwd();
    const exportOpts = (preset || only) ? { preset, only } : {};
    if (target === 'all') {
      for (const a of SUPPORTED_AGENTS) {
        const res = exportAgentConfig(a, targetDir, 'compact', exportOpts);
        console.log(`[AEOS] Exported config for ${res.agent} (${res.plugins.join(', ')}): ${res.files.join(', ')}`);
      }
    } else {
      const res = exportAgentConfig(target, targetDir, 'compact', exportOpts);
      console.log(`[AEOS] Exported config for ${res.agent} (${res.plugins.join(', ')}): ${res.files.join(', ')}`);
    }
  }
}
