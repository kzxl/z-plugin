#!/usr/bin/env node
/**
 * Zero-overhead Cross-IDE Hook for Z-Crew Proactive Delivery.
 * Supports Antigravity, Claude Code, ZCode, and Cursor lifecycle events:
 *   node ./scripts/crew-hook.mjs session-start | post | stop
 *
 * Reads ONLY <ZCREW_DATA_DIR>/inbox-hint.json (<2ms idle, zero SQLite/HTTP overhead).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatInboxBanner, readInboxHintFile } from './lib/inbox.mjs';

const NOTIFIED_FILE = 'hook-notified.json';
const MAX_NOTIFIED_KEYS = 40;

function resolveDataDir() {
  return process.env.ZCREW_DATA_DIR
    ? path.resolve(process.env.ZCREW_DATA_DIR)
    : path.join(os.homedir(), '.z-crew');
}

function readStdin() {
  return new Promise((resolve) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => (raw += chunk));
    process.stdin.on('end', () => resolve(raw));
    process.stdin.on('error', () => resolve(raw));
  });
}

function loadNotifiedMap(dataDir) {
  try {
    const file = path.join(dataDir, NOTIFIED_FILE);
    if (!fs.existsSync(file)) return {};
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveNotifiedMap(dataDir, map) {
  try {
    const keys = Object.keys(map);
    const trimmed = {};
    for (const k of keys.slice(-MAX_NOTIFIED_KEYS)) {
      trimmed[k] = map[k];
    }
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, NOTIFIED_FILE), JSON.stringify(trimmed), 'utf8');
  } catch {
    // fail-open dedupe write
  }
}

function resolvePhase(arg, ev) {
  if (arg === 'session-start' || arg === 'post' || arg === 'stop') return arg;
  const eventName = String(ev?.hook_event_name || ev?.hookEventName || '').toLowerCase();
  if (eventName.includes('session')) return 'session-start';
  if (eventName.includes('stop')) return 'stop';
  return 'post';
}

function respondEmpty(phase, isAntigravity) {
  if (!isAntigravity) return;
  if (phase === 'stop') {
    process.stdout.write(JSON.stringify({ decision: 'allow' }));
  } else {
    process.stdout.write('{}');
  }
}

async function main() {
  const raw = await readStdin();
  let ev = {};
  try {
    if (raw && raw.trim()) ev = JSON.parse(raw);
  } catch {
    ev = {};
  }

  const phase = resolvePhase(process.argv[2], ev);
  const isCursor = Boolean(ev.hook_event_name || ev.workspace_roots);
  const isAntigravity =
    !isCursor && Boolean(ev.toolCall || ev.hookEventName || ev.workspacePaths || ev.conversationId);
  const cwd = ev.cwd || ev.workspacePaths?.[0] || ev.workspace_roots?.[0] || process.cwd();
  const dataDir = resolveDataDir();

  // Fast path: pure JSON hint read (<2ms, zero SQLite/HTTP).
  const items = readInboxHintFile(dataDir, { repoPath: cwd });
  if (items.length === 0) {
    respondEmpty(phase, isAntigravity);
    return;
  }

  const tool = String(ev.toolCall?.name || ev.tool_name || ev.toolName || '');
  if (phase === 'post' && (/^zcrew_/i.test(tool) || /mcp__.*zcrew_/i.test(tool) || /mcp__z-crew/i.test(tool))) {
    respondEmpty(phase, isAntigravity);
    return;
  }

  if (phase === 'stop' && (ev.continuationActive === true || ev.stop_hook_active === true)) {
    respondEmpty(phase, isAntigravity);
    return;
  }

  // Antigravity PostToolUse does not surface additionalContext; covered by SessionStart, Stop, and cli.mjs watch.
  if (phase === 'post' && isAntigravity) {
    respondEmpty(phase, true);
    return;
  }

  const maxId = items.reduce((acc, it) => (Number(it.id) > acc ? Number(it.id) : acc), 0);
  const sessionId =
    ev.conversationId || ev.session_id || ev.conversation_id || process.env.ANTIGRAVITY_CONVERSATION_ID || 'default';
  const dedupeKey = `${sessionId}:${phase}`;
  const notified = loadNotifiedMap(dataDir);
  if (phase !== 'session-start' && Number(notified[dedupeKey] ?? 0) >= maxId) {
    respondEmpty(phase, isAntigravity);
    return;
  }

  const banner = formatInboxBanner(items);
  if (!banner) {
    respondEmpty(phase, isAntigravity);
    return;
  }

  if (phase !== 'session-start') {
    notified[dedupeKey] = maxId;
    saveNotifiedMap(dataDir, notified);
  }

  if (phase === 'session-start') {
    if (isAntigravity) {
      process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: banner } }] }));
    } else if (isCursor) {
      process.stdout.write(JSON.stringify({ additionalContext: banner }));
    } else {
      process.stdout.write(
        JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: banner } }),
      );
    }
    return;
  }

  if (phase === 'post') {
    if (isCursor) {
      process.stdout.write(JSON.stringify({ additionalContext: banner }));
    } else {
      process.stdout.write(
        JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: banner } }),
      );
    }
    return;
  }

  // stop
  if (isAntigravity) {
    process.stdout.write(JSON.stringify({ decision: 'continue', reason: banner }));
  } else if (isCursor) {
    process.stdout.write(JSON.stringify({ followup_message: banner }));
  } else {
    process.stdout.write(JSON.stringify({ decision: 'block', reason: banner }));
  }
}

main().catch(() => process.exit(0));
