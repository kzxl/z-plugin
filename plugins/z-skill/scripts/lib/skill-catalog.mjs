import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSkillMarkdown } from './skill-parser.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const LIBRARY_ROOT = path.join(PLUGIN_ROOT, 'library');
const PLUGINS_ROOT = path.resolve(PLUGIN_ROOT, '..');

let cachedBase = null;

function walkSkillFiles(rootDir, maxDepth = 4) {
  const results = [];
  if (!rootDir || !fs.existsSync(rootDir)) return results;

  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.git') || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile() && entry.name.toUpperCase() === 'SKILL.MD') {
        results.push(full);
      }
    }
  }

  walk(rootDir, 0);
  return results;
}

function loadSkillsFromDir(rootDir, source, maxDepth = 4) {
  const files = walkSkillFiles(rootDir, maxDepth);
  const skills = [];
  for (const filePath of files) {
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      skills.push(parseSkillMarkdown(raw, filePath, { source }));
    } catch {
      // skip unreadable file
    }
  }
  return skills;
}

function discoverPluginSkills() {
  const skills = [];
  if (!fs.existsSync(PLUGINS_ROOT)) return skills;
  let entries;
  try {
    entries = fs.readdirSync(PLUGINS_ROOT, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return skills;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === 'z-skill') continue;
    const skillsDir = path.join(PLUGINS_ROOT, entry.name, 'skills');
    if (!fs.existsSync(skillsDir)) continue;
    skills.push(...loadSkillsFromDir(skillsDir, 'plugin', 2));
  }
  return skills;
}

function loadBaseCatalog(includePluginSkills = true, forceReload = false) {
  const cacheKey = includePluginSkills ? 'with-plugins' : 'library-only';
  if (!forceReload && cachedBase && cachedBase.key === cacheKey) {
    return cachedBase;
  }
  const librarySkills = loadSkillsFromDir(LIBRARY_ROOT, 'library', 3);
  const pluginSkills = includePluginSkills ? discoverPluginSkills() : [];
  cachedBase = { key: cacheKey, librarySkills, pluginSkills };
  return cachedBase;
}

export function loadSkillCatalog({
  extraRoots = [],
  repoPath = '',
  includePluginSkills = true,
  forceReload = false,
} = {}) {
  const base = loadBaseCatalog(includePluginSkills, forceReload);
  const rawList = [];

  if (repoPath) {
    const absRepo = path.resolve(repoPath);
    rawList.push(...loadSkillsFromDir(path.join(absRepo, '.z-skills'), 'repo', 3));
    rawList.push(...loadSkillsFromDir(path.join(absRepo, '.agents', 'skills'), 'repo', 3));
  }
  for (const root of extraRoots) {
    rawList.push(...loadSkillsFromDir(path.resolve(root), 'extra', 3));
  }
  rawList.push(...base.librarySkills);
  rawList.push(...base.pluginSkills);

  // Deduplicate by ID; earlier layers (repo > extra > library > plugin) take precedence
  const byId = new Map();
  const duplicates = [];
  for (const skill of rawList) {
    if (byId.has(skill.id)) {
      duplicates.push({ id: skill.id, kept: byId.get(skill.id).path, shadowed: skill.path });
      continue;
    }
    byId.set(skill.id, skill);
  }

  return {
    skills: [...byId.values()],
    byId,
    duplicates,
  };
}

export function validateSkillCatalog(catalog) {
  const errors = [];
  const warnings = [];
  const domains = {};
  let libraryCount = 0;
  let pluginCount = 0;
  let repoCount = 0;

  for (const dup of catalog.duplicates || []) {
    // Shadowing a plugin skill with a repo-local skill is expected; flag library-vs-library duplicates
    if (dup.kept.includes(`${path.sep}library${path.sep}`) && dup.shadowed.includes(`${path.sep}library${path.sep}`)) {
      errors.push(`Duplicate library skill id '${dup.id}': ${dup.kept} vs ${dup.shadowed}`);
    }
  }

  for (const skill of catalog.skills || []) {
    domains[skill.domain] = (domains[skill.domain] || 0) + 1;
    if (skill.source === 'library') libraryCount++;
    else if (skill.source === 'plugin') pluginCount++;
    else if (skill.source === 'repo') repoCount++;

    if (!skill.id) errors.push(`Missing id in ${skill.path}`);
    if (!skill.name) errors.push(`Missing name in ${skill.path}`);
    if (!skill.domain) errors.push(`Missing domain in ${skill.path}`);
    if (!skill.card || !skill.card.trim()) errors.push(`Empty L1 card for skill '${skill.id}'`);
    if (!skill.body || !skill.body.trim()) warnings.push(`Empty L2 body for skill '${skill.id}'`);

    if (skill.source === 'library' && skill.cardTokens > 220) {
      errors.push(`Library skill '${skill.id}' L1 card exceeds 220 tokens (${skill.cardTokens} tok)`);
    }

    for (const ext of skill.extensions || []) {
      if (!ext.startsWith('.')) {
        errors.push(`Skill '${skill.id}' has invalid extension '${ext}' (must start with '.')`);
      }
    }

    for (const conflictId of skill.conflictsWith || []) {
      if (!catalog.byId.has(conflictId)) {
        errors.push(`Skill '${skill.id}' references unknown conflict '${conflictId}'`);
      }
    }
  }

  return {
    passed: errors.length === 0,
    totalSkills: (catalog.skills || []).length,
    libraryCount,
    pluginCount,
    repoCount,
    errors,
    warnings,
    domains,
  };
}
