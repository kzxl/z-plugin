import fs from 'node:fs';
import path from 'node:path';
import { loadSkillCatalog, validateSkillCatalog } from './skill-catalog.mjs';
import { estimateTokens, foldVietnamese } from './skill-parser.mjs';
import {
  computeAttributionWeight,
  computeYieldAdjustment,
  getSkillYieldStats,
  recordSkillOutcome,
} from './skill-yield.mjs';

const STACK_EXTENSION_MAP = Object.freeze({
  rust: ['.rs'],
  dotnet: ['.cs', '.csproj', '.xaml', '.slnx'],
  web: ['.ts', '.tsx', '.js', '.mjs', '.jsx', '.css', '.html'],
  python: ['.py'],
  go: ['.go'],
  mobile: ['.dart', '.kt', '.kts', '.java'],
  embedded: ['.c', '.h', '.cpp', '.cc', '.hlsl', '.glsl', '.wgsl'],
  database: ['.sql'],
  devops: ['.yml', '.yaml', '.ps1', '.sh', '.dockerfile'],
});

const GENERIC_KW_STOPWORDS = new Set([
  'fix', 'bug', 'add', 'update', 'code', 'file', 'test', 'data', 'app',
  'sua', 'loi', 'them', 'cap nhat', 'tao', 'chay',
]);

