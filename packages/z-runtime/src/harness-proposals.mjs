/**
 * Accepted design proposals as part of the harness contract.
 *
 * z-probe (advisor mode) produces proposals; once the user accepts one, it becomes a tracked item:
 *   anchor   file the proposal is about (from source_ref)
 *   verify   optional command that proves the proposal was delivered
 *
 * Proposals live per workspace (the MCP server that records a decision does not know which chat is
 * working), and are matched to a chat through the files that chat edited (`contract.touched`).
 * A chat is only held responsible for proposals anchored to files it touched; everything else is a reminder.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { matchAcceptance, normalizeTargetPath, resolveHarnessDir, workspaceKey } from './harness-state.mjs';

const OPEN_OUTCOMES = new Set(['ACCEPTED', 'ACCEPTED_MODIFIED']);
const DROP_OUTCOMES = new Set(['REJECTED_CONTEXT', 'REJECTED_BLOAT']);
const MAX_PROPOSALS = 40;
const TTL_MS = 14 * 24 * 60 * 60 * 1000;

function proposalsFile(cwd, opts = {}) {
  return path.join(resolveHarnessDir(opts), `proposals-${workspaceKey(cwd)}.json`);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/** `src/Form.cs:42` -> `src/Form.cs` (workspace-relative, forward slashes). */
export function anchorFile(sourceRef, cwd = process.cwd()) {
  const raw = String(sourceRef || '').trim();
  if (!raw || raw === '(unanchored)') return '';
  const file = raw.replace(/:(\d+)(?:[-:]\d+)?$/, '');
  return normalizeTargetPath(file, cwd);
}

export function readProposals(cwd, opts = {}) {
  const data = readJson(proposalsFile(cwd, opts));
  const list = Array.isArray(data?.proposals) ? data.proposals : [];
  const now = Date.now();
  return list.filter((p) => p && p.id && now - (p.updatedAt || 0) <= TTL_MS);
}

/**
 * Records an advisor decision. ACCEPTED/ACCEPTED_MODIFIED opens (or refreshes) a tracked proposal;
 * REJECTED_* closes it; DEFERRED keeps it visible but never blocks.
 */
export function registerProposal(cwd, input = {}, opts = {}) {
  const outcome = String(input.outcome || '');
  const key = `${input.sessionId || 'session'}:${input.nodeId || input.id || ''}`;
  if (!input.nodeId && !input.id) return { registered: false, reason: 'missing_node_id' };
  if (!OPEN_OUTCOMES.has(outcome) && !DROP_OUTCOMES.has(outcome) && outcome !== 'DEFERRED') {
    return { registered: false, reason: 'not_an_advisor_outcome' };
  }

  const list = readProposals(cwd, opts);
  const existing = list.find((p) => p.id === key);
  const now = Date.now();
  let status;
  if (OPEN_OUTCOMES.has(outcome)) status = 'open';
  else if (outcome === 'DEFERRED') status = 'deferred';
  else status = 'dropped';

  if (!existing && status !== 'open' && status !== 'deferred') {
    return { registered: false, reason: 'rejected_without_open_proposal' };
  }

  const verify = String(input.verify || existing?.verify || '').trim().slice(0, 180);
  const record = {
    id: key,
    nodeId: String(input.nodeId || input.id),
    sessionId: String(input.sessionId || ''),
    title: String(input.title || existing?.title || '').slice(0, 140),
    anchor: anchorFile(input.sourceRef || existing?.sourceRef, cwd),
    sourceRef: String(input.sourceRef || existing?.sourceRef || '').slice(0, 200),
    archetype: String(input.archetype || existing?.archetype || 'GENERAL'),
    patternKey: String(input.patternKey || existing?.patternKey || ''),
    outcome,
    status,
    verify,
    acceptedAt: existing?.acceptedAt || now,
    deliveredAt: status === 'open' ? 0 : existing?.deliveredAt || 0,
    updatedAt: now,
  };

  const next = list.filter((p) => p.id !== key);
  next.push(record);
  writeJson(proposalsFile(cwd, opts), { version: 1, cwd: path.resolve(cwd), proposals: next.slice(-MAX_PROPOSALS) });
  return { registered: true, status, proposal: record };
}

