#!/usr/bin/env node
/**
 * Z-Skill CLI
 * Usage:
 *   node cli.mjs select --prompt "..." [--title "..."] [--role ...] [--files "a.rs,b.rs"] [--repo ...] [--max 3] [--budget 550] [--json]
 *   node cli.mjs list [--domain ...] [--facet stack|concern|workflow] [--role ...] [--query ...] [--json]
 *   node cli.mjs view <id>
 *   node cli.mjs validate
 *   node cli.mjs stats
 *   node cli.mjs yield [--min-runs 0] [--json]
 *   node cli.mjs record-outcome --skills "a,b" --passed|--failed [--job ...] [--repo ...] [--role ...]
 *   node cli.mjs distill-candidates [--project ...] [--min 3] [--limit 10] [--json]
 *   node cli.mjs distill --id <id> --name "<name>" --domain <domain> --lesson "<fix>" --repo <path> [--write]
 */
import {
  getSkillYieldStats,
  loadSkillCatalog,
  recordSkillOutcome,
  selectSkills,
  validateSkillCatalog,
} from './lib/skill-router.mjs';
import { distillSkillToLibrary, findDistillCandidates } from './lib/skill-distiller.mjs';

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = args[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        if (key === 'lesson') {
          flags.lessons = flags.lessons || [];
          flags.lessons.push(next);
        } else {
          flags[key] = next;
        }
        i++;
      }
    } else {
      positional.push(token);
    }
  }
  return { flags, positional };
}

const [cmd = 'stats', ...rest] = process.argv.slice(2);
const { flags, positional } = parseFlags(rest);

