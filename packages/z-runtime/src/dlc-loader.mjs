/**
 * Z-Runtime Workspace-Scoped DLC Extension Loader
 * Discovers installed `extensions/dlc-*` packages, honors `.project-rule.md` `extensions:` filters,
 * and loads rules, synonyms, concepts, and gateChecks without duplicating directory scans across plugins.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_RULE_FILE = '.project-rule.md';

/**
 * Parses `extensions:` from `<cwd>/.project-rule.md`.
 * Returns:
 *   - `null`: absent or `all` / `*` (allow all installed DLCs)
 *   - `Set<string>`: explicit allow-list (empty Set when `[]` or `none`)
 */
export function parseWorkspaceExtensions(cwd = process.cwd()) {
  if (!cwd) return null;
  const ruleFile = path.join(path.resolve(cwd), PROJECT_RULE_FILE);
  if (!fs.existsSync(ruleFile)) return null;

  let text = '';
  try {
    text = fs.readFileSync(ruleFile, 'utf8');
  } catch {
    return null;
  }

  const m = text.match(/^[ \t]*extensions\s*:\s*(.+)$/im);
  if (!m) return null;

  let raw = m[1].split('#')[0].trim();
  if (!raw || /^(?:all|\*|"\*"|'\*')$/i.test(raw)) return null;
  if (/^(?:none|false|\[\s*\])$/i.test(raw)) return new Set();

  if (raw.startsWith('[') && raw.endsWith(']')) {
    raw = raw.slice(1, -1).trim();
    if (!raw) return new Set();
  }

  const ids = raw
    .split(',')
    .map((item) => item.trim().replace(/^["']|["']$/g, '').toLowerCase())
    .filter(Boolean);

  if (ids.includes('all') || ids.includes('*')) return null;
  if (ids.length === 0 || (ids.length === 1 && ids[0] === 'none')) return new Set();
  return new Set(ids);
}

function candidateExtensionDirs(extraDirs = []) {
  const home = os.homedir();
  const candidates = [
    ...extraDirs,
    path.resolve(__dirname, '..', '..', '..', 'extensions'),
    path.resolve(home, '.gemini', 'config', 'extensions'),
    path.resolve(home, '.zcode', 'extensions'),
  ];
  const unique = [];
  const seen = new Set();
  for (const dir of candidates) {
    if (!dir) continue;
    const resolved = path.resolve(dir);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);
    if (fs.existsSync(resolved)) unique.push(resolved);
  }
  return unique;
}

export function discoverDlcExtensions({ cwd = process.cwd(), extraDirs = [] } = {}) {
  const allowed = parseWorkspaceExtensions(cwd);
  if (allowed && allowed.size === 0) return [];

  const results = [];
  const seenIds = new Set();

  for (const extDir of candidateExtensionDirs(extraDirs)) {
    let entries = [];
    try {
      entries = fs.readdirSync(extDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory() || !ent.name.startsWith('dlc-')) continue;
      const dir = path.join(extDir, ent.name);
      const manifestPath = path.join(dir, 'z-plugin.manifest.json');
      if (!fs.existsSync(manifestPath)) continue;
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const id = String(manifest.id || ent.name).toLowerCase();
        if (seenIds.has(id)) continue;
        if (allowed && !allowed.has(id) && !allowed.has(ent.name.toLowerCase())) continue;
        seenIds.add(id);
        results.push({ id, dir, manifest });
      } catch {}
    }
  }
  return results;
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function loadDlcRules({ cwd = process.cwd(), extraDirs = [] } = {}) {
  const merged = {};
  for (const ext of discoverDlcExtensions({ cwd, extraDirs })) {
    const rels = ext.manifest?.contributions?.rules;
    const list = Array.isArray(rels) ? rels : typeof rels === 'string' ? [rels] : [];
    for (const rel of list) {
      const data = readJsonSafe(path.resolve(ext.dir, rel));
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        Object.assign(merged, data);
      }
    }
  }
  return merged;
}

export function loadDlcSynonyms({ cwd = process.cwd(), extraDirs = [] } = {}) {
  const merged = {};
  for (const ext of discoverDlcExtensions({ cwd, extraDirs })) {
    const rel = ext.manifest?.contributions?.synonyms;
    if (!rel) continue;
    const data = readJsonSafe(path.resolve(ext.dir, rel));
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      Object.assign(merged, data);
    }
  }
  return merged;
}

export function loadDlcConcepts({ cwd = process.cwd(), extraDirs = [] } = {}) {
  const merged = [];
  for (const ext of discoverDlcExtensions({ cwd, extraDirs })) {
    const rel = ext.manifest?.contributions?.concepts;
    if (!rel) continue;
    const data = readJsonSafe(path.resolve(ext.dir, rel));
    if (Array.isArray(data)) {
      merged.push(...data);
    }
  }
  return merged;
}

export async function loadDlcGateChecks({ cwd = process.cwd(), extraDirs = [] } = {}) {
  const checks = [];
  for (const ext of discoverDlcExtensions({ cwd, extraDirs })) {
    const gateChecks = ext.manifest?.contributions?.gateChecks;
    if (!Array.isArray(gateChecks) || gateChecks.length === 0) continue;
    const entryFile = path.resolve(ext.dir, ext.manifest?.main || 'index.mjs');
    if (!fs.existsSync(entryFile)) continue;
    try {
      const mod = await import(pathToFileURL(entryFile).href);
      if (!mod?.gateChecks) continue;
      for (const gc of gateChecks) {
        const fn = mod.gateChecks[gc.handler];
        if (typeof fn === 'function') {
          checks.push((code, file, line) => fn(code, file, line));
        }
      }
    } catch {}
  }
  return checks;
}
