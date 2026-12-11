/**
 * Host-neutral harness lifecycle adapter.
 * Canonical phases: pre_tool | post_tool | stop | session_start.
 * Canonical decisions stay in harness-gate (allow | block | warn via flags).
 * This module only normalizes Cursor payloads and renders host dialects.
 */

import fs from 'node:fs';
import path from 'node:path';

/** Cursor on Windows reports roots as `/e:/proj`; path.resolve would turn that into `E:\E:\proj`. */
export function normalizeHostPath(value) {
  const text = String(value || '');
  const drive = text.match(/^[\\/]([a-zA-Z]):[\\/](.*)$/);
  if (drive) return `${drive[1].toUpperCase()}:\\${drive[2].replace(/\//g, '\\')}`;
  return text;
}

function hasWorkspaceMarker(dir) {
  try {
    return fs.existsSync(path.join(dir, 'package.json')) || fs.existsSync(path.join(dir, '.zero-token.json'));
  } catch {
    return false;
  }
}

function walkToWorkspace(start) {
  if (!start) return '';
  let dir = path.resolve(normalizeHostPath(start));
  try {
    if (fs.existsSync(dir) && !fs.statSync(dir).isDirectory()) dir = path.dirname(dir);
  } catch {
    return '';
  }
  for (let i = 0; i < 8; i++) {
    if (hasWorkspaceMarker(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return '';
}

/** Prefer the workspace that owns the edit, even when the hook process cwd is elsewhere. */
export function resolveEventCwd(raw = {}, fallback = process.cwd()) {
  const roots = Array.isArray(raw.workspace_roots) ? raw.workspace_roots : [];
  const seeds = [...roots, raw.cwd, raw.file_path, fallback];
  for (const seed of seeds) {
    const found = walkToWorkspace(seed);
    if (found) return found;
  }
  const first = roots[0] || raw.cwd || fallback;
  return path.resolve(normalizeHostPath(first || process.cwd()));
}

export function normalizeCursorEvent(raw = {}) {
  const name = String(raw.hook_event_name || '');
  const phaseByName = {
    beforeShellExecution: 'pre_tool',
    beforeReadFile: 'pre_tool',
    afterShellExecution: 'post_tool',
    afterFileEdit: 'post_tool',
    afterMCPExecution: 'post_tool',
    stop: 'stop',
    sessionStart: 'session_start',
  };
  const phase = phaseByName[name];
  if (!phase) return null;

  const sessionId = raw.conversation_id || raw.session_id || raw.sessionId || null;
  const cwd = raw.cwd || raw.workspace_roots?.[0] || '';
  let tool = null;
  if (name === 'afterFileEdit') {
    tool = { name: 'edit', paths: raw.file_path ? [normalizeHostPath(raw.file_path)] : [] };
  } else if (name === 'afterMCPExecution') {
    tool = { name: 'mcp', toolName: String(raw.tool_name || ''), server: String(raw.mcp_server_name || ''), input: raw.tool_input };
  } else if (name === 'beforeShellExecution' || name === 'afterShellExecution') {
    tool = { name: 'shell', command: String(raw.command || '') };
  } else if (name === 'beforeReadFile') {
    tool = { name: 'read', paths: raw.file_path ? [normalizeHostPath(raw.file_path)] : [] };
  }

  const result = name === 'afterShellExecution'
    ? { output: raw.output == null ? '' : String(raw.output) }
    : null;

  return {
    host: 'cursor',
    phase,
    event: name,
    sessionId: sessionId ? String(sessionId) : null,
    cwd,
    tool,
    result,
    status: raw.status || '',
    loopCount: Number(raw.loop_count) || 0,
  };
}

export function renderHostDecision(host, phase, gate = {}) {
  const continuing = gate.decision === 'block' || gate.decision === 'continue';
  if (host === 'cursor' && phase === 'stop') {
    if (continuing && gate.reason) return { followup_message: gate.reason };
    return {};
  }
  if (host === 'cursor' && phase === 'session_start') {
    return gate.reason ? { additional_context: gate.reason } : {};
  }
  if (host === 'cursor' && phase === 'pre_tool') {
    if (gate.decision === 'deny') {
      return {
        permission: 'deny',
        user_message: gate.reason || 'Blocked by z-harness',
        agent_message: gate.reason || 'Blocked by z-harness',
      };
    }
    if (gate.decision === 'ask') {
      return {
        permission: 'ask',
        user_message: gate.reason || 'z-harness asks for confirmation',
        agent_message: gate.reason || 'z-harness asks for confirmation',
      };
    }
    if (gate.reason) return { permission: 'allow', agent_message: gate.reason };
    return { permission: 'allow' };
  }
  return {};
}
