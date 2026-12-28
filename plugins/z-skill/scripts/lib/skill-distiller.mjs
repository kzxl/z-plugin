import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  LEAK_PATTERNS_A,
  LEAK_PATTERNS_B,
  LEAK_PATTERNS_C,
  loadSkillCatalog,
  validateSkillCatalog,
} from './skill-catalog.mjs';
import { estimateTokens, inferFacetFromDomain, parseSkillMarkdown } from './skill-parser.mjs';

const PROMPT_INJECTION_RE = /\b(?:ignore\s+(?:all|previous)\s+instructions|system\s+prompt|you\s+are\s+now)\b/i;

const TAG_DOMAIN_MAP = Object.freeze({
  winforms: 'dotnet',
  devexpress: 'dotnet',
  wpf: 'dotnet',
  csharp: 'dotnet',
  dotnet: 'dotnet',
  async: 'dotnet',
  rust: 'rust',
  cargo: 'rust',
  react: 'web',
  typescript: 'web',
  css: 'web',
  ui: 'web',
  sql: 'database',
  sqlite: 'database',
  mssql: 'database',
  postgres: 'database',
  mongodb: 'database',
  go: 'go',
  golang: 'go',
  flutter: 'mobile',
  kotlin: 'mobile',
  android: 'mobile',
  python: 'python',
  security: 'security',
  test: 'testing',
  docker: 'devops',
  powershell: 'devops',
  ffmpeg: 'embedded-media',
});

function toKebab(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'distilled-skill';
}

