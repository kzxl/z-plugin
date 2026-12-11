#!/usr/bin/env node
/**
 * Z-Probe Standalone CLI
 * Allows terminal inspection of failure surfaces, probe sessions, and compiled test plans.
 */

import { createProbeEngine } from './lib/probe-engine.mjs';

const BOOLEAN_FLAGS = new Set(['diff', 'deep', 'perspectives', 'dna', 'prefer', 'avoid', 'quick', 'help']);

const USAGE = `Usage: cli.mjs <command> [options]

Commands:
  surface [files...]   Scan files or git diff (--quick, --diff, --deep, --perspectives, --mode advisor)
  testplan <id>        Compile test or proposal plan (--format markdown|json, --framework ..., --max-proposals <n>)
  status               Show workspace probe sessions and calibration (--dna)
  dna <subcommand>     Manage Design DNA (stats | list | add | forget)
  help                 Show this help message

Options:
  --quick              Single-call top-5 risk report with no SQLite session
  --cwd <dir>          Workspace directory
  -h, --help           Show this help message`;

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h') {
      flags.help = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (!BOOLEAN_FLAGS.has(key) && next && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0] || 'status';
  if (flags.help || cmd === 'help') {
    console.log(USAGE);
    return;
  }
  const cwd = flags.cwd ? String(flags.cwd) : process.cwd();
  const engine = createProbeEngine({ cwd });

  try {
    if (cmd === 'surface') {
      const files = positional.slice(1);
      const context = {};
      if (typeof flags.platform === 'string') context.platform = flags.platform;
      if (typeof flags.audience === 'string') context.audience = flags.audience;
      if (typeof flags.risk === 'string') context.risk_profile = flags.risk;

      const result = await engine.surface({
        cwd,
        files,
        use_git_diff: Boolean(flags.diff),
        deep: Boolean(flags.deep),
        perspectives: Boolean(flags.perspectives),
        quick: Boolean(flags.quick),
        mode: flags.mode === 'advisor' ? 'advisor' : 'risk',
        prompt: typeof flags.prompt === 'string' ? flags.prompt : '',
        ...(Object.keys(context).length > 0 ? { context } : {}),
        framework: typeof flags.framework === 'string' ? flags.framework : undefined
      });
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    if (cmd === 'testplan') {
      const sessionId = positional[1];
      if (!sessionId) {
        console.error('Usage: cli.mjs testplan <session_id> [--format markdown|json] [--max-proposals <n>]');
        process.exitCode = 1;
        return;
      }
      const maxProposalsRaw = flags['max-proposals'] ?? flags.max_proposals;
      const maxProposals = maxProposalsRaw !== undefined && Number.isFinite(Number(maxProposalsRaw)) && Number(maxProposalsRaw) > 0
        ? Number(maxProposalsRaw)
        : undefined;
      const plan = engine.testplan({
        session_id: sessionId,
        framework: typeof flags.framework === 'string' ? flags.framework : undefined,
        format: flags.format === 'markdown' ? 'markdown' : 'json',
        ...(maxProposals !== undefined ? { max_proposals: maxProposals } : {})
      });
      console.log(plan.markdown ? plan.markdown : JSON.stringify(plan, null, 2));
      return;
    }

    if (cmd === 'status') {
      console.log(JSON.stringify(engine.status({ include_dna: Boolean(flags.dna) }), null, 2));
      return;
    }

    if (cmd === 'dna') {
      const sub = positional[1] || 'stats';
      if (sub === 'stats') {
        console.log(JSON.stringify(engine.dna({ action: 'stats' }), null, 2));
        return;
      }
      if (sub === 'list') {
        console.log(JSON.stringify(engine.dna({
          action: 'list',
          polarity: typeof flags.polarity === 'string' ? flags.polarity : null,
          status: typeof flags.status === 'string' ? flags.status : null,
          archetype: typeof flags.archetype === 'string' ? flags.archetype : null
        }), null, 2));
        return;
      }
      if (sub === 'forget') {
        const target = positional[2];
        if (!target) {
          console.error('Usage: cli.mjs dna forget <atom_id_or_pattern_key>');
          process.exitCode = 1;
          return;
        }
        console.log(JSON.stringify(engine.dna({ action: 'forget', target }), null, 2));
        return;
      }
      if (sub === 'add') {
        const patternKey = positional[2];
        if (!patternKey || (!flags.prefer && !flags.avoid)) {
          console.error('Usage: cli.mjs dna add <pattern_key> --prefer|--avoid [--archetype ...] [--platform ...] [--audience ...] [--risk ...] [--rationale "..."]');
          process.exitCode = 1;
          return;
        }
        console.log(JSON.stringify(engine.dna({
          action: 'add',
          cwd,
          pattern_key: patternKey,
          polarity: flags.avoid ? 'AVOID' : 'PREFER',
          archetype: typeof flags.archetype === 'string' ? flags.archetype : 'GENERAL',
          platform: typeof flags.platform === 'string' ? flags.platform : 'any',
          audience: typeof flags.audience === 'string' ? flags.audience : 'any',
          risk_profile: typeof flags.risk === 'string' ? flags.risk : 'operational',
          title: typeof flags.title === 'string' ? flags.title : patternKey,
          rationale: typeof flags.rationale === 'string' ? flags.rationale : ''
        }), null, 2));
        return;
      }
      console.error(`Unknown dna subcommand: ${sub}. Use: stats | list | add | forget`);
      process.exitCode = 1;
      return;
    }

    console.error(`Unknown command: ${cmd}. Use: surface | testplan | status | dna`);
    process.exitCode = 1;
  } finally {
    engine.close();
  }
}

main().catch((err) => {
  console.error(err?.message || String(err));
  process.exit(1);
});
