import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSkillMarkdown, VALID_FACETS } from './skill-parser.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const LIBRARY_ROOT = path.join(PLUGIN_ROOT, 'library');
const PLUGINS_ROOT = path.resolve(PLUGIN_ROOT, '..');

let cachedBase = null;

// Group A — Hard portability leaks (error in both library/ and .z-skills/)
export const LEAK_PATTERNS_A = Object.freeze({
  winAbsPath: /(?<![\w.])[A-Za-z]:[\\/](?!\/)/,
  posixHome: /(?<![\w.])\/(?:home|Users|mnt|srv|var\/www)\/[\w.-]+/,
  uncPath: /\\\\[\w.-]+\\[\w$.-]+/,
  loopbackPort: /\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d{2,5}\b/i,
  privateIp: /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/,
  secret: /\b(?:AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36,}|sk-[A-Za-z0-9_-]{20,}|xox[abp]-[\w-]{10,})\b/,
  internalHost: /\b[\w-]+\.(?:internal|corp|lan)\b/i,
});

// Group B — Ecosystem / internal project coupling (error in library/, warn in .z-skills/)
export const LEAK_PATTERNS_B = Object.freeze({
  internalEcosystem: /\b(?:z-(?:brain|crew|token|gate|mind|probe|craft|vision|skill|atlas)|zbrain_|zcrew_|zgate_|zmind_|zprobe_|zskill_|mcp__)\w*/i,
  internalProjects: /\b(?:zbase-cli|zbase|zeroui|zeroplatform|zeroagent|zerorust|simt|arpg|saveinvariantrunner|dbhelper|controlbase|replay-smith|replaysmith)\b/i,
  ruleIds: /\bR_[A-Z][A-Z_]{2,}\b/,
});

