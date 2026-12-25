#!/usr/bin/env node
/**
 * PostToolUse Harvest Advisor Hook for Z-Brain (standalone entry point).
 * The verdict and rate limit live in z-runtime, shared with z-token's unified hook, so the two never disagree.
 * Without z-runtime it stays silent.
 */

import { loadRuntimeModule } from './lib/capability-loader.mjs';

function readStdin() {
  return new Promise((resolve) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (raw += c));
    process.stdin.on('end', () => resolve(raw));
    process.stdin.on('error', () => resolve(raw));
  });
}

async function main() {
  const raw = await readStdin();
  let ev;
  try {
    ev = JSON.parse(raw || '{}');
  } catch {
    return;
  }

  if (ev.toolCall || ev.hookEventName || ev.workspacePaths) {
    process.stdout.write('{}'); // Antigravity expects a JSON object
    return;
  }
  if (!['Bash', 'run_command'].includes(ev.tool_name || '')) return;

  const runner = await loadRuntimeModule('harness-hook-runner.mjs', { from: import.meta.url });
  const additionalContext = runner?.checkHarvestAdvice?.(ev, ev.tool_input || {});
  if (!additionalContext) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }));
}

main().catch(() => process.exit(0));