/**
 * Evaluates open proposals against one chat's state.
 *  - `mine`:        open proposals anchored to a file this chat edited
 *  - `delivered`:   mine + proven (verify command passed after the last edit, or - without verify - the file is clean)
 *  - `unverified`:  mine + has a verify command + not yet proven  (the gate acts on these)
 *  - `pending`:     claimed by this chat (it observed the accept call) but no anchor edit yet (gate acts on these)
 *  - `reminders`:   open proposals this chat has not touched (informational only)
 */
export function evaluateProposals(state, proposals = [], opts = {}) {
  const touched = state?.contract?.touched || {};
  const evidence = state?.contract?.evidence || [];
  const dirty = state?.dirtyFiles || {};
  const out = { mine: [], delivered: [], unverified: [], pending: [], reminders: [] };

  for (const p of proposals) {
    if (!p || p.status !== 'open') continue;
    const touchedAt = p.anchor ? Number(touched[p.anchor]) || 0 : 0;
    if (!touchedAt || touchedAt < (p.acceptedAt || 0)) {
      // Accepted in this chat but no edit yet: the chat that claimed it is expected to start it.
      if (opts.sessionId && p.claimedBy === opts.sessionId) out.pending.push(p);
      else out.reminders.push(p);
      continue;
    }
    out.mine.push(p);
    const proven = p.verify
      ? evidence.some((e) => e?.passed && (e.at || 0) >= touchedAt && matchAcceptance(e.command, [{ id: p.id, cmd: p.verify }]))
      : !dirty[p.anchor];
    if (proven) out.delivered.push(p);
    else if (p.verify) out.unverified.push(p);
  }
  return out;
}

/** Recognizes a host-observed zprobe_record call that opened a proposal. Returns the proposal id or null. */
export function parseRecordCall(toolName, toolInput) {
  if (!/(?:^|[_.:\\/-])zprobe_record$/.test(String(toolName || ""))) return null;
  let input = toolInput;
  if (typeof input === "string") {
    try {
      input = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!input || typeof input !== "object") return null;
  if (!OPEN_OUTCOMES.has(String(input.outcome || ""))) return null;
  if (!input.session_id || !input.node_id) return null;
  return `${input.session_id}:${input.node_id}`;
}

/** Marks an open proposal as claimed by one chat (the one that observed the accept call). */
export function claimProposal(cwd, id, chatId, opts = {}) {
  if (!id || !chatId) return false;
  const file = proposalsFile(cwd, opts);
  const list = readProposals(cwd, opts);
  const hit = list.find((p) => p.id === id && p.status === "open");
  if (!hit) return false;
  hit.claimedBy = String(chatId);
  hit.claimedAt = Date.now();
  writeJson(file, { version: 1, cwd: path.resolve(cwd), proposals: list });
  return true;
}

export function markDelivered(cwd, ids = [], opts = {}) {
  if (!ids.length) return 0;
  const file = proposalsFile(cwd, opts);
  const list = readProposals(cwd, opts);
  let n = 0;
  const now = Date.now();
  for (const p of list) {
    if (ids.includes(p.id) && p.status === 'open') {
      p.status = 'delivered';
      p.deliveredAt = now;
      p.updatedAt = now;
      n++;
    }
  }
  if (n) writeJson(file, { version: 1, cwd: path.resolve(cwd), proposals: list });
  return n;
}

export function openProposals(cwd, opts = {}) {
  return readProposals(cwd, opts).filter((p) => p.status === 'open');
}

export function describeProposalReminder(proposals = [], limit = 3) {
  if (!proposals.length) return '';
  const head = proposals
    .slice(0, limit)
    .map((p) => `${p.title || p.patternKey}${p.anchor ? ` (${p.anchor})` : ''}`)
    .join('; ');
  const more = proposals.length > limit ? ` (+${proposals.length - limit})` : '';
  return `${proposals.length} accepted design proposal(s) not yet delivered: ${head}${more}`;
}
