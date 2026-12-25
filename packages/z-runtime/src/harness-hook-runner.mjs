/**
 * Shared harness post/stop helpers used by unified-hook.mjs and cursor-hook.mjs.
 * Keeps edit/shell/proposal/stop decisions in one place; hosts only render dialects.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TEST_COMMAND_REGEX, isTestCommand, parseTestOutcome, readToolResult, resultText } from './harness-gate.mjs';

export { TEST_COMMAND_REGEX, isTestCommand };

export function pruneCleanGitDirtyFiles(state, cwd) {
  const dirtyKeys = Object.keys(state?.dirtyFiles || {});
  if (dirtyKeys.length === 0 || !cwd) return state;
  const topRes = spawnSync('git', ['rev-parse', '--show-toplevel', '--show-prefix'], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5000,
  });
  if (topRes.error || topRes.status !== 0) return state;
  const [topLevel = '', prefix = ''] = topRes.stdout.split(/\r?\n/).map((s) => s.trim());
  if (!topLevel) return state;

  const statusRes = spawnSync('git', ['-c', 'core.quotepath=off', 'status', '--porcelain', '-uall'], {
    cwd: topLevel,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5000,
  });
  if (statusRes.error || statusRes.status !== 0) return state;

  const ci = process.platform === 'win32';
  const normKey = (p) => {
    const clean = String(p || '').replaceAll('\\', '/').replace(/^(\.\/)+/, '');
    return ci ? clean.toLowerCase() : clean;
  };
  // Relative keys go through git's own prefix: cwd may be an 8.3 short path while topLevel is the long form.
  const gitDirty = new Set();
  for (const rawLine of statusRes.stdout.split(/\r?\n/)) {
    if (rawLine.length < 4) continue;
    let entry = rawLine.slice(3);
    const arrow = entry.indexOf(' -> ');
    if (arrow >= 0) entry = entry.slice(arrow + 4);
    entry = entry.replace(/^"(.*)"$/, '$1');
    const underCwd = !prefix || normKey(entry).startsWith(normKey(prefix));
    const normalized = underCwd ? entry.slice(prefix.length) : path.resolve(topLevel, entry).replaceAll('\\', '/');
    gitDirty.add(normKey(normalized));
  }

  for (const file of dirtyKeys) {
    if (!gitDirty.has(normKey(file))) {
      delete state.dirtyFiles[file];
      if (state.editFailCycles) delete state.editFailCycles[file];
      if (state.thrashWarned) delete state.thrashWarned[file];
    }
  }
  if (state.contract) {
    state.contract.scope = Object.keys(state.dirtyFiles);
  }
  return state;
}

/**
 * After a green test suite, nudge the agent once per 10 minutes to harvest a lesson.
 * @returns {string|null}
 */
export function checkHarvestAdvice(ev, input, { testRegex = TEST_COMMAND_REGEX } = {}) {
  const command = input.command || input.CommandLine || '';
  if (!testRegex.test(command)) return null;

  if (!parseTestOutcome(readToolResult(ev, command)).passed) return null;

  const session = String(ev.session_id || ev.sessionId || ev.conversation_id || 'default').replace(
    /[^\w.-]/g,
    '_'
  );
  const dir = path.join(os.tmpdir(), 'z-brain');
  const cacheFile = path.join(dir, `harvest-advised-${session}.json`);
  let state = { lastAdvised: 0 };
  try {
    state = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  } catch {}

  const now = Date.now();
  if (now - state.lastAdvised < 10 * 60 * 1000) return null;
  state.lastAdvised = now;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(state));
  } catch {}

  return (
    '[z-brain] Test suite passed! If you just resolved a bug or completed a refactoring, remember to satisfy R_TDD and R_PROOF by harvesting your lesson via zbrain_harvest(lesson: "<problem> | <cause> | <fix>", project: "<project>", tags: ["<domain>", "<tech>"]).'
  );
}

/**
 * Apply post-tool harness updates (proposal claim, edit dirtying, test evidence, thrash).
 * @returns {{ thrashMessage?: string } | void}
 */
