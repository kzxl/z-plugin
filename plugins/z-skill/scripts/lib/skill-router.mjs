import fs from 'node:fs';
import path from 'node:path';
import { loadSkillCatalog, validateSkillCatalog } from './skill-catalog.mjs';
import { estimateTokens } from './skill-parser.mjs';

const STACK_EXTENSION_MAP = Object.freeze({
  rust: ['.rs'],
  dotnet: ['.cs', '.csproj', '.xaml', '.slnx'],
  web: ['.ts', '.tsx', '.js', '.mjs', '.jsx', '.css', '.html'],
  python: ['.py'],
  go: ['.go'],
  database: ['.sql'],
});

function trigramDice(a, b) {
  const sA = String(a || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const sB = String(b || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (sA.length < 3 || sB.length < 3) return 0;
  const setA = new Set();
  for (let i = 0; i <= sA.length - 3; i++) setA.add(sA.slice(i, i + 3));
  const setB = new Set();
  for (let i = 0; i <= sB.length - 3; i++) setB.add(sB.slice(i, i + 3));
  if (setA.size === 0 || setB.size === 0) return 0;
  let hits = 0;
  for (const tri of setA) {
    if (setB.has(tri)) hits++;
  }
  return (2 * hits) / (setA.size + setB.size);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesKeyword(haystack, keyword) {
  const kw = String(keyword || '').toLowerCase().trim();
  if (!kw) return false;
  if (kw.includes(' ') || /[^\x00-\x7F]/.test(kw)) {
    return haystack.includes(kw);
  }
  if (kw.length <= 3) {
    return new RegExp(`(?:^|[^a-z0-9_])${escapeRegex(kw)}(?:$|[^a-z0-9_])`, 'i').test(haystack);
  }
  return haystack.includes(kw);
}

export function detectRepoFingerprints(repoPath) {
  const stacks = new Set();
  if (!repoPath) return [];
  const abs = path.resolve(repoPath);
  if (!fs.existsSync(abs)) return [];

  let entries;
  try {
    entries = fs.readdirSync(abs, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const entry of entries) {
    const name = entry.name.toLowerCase();
    if (name === 'cargo.toml') stacks.add('rust');
    else if (name.endsWith('.csproj') || name.endsWith('.sln') || name.endsWith('.slnx')) stacks.add('dotnet');
    else if (name === 'package.json' || name === 'tsconfig.json') stacks.add('web');
    else if (name === 'pyproject.toml' || name === 'requirements.txt') stacks.add('python');
    else if (name === 'go.mod') stacks.add('go');
    else if (name === 'migrations' || name.endsWith('.sql')) stacks.add('database');
  }
  return [...stacks].sort();
}

function extractFileExtensions(allowedFiles) {
  const exts = new Set();
  for (const raw of allowedFiles || []) {
    const ext = path.extname(String(raw || '')).toLowerCase();
    if (ext) exts.add(ext);
  }
  return [...exts];
}

function hasConflict(candidate, chosen) {
  for (const existing of chosen) {
    if ((candidate.conflictsWith || []).includes(existing.id)) return existing.id;
    if ((existing.conflictsWith || []).includes(candidate.id)) return existing.id;
  }
  return null;
}

function formatSkillBlock(skill) {
  return [
    `### [Skill: ${skill.id}] ${skill.name} (${skill.domain})`,
    skill.card.trim(),
    `Full reference (read on demand): ${skill.path}`,
  ].join('\n');
}

export function selectSkills({
  prompt = '',
  title = '',
  role = '',
  allowedFiles = [],
  repoPath = '',
  maxSkills = 2,
  maxTokens = 450,
  minScore = 3.0,
  explicitSkills = null,
  catalog = null,
} = {}) {
  const t0 = performance.now();
  const activeCatalog = catalog || loadSkillCatalog({ repoPath });
  const skillLimit = Math.max(1, Math.min(Number(maxSkills) || 2, 5));
  const tokenBudget = Math.max(120, Math.min(Number(maxTokens) || 450, 1200));

  const skippedConflicts = [];
  const unknownSkills = [];
  const selected = [];
  const blocks = [];
  let totalTokens = 0;

  if (Array.isArray(explicitSkills) && explicitSkills.length > 0) {
    for (const rawId of explicitSkills) {
      const cleanId = String(rawId || '').trim().toLowerCase();
      if (!cleanId) continue;
      const skill = activeCatalog.byId.get(cleanId);
      if (!skill) {
        unknownSkills.push(cleanId);
        continue;
      }
      const conflictId = hasConflict(skill, selected);
      if (conflictId) {
        skippedConflicts.push({ id: skill.id, conflictsWith: conflictId });
        continue;
      }
      const block = formatSkillBlock(skill);
      const blockTokens = estimateTokens(block);
      if (selected.length >= skillLimit) break;
      if (totalTokens + blockTokens > tokenBudget && selected.length > 0) break;
      selected.push({
        id: skill.id,
        name: skill.name,
        domain: skill.domain,
        source: skill.source,
        score: 100,
        reasons: ['explicit'],
        cardTokens: skill.cardTokens,
        path: skill.path,
        conflictsWith: skill.conflictsWith,
      });
      blocks.push(block);
      totalTokens += blockTokens;
    }

    return {
      selected: selected.map(({ conflictsWith: _c, ...rest }) => rest),
      skippedConflicts,
      unknownSkills,
      totalTokens,
      briefMarkdown: blocks.join('\n\n'),
      latencyMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  const haystack = `${title || ''} ${prompt || ''}`.toLowerCase().trim();
  const cleanRole = String(role || '').toLowerCase().trim();
  const fileExts = extractFileExtensions(allowedFiles);
  const stacks = detectRepoFingerprints(repoPath);

  const ranked = [];
  for (const skill of activeCatalog.skills) {
    let score = 0;
    const reasons = [];

    // 1. File extension match
    const extHits = fileExts.filter((ext) => skill.extensions.includes(ext));
    if (extHits.length > 0) {
      const extScore = Math.min(8.0, 5.0 + (extHits.length - 1) * 1.5);
      score += extScore;
      reasons.push(`ext:${extHits.join(',')}`);
    }

    // 2. Role match
    if (cleanRole && skill.roles.includes(cleanRole)) {
      score += 3.0;
      reasons.push(`role:${cleanRole}`);
    }

    // 3. Keyword hits (EN + VI)
    if (haystack) {
      const kwHits = [];
      for (const kw of skill.keywords) {
        if (matchesKeyword(haystack, kw)) kwHits.push(kw);
      }
      if (kwHits.length > 0) {
        score += Math.min(11.0, kwHits.length * 2.2);
        reasons.push(`kw:${kwHits.slice(0, 3).join(',')}`);
      }

      // 4. Trigram Dice similarity
      const simText = `${skill.name} ${skill.keywords.join(' ')} ${skill.description}`;
      const sim = trigramDice(haystack, simText);
      if (sim >= 0.14) {
        const simScore = Math.min(3.5, sim * 10);
        score += simScore;
        reasons.push(`sim:${sim.toFixed(2)}`);
      }
    }

    // 5. Repo stack fingerprint match
    if (stacks.length > 0) {
      const stackMatch = stacks.find((st) => {
        if (skill.domain === st) return true;
        const mappedExts = STACK_EXTENSION_MAP[st] || [];
        return skill.extensions.some((e) => mappedExts.includes(e));
      });
      if (stackMatch) {
        score += 1.8;
        reasons.push(`stack:${stackMatch}`);
      }
    }

    // 6. Repo-local skill preference
    if (skill.source === 'repo' && score > 0) {
      score += 2.0;
      reasons.push('repo-local');
    }

    if (score >= minScore) {
      // Tie-breaker priority
      score += (skill.priority || 50) * 0.01;
      ranked.push({ skill, score: Number(score.toFixed(2)), reasons });
    }
  }

  ranked.sort((a, b) => b.score - a.score || a.skill.id.localeCompare(b.skill.id));

  for (const entry of ranked) {
    if (selected.length >= skillLimit) break;
    const conflictId = hasConflict(entry.skill, selected);
    if (conflictId) {
      skippedConflicts.push({ id: entry.skill.id, conflictsWith: conflictId });
      continue;
    }
    const block = formatSkillBlock(entry.skill);
    const blockTokens = estimateTokens(block);
    if (totalTokens + blockTokens > tokenBudget && selected.length > 0) {
      continue;
    }
    selected.push({
      id: entry.skill.id,
      name: entry.skill.name,
      domain: entry.skill.domain,
      source: entry.skill.source,
      score: entry.score,
      reasons: entry.reasons,
      cardTokens: entry.skill.cardTokens,
      path: entry.skill.path,
      conflictsWith: entry.skill.conflictsWith,
    });
    blocks.push(block);
    totalTokens += blockTokens;
  }

  return {
    selected: selected.map(({ conflictsWith: _c, ...rest }) => rest),
    skippedConflicts,
    unknownSkills,
    totalTokens,
    briefMarkdown: blocks.join('\n\n'),
    latencyMs: Number((performance.now() - t0).toFixed(2)),
  };
}

export { loadSkillCatalog, validateSkillCatalog };
