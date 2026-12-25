// Cross-plugin coupling contract. Plugins reach other plugins and the shared z-runtime package only
// through scripts/lib/capability-loader.mjs:
//   1. no hard-coded paths into a sibling plugin (`../../../z-token/...`, `"z-gate", "scripts"`),
//   2. no hard-coded paths into packages/z-runtime (use loadRuntimeModule),
//   3. every loadCapability("capability:x") is declared in the caller's `capabilities.requires`,
//   4. every required capability is provided by a plugin with a `contract` module that exists.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pluginsDir = path.join(root, "plugins");
const GENERATED = new Set(["capability-loader.mjs", "linked-worktree.mjs", "mcp-stdio.mjs", "sqlite-store.mjs"]);
const plugins = fs.readdirSync(pluginsDir).filter((d) => fs.existsSync(path.join(pluginsDir, d, "z-plugin.manifest.json")));
const manifests = Object.fromEntries(
  plugins.map((p) => [p, JSON.parse(fs.readFileSync(path.join(pluginsDir, p, "z-plugin.manifest.json"), "utf8"))])
);

const SIBLING_RELATIVE = /(?:\.\.\/)+(z-[a-z]+)\//g;
const SIBLING_SEGMENT = /["'](z-[a-z]+)["']\s*,\s*["'](?:scripts|skills|rules)["']/g;
const RUNTIME_PATH = /packages\/z-runtime|["']packages["']\s*,\s*["']z-runtime["']/;
const LOAD_CAPABILITY = /loadCapability\(\s*["'](capability:[\w-]+)["']/g;

let failures = 0;
const fail = (msg) => {
  failures++;
  console.error("  FAIL", msg);
};

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".mjs") && !GENERATED.has(entry.name)) out.push(full);
  }
  return out;
}

const providers = new Map();
for (const plugin of plugins) {
  for (const cap of manifests[plugin].capabilities?.provides || []) providers.set(cap.id, { plugin, contract: cap.contract });
}

let loads = 0;
for (const plugin of plugins) {
  const required = new Set((manifests[plugin].capabilities?.requires || []).map((r) => r.id));
  for (const file of walk(path.join(pluginsDir, plugin, "scripts"))) {
    const rel = path.relative(root, file);
    const text = fs.readFileSync(file, "utf8");
    for (const rx of [SIBLING_RELATIVE, SIBLING_SEGMENT]) {
      for (const m of text.matchAll(rx)) {
        if (m[1] !== plugin && plugins.includes(m[1])) fail(`${rel}: hard-coded path into ${m[1]}; use loadCapability()`);
      }
    }
    if (RUNTIME_PATH.test(text)) fail(`${rel}: hard-coded packages/z-runtime path; use loadRuntimeModule()`);
    for (const m of text.matchAll(LOAD_CAPABILITY)) {
      loads++;
      if (!required.has(m[1])) fail(`${rel}: loadCapability("${m[1]}") is not declared in plugins/${plugin}/z-plugin.manifest.json requires`);
    }
  }
  for (const id of required) {
    const provider = providers.get(id);
    if (!provider) fail(`${plugin} requires ${id}, which no plugin provides`);
    else if (!provider.contract) fail(`${provider.plugin} provides ${id} without a contract module`);
    else if (!fs.existsSync(path.join(pluginsDir, provider.plugin, provider.contract))) fail(`${provider.plugin} contract missing: ${provider.contract}`);
  }
}

if (failures) {
  console.error(`FAIL: ${failures} coupling violation(s)`);
  process.exit(1);
}
console.log(`PASS: ${loads} capability loads, all declared; no hard-coded cross-plugin or runtime paths`);
