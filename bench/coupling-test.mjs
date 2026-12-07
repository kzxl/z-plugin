// Cross-plugin coupling contract: every runtime reference from one plugin's scripts into a sibling
// plugin directory must be declared as a `capabilities.requires` entry for a capability that the
// sibling `provides` (z-plugin.manifest.json). Undeclared coupling breaks standalone installs.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pluginsDir = path.join(root, "plugins");
const plugins = fs.readdirSync(pluginsDir).filter((d) => fs.existsSync(path.join(pluginsDir, d, "z-plugin.manifest.json")));
const manifests = Object.fromEntries(
  plugins.map((p) => [p, JSON.parse(fs.readFileSync(path.join(pluginsDir, p, "z-plugin.manifest.json"), "utf8"))])
);

const RELATIVE_REF = /(?:\.\.\/)+(z-[a-z]+)\//g;
const SEGMENT_REF = /["'](z-[a-z]+)["']\s*,\s*["'](?:scripts|skills|rules)["']/g;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".mjs")) out.push(full);
  }
  return out;
}

function findReferences(plugin) {
  const scriptsDir = path.join(pluginsDir, plugin, "scripts");
  if (!fs.existsSync(scriptsDir)) return [];
  const refs = [];
  for (const file of walk(scriptsDir)) {
    const text = fs.readFileSync(file, "utf8");
    for (const rx of [RELATIVE_REF, SEGMENT_REF]) {
      for (const m of text.matchAll(rx)) {
        if (m[1] !== plugin && plugins.includes(m[1])) refs.push({ target: m[1], file: path.relative(root, file) });
      }
    }
  }
  return refs;
}

let failures = 0;
let edges = 0;
for (const plugin of plugins) {
  const required = new Set((manifests[plugin].capabilities?.requires || []).map((r) => r.id));
  const seen = new Set();
  for (const ref of findReferences(plugin)) {
    const key = `${plugin}->${ref.target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges++;
    const provided = (manifests[ref.target].capabilities?.provides || []).map((c) => c.id);
    const declared = provided.some((id) => required.has(id));
    console.log(`  ${declared ? "ok  " : "FAIL"} ${key} (${ref.file})`);
    if (!declared) {
      failures++;
      console.error(`       declare one of [${provided.join(", ")}] in plugins/${plugin}/z-plugin.manifest.json capabilities.requires`);
    }
  }
}

if (failures) {
  console.error(`FAIL: ${failures} undeclared cross-plugin reference(s)`);
  process.exit(1);
}
console.log(`PASS: all ${edges} cross-plugin references are declared as capability requirements`);
