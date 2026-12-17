#!/usr/bin/env node
/**
 * Single Source of Truth (SSoT) Manifest Compiler
 * Reads each plugin's `z-plugin.manifest.json` (Manifest v2) and compiles/syncs
 * the platform-specific manifests:
 *  - `plugin.json` (Antigravity 2.0 format)
 *  - `.zcode-plugin/plugin.json` (ZCode format)
 *  - `.claude-plugin/plugin.json`, `.mcp.json`, `hooks/hooks.json` (Claude Code format)
 *  - `.claude-plugin/marketplace.json` (Claude Code marketplace at repo root)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const pluginsDir = path.join(root, "plugins");

console.log("[MANIFEST-COMPILER] Compiling platform manifests from Manifest v2 SSoT...");

const pluginFolders = fs.readdirSync(pluginsDir).filter(f => fs.statSync(path.join(pluginsDir, f)).isDirectory());
let compiledCount = 0;

function toClaudeHookCommand(handler) {
  const shellQuote = (token) => (/^[A-Za-z0-9_./:=+-]+$/.test(token) ? token : `"${token}"`);
  const bin = handler.command || "node";
  const args = Array.isArray(handler.args) ? handler.args : [];
  return [shellQuote(bin), ...args.map(shellQuote)].join(" ");
}

function convertToClaudeHooks(sourceHooks) {
  const events = {};
  for (const [event, entries] of Object.entries(sourceHooks || {})) {
    const convertedEntries = [];
    for (const entry of entries || []) {
      const handlers = (Array.isArray(entry?.hooks) ? entry.hooks : [entry])
        .filter((h) => h && h.type === "process" && Array.isArray(h.args) && h.args.length > 0)
        .map((h) => {
          const out = { type: "command", command: toClaudeHookCommand(h) };
          if (typeof h.timeoutMs === "number") out.timeout = Math.max(1, Math.ceil(h.timeoutMs / 1000));
          return out;
        });
      if (handlers.length === 0) continue;
      const converted = {};
      if (typeof entry.matcher === "string") converted.matcher = entry.matcher;
      converted.hooks = handlers;
      convertedEntries.push(converted);
    }
    if (convertedEntries.length > 0) events[event] = convertedEntries;
  }
  return Object.keys(events).length > 0 ? { hooks: events } : null;
}

function compileClaudePlugin(pDir, { id, version, description, author }) {
  const claudeDir = path.join(pDir, ".claude-plugin");
  fs.mkdirSync(claudeDir, { recursive: true });

  fs.writeFileSync(
    path.join(pDir, ".mcp.json"),
    JSON.stringify(
      {
        mcpServers: {
          [id]: {
            command: "node",
            args: ["${CLAUDE_PLUGIN_ROOT}/scripts/mcp-server.mjs"],
          },
        },
      },
      null,
      2
    ) + "\n",
    "utf8"
  );

  const zcodeHooksPath = path.join(pDir, "hooks", "zcode-hooks.json");
  const claudeHooksPath = path.join(pDir, "hooks", "hooks.json");
  const claudeHooks = fs.existsSync(zcodeHooksPath)
    ? convertToClaudeHooks(JSON.parse(fs.readFileSync(zcodeHooksPath, "utf8")).hooks)
    : null;
  if (claudeHooks) {
    fs.mkdirSync(path.dirname(claudeHooksPath), { recursive: true });
    fs.writeFileSync(claudeHooksPath, JSON.stringify(claudeHooks, null, 2) + "\n", "utf8");
  } else if (fs.existsSync(claudeHooksPath)) {
    fs.rmSync(claudeHooksPath);
  }

  const manifest = {
    name: id,
    version,
    description,
    author: typeof author === "string" ? { name: author } : (author?.name ? { name: author.name } : { name: "kzxl" }),
    mcpServers: "./.mcp.json",
  };

  fs.writeFileSync(path.join(claudeDir, "plugin.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
}

function compileClaudeMarketplace(root) {
  const mktPath = path.join(root, "marketplace.json");
  if (!fs.existsSync(mktPath)) return;
  const mkt = JSON.parse(fs.readFileSync(mktPath, "utf8"));
  const ownerName = mkt.owner?.name || "kzxl";
  const claudeMarketplace = {
    name: mkt.name || "z-plugin",
    description: "Zero-dependency MCP toolkit: compact context, episodic memory, engineering discipline, safety gates, adversarial probing, UI craft and desktop vision.",
    owner: { name: ownerName },
    plugins: (mkt.plugins || []).map((p) => ({
      name: p.name,
      version: p.version,
      description: p.description,
      author: { name: ownerName },
      source: p.source,
    })),
  };
  const claudeDir = path.join(root, ".claude-plugin");
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(path.join(claudeDir, "marketplace.json"), JSON.stringify(claudeMarketplace, null, 2) + "\n", "utf8");
}

for (const dirName of pluginFolders) {
  const pDir = path.join(pluginsDir, dirName);
  const ssotPath = path.join(pDir, "z-plugin.manifest.json");

  if (!fs.existsSync(ssotPath)) {
    console.warn(`  [WARN] Skipping ${dirName}: No z-plugin.manifest.json found.`);
    continue;
  }

  const ssot = JSON.parse(fs.readFileSync(ssotPath, "utf8"));
  const { id, name, version, description, author } = ssot;

  // 1. Compile/Sync Antigravity plugin.json
  const agyPath = path.join(pDir, "plugin.json");
  let agy = {};
  if (fs.existsSync(agyPath)) {
    try { agy = JSON.parse(fs.readFileSync(agyPath, "utf8")); } catch {}
  }
  agy.name = id;
  agy.displayName = agy.displayName || name;
  agy.description = description;
  agy.version = version;
  if (typeof author === "string") {
    agy.author = author;
  } else if (author?.name) {
    agy.author = author.name;
  }
  fs.writeFileSync(agyPath, JSON.stringify(agy, null, 2) + "\n", "utf8");

  // 2. Compile/Sync ZCode .zcode-plugin/plugin.json
  const zcodeDir = path.join(pDir, ".zcode-plugin");
  if (!fs.existsSync(zcodeDir)) fs.mkdirSync(zcodeDir, { recursive: true });
  const zcodePath = path.join(zcodeDir, "plugin.json");
  let zcode = {};
  if (fs.existsSync(zcodePath)) {
    try { zcode = JSON.parse(fs.readFileSync(zcodePath, "utf8")); } catch {}
  }
  zcode.name = id;
  zcode.version = version;
  zcode.description = description;
  zcode.author = typeof author === "string" ? { name: author } : (author || { name: "kzxl" });
  fs.writeFileSync(zcodePath, JSON.stringify(zcode, null, 2) + "\n", "utf8");

  // 3. Compile/Sync Claude Code plugin manifest + MCP config + converted hooks
  compileClaudePlugin(pDir, { id, version, description, author });

  console.log(`  ✓ Compiled manifests for '${id}' (v${version})`);
  compiledCount++;
}

compileClaudeMarketplace(root);

console.log(`\n[SUCCESS] Successfully compiled platform manifests for ${compiledCount} core plugins from Manifest v2 SSoT!`);
