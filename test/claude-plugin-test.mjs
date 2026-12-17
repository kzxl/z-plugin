// Claude Code plugin compatibility contract: marketplace manifest, per-plugin manifest,
// .mcp.json server wiring, and Claude-format hooks converted from the ZCode hooks source.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

let failures = 0;
function ok(cond, msg) {
  if (!cond) {
    failures++;
    console.error("FAIL:", msg);
  } else {
    console.log("  ok  ", msg);
  }
}

console.log("z-plugin: Claude Code plugin compatibility tests");

const rootPkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const sourceMarketplace = JSON.parse(fs.readFileSync(path.join(root, "marketplace.json"), "utf8"));
const claudeMarketplacePath = path.join(root, ".claude-plugin", "marketplace.json");
ok(fs.existsSync(claudeMarketplacePath), ".claude-plugin/marketplace.json exists");
const claudeMarketplace = JSON.parse(fs.readFileSync(claudeMarketplacePath, "utf8"));

ok(claudeMarketplace.name === sourceMarketplace.name, "Claude marketplace name matches marketplace.json");
ok(typeof claudeMarketplace.description === "string" && claudeMarketplace.description.length > 0, "Claude marketplace declares description");
ok(claudeMarketplace.owner?.name === "kzxl", "Claude marketplace declares owner.name");
ok(Array.isArray(claudeMarketplace.plugins) && claudeMarketplace.plugins.length === sourceMarketplace.plugins.length, "Claude marketplace lists every plugin");

for (const sourceEntry of sourceMarketplace.plugins) {
  const pName = sourceEntry.name;
  const pDir = path.join(root, "plugins", pName);
  const entry = claudeMarketplace.plugins.find((p) => p.name === pName);
  ok(Boolean(entry), `${pName}: present in Claude marketplace`);
  ok(entry?.source === sourceEntry.source, `${pName}: marketplace source matches (${sourceEntry.source})`);
  ok(entry?.version === rootPkg.version, `${pName}: marketplace entry version matches ${rootPkg.version}`);
  ok(entry?.description === sourceEntry.description, `${pName}: marketplace description matches`);

  const manifestPath = path.join(pDir, ".claude-plugin", "plugin.json");
  ok(fs.existsSync(manifestPath), `${pName}: .claude-plugin/plugin.json exists`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  ok(manifest.name === pName, `${pName}: plugin.json name matches`);
  ok(manifest.version === rootPkg.version, `${pName}: plugin.json version matches ${rootPkg.version}`);
  ok(typeof manifest.description === "string" && manifest.description.length > 0, `${pName}: plugin.json declares description`);
  ok(manifest.author?.name, `${pName}: plugin.json declares author.name`);

  // MCP wiring
  ok(manifest.mcpServers === "./.mcp.json", `${pName}: plugin.json points mcpServers to ./.mcp.json`);
  const mcpPath = path.join(pDir, ".mcp.json");
  ok(fs.existsSync(mcpPath), `${pName}: .mcp.json exists`);
  const mcp = JSON.parse(fs.readFileSync(mcpPath, "utf8"));
  const server = mcp.mcpServers?.[pName];
  ok(server?.command === "node", `${pName}: .mcp.json server command is node`);
  ok(server?.args?.[0] === "${CLAUDE_PLUGIN_ROOT}/scripts/mcp-server.mjs", `${pName}: .mcp.json uses \${CLAUDE_PLUGIN_ROOT} server entry`);
  ok(fs.existsSync(path.join(pDir, "scripts", "mcp-server.mjs")), `${pName}: scripts/mcp-server.mjs exists`);

  // Hooks: Claude reads hooks/hooks.json (command format); ZCode keeps hooks/zcode-hooks.json (process format).
  const zcodeHooksPath = path.join(pDir, "hooks", "zcode-hooks.json");
  const claudeHooksPath = path.join(pDir, "hooks", "hooks.json");
  const zcodeHooks = fs.existsSync(zcodeHooksPath) ? JSON.parse(fs.readFileSync(zcodeHooksPath, "utf8")).hooks || {} : {};
  const zcodeEvents = Object.entries(zcodeHooks).filter(([, entries]) =>
    (entries || []).some((e) => (Array.isArray(e.hooks) ? e.hooks : [e]).some((h) => h?.type === "process" && Array.isArray(h.args)))
  );

  if (zcodeEvents.length === 0) {
    ok(!fs.existsSync(claudeHooksPath), `${pName}: no stale Claude hooks/hooks.json when ZCode hooks are empty`);
    continue;
  }

  ok(!manifest.hooks, `${pName}: relies on default hooks/hooks.json discovery (no custom hooks field)`);
  ok(fs.existsSync(claudeHooksPath), `${pName}: hooks/hooks.json exists for Claude Code`);
  const claudeHooks = JSON.parse(fs.readFileSync(claudeHooksPath, "utf8")).hooks || {};
  ok(
    JSON.stringify(Object.keys(claudeHooks).sort()) === JSON.stringify(zcodeEvents.map(([event]) => event).sort()),
    `${pName}: Claude hook events match ZCode hook events`
  );

  for (const [event, entries] of Object.entries(claudeHooks)) {
    const zcodeEntries = zcodeHooks[event] || [];
    const zcodeMatchers = zcodeEntries.map((e) => e.matcher).filter(Boolean);
    const claudeMatchers = entries.map((e) => e.matcher).filter(Boolean);
    ok(JSON.stringify(claudeMatchers) === JSON.stringify(zcodeMatchers), `${pName} ${event}: matchers match ZCode hooks`);
    ok(Array.isArray(entries) && entries.length > 0, `${pName} ${event}: has hook entries`);
    for (const entry of entries || []) {
      ok(Array.isArray(entry.hooks) && entry.hooks.length > 0, `${pName} ${event}: entry has handlers`);
      for (const handler of entry.hooks || []) {
        ok(handler.type === "command", `${pName} ${event}: hook type is "command"`);
        ok(typeof handler.command === "string" && handler.command.startsWith("node "), `${pName} ${event}: hook command invokes node`);
        const scriptMatch = /\$\{CLAUDE_PLUGIN_ROOT\}\/(scripts\/[\w./-]+\.mjs)/.exec(handler.command || "");
        ok(Boolean(scriptMatch), `${pName} ${event}: hook command references \${CLAUDE_PLUGIN_ROOT} script`);
        if (scriptMatch) ok(fs.existsSync(path.join(pDir, scriptMatch[1])), `${pName} ${event}: script ${scriptMatch[1]} exists`);
        ok(Number.isInteger(handler.timeout) && handler.timeout >= 1 && handler.timeout <= 10, `${pName} ${event}: timeout is 1..10 seconds`);
        ok(!("args" in handler) && !("timeoutMs" in handler), `${pName} ${event}: no ZCode-only fields leaked`);
      }
    }
  }
}

if (failures > 0) {
  console.error(`\nFAIL: ${failures} Claude Code compatibility checks failed`);
  process.exit(1);
}
console.log("\nall Claude Code plugin compatibility checks passed!");