export function updateHarnessPost(h, cfg, { sessionId, cwd, tool, input, toolResult, toolResponse, error, contexts }) {
  if (!h || cfg?.harness?.enabled === false) return;
  if (!sessionId) return;
  const traceOn = cfg?.harness?.trace?.enabled !== false;

  if (typeof h.parseRecordCall === 'function') {
    const id = h.parseRecordCall(tool, input);
    if (id) {
      h.claimProposal(cwd, id, sessionId);
      return;
    }
  }

  const isEdit =
    tool === 'edit' ||
    /^(Edit|Write|MultiEdit|edit_file|write_file|write_to_file|create_file|search_replace|apply_patch|replace_file_content|multi_replace_file_content|multi_edit)$/i.test(
      String(tool || '')
    );
  if (isEdit) {
    const targetFile =
      input.file_path || input.Path || input.path || input.TargetFile || input.target_file || input.paths?.[0];
    if (targetFile) {
      const state = h.loadHarnessState(sessionId, cwd);
      h.recordEditEvent(state, targetFile, cwd);
      h.saveHarnessState(state);
      if (traceOn) {
        h.appendHarnessTrace(sessionId, {
          phase: 'post',
          event: 'edit',
          file: h.normalizeTargetPath(targetFile, cwd),
        });
      }
    }
    return;
  }

  const isShell = tool === 'shell' || /^(Bash|run_command|Terminal|execute_command)$/i.test(String(tool || ''));
  if (!isShell) return;

  const command = String(input.command || input.CommandLine || input.cmd || '');
  const isClaudeResponse = (toolResult === undefined || toolResult === null) && toolResponse !== undefined && toolResponse !== null;
  if (isClaudeResponse) {
    toolResult = readToolResult({ tool_response: toolResponse }, command);
    if (toolResult === undefined) return; // still running in the background: nothing observed yet
  }
  const state = h.loadHarnessState(sessionId, cwd);
  h.mergeAcceptance(state, cfg?.harness?.acceptance);
  const acceptanceId = h.matchAcceptance(command, state.contract?.acceptance || []);
  const proposalVerify =
    typeof h.openProposals === 'function' &&
    h.openProposals(cwd).some((p) => p.verify && h.matchAcceptance(command, [{ id: p.id, cmd: p.verify }]));

  let outcome = null;
  let hasTextTestSignal = false;
  if (toolResult !== undefined && toolResult !== null) {
    outcome = h.parseTestOutcome(toolResult);
    if (typeof toolResult === 'string') {
      hasTextTestSignal = Boolean(outcome?.conclusive);
    } else {
      // Claude shell output is often a log or source being read, so there only known test commands count.
      const text = isClaudeResponse ? '' : resultText(toolResult);
      hasTextTestSignal = text.trim().length > 0 && Boolean(h.parseTestOutcome(text)?.conclusive);
    }
  } else if (typeof error === 'string' && error.trim().length > 0) {
    const m = error.match(/\b(\d+)\b/);
    outcome = { passed: false, exitCode: m ? Number(m[1]) || 1 : 1, conclusive: true };
  }

  const knownTest = h.isTestCommand(command) || Boolean(acceptanceId) || proposalVerify;
  // Require either a recognized test/acceptance command or explicit test-runner output text
  // so arbitrary shell commands returning { exitCode: 0 } never pollute contract.evidence.
  if (!knownTest && !hasTextTestSignal) return;
  if (outcome == null) outcome = { passed: true, exitCode: 0, conclusive: true };
  if (!knownTest && !outcome.conclusive) return;

  h.recordTestEvent(state, {
    command,
    passed: Boolean(outcome.passed),
    exitCode: outcome.exitCode,
    conclusive: outcome.conclusive !== false,
    source: 'observed_shell',
  });
  const thrash = h.detectThrashLoop(state, cfg);
  if (thrash) state.pendingHint = thrash.message;
  h.saveHarnessState(state);
  if (traceOn) {
    h.appendHarnessTrace(sessionId, {
      phase: 'post',
      event: 'test',
      passed: outcome.passed,
      exitCode: outcome.exitCode,
      acceptanceId,
      thrash: Boolean(thrash),
    });
  }
  if (thrash && Array.isArray(contexts)) contexts.push(thrash.message);
  return thrash ? { thrashMessage: thrash.message } : {};
}

/**
 * Evaluate stop gate, persist handover/trace, return gate object for host rendering.
 * @param {object} options
 * @param {boolean} [options.cursorWarnOnce] Cursor warn-mode: first warn upgrades to one block.
 * @param {object[]} [options.diffFindings] Optional z-gate diff findings (unified-hook only).
 */
export function runHarnessStop(h, cfg, { sessionId, cwd, proposals, diffFindings = [], cursorWarnOnce = false }) {
  if (!h) return { mode: 'off', decision: 'allow', issues: [], reason: '', warn: false };
  if (cfg?.harness?.enabled === false) {
    return { mode: 'off', decision: 'allow', issues: [], reason: '', warn: false };
  }

  const state = h.loadHarnessState(sessionId, cwd);
  pruneCleanGitDirtyFiles(state, cwd);
  const evaluated =
    proposals ||
    (typeof h.evaluateProposals === 'function' ? h.evaluateProposals(state, h.openProposals(cwd), { sessionId }) : null);
  const gate = h.evaluateStopGate(state, cfg, { diffFindings, proposals: evaluated });
  if (evaluated?.delivered?.length) h.markDelivered(cwd, evaluated.delivered.map((p) => p.id));

  if (cursorWarnOnce && gate.mode === 'warn' && gate.warn && gate.reason && (state.stopGate?.warns || 0) < 1) {
    state.stopGate = state.stopGate || {};
    state.stopGate.warns = (state.stopGate.warns || 0) + 1;
    gate.decision = 'block';
    gate.reason = `${gate.reason} Next stop is allowed.`;
  }

  if (state.pendingHint) {
    if (gate.reason) gate.reason = `${state.pendingHint} ${gate.reason}`;
    else gate.reason = state.pendingHint;
    state.pendingHint = '';
  }

  h.saveHarnessState(state);

  if (cfg?.harness?.trace?.enabled !== false) {
    h.appendHarnessTrace(sessionId, {
      phase: 'stop',
      mode: gate.mode,
      decision: gate.decision,
      warn: gate.warn,
      circuitBroken: gate.circuitBroken,
      issues: gate.issues,
    });
  }

  if (gate.issues.length > 0 && gate.mode !== 'off') {
    h.writeWorkspaceHandover(cwd, {
      summary: gate.handover,
      pendingFiles: gate.untestedFiles,
      issues: gate.issues,
    });
  } else if (gate.issues.length === 0) {
    h.clearWorkspaceHandover(cwd);
  }

  return gate;
}