function trigramDice(a, b) {
  const sA = String(a || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const sB = String(b || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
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

function jaccard(setA, setB) {
  if (!setA || !setB || setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const v of setA) {
    if (setB.has(v)) inter++;
  }
  return inter / (setA.size + setB.size - inter);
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
    else if (name === 'pubspec.yaml' || name === 'build.gradle' || name === 'build.gradle.kts') stacks.add('mobile');
    else if (name === 'makefile' || name === 'cmakelists.txt') stacks.add('embedded');
    else if (name === 'migrations' || name.endsWith('.sql')) stacks.add('database');
    else if (name === 'dockerfile' || name === 'docker-compose.yml' || name === 'docker-compose.yaml') stacks.add('devops');
  }
  return [...stacks].sort();
}

function extractFileExtensions(allowedFiles) {
  const exts = new Set();
  for (const raw of allowedFiles || []) {
    const base = path.basename(String(raw || '')).toLowerCase();
    if (base === 'dockerfile') {
      exts.add('.dockerfile');
      continue;
    }
    const ext = path.extname(base);
    if (ext) exts.add(ext);
  }
  return [...exts];
}

function isRelation(skillA, skillB, field) {
  return (skillA[field] || []).includes(skillB.id) || (skillB[field] || []).includes(skillA.id);
}

function hasConflict(candidate, chosen) {
  for (const existing of chosen) {
    if (isRelation(candidate, existing, 'conflictsWith')) return existing.id;
  }
  return null;
}

function hasOverlap(candidate, chosen) {
  for (const existing of chosen) {
    if (isRelation(candidate, existing, 'overlapsWith')) return existing.id;
  }
  return null;
}

function deduplicateCardBullets(card, seenBullets) {
  const out = [];
  for (const line of String(card || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!/^[-*]\s+/.test(trimmed)) {
      out.push(line);
      continue;
    }
    const norm = trimmed.replace(/^[-*]\s+/, '').toLowerCase().replace(/\s+/g, ' ').trim();
    let dup = false;
    for (const prev of seenBullets) {
      if (norm === prev || (norm.length >= 20 && prev.length >= 20 && trigramDice(norm, prev) >= 0.85)) {
        dup = true;
        break;
      }
    }
    if (!dup) {
      seenBullets.push(norm);
      out.push(line);
    }
  }
  return out.join('\n').trim();
}

// Unambiguous negation cues (avoid folded collisions like 'dung' for 'đứng'/'dùng'/'đừng')
const NEGATION_CUES = new Set([
  'not', 'no', 'without', 'avoid', 'never',
  'khong', 'ko', 'tranh',
]);

function formatSkillBlock(skill, seenBullets = null) {
  const cardText = seenBullets ? deduplicateCardBullets(skill.card, seenBullets) : skill.card.trim();
  return [
    `### [Skill: ${skill.id}] ${skill.name} (${skill.domain} · ${skill.facet || 'stack'})`,
    cardText,
    `Full reference (read on demand): ${skill.path}`,
  ].join('\n');
}

function formatSlimSkillBlock(skill, seenBullets = null) {
  const lines = String(skill.card || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const mustLine = lines.find((l) => /^[-*]\s*MUST:/i.test(l)) || lines[0] || '';
  const verifyLine = lines.find((l) => /^[-*]\s*VERIFY:/i.test(l) && l !== mustLine) || '';
  const slimRaw = [mustLine, verifyLine].filter(Boolean).join('\n');
  const cardText = seenBullets ? deduplicateCardBullets(slimRaw, seenBullets) : slimRaw;
  return [
    `### [Skill: ${skill.id}] ${skill.name} (${skill.domain} · ${skill.facet || 'stack'} · slim)`,
    cardText,
    `Full reference (read on demand): ${skill.path}`,
  ].join('\n');
}

function toPublicSkill(entry) {
  return {
    id: entry.skill.id,
    name: entry.skill.name,
    domain: entry.skill.domain,
    facet: entry.skill.facet || 'stack',
    source: entry.skill.source,
    score: entry.score,
    baseScore: entry.baseScore ?? entry.score,
    reasons: entry.reasons,
    cardTokens: entry.skill.cardTokens,
    version: entry.skill.version,
    path: entry.skill.path,
  };
}

function buildCompositionSummary(selectedEntries) {
  const facetsCovered = [...new Set(selectedEntries.map((e) => e.skill.facet || 'stack'))];
  const synergyPairs = [];
  for (let i = 0; i < selectedEntries.length; i++) {
    for (let j = i + 1; j < selectedEntries.length; j++) {
      const a = selectedEntries[i].skill;
      const b = selectedEntries[j].skill;
      if (isRelation(a, b, 'composesWith')) {
        synergyPairs.push([a.id, b.id]);
      }
    }
  }
  return { facetsCovered, synergyPairs };
}

function isWordCharCode(code) {
  // 0-9, a-z, A-Z, _
  return (code >= 48 && code <= 57) || (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || code === 95;
}

function isNegatedAt(haystack, matchStart) {
  if (matchStart <= 0) return false;
  const prefix = haystack.slice(Math.max(0, matchStart - 40), matchStart).trimEnd();
  if (!prefix) return false;
  // Stop scanning across hard sentence/clause separators
  const lastBreak = Math.max(prefix.lastIndexOf('.'), prefix.lastIndexOf(';'), prefix.lastIndexOf('!'), prefix.lastIndexOf('?'));
  const clause = lastBreak >= 0 ? prefix.slice(lastBreak + 1).trim() : prefix;
  if (!clause) return false;
  const tokens = clause.split(/[^a-z0-9_]+/).filter(Boolean);
  const window = tokens.slice(-3);
  return window.some((tok) => NEGATION_CUES.has(tok));
}

function matchesFoldedKeyword(haystack, needle) {
  let idx = haystack.indexOf(needle);
  let sawNegated = false;
  while (idx !== -1) {
    const beforeOk = idx === 0 || !isWordCharCode(haystack.charCodeAt(idx - 1));
    const end = idx + needle.length;
    const afterOk = end >= haystack.length || !isWordCharCode(haystack.charCodeAt(end));
    if (beforeOk && afterOk) {
      if (!isNegatedAt(haystack, idx)) return true;
      sawNegated = true;
    }
    idx = haystack.indexOf(needle, idx + 1);
  }
  return sawNegated ? false : false;
}

export function selectSkills({
  prompt = '',
  title = '',
  role = '',
  allowedFiles = [],
  repoPath = '',
  maxSkills = 3,
  maxTokens = 550,
  minScore = 3.0,
  explicitSkills = null,
  catalog = null,
  useYield = true,
  yieldDbPath = null,
} = {}) {
  const t0 = performance.now();
  const activeCatalog = catalog || loadSkillCatalog({ repoPath });
  const tokenBudget = Math.max(120, Math.min(Number(maxTokens) || 550, 1200));
  const defaultLimit = tokenBudget >= 450 ? 3 : 2;
  const skillLimit = Math.max(1, Math.min(Number(maxSkills) || defaultLimit, 5));

  const skippedConflicts = [];
  const skippedOverlaps = [];
  const unknownSkills = [];
  const selectedEntries = [];
  const blocks = [];
  const seenBullets = [];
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
      const conflictId = hasConflict(skill, selectedEntries.map((e) => e.skill));
      if (conflictId) {
        skippedConflicts.push({ id: skill.id, conflictsWith: conflictId });
        continue;
      }
      if (selectedEntries.length >= skillLimit) break;
      const block = formatSkillBlock(skill, seenBullets);
      const blockTokens = estimateTokens(block);
      if (totalTokens + blockTokens > tokenBudget && selectedEntries.length > 0) break;
      selectedEntries.push({
        skill,
        score: 100,
        baseScore: 100,
        reasons: ['explicit'],
      });
      blocks.push(block);
      totalTokens += blockTokens;
    }

    return {
      selected: selectedEntries.map(toPublicSkill),
      skippedConflicts,
      skippedOverlaps,
      unknownSkills,
      compositionSummary: buildCompositionSummary(selectedEntries),
      compositionStop: 'explicit',
      totalTokens,
      briefMarkdown: blocks.join('\n\n'),
      latencyMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  let yieldById = null;
  if (useYield) {
    try {
      yieldById = getSkillYieldStats({ dbPath: yieldDbPath }).byId;
    } catch {
      yieldById = null;
    }
  }

  const rawHaystack = `${title || ''} ${prompt || ''}`.trim();
  const foldedHaystack = foldVietnamese(rawHaystack).replace(/\s+/g, ' ').trim();
  const cleanRole = String(role || '').toLowerCase().trim();
  const fileExts = extractFileExtensions(allowedFiles);
  const stacks = detectRepoFingerprints(repoPath);

  const candidates = [];
  for (const skill of activeCatalog.skills) {
    let score = 0;
    const reasons = [];
    const kwHitSet = new Set();

    // 1. File extension match
    const extHits = fileExts.filter((ext) => skill.extensions.includes(ext));
    const hasExtMatch = extHits.length > 0;
    if (hasExtMatch) {
      const extScore = Math.min(8.0, 5.0 + (extHits.length - 1) * 1.5);
      score += extScore;
      reasons.push(`ext:${extHits.join(',')}`);
    }

    // 2. Role match
    if (cleanRole && skill.roles.includes(cleanRole)) {
      score += 3.0;
      reasons.push(`role:${cleanRole}`);
    }

    // 3. Repo stack fingerprint match (computed early to gate ambiguous 2-char keywords like 'go', 'ai', 'c')
    const stackMatch = stacks.length > 0
      ? stacks.find((st) => {
          if (skill.domain === st) return true;
          if (st === 'embedded' && skill.domain === 'embedded-media') return true;
          const mappedExts = STACK_EXTENSION_MAP[st] || [];
          return skill.extensions.some((e) => mappedExts.includes(e));
        })
      : null;

    // 4. Keyword hits (Unicode EN + VI + accent-folded VI)
    if (foldedHaystack) {
      const matchers = skill.keywordMatchers || [];
      for (const m of matchers) {
        if (GENERIC_KW_STOPWORDS.has(m.folded)) continue;
        // Short ambiguous tokens (e.g. 'ai', 'go', 'c') require corroborating ext or stack signal
        if (m.short && !hasExtMatch && !stackMatch) continue;
        if (matchesFoldedKeyword(foldedHaystack, m.folded)) {
          kwHitSet.add(m.folded);
        }
      }
      if (kwHitSet.size > 0) {
        const hits = [...kwHitSet];
        score += Math.min(11.0, hits.length * 2.2);
        reasons.push(`kw:${hits.slice(0, 3).join(',')}`);
      }

      // 5. Trigram Dice similarity (uses pre-folded text for <2ms routing)
      const sim = trigramDice(foldedHaystack, skill.foldedSimText || foldVietnamese(`${skill.name} ${skill.keywords.join(' ')} ${skill.description}`));
      if (sim >= 0.14) {
        const simScore = Math.min(3.5, sim * 10);
        score += simScore;
        reasons.push(`sim:${sim.toFixed(2)}`);
      }
    }

    if (stackMatch) {
      score += 1.8;
      reasons.push(`stack:${stackMatch}`);
    }

    // 6. Repo-local / pinned preference
    if (skill.source === 'repo' && score > 0) {
      score += 2.0;
      reasons.push('repo-local');
    }
    if (skill.pinned && score > 0) {
      score += 2.0;
      reasons.push('pinned');
    }

    // 7. Empirical Yield Feedback adjustment (only when rawRuns >= 3)
    if (score > 0 && yieldById) {
      const stat = yieldById.get(skill.id);
      if (stat && stat.yieldDelta !== 0) {
        score += stat.yieldDelta;
        reasons.push(`yield:${stat.yieldDelta > 0 ? '+' : ''}${stat.yieldDelta.toFixed(2)}`);
      }
    }

    if (score >= 1.5) {
      const baseWithPriority = Number((score + (skill.priority || 50) * 0.01).toFixed(2));
      candidates.push({ skill, baseScore: baseWithPriority, score: baseWithPriority, reasons, kwHitSet });
    }
  }

  candidates.sort((a, b) => b.baseScore - a.baseScore || a.skill.id.localeCompare(b.skill.id));

  // Round 1: Anchor selection (strictly >= minScore)
  const anchor = candidates.find((c) => c.baseScore >= minScore);
  if (!anchor) {
    return {
      selected: [],
      skippedConflicts,
      skippedOverlaps,
      unknownSkills,
      compositionSummary: { facetsCovered: [], synergyPairs: [] },
      compositionStop: 'gate',
      totalTokens: 0,
      briefMarkdown: '',
      latencyMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  const remaining = new Set(candidates.filter((c) => c !== anchor));
  const anchorBlock = formatSkillBlock(anchor.skill, seenBullets);
  totalTokens = estimateTokens(anchorBlock);
  blocks.push(anchorBlock);
  selectedEntries.push(anchor);

  const recordedConflicts = new Set();
  const recordedOverlaps = new Set();
  let compositionStop = selectedEntries.length >= skillLimit ? 'limit' : 'exhausted';

  // Rounds 2..skillLimit: Iterative greedy complementary composition
  while (selectedEntries.length < skillLimit && remaining.size > 0) {
    const round = selectedEntries.length + 1;
    const roundGate = round === 2
      ? Math.max(minScore, anchor.baseScore * 0.45)
      : Math.max(minScore + 1.0, anchor.baseScore * 0.55);

    const chosenSkills = selectedEntries.map((e) => e.skill);
    const coveredFacets = new Set(chosenSkills.map((s) => s.facet || 'stack'));
    const unionKw = new Set();
    for (const e of selectedEntries) {
      for (const kw of e.kwHitSet) unionKw.add(kw);
    }

    let bestCandidate = null;
    let bestMarginal = -Infinity;
    let bestReasons = null;
    let bestSlim = false;
    let sawBudgetSkip = false;

    for (const cand of remaining) {
      const cSkill = cand.skill;

      // Hard conflict block
      const conflictId = hasConflict(cSkill, chosenSkills);
      if (conflictId) {
        if (!recordedConflicts.has(cSkill.id)) {
          recordedConflicts.add(cSkill.id);
          skippedConflicts.push({ id: cSkill.id, conflictsWith: conflictId });
        }
        continue;
      }

      // Overlap check: hard-block if same facet, otherwise penalize heavily
      const overlapId = hasOverlap(cSkill, chosenSkills);
      const extraReasons = [];
      let delta = 0;
      let hardBlockedOverlap = false;

      let composeEdges = 0;
      const composePartners = [];

      for (const existing of chosenSkills) {
        if (isRelation(cSkill, existing, 'composesWith')) {
          composeEdges++;
          composePartners.push(existing.id);
        }
        if (isRelation(cSkill, existing, 'overlapsWith')) {
          if ((cSkill.facet || 'stack') === (existing.facet || 'stack')) {
            hardBlockedOverlap = true;
            if (!recordedOverlaps.has(cSkill.id)) {
              recordedOverlaps.add(cSkill.id);
              skippedOverlaps.push({ id: cSkill.id, overlapsWith: existing.id, reason: 'same-facet-overlap' });
            }
            break;
          }
          delta -= 3.0;
          extraReasons.push(`overlap:${existing.id}`);
        }
        if ((cSkill.facet || 'stack') === (existing.facet || 'stack')) {
          if (cSkill.domain === existing.domain) {
            delta -= 4.0;
            extraReasons.push('redundant:same-domain-facet');
          } else {
            delta -= 1.5;
            extraReasons.push('same-facet-diff-domain');
          }
        }
      }

      if (hardBlockedOverlap) continue;
      if (overlapId && !extraReasons.some((r) => r.startsWith('overlap:'))) {
        delta -= 3.0;
        extraReasons.push(`overlap:${overlapId}`);
      }

      // Synergy boost only when candidate has meaningful base relevance (>= 1.5)
      if (composeEdges > 0 && cand.baseScore >= 1.5) {
        const synBonus = Math.min(3.5, 2.5 + (composeEdges - 1) * 1.0);
        delta += synBonus;
        extraReasons.push(`synergy:${composePartners.join(',')}`);
      }

      // Orthogonal facet diversity bonus
      const candFacet = cSkill.facet || 'stack';
      if (!coveredFacets.has(candFacet)) {
        delta += 1.5;
        extraReasons.push(`facet:+${candFacet}`);
      }

      // Keyword hit Jaccard redundancy penalty
      if (cand.kwHitSet.size > 0 && unionKw.size > 0 && jaccard(cand.kwHitSet, unionKw) > 0.6) {
        delta -= 2.0;
        extraReasons.push('redundant:kw-overlap');
      }

      const marginal = Number((cand.baseScore + delta).toFixed(2));
      if (marginal < roundGate) continue;

      // Skip candidates that cannot beat current best before computing token preview
      if (
        marginal < bestMarginal ||
        (marginal === bestMarginal && bestCandidate && cSkill.id.localeCompare(bestCandidate.skill.id) >= 0)
      ) {
        continue;
      }

      // Exact upper-bound token budget check (card + header/path wrapper); try slim card fallback before skipping
      let useSlim = false;
      const wrapperTokens = Math.ceil((cSkill.id.length + cSkill.name.length + cSkill.domain.length + (cSkill.facet || 'stack').length + cSkill.path.length + 64) / 4);
      const estTokens = (cSkill.cardTokens || 0) + wrapperTokens;
      if (totalTokens + estTokens > tokenBudget) {
        const previewBlock = formatSkillBlock(cSkill, [...seenBullets]);
        const blockTokens = estimateTokens(previewBlock);
        if (totalTokens + blockTokens > tokenBudget) {
          const slimPreview = formatSlimSkillBlock(cSkill, [...seenBullets]);
          const slimTokens = estimateTokens(slimPreview);
          if (totalTokens + slimTokens > tokenBudget) {
            sawBudgetSkip = true;
            continue;
          }
          useSlim = true;
        }
      }

      bestMarginal = marginal;
      bestCandidate = cand;
      bestReasons = useSlim ? [...extraReasons, 'slim-card'] : extraReasons;
      bestSlim = useSlim;
    }

    if (!bestCandidate) {
      compositionStop = sawBudgetSkip ? 'budget' : 'gate';
      break;
    }

    remaining.delete(bestCandidate);
    const block = bestSlim
      ? formatSlimSkillBlock(bestCandidate.skill, seenBullets)
      : formatSkillBlock(bestCandidate.skill, seenBullets);
    totalTokens += estimateTokens(block);
    blocks.push(block);
    selectedEntries.push({
      skill: bestCandidate.skill,
      baseScore: bestCandidate.baseScore,
      score: bestMarginal,
      reasons: [...bestCandidate.reasons, ...bestReasons],
      kwHitSet: bestCandidate.kwHitSet,
    });

    if (selectedEntries.length >= skillLimit) {
      compositionStop = 'limit';
    }
  }

  return {
    selected: selectedEntries.map(toPublicSkill),
    skippedConflicts,
    skippedOverlaps,
    unknownSkills,
    compositionSummary: buildCompositionSummary(selectedEntries),
    compositionStop,
    totalTokens,
    briefMarkdown: blocks.join('\n\n'),
    latencyMs: Number((performance.now() - t0).toFixed(2)),
  };
}

export {
  loadSkillCatalog,
  validateSkillCatalog,
  recordSkillOutcome,
  getSkillYieldStats,
  computeYieldAdjustment,
  computeAttributionWeight,
};
