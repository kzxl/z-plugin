#!/usr/bin/env node
/**
 * Z-Probe Standalone CLI
 * Allows terminal inspection of failure surfaces, probe sessions, and compiled test plans.
 */

import { createProbeEngine } from './lib/probe-engine.mjs';

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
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
  const cwd = flags.cwd ? String(flags.cwd) : process.cwd();
  const engine = createProbeEngine({ cwd });

  try {
    if (cmd === 'surface') {
      const files = positional.slice(1);
      const result = await engine.surface({
        cwd,
        files,
        use_git_diff: Boolean(flags.diff),
        deep: Boolean(flags.deep),
        perspectives: Boolean(flags.perspectives),
        framework: typeof flags.framework === 'string' ? flags.framework : undefined
      });
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    if (cmd === 'testplan') {
      const sessionId = positional[1];
      if (!sessionId) {
        console.error('Usage: cli.mjs testplan <session_id> [--format markdown|json]');
        process.exitCode = 1;
        return;
      }
      const plan = engine.testplan({
        session_id: sessionId,
        framework: typeof flags.framework === 'string' ? flags.framework : undefined,
        format: flags.format === 'markdown' ? 'markdown' : 'json'
      });
      console.log(plan.markdown ? plan.markdown : JSON.stringify(plan, null, 2));
      return;
    }

    if (cmd === 'status') {
      console.log(JSON.stringify(engine.status(), null, 2));
      return;
    }

    console.error(`Unknown command: ${cmd}. Use: surface | testplan | status`);
    process.exitCode = 1;
  } finally {
    engine.close();
  }
}

main().catch((err) => {
  console.error(err?.message || String(err));
  process.exit(1);
});
