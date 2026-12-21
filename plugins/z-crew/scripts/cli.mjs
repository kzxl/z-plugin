#!/usr/bin/env node
/**
 * Z-Crew CLI entrypoint:
 *   node scripts/cli.mjs serve [--port 4789]
 *   node scripts/cli.mjs roster [list|health]
 *   node scripts/cli.mjs dispatch --member <id>|--role <role> --repo <path> --prompt <text> [--isolation direct|worktree] [--permission read_only|auto_edit|full] [--wait]
 *   node scripts/cli.mjs status <jobId>
 */

import { CrewDb, resolveDefaultDataDir } from './lib/db.mjs';
import { CrewEngine } from './lib/crew-engine.mjs';
import { isTeamActive } from './lib/team-workflow.mjs';
import { startHttpServer } from './lib/http-server.mjs';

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

const [, , cmd = 'help', ...rest] = process.argv;
const { flags, positional } = parseFlags(rest);
const db = new CrewDb(resolveDefaultDataDir());
const engine = new CrewEngine(db);

try {
  if (cmd === 'serve') {
    const port = Number(flags.port || process.env.ZCREW_PORT || 4789);
    const srv = await startHttpServer(engine, { port });
    console.log(`[z-crew] Dashboard running at ${srv.url}`);
    const stop = async () => {
      await engine.shutdown();
      await srv.close();
      db.close();
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    await new Promise(() => {});
  } else if (cmd === 'roster') {
    const sub = positional[0] || 'list';
    if (sub === 'health') {
      const health = await engine.probeHealth(flags.member);
      console.log(JSON.stringify(health, null, 2));
    } else {
      const roster = await engine.listRoster(Boolean(flags.refresh));
      console.log(JSON.stringify(roster, null, 2));
    }
    db.close();
  } else if (cmd === 'dispatch') {
    if (!flags.repo || !flags.prompt) {
      throw new Error('Usage: dispatch (--member <id> | --role <role>) --repo <path> --prompt <text> [--wait]');
    }
    const job = await engine.dispatch({
      memberId: typeof flags.member === 'string' ? flags.member : undefined,
      role: typeof flags.role === 'string' ? flags.role : undefined,
      repoPath: String(flags.repo),
      prompt: String(flags.prompt),
      title: typeof flags.title === 'string' ? flags.title : undefined,
      isolation: typeof flags.isolation === 'string' ? flags.isolation : undefined,
      permissionMode: typeof flags.permission === 'string' ? flags.permission : undefined,
      verifyCommand: typeof flags.verify === 'string' ? flags.verify : undefined,
      team: flags.team ? { reviewerId: typeof flags.reviewer === 'string' ? flags.reviewer : undefined } : undefined,
      allowFallback: flags['no-fallback'] ? false : true,
      timeoutSec: flags.timeout ? Number(flags.timeout) : undefined,
    });

    if (flags.wait || flags.team) {
      let current = engine.getJob(job.id);
      while (current && (['queued', 'running', 'verifying'].includes(current.status) || isTeamActive(current.team))) {
        await new Promise((r) => setTimeout(r, 400));
        current = engine.getJob(job.id);
      }
      console.log(JSON.stringify(current, null, 2));
      const exitCode = current?.status === 'completed' ? 0 : 1;
      db.close();
      process.exit(exitCode);
    } else {
      console.log(JSON.stringify(job, null, 2));
      db.close();
    }
  } else if (cmd === 'status') {
    const jobId = positional[0];
    if (!jobId) throw new Error('Usage: status <jobId>');
    const job = engine.getJob(jobId);
    if (!job) throw new Error(`Job not found: ${jobId}`);
    console.log(JSON.stringify({ job, events: engine.getEvents(jobId, 0, 50) }, null, 2));
    db.close();
  } else {
    console.log(
      [
        'Z-Crew CLI',
        '  serve [--port 4789]',
        '  roster [list|health] [--member <id>]',
        '  dispatch (--member <id> | --role <role>) --repo <path> --prompt <text> [--isolation direct|worktree] [--permission read_only|auto_edit|full] [--wait]',
        '    --team --verify <command> [--reviewer <id>]  Run the edit, review, and test handoffs and wait for the result.',
        '  status <jobId>',
      ].join('\n'),
    );
    db.close();
  }
} catch (err) {
  console.error(`[z-crew] ${err instanceof Error ? err.message : String(err)}`);
  db.close();
  process.exit(1);
}
