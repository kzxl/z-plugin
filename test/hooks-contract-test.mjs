// Hook config integrity for the 3 host formats:
//  - Antigravity (`plugins/<p>/hooks.json`)
//  - ZCode (`plugins/<p>/hooks/zcode-hooks.json`, process handlers; declared in .zcode-plugin/plugin.json)
//  - Claude Code (`plugins/<p>/hooks/hooks.json`, command handlers; default plugin discovery)
// Behavioural pins live in antigravity-hooks-test.mjs; this test guards structure and script existence.
//   - every referenced script exists inside the plugin,
//   - Antigravity commands are `node ./scripts/...`; ZCode commands use `${CLAUDE_PLUGIN_ROOT}/scripts/...`,
//   - timeouts stay within the host budget (<= 10s); opt-in guards (`enabled: false`) are validated too.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pluginsDir = path.join(root, "plugins");
const MAX_TIMEOUT_MS = 10000;
let failures = 0;
let checked = 0;

function check(cond, msg) {
  checked++;
  if (!cond) {
    failures++;
    console.error("  FAIL", msg);
  }
}

function handlersOf(entries) {
  return (entries || []).flatMap((entry) => (Array.isArray(entry.hooks) ? entry.hooks : [entry]));
}

function checkAntigravity(plugin, file) {
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const [guard, events] of Object.entries(config)) {
    const eventNames = Object.keys(events).filter((k) => k !== "enabled");
    for (const event of eventNames) {
      for (const h of handlersOf(events[event])) {
        const m = /^node \.\/(scripts\/[\w./-]+\.mjs)\b/.exec(h.command || "");
        check(Boolean(m), `${plugin} ${event}: Antigravity command must be "node ./scripts/<file>.mjs" (got ${h.command})`);
        if (m) check(fs.existsSync(path.join(pluginsDir, plugin, m[1])), `${plugin} ${event}: missing script ${m[1]}`);
        check(typeof h.timeout === "number" && h.timeout * 1000 <= MAX_TIMEOUT_MS, `${plugin} ${event}: timeout must be <= ${MAX_TIMEOUT_MS / 1000}s`);
      }
    }
  }
}

function checkZcode(plugin, file) {
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const [event, entries] of Object.entries(config.hooks || {})) {
    for (const h of handlersOf(entries)) {
      const script = (h.args || [])[0] || "";
      const m = /^\$\{CLAUDE_PLUGIN_ROOT\}\/(scripts\/[\w./-]+\.mjs)$/.exec(script);
      check(h.type === "process" && h.command === "node", `${plugin} ${event}: ZCode handler must be a node process`);
      check(Boolean(m), `${plugin} ${event}: first arg must be \${CLAUDE_PLUGIN_ROOT}/scripts/<file>.mjs (got ${script})`);
      if (m) check(fs.existsSync(path.join(pluginsDir, plugin, m[1])), `${plugin} ${event}: missing script ${m[1]}`);
      check(typeof h.timeoutMs === "number" && h.timeoutMs <= MAX_TIMEOUT_MS, `${plugin} ${event}: timeoutMs must be <= ${MAX_TIMEOUT_MS}`);
    }
  }
}

function checkClaude(plugin, file) {
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const [event, entries] of Object.entries(config.hooks || {})) {
    for (const h of handlersOf(entries)) {
      const m = /^node "?\$\{CLAUDE_PLUGIN_ROOT\}\/(scripts\/[\w./-]+\.mjs)"?/.exec(h.command || "");
      check(h.type === "command", `${plugin} ${event}: Claude handler must be a command hook`);
      check(Boolean(m), `${plugin} ${event}: Claude command must invoke \${CLAUDE_PLUGIN_ROOT}/scripts/<file>.mjs (got ${h.command})`);
      if (m) check(fs.existsSync(path.join(pluginsDir, plugin, m[1])), `${plugin} ${event}: missing script ${m[1]}`);
      check(Number.isInteger(h.timeout) && h.timeout * 1000 <= MAX_TIMEOUT_MS, `${plugin} ${event}: timeout must be <= ${MAX_TIMEOUT_MS / 1000}s`);
    }
  }
}

for (const plugin of fs.readdirSync(pluginsDir)) {
  const agy = path.join(pluginsDir, plugin, "hooks.json");
  const zcode = path.join(pluginsDir, plugin, "hooks", "zcode-hooks.json");
  const claude = path.join(pluginsDir, plugin, "hooks", "hooks.json");
  if (fs.existsSync(agy)) checkAntigravity(plugin, agy);
  if (fs.existsSync(zcode)) checkZcode(plugin, zcode);
  if (fs.existsSync(claude)) checkClaude(plugin, claude);
}

if (failures) {
  console.error(`FAIL: ${failures}/${checked} hook config checks failed`);
  process.exit(1);
}
console.log(`PASS: ${checked} hook config checks across Antigravity, ZCode and Claude formats`);
