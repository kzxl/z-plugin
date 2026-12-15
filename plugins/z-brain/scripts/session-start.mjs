#!/usr/bin/env node
/**
 * SessionStart Auto-Recall Hook for Z-Brain
 * Automatically injects an ultra-lean L0 continuity summary (<60 tokens)
 * when a session begins, referencing recent decisions and key gotchas for the current project.
 */

import { buildContinuityBrief } from './lib/continuity-brief.mjs';

function readStdin() {
  return new Promise((resolve) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (raw += c));
    process.stdin.on('end', () => resolve(raw));
    process.stdin.on('error', () => resolve(raw));
  });
}

function finish(isAntigravity, contextMessage = null) {
  if (isAntigravity) {
    const out = contextMessage
      ? { injectSteps: [{ systemMessage: { systemMessage: contextMessage } }] }
      : {};
    process.stdout.write(JSON.stringify(out));
    process.exit(0);
  }
  if (contextMessage) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'SessionStart',
          additionalContext: contextMessage
        }
      })
    );
  }
  process.exit(0);
}

async function main() {
  let ev = {};
  try {
    const raw = await readStdin();
    if (raw && raw.trim()) {
      ev = JSON.parse(raw);
    }
  } catch {}

  const isAntigravity = Boolean(ev.hookEventName || ev.workspacePaths || ev.conversationId);
  const cwd = ev.cwd || ev.workspacePaths?.[0] || process.cwd();
  const contextMessage = await buildContinuityBrief(cwd);
  finish(isAntigravity, contextMessage);
}

main().catch(() => process.exit(0));