// Group C — Episodic markers (reject in both library/ and .z-skills/; route to episodic memory)
export const LEAK_PATTERNS_C = Object.freeze({
  jobId: /\bjob-[a-z0-9]{6,}-[a-f0-9]{6}\b/,
  commitSha: /\b(?:commit|sha|rev)\s*[:#]?\s*[0-9a-f]{7,40}\b/i,
  isoDate: /\b20\d{2}-\d{2}-\d{2}\b/,
  narrative: /\b(?:we|I)\s+(?:fixed|found|noticed|decided)\b|\b(?:last|this)\s+(?:week|sprint|release)\b|\b(?:hôm qua|tuần trước|lần trước)\b/i,
});

const DOMAIN_IDENT_RE = /\b[A-Z][a-z]+(?:[A-Z][a-z]+)+(?:Service|Repository|Controller|Manager|Handler|Dto|Entity|ViewModel|Form)\b/g;
const GENERIC_FRAMEWORK_IDENTS = new Set([
  'BackgroundService', 'HostedService', 'ControllerBase', 'ViewModelBase',
  'HttpClientHandler', 'DelegatingHandler', 'SocketsHttpHandler', 'ServiceCollection',
  'GridView', 'DataGridView', 'ObservableObject', 'EntityFramework',
  'WindowManager', 'FragmentManager', 'ActivityManager', 'ViewController',
  'StateNotifier', 'ChangeNotifier', 'StreamController', 'AnimationController',
]);

export function scanPortabilityLeaks(skill, { source = skill.source } = {}) {
  const errors = [];
  const warnings = [];
  const isLibrary = source === 'library';
  const isRepo = source === 'repo';
  if (!isLibrary && !isRepo) return { errors, warnings };

  const text = [
    skill.name || '',
    skill.description || '',
    (skill.keywords || []).join(' '),
    skill.card || '',
    skill.body || '',
  ].join('\n');

  for (const [label, re] of Object.entries(LEAK_PATTERNS_A)) {
    const m = text.match(re);
    if (m) {
      errors.push(`Portability leak [A:${label}] in '${skill.id}': matched '${m[0]}'`);
    }
  }

  for (const [label, re] of Object.entries(LEAK_PATTERNS_B)) {
    const m = text.match(re);
    if (m) {
      const msg = `Portability leak [B:${label}] in '${skill.id}': matched '${m[0]}'`;
      if (isLibrary) errors.push(msg);
      else warnings.push(msg);
    }
  }

  for (const [label, re] of Object.entries(LEAK_PATTERNS_C)) {
    const m = text.match(re);
    if (m) {
      errors.push(`Episodic marker [C:${label}] in '${skill.id}': matched '${m[0]}' (store episodic facts in memory DB, not skill files)`);
    }
  }

  if (isLibrary) {
    const cardText = `${skill.card || ''}\n${skill.name || ''}`;
    const hits = new Set();
    let m;
    DOMAIN_IDENT_RE.lastIndex = 0;
    while ((m = DOMAIN_IDENT_RE.exec(cardText)) !== null) {
      if (!GENERIC_FRAMEWORK_IDENTS.has(m[0])) hits.add(m[0]);
    }
    if (hits.size >= 4) {
      errors.push(`Domain-coupled identifiers in library skill '${skill.id}': ${[...hits].join(', ')}`);
    } else if (hits.size >= 2) {
      warnings.push(`Possible domain-coupled identifiers in library skill '${skill.id}': ${[...hits].join(', ')}`);
    }
  }

  return { errors, warnings };
}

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

function loadRepoConfig(repoPath) {
  if (!repoPath) return { disable: new Set(), pin: new Set() };
  const cfgPath = path.join(path.resolve(repoPath), '.z-skills', 'config.json');
  if (!fs.existsSync(cfgPath)) return { disable: new Set(), pin: new Set() };
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const disable = new Set((parsed.disable || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean));
    const pin = new Set((parsed.pin || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean));
    return { disable, pin };
  } catch {
    return { disable: new Set(), pin: new Set() };
  }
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

function cloneSymmetryFields(skill) {
  return {
    ...skill,
    declaredConflictsWith: [...(skill.conflictsWith || [])],
    declaredOverlapsWith: [...(skill.overlapsWith || [])],
    conflictsWith: [...(skill.conflictsWith || [])],
    overlapsWith: [...(skill.overlapsWith || [])],
    composesWith: [...(skill.composesWith || [])],
  };
}

function symmetrizeGraph(byId) {
  const asymWarnings = [];
  for (const skill of byId.values()) {
    for (const targetId of skill.declaredConflictsWith) {
      const target = byId.get(targetId);
      if (!target) continue;
      if (!target.conflictsWith.includes(skill.id)) {
        target.conflictsWith.push(skill.id);
        asymWarnings.push(`Asymmetric conflicts_with: '${skill.id}' -> '${targetId}' (auto-symmetrized)`);
      }
    }
    for (const targetId of skill.declaredOverlapsWith) {
      const target = byId.get(targetId);
      if (!target) continue;
      if (!target.overlapsWith.includes(skill.id)) {
        target.overlapsWith.push(skill.id);
        asymWarnings.push(`Asymmetric overlaps_with: '${skill.id}' -> '${targetId}' (auto-symmetrized)`);
      }
    }
  }
  return asymWarnings;
}

export function loadSkillCatalog({
  extraRoots = [],
  repoPath = '',
  includePluginSkills = true,
  forceReload = false,
} = {}) {
  const base = loadBaseCatalog(includePluginSkills, forceReload);
  const repoConfig = loadRepoConfig(repoPath);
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
  const shadowed = [];
  for (const skill of rawList) {
    if (repoConfig.disable.has(skill.id)) continue;
    if (byId.has(skill.id)) {
      duplicates.push({ id: skill.id, kept: byId.get(skill.id).path, shadowed: skill.path });
      shadowed.push(skill.id);
      continue;
    }
    const copy = cloneSymmetryFields(skill);
    copy.pinned = repoConfig.pin.has(copy.id);
    byId.set(copy.id, copy);
  }

  const asymWarnings = symmetrizeGraph(byId);

  return {
    skills: [...byId.values()],
    byId,
    duplicates,
    shadowed: [...new Set(shadowed)],
    asymWarnings,
    repoConfig: { disable: [...repoConfig.disable], pin: [...repoConfig.pin] },
  };
}

export function validateSkillCatalog(catalog) {
  const errors = [];
  const warnings = [];
  const domains = {};
  const facets = { stack: 0, concern: 0, workflow: 0 };
  let libraryCount = 0;
  let pluginCount = 0;
  let repoCount = 0;

  for (const dup of catalog.duplicates || []) {
    if (dup.kept.includes(`${path.sep}library${path.sep}`) && dup.shadowed.includes(`${path.sep}library${path.sep}`)) {
      errors.push(`Duplicate library skill id '${dup.id}': ${dup.kept} vs ${dup.shadowed}`);
    }
  }

  for (const skill of catalog.skills || []) {
    domains[skill.domain] = (domains[skill.domain] || 0) + 1;
    if (skill.facet && Object.hasOwn(facets, skill.facet)) {
      facets[skill.facet]++;
    }
    if (skill.source === 'library') libraryCount++;
    else if (skill.source === 'plugin') pluginCount++;
    else if (skill.source === 'repo') repoCount++;

    if (!skill.id) errors.push(`Missing id in ${skill.path}`);
    if (!skill.name) errors.push(`Missing name in ${skill.path}`);
    if (!skill.domain) errors.push(`Missing domain in ${skill.path}`);
    if (!skill.card || !skill.card.trim()) errors.push(`Empty L1 card for skill '${skill.id}'`);
    if (!skill.body || !skill.body.trim()) warnings.push(`Empty L2 body for skill '${skill.id}'`);

    if (!VALID_FACETS.has(skill.facet)) {
      errors.push(`Skill '${skill.id}' has invalid facet '${skill.facet}' (expected stack|concern|workflow)`);
    }
    if (skill.hasExplicitFacet && !VALID_FACETS.has(skill.rawFacet)) {
      errors.push(`Skill '${skill.id}' declares invalid facet '${skill.rawFacet}' (expected stack|concern|workflow)`);
    }
    if (skill.source === 'library' && skill.declaredScope && skill.declaredScope !== 'universal') {
      errors.push(`Library skill '${skill.id}' must have scope 'universal' (found '${skill.declaredScope}')`);
    }
    if (skill.source === 'repo' && skill.declaredScope && skill.declaredScope !== 'repo') {
      warnings.push(`Repo skill '${skill.id}' declares scope '${skill.declaredScope}' instead of 'repo'`);
    }

    if (skill.source === 'library' && skill.cardTokens > 220) {
      errors.push(`Library skill '${skill.id}' L1 card exceeds 220 tokens (${skill.cardTokens} tok)`);
    }

    for (const ext of skill.extensions || []) {
      if (!ext.startsWith('.')) {
        errors.push(`Skill '${skill.id}' has invalid extension '${ext}' (must start with '.')`);
      }
    }

    // Graph integrity: self-references, unknown references, contradictions
    const conflictList = skill.declaredConflictsWith || skill.conflictsWith || [];
    const overlapList = skill.declaredOverlapsWith || skill.overlapsWith || [];
    const composeList = skill.composesWith || [];

    const checkRefs = (list, label) => {
      for (const refId of list) {
        if (refId === skill.id) {
          errors.push(`Skill '${skill.id}' references itself in ${label}`);
          continue;
        }
        if (!catalog.byId.has(refId)) {
          const msg = `Skill '${skill.id}' references unknown ${label} '${refId}'`;
          if (skill.source === 'library') errors.push(msg);
          else warnings.push(msg);
        }
      }
    };
    checkRefs(conflictList, 'conflict');
    checkRefs(overlapList, 'overlap');
    checkRefs(composeList, 'composes_with');

    const conflictSet = new Set(skill.conflictsWith || []);
    const overlapSet = new Set(skill.overlapsWith || []);
    for (const cid of composeList) {
      if (conflictSet.has(cid)) {
        errors.push(`Skill '${skill.id}' both composes_with and conflicts_with '${cid}'`);
      }
      if (overlapSet.has(cid)) {
        errors.push(`Skill '${skill.id}' both composes_with and overlaps_with '${cid}'`);
      }
    }

    // Portability Lint (library/ strict, repo/ Group A+C errors & Group B warnings)
    const leakReport = scanPortabilityLeaks(skill);
    errors.push(...leakReport.errors);
    warnings.push(...leakReport.warnings);
  }

  for (const w of catalog.asymWarnings || []) {
    warnings.push(w);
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
    facets,
  };
}