function quoteYamlValue(val) {
  const cleaned = String(val ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').replace(/\r?\n/g, ' ').trim();
  if (/[:#[\]{},"']/.test(cleaned)) {
    return `"${cleaned.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return cleaned;
}

export function sanitizePortableText(text, { strict = false } = {}) {
  let out = String(text ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/^---$/gm, '—');

  // Redact Group A hard leaks
  out = out.replace(new RegExp(LEAK_PATTERNS_A.winAbsPath.source, 'g'), '<path>');
  out = out.replace(new RegExp(LEAK_PATTERNS_A.posixHome.source, 'g'), '<path>');
  out = out.replace(new RegExp(LEAK_PATTERNS_A.uncPath.source, 'g'), '<unc-path>');
  out = out.replace(new RegExp(LEAK_PATTERNS_A.secret.source, 'g'), '<secret>');
  out = out.replace(new RegExp(LEAK_PATTERNS_A.loopbackPort.source, 'gi'), '<local-endpoint>');
  out = out.replace(new RegExp(LEAK_PATTERNS_A.privateIp.source, 'g'), '<private-ip>');
  out = out.replace(new RegExp(LEAK_PATTERNS_A.internalHost.source, 'gi'), '<internal-host>');

  if (strict) {
    out = out.replace(new RegExp(LEAK_PATTERNS_B.internalEcosystem.source, 'gi'), 'engineering-tool');
    out = out.replace(new RegExp(LEAK_PATTERNS_B.internalProjects.source, 'gi'), 'project-tool');
  }
  return out.trim();
}

function checkRejectedContent(lessons) {
  const joined = lessons
    .map((l) => `${l.question || ''} ${l.fix || ''}`)
    .join('\n');
  if (PROMPT_INJECTION_RE.test(joined)) {
    throw new Error('Distill rejected: detected prompt-injection text in source lessons.');
  }
  for (const [label, re] of Object.entries(LEAK_PATTERNS_C)) {
    const m = joined.match(re);
    if (m) {
      throw new Error(`Distill rejected: episodic marker [C:${label}] ('${m[0]}') belongs in episodic memory, not a reusable skill.`);
    }
  }
}

function parseTags(raw) {
  if (Array.isArray(raw)) return raw.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
  const str = String(raw || '').trim();
  if (!str) return [];
  try {
    const parsed = JSON.parse(str);
    if (Array.isArray(parsed)) return parsed.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
  } catch {
    // comma string fallback
  }
  return str.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
}

function inferClusterKey(atom, tags) {
  const preferred = tags.find((t) => t.startsWith('tech:') || t.startsWith('pattern:'));
  if (preferred) return preferred;
  const domainTag = tags.find((t) => t.startsWith('domain:'));
  if (domainTag) return domainTag;
  const firstWord = String(atom.question || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .find((w) => w.length >= 4);
  return firstWord ? `topic:${firstWord}` : 'topic:general';
}

function inferDomainFromCluster(clusterKey) {
  const raw = clusterKey.includes(':') ? clusterKey.split(':')[1] : clusterKey;
  return TAG_DOMAIN_MAP[raw] || 'architecture';
}

export function findDistillCandidates({
  brainDbPath = null,
  project = '',
  minClusterSize = 3,
  limit = 10,
} = {}) {
  const dbPath = brainDbPath
    ? path.resolve(brainDbPath)
    : process.env.ZBRAIN_DB || path.join(os.homedir(), '.z-plugin', 'brain.sqlite');
  if (!fs.existsSync(dbPath)) {
    return { brainOnline: false, candidates: [] };
  }

  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const tableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'knowledge_atoms'")
      .get();
    if (!tableExists) return { brainOnline: true, candidates: [] };

    const cols = new Set(db.prepare('PRAGMA table_info(knowledge_atoms)').all().map((c) => c.name));
    const fixCol = cols.has('gotcha_fix') ? 'gotcha_fix' : cols.has('answer') ? 'answer' : 'question';
    const hasTags = cols.has('tags');
    const hasTrust = cols.has('trust_level');
    const hasProject = cols.has('project_id');

    const sql = `
      SELECT
        id,
        ${hasProject ? 'project_id' : "'global' AS project_id"},
        ${hasTrust ? 'trust_level' : "'observation' AS trust_level"},
        question,
        ${fixCol} AS fix,
        ${hasTags ? 'tags' : "'' AS tags"}
      FROM knowledge_atoms
      ${project && hasProject ? 'WHERE project_id = ?' : ''}
      ORDER BY ${hasTrust ? "CASE trust_level WHEN 'verified_fact' THEN 0 ELSE 1 END," : ''} id DESC
      LIMIT 400
    `;
    const rows = project && hasProject ? db.prepare(sql).all(project) : db.prepare(sql).all();
    const clusters = new Map();

    for (const row of rows) {
      const tags = parseTags(row.tags);
      const key = inferClusterKey(row, tags);
      let entry = clusters.get(key);
      if (!entry) {
        entry = {
          clusterKey: key,
          count: 0,
          projectIds: new Set(),
          sampleAtomIds: [],
          lessons: [],
        };
        clusters.set(key, entry);
      }
      entry.count++;
      entry.projectIds.add(String(row.project_id || 'global'));
      if (entry.sampleAtomIds.length < 6) entry.sampleAtomIds.push(Number(row.id));
      if (entry.lessons.length < 5) {
        entry.lessons.push({
          id: Number(row.id),
          question: String(row.question || '').trim().slice(0, 140),
          fix: String(row.fix || '').trim().slice(0, 220),
        });
      }
    }

    const candidates = [...clusters.values()]
      .filter((c) => c.count >= Math.max(2, Number(minClusterSize) || 3))
      .sort((a, b) => b.count - a.count || a.clusterKey.localeCompare(b.clusterKey))
      .slice(0, Math.max(1, Math.min(Number(limit) || 10, 30)))
      .map((c) => ({
        clusterKey: c.clusterKey,
        count: c.count,
        projectIds: [...c.projectIds].sort(),
        sampleAtomIds: c.sampleAtomIds,
        suggestedId: `distilled-${toKebab(c.clusterKey.replace(/^[a-z]+:/, ''))}`,
        suggestedDomain: inferDomainFromCluster(c.clusterKey),
        lessons: c.lessons,
      }));

    return { brainOnline: true, candidates };
  } catch {
    return { brainOnline: false, candidates: [] };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close error
    }
  }
}

function clampCardLines(lines, maxTokens = 185) {
  const out = [];
  for (const line of lines) {
    const candidate = [...out, line].join('\n');
    if (estimateTokens(candidate) > maxTokens && out.length > 0) break;
    out.push(line);
  }
  const text = out.join('\n').trim();
  const maxChars = maxTokens * 4;
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 3).trimEnd()}...`;
}

export function synthesizeSkillMarkdown({
  id,
  name,
  domain = 'architecture',
  facet = null,
  scope = 'repo',
  roles = ['backend', 'bugfix'],
  extensions = [],
  keywords = [],
  composesWith = [],
  overlapsWith = [],
  conflictsWith = [],
  priority = 76,
  lessons = [],
  sourceAtomIds = [],
} = {}) {
  const cleanId = toKebab(id || name);
  const cleanName = sanitizePortableText(name || cleanId, { strict: scope === 'universal' });
  const cleanDomain = toKebab(domain || 'architecture');
  const cleanFacet = facet && ['stack', 'concern', 'workflow'].includes(facet)
    ? facet
    : inferFacetFromDomain(cleanDomain);
  const cleanScope = scope === 'universal' ? 'universal' : 'repo';
  const normRoles = [...new Set((roles || []).map((r) => String(r).trim().toLowerCase()).filter(Boolean))];
  const normExts = [...new Set((extensions || []).map((e) => {
    const s = String(e).trim().toLowerCase();
    return s ? (s.startsWith('.') ? s : `.${s}`) : '';
  }).filter(Boolean))];
  const normKeywords = [...new Set((keywords || []).map((k) => String(k).trim().toLowerCase()).filter((k) => k.length >= 3))];
  const normComposes = [...new Set((composesWith || []).map((c) => String(c).trim().toLowerCase()).filter(Boolean))];
  const normOverlaps = [...new Set((overlapsWith || []).map((c) => String(c).trim().toLowerCase()).filter(Boolean))];
  const normConflicts = [...new Set((conflictsWith || []).map((c) => String(c).trim().toLowerCase()).filter(Boolean))];

  const rawLessons = (lessons || [])
    .map((l) => (typeof l === 'string' ? { id: null, question: l, fix: l } : l))
    .filter((l) => (l?.fix || l?.question || '').trim().length > 0)
    .slice(0, 6);

  checkRejectedContent(rawLessons);

  const cleanLessons = rawLessons.map((l) => ({
    id: l.id ?? null,
    question: sanitizePortableText(l.question || '', { strict: cleanScope === 'universal' }),
    fix: sanitizePortableText(l.fix || '', { strict: cleanScope === 'universal' }),
  }));

  const cardLines = [];
  if (cleanLessons[0]) cardLines.push(`- MUST: ${(cleanLessons[0].fix || cleanLessons[0].question).replace(/\s+/g, ' ').trim().slice(0, 150)}`);
  if (cleanLessons[1]) cardLines.push(`- MUST: ${(cleanLessons[1].fix || cleanLessons[1].question).replace(/\s+/g, ' ').trim().slice(0, 150)}`);
  if (cleanLessons[2]) cardLines.push(`- DO NOT: Repeat recurring defect — ${(cleanLessons[2].question || cleanLessons[2].fix).replace(/\s+/g, ' ').trim().slice(0, 120)}`);
  cardLines.push('- VERIFY: Run targeted regression tests covering each distilled invariant above.');

  const card = clampCardLines(cardLines, 185);
  const description = `Distilled tactical playbook for ${cleanName} derived from recurring engineering incident patterns.`;

  const fm = [
    '---',
    `id: ${cleanId}`,
    `name: ${quoteYamlValue(cleanName)}`,
    `description: ${quoteYamlValue(description)}`,
    `domain: ${cleanDomain}`,
    `facet: ${cleanFacet}`,
    `scope: ${cleanScope}`,
    'provenance: distilled',
    `roles: [${normRoles.join(', ')}]`,
    `extensions: [${normExts.join(', ')}]`,
    `keywords: [${normKeywords.map(quoteYamlValue).join(', ')}]`,
    `composes_with: [${normComposes.join(', ')}]`,
    `overlaps_with: [${normOverlaps.join(', ')}]`,
    `conflicts_with: [${normConflicts.join(', ')}]`,
    `priority: ${Number.isFinite(Number(priority)) ? Number(priority) : 76}`,
    'card: |',
    ...card.split('\n').map((line) => `  ${line}`),
    '---',
  ];

  const bodyLines = [`# ${cleanName}`, '', '## Distilled Lessons'];
  for (const l of cleanLessons) {
    const ref = l.id ? `[#${l.id}] ` : '';
    bodyLines.push(`- **${ref}${String(l.question || 'Pattern').replace(/\s+/g, ' ').trim()}**: ${String(l.fix || '').replace(/\s+/g, ' ').trim()}`);
  }
  if (cleanScope === 'repo' && sourceAtomIds && sourceAtomIds.length > 0) {
    bodyLines.push('', `Source incident IDs: ${sourceAtomIds.map((a) => `#${a}`).join(', ')}`);
  }

  const markdown = `${fm.join('\n')}\n\n${bodyLines.join('\n')}\n`;
  const source = cleanScope === 'universal' ? 'library' : 'repo';
  const parsed = parseSkillMarkdown(markdown, `${cleanId}/SKILL.md`, { source });
  return { id: cleanId, markdown, parsed };
}

export function distillSkillToLibrary({
  id,
  name,
  domain = 'architecture',
  facet = null,
  roles = ['backend', 'bugfix'],
  extensions = [],
  keywords = [],
  composesWith = [],
  overlapsWith = [],
  conflictsWith = [],
  priority = 76,
  lessons = [],
  sourceAtomIds = [],
  targetRoot = null,
  repoPath = '',
  dryRun = true,
} = {}) {
  // Never auto-write into universal library/ without an explicit targetRoot; default to repo-local .z-skills/
  const effectiveScope = targetRoot ? 'universal' : 'repo';
  const synth = synthesizeSkillMarkdown({
    id,
    name,
    domain,
    facet,
    scope: effectiveScope,
    roles,
    extensions,
    keywords,
    composesWith,
    overlapsWith,
    conflictsWith,
    priority,
    lessons,
    sourceAtomIds,
  });

  if (!targetRoot && !repoPath && dryRun === false) {
    throw new Error('Refusing to write distilled skill into universal library/ without explicit targetRoot. Pass repoPath to write into .z-skills/.');
  }

  const baseRoot = targetRoot
    ? path.resolve(targetRoot)
    : repoPath
      ? path.join(path.resolve(repoPath), '.z-skills')
      : path.join(os.tmpdir(), 'z-skills-preview');

  const targetDir = targetRoot
    ? path.join(baseRoot, synth.parsed.domain, synth.id)
    : path.join(baseRoot, synth.id);
  const targetPath = path.join(targetDir, 'SKILL.md');

  if (dryRun !== false) {
    return {
      written: false,
      dryRun: true,
      targetPath,
      skill: synth.parsed,
      markdown: synth.markdown,
      validation: { passed: synth.parsed.cardTokens <= 220, cardTokens: synth.parsed.cardTokens },
    };
  }

  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(targetPath, synth.markdown, 'utf8');

  const catalog = loadSkillCatalog({
    repoPath: repoPath || '',
    extraRoots: targetRoot ? [targetRoot] : [],
    forceReload: true,
  });
  const validation = validateSkillCatalog(catalog);

  return {
    written: true,
    dryRun: false,
    targetPath,
    skill: synth.parsed,
    validation,
  };
}
