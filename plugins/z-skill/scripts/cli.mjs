#!/usr/bin/env node
/**
 * Z-Skill CLI
 * Usage:
 *   node cli.mjs select --prompt "..." [--title "..."] [--role ...] [--files "a.rs,b.rs"] [--repo ...] [--max 2] [--budget 450] [--json]
 *   node cli.mjs list [--domain ...] [--role ...] [--query ...] [--json]
 *   node cli.mjs view <id>
 *   node cli.mjs validate
 *   node cli.mjs stats
 */
import { loadSkillCatalog, selectSkills, validateSkillCatalog } from './lib/skill-router.mjs';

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
        flags[key] = next;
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
    maxSkills: flags.max ? Number(flags.max) : 2,
    maxTokens: flags.budget ? Number(flags.budget) : 450,
    explicitSkills,
  });
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Selected ${result.selected.length} skill(s) (~${result.totalTokens} tok, ${result.latencyMs}ms):`);
    for (const s of result.selected) {
      console.log(`  - ${s.id} [${s.domain}] score=${s.score} (${s.reasons.join(', ')})`);
    }
    if (result.briefMarkdown) {
      console.log('\n' + result.briefMarkdown);
    }
  }
} else if (cmd === 'list') {
  const catalog = loadSkillCatalog({ repoPath: typeof flags.repo === 'string' ? flags.repo : '' });
  const domain = typeof flags.domain === 'string' ? flags.domain.toLowerCase() : '';
  const role = typeof flags.role === 'string' ? flags.role.toLowerCase() : '';
  const query = typeof flags.query === 'string' ? flags.query.toLowerCase() : '';
  const items = catalog.skills.filter((s) => {
    if (domain && s.domain !== domain) return false;
    if (role && !s.roles.includes(role)) return false;
    if (query && !`${s.id} ${s.name} ${s.description}`.toLowerCase().includes(query)) return false;
    return true;
  });
  if (flags.json) {
    console.log(JSON.stringify(items, null, 2));
  } else {
    console.log(`Found ${items.length} skill(s):`);
    for (const s of items) {
      console.log(`  ${s.id.padEnd(32)} [${s.domain}] (${s.source}, ${s.cardTokens}t) — ${s.name}`);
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
    console.log(JSON.stringify(skill, null, 2));
  } else {
    console.log(`# ${skill.name} (${skill.id})\nDomain: ${skill.domain} | Source: ${skill.source} | Card: ${skill.cardTokens} tok\nPath: ${skill.path}\n\n## L1 Card\n${skill.card}\n\n## L2 Body\n${skill.body}`);
  }
} else if (cmd === 'validate') {
  const catalog = loadSkillCatalog({ repoPath: typeof flags.repo === 'string' ? flags.repo : '', forceReload: true });
  const report = validateSkillCatalog(catalog);
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exit(1);
} else if (cmd === 'stats') {
  const catalog = loadSkillCatalog({ repoPath: typeof flags.repo === 'string' ? flags.repo : '' });
  const report = validateSkillCatalog(catalog);
  console.log(`Z-Skill catalog: ${report.totalSkills} skills (${report.libraryCount} curated, ${report.pluginCount} plugin, ${report.repoCount} repo)`);
  for (const [domain, count] of Object.entries(report.domains).sort()) {
    console.log(`  ${domain.padEnd(16)} ${count}`);
  }
  console.log(`Valid: ${report.passed} (${report.errors.length} errors, ${report.warnings.length} warnings)`);
} else {
  console.error('Unknown command. Use: select | list | view | validate | stats');
  process.exit(1);
}
