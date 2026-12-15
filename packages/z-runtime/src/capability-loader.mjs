/**
 * Capability loader: the only sanctioned way for one z-plugin to reach code in another plugin or in the
 * shared z-runtime package.
 *
 * Source of truth: packages/z-runtime/src/capability-loader.mjs. tools/sync-shared.mjs copies it into
 * each plugin as scripts/lib/capability-loader.mjs.
 *
 * A capability is resolved through the provider's z-plugin.manifest.json: `capabilities.provides[].id`
 * must match and `contract` names the default module (plugin-relative). Callers must also declare the
 * capability in their own `capabilities.requires` (enforced by test/coupling-test.mjs).
 *
 *   const outline = await loadCapability("capability:code-outline", { from: import.meta.url });
 *   const db = await loadCapability("capability:file-observer", { from: import.meta.url, module: "scripts/lib/db.mjs" });
 *   const harness = await loadRuntimeModule("harness-state.mjs", { from: import.meta.url });
 *
 * Both loaders return the module namespace, or null when the provider is not installed or fails to load.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MANIFEST = "z-plugin.manifest.json";
const moduleCache = new Map();

function hostRoots(kind) {
  const home = os.homedir();
  return [path.join(home, ".gemini", "config", kind), path.join(home, ".zcode", kind)];
}

function toDir(from) {
  const p = from.startsWith("file:") ? fileURLToPath(from) : from;
  return fs.existsSync(p) && fs.statSync(p).isDirectory() ? p : path.dirname(p);
}

/** Directory of the plugin that contains `from` (nearest ancestor holding z-plugin.manifest.json or plugin.json). */
export function findPluginRoot(from) {
  let dir = toDir(from);
  while (true) {
    if (fs.existsSync(path.join(dir, MANIFEST)) || fs.existsSync(path.join(dir, "plugin.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function unique(list) {
  return [...new Set(list.filter(Boolean).map((p) => path.resolve(p)))];
}

/** When `from` lives under packages/z-runtime, include the monorepo plugins/ directory. */
function monorepoPluginsRoot(from) {
  let dir = toDir(from);
  for (let i = 0; i < 6; i++) {
    if (path.basename(dir) === "z-runtime" && path.basename(path.dirname(dir)) === "packages") {
      const plugins = path.resolve(dir, "..", "..", "plugins");
      return fs.existsSync(plugins) ? plugins : null;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** Plugin roots searched in order: siblings of the caller, monorepo plugins/, Z_PLUGIN_ROOTS, host install dirs. */
export function pluginSearchRoots(from) {
  const own = findPluginRoot(from);
  const extra = (process.env.Z_PLUGIN_ROOTS || "").split(path.delimiter);
  return unique([own && path.dirname(own), monorepoPluginsRoot(from), ...extra, ...hostRoots("plugins")]).filter((r) =>
    fs.existsSync(r)
  );
}

function readManifest(pluginDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(pluginDir, MANIFEST), "utf8"));
  } catch {
    return null;
  }
}

/** Absolute path of the module implementing `capabilityId`, or null. */
export function locateCapability(capabilityId, { from, module } = {}) {
  for (const root of pluginSearchRoots(from)) {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pluginDir = path.join(root, entry.name);
      const provided = readManifest(pluginDir)?.capabilities?.provides?.find((c) => c.id === capabilityId);
      if (!provided) continue;
      const rel = module || provided.contract;
      if (!rel) continue;
      const file = path.join(pluginDir, rel);
      if (fs.existsSync(file)) return file;
    }
  }
  return null;
}

/** Absolute path of a z-runtime module (packages/z-runtime/src/<name>), or null. */
export function locateRuntimeModule(name, { from } = {}) {
  const own = findPluginRoot(from);
  const roots = unique([own && path.join(own, "..", "..", "packages"), ...hostRoots("packages")]);
  for (const root of roots) {
    const file = path.join(root, "z-runtime", "src", name);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

async function importCached(file) {
  if (!file) return null;
  if (!moduleCache.has(file)) {
    moduleCache.set(file, import(pathToFileURL(file).href).catch(() => null));
  }
  return moduleCache.get(file);
}

export function loadCapability(capabilityId, options = {}) {
  return importCached(locateCapability(capabilityId, options));
}

export function loadRuntimeModule(name, options = {}) {
  return importCached(locateRuntimeModule(name, options));
}