if (cmd === 'select') {
  const allowedFiles = typeof flags.files === 'string'
    ? flags.files.split(',').map((f) => f.trim()).filter(Boolean)
    : [];
  const explicitSkills = typeof flags.skills === 'string'
    ? flags.skills.split(',').map((s) => s.trim()).filter(Boolean)
    : null;
  const result = selectSkills({
    prompt: typeof flags.prompt === 'string' ? flags.prompt : positional.join(' '),
    title: typeof flags.title === 'string' ? flags.title : '',
    role: typeof flags.role === 'string' ? flags.role : '',
    allowedFiles,
    repoPath: typeof flags.repo === 'string' ? flags.repo : '',
    maxSkills: flags.max ? Number(flags.max) : 3,
    maxTokens: flags.budget ? Number(flags.budget) : 550,
    explicitSkills,
  });
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Selected ${result.selected.length} skill(s) (~${result.totalTokens} tok, ${result.latencyMs}ms, stop=${result.compositionStop}):`);
    for (const s of result.selected) {
      console.log(`  - ${s.id} [${s.domain} · ${s.facet}] score=${s.score} (${s.reasons.join(', ')})`);
    }
    if (result.compositionSummary?.synergyPairs?.length) {
      console.log(`Synergy pairs: ${result.compositionSummary.synergyPairs.map((p) => p.join(' + ')).join(', ')}`);
    }
    if (result.skippedOverlaps?.length) {
      console.log(`Skipped overlaps: ${result.skippedOverlaps.map((o) => `${o.id}~${o.overlapsWith}`).join(', ')}`);
    }
    if (result.briefMarkdown) {
      console.log('\n' + result.briefMarkdown);
    }
  }
} else if (cmd === 'list') {
  const catalog = loadSkillCatalog({ repoPath: typeof flags.repo === 'string' ? flags.repo : '' });
  const domain = typeof flags.domain === 'string' ? flags.domain.toLowerCase() : '';
  const facet = typeof flags.facet === 'string' ? flags.facet.toLowerCase() : '';
  const role = typeof flags.role === 'string' ? flags.role.toLowerCase() : '';
  const query = typeof flags.query === 'string' ? flags.query.toLowerCase() : '';
  const items = catalog.skills.filter((s) => {
    if (domain && s.domain !== domain) return false;
    if (facet && s.facet !== facet) return false;
    if (role && !s.roles.includes(role)) return false;
    if (query && !`${s.id} ${s.name} ${s.description}`.toLowerCase().includes(query)) return false;
    return true;
  });
  if (flags.json) {
    console.log(JSON.stringify(items.map(({ keywordMatchers: _km, ...rest }) => rest), null, 2));
  } else {
    console.log(`Found ${items.length} skill(s):`);
    for (const s of items) {
      console.log(`  ${s.id.padEnd(36)} [${s.domain} · ${s.facet}] (${s.source}, ${s.cardTokens}t) — ${s.name}`);
    }
  }
} else if (cmd === 'view') {
  const id = String(positional[0] || '').toLowerCase();
  const catalog = loadSkillCatalog({ repoPath: typeof flags.repo === 'string' ? flags.repo : '' });
  const skill = catalog.byId.get(id);
  if (!skill) {
    console.error(`Skill '${id}' not found.`);
    process.exit(1);
  }
  if (flags.json) {
    const { keywordMatchers: _km, ...publicSkill } = skill;
    console.log(JSON.stringify(publicSkill, null, 2));
  } else {
    console.log(`# ${skill.name} (${skill.id})\nDomain: ${skill.domain} | Facet: ${skill.facet} | Scope: ${skill.scope} | Source: ${skill.source} | Card: ${skill.cardTokens} tok\nPath: ${skill.path}\n\n## L1 Card\n${skill.card}\n\n## L2 Body\n${skill.body}`);
  }
} else if (cmd === 'validate') {
  const catalog = loadSkillCatalog({ repoPath: typeof flags.repo === 'string' ? flags.repo : '', forceReload: true });
  const report = validateSkillCatalog(catalog);
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exit(1);
} else if (cmd === 'yield') {
  const stats = getSkillYieldStats({ minRuns: flags['min-runs'] ? Number(flags['min-runs']) : 0 });
  const payload = {
    totalOutcomes: stats.totalOutcomes,
    topPerformers: stats.topPerformers,
    needsTuning: stats.needsTuning,
    toxicPairs: stats.toxicPairs,
    items: stats.items,
  };
  if (flags.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(`Skill Yield Telemetry (${stats.totalOutcomes} recorded outcome(s)):`);
    for (const i of stats.items.slice(0, 20)) {
      const flag = i.needsTuning ? ' [NEEDS_TUNING]' : '';
      console.log(`  ${i.skillId.padEnd(36)} ${i.passes}/${i.totalRuns} (raw ${i.passRate}%, weighted ${i.weightedPassRate}%) delta=${i.yieldDelta >= 0 ? '+' : ''}${i.yieldDelta}${flag}`);
    }
    if (stats.toxicPairs.length > 0) {
      console.log('Toxic pairs:');
      for (const p of stats.toxicPairs) {
        console.log(`  - ${p.skills.join(' + ')} (${p.failRate}% fail over ${p.runs} runs) — ${p.suggestion}`);
      }
    }
    if (stats.items.length === 0) console.log('  (no outcomes recorded yet)');
  }
} else if (cmd === 'record-outcome') {
  const skillIds = typeof flags.skills === 'string'
    ? flags.skills.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const passed = flags.failed ? false : Boolean(flags.passed);
  const res = recordSkillOutcome({
    skillIds,
    jobId: typeof flags.job === 'string' ? flags.job : null,
    repoPath: typeof flags.repo === 'string' ? flags.repo : '',
    role: typeof flags.role === 'string' ? flags.role : '',
    passed,
  });
  console.log(JSON.stringify(res, null, 2));
} else if (cmd === 'distill-candidates') {
  const res = findDistillCandidates({
    project: typeof flags.project === 'string' ? flags.project : '',
    minClusterSize: flags.min ? Number(flags.min) : 3,
    limit: flags.limit ? Number(flags.limit) : 10,
  });
  if (flags.json) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    console.log(`Memory DB online: ${res.brainOnline} | Distill candidates: ${res.candidates.length}`);
    for (const c of res.candidates) {
      console.log(`  ${c.clusterKey.padEnd(28)} (${c.count} atoms) -> ${c.suggestedId} [${c.suggestedDomain}]`);
    }
  }
} else if (cmd === 'distill') {
  const res = distillSkillToLibrary({
    id: typeof flags.id === 'string' ? flags.id : positional[0],
    name: typeof flags.name === 'string' ? flags.name : flags.id || positional[0],
    domain: typeof flags.domain === 'string' ? flags.domain : 'architecture',
    facet: typeof flags.facet === 'string' ? flags.facet : null,
    roles: typeof flags.roles === 'string' ? flags.roles.split(',') : ['backend', 'bugfix'],
    extensions: typeof flags.ext === 'string' ? flags.ext.split(',') : [],
    keywords: typeof flags.keywords === 'string' ? flags.keywords.split(',') : [],
    lessons: flags.lessons || [],
    repoPath: typeof flags.repo === 'string' ? flags.repo : '',
    dryRun: !flags.write,
  });
  console.log(JSON.stringify(res, null, 2));
} else if (cmd === 'stats') {
  const catalog = loadSkillCatalog({ repoPath: typeof flags.repo === 'string' ? flags.repo : '' });
  const report = validateSkillCatalog(catalog);
  const y = getSkillYieldStats();
  console.log(`Z-Skill catalog: ${report.totalSkills} skills (${report.libraryCount} curated, ${report.pluginCount} plugin, ${report.repoCount} repo)`);
  console.log(`Facets: stack=${report.facets.stack}, concern=${report.facets.concern}, workflow=${report.facets.workflow}`);
  for (const [domain, count] of Object.entries(report.domains).sort()) {
    console.log(`  ${domain.padEnd(18)} ${count}`);
  }
  console.log(`Valid: ${report.passed} (${report.errors.length} errors, ${report.warnings.length} warnings) | Yield outcomes: ${y.totalOutcomes}`);
} else {
  console.error('Unknown command. Use: select | list | view | validate | stats | yield | record-outcome | distill-candidates | distill');
  process.exit(1);
}
