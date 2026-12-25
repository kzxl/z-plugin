/**
 * Z-Runtime Execution Harness Gate & Thrash Detector
 * Pure decision functions shared between unified-hook.mjs and eval-harness.mjs.
 */

import { buildHandoverSummary, fileMatchesAcceptancePaths } from './harness-state.mjs';

export { fileMatchesAcceptancePaths };

export const TEST_COMMAND_REGEX =
  /\b(node\s+--test|dotnet\s+test|npm\s+(test|run\s+test)|pnpm\s+test|yarn\s+test|vitest|jest|pytest|cargo\s+test|go\s+test|mvn\s+test)\b/i;

export function isTestCommand(command) {
  return TEST_COMMAND_REGEX.test(String(command || ''));
}

// Cursor sends stdout only (no exit code), so the verdict is read from the runner's own summary.
// Covered: dotnet, jest/vitest, pytest, mocha, node:test/tap, cargo, go, maven, JUnit/TRX XML,
// and this repo's tools/run-tests.mjs. Anything else stays inconclusive, which keeps the gate shut.
const FAIL_PATTERNS = [
  /(?:^|\n)\s*FAIL\b/, // jest, vitest, go package line, run-tests.mjs
  /(?:^|\n)\s*---\s*FAIL\b/, // go test
  /\bFAILED\b/, // cargo, pytest short summary
  /\b(?:build failed|build failure|test run failed|err_assertion|assertionerror)\b/i,
  /\b(?:failed|failures?)\s*[:=]\s*[1-9]\d*/i, // dotnet "Failed: 2", maven "Failures: 1"
  /\bTests run:[^\n]*\bErrors:\s*[1-9]\d*/i, // maven errors
  /\b[1-9]\d*\s+(?:tests?\s+)?(?:failed|failing)\b/i, // jest "1 failed", pytest "2 failed", mocha "1 failing"
  /(?:^|\n)\s*(?:#|ℹ)\s*fail\s+[1-9]\d*/i, // node:test, tap
  /\b(?:failures|errors)="[1-9]\d*"|\boutcome="Failed"/i, // JUnit / TRX
];

const PASS_PATTERNS = [
  /\bPASS\b/, // jest, vitest
  /\b(?<!not\s)passed!?\b/i, // dotnet "Passed!", pytest "3 passed", "files passed"
  /\b[1-9]\d*\s+pass(?:ed|ing)\b/i, // mocha "5 passing"
  /(?:^|\n)\s*(?:#|ℹ)\s*pass\s+[1-9]\d*/i, // node:test, tap
  /\bBUILD SUCCESS\b/, // maven
  /\btest result:\s*ok\b/i, // cargo
  /(?:^|\n)ok\s+\S+\s+[\d.]+s\b/, // go test
  /\bTest Run Successful\b/i, // dotnet vstest
  /\bTests run:\s*[1-9]\d*,\s*Failures:\s*0,\s*Errors:\s*0/i, // maven
  /\bfailures="0"[^>]*\berrors="0"|\berrors="0"[^>]*\bfailures="0"/i, // JUnit
];

// A green summary over zero tests is not proof.
const EMPTY_RUN = /\bno tests?\s+(?:found|were found|ran|to run)\b|\bcollected 0 items\b|\bTests:\s+0 total\b|\b0 tests?\s+(?:found|run|ran)\b/i;

function textFailed(output) {
  return FAIL_PATTERNS.some((re) => re.test(output));
}

function textPassed(output) {
  if (EMPTY_RUN.test(output)) return false;
  return PASS_PATTERNS.some((re) => re.test(output));
}

/** Runners split their summary across streams (jest reports on stderr), so all of them are read. */
export function resultText(toolResult) {
  if (typeof toolResult === 'string') return toolResult;
  return [toolResult?.output, toolResult?.stdout, toolResult?.stderr].filter(Boolean).join('\n');
}

/** True when a zero exit status of the whole command line may hide a failing part of it. */
function masksExitCode(command) {
  const bare = String(command || '')
    .replace(/"[^"]*"|'[^']*'/g, '')
    .replace(/&&|\d*>&\d+|&>>?/g, ' ')
    .trim();
  return /[|;&\n]/.test(bare);
}

/**
 * Normalizes what a post-tool event says about a shell run.
 * Claude Code sends `tool_response` without an exit code, and only when the command exited 0
 * (failures go to a separate event). Returns undefined when the event carries no finished result.
 */
export function readToolResult(ev, command = '') {
  const direct = ev?.tool_result ?? ev?.toolResult;
  if (direct !== undefined && direct !== null) return direct;
  const response = ev?.tool_response;
  if (response === undefined || response === null || response.backgroundTaskId) return undefined;
  if (response.interrupted) return {};
  const text = resultText(response);
  if (parseTestOutcome(text).conclusive || EMPTY_RUN.test(text) || masksExitCode(command)) {
    return response;
  }
  return { exit_code: 0, output: text };
}

export function parseTestOutcome(toolResult = {}) {
  if (typeof toolResult === 'string') {
    const failed = textFailed(toolResult);
    const passed = !failed && textPassed(toolResult);
    return {
      passed,
      exitCode: failed ? 1 : passed ? 0 : null,
      conclusive: failed || passed,
    };
  }

  const exitCode = toolResult?.exit_code ?? toolResult?.exitCode;
  const output = resultText(toolResult);
  // Without an exit code only the runner's own summary counts; assuming 0 turned red runs green.
  if (typeof exitCode !== 'number') return parseTestOutcome(output);
  const hasFailText = textFailed(output);

  const passed = exitCode === 0 && !hasFailText;
  return { passed, exitCode: passed ? 0 : exitCode || 1, conclusive: true };
}

export function resolveStopGateMode(cfg = {}) {
  const raw = String(
    process.env.Z_HARNESS_STOP_MODE ||
      cfg?.harness?.stopGate?.mode ||
      'warn'
  ).toLowerCase();
  if (raw === 'off' || raw === 'enforce') return raw;
  return 'warn';
}

/**
 * Detects edit->fail thrashing cycles on the same file (>= threshold, default 3).
 * Marks thrashWarned[file] so each cycle threshold only escalates once until tests pass.
 */
export function detectThrashLoop(state, cfg = {}) {
  const thrashCfg = cfg?.harness?.thrash || {};
  if (cfg?.harness?.enabled === false || thrashCfg.enabled === false) return null;
  const threshold = Number.isFinite(thrashCfg.maxEditFailCycles) ? thrashCfg.maxEditFailCycles : 3;

  const cycles = state?.editFailCycles || {};
  const warned = (state.thrashWarned = state.thrashWarned || {});

  for (const [file, count] of Object.entries(cycles)) {
    if (count >= threshold && !warned[file]) {
      warned[file] = true;
      return {
        file,
        cycles: count,
        message:
          `[z-harness] Thrash detected on ${file} (${count} consecutive edit->test-fail cycles). ` +
          `Stop patching blindly: run root-cause diagnosis or zprobe_surface on ${file} before editing again.`,
      };
    }
  }
  return null;
}

/**
 * Evaluates whether the agent can cleanly stop or needs verification/escalation.
 * Supports modes: off | warn | enforce, with a circuit breaker (default maxBlocks=2).
 */
export function evaluateStopGate(state, cfg = {}, context = {}) {
  const mode = resolveStopGateMode(cfg);
  const maxBlocks = Number.isFinite(cfg?.harness?.stopGate?.maxBlocks)
    ? cfg.harness.stopGate.maxBlocks
    : 2;

  const issues = [];
  const details = [];

  const evidence = state?.contract?.evidence || [];
  const acceptanceById = new Map((state?.contract?.acceptance || []).map((a) => [a.id, a]));
  const untestedFiles = [];
  for (const [file, meta] of Object.entries(state?.dirtyFiles || {})) {
    const editedAt = meta?.lastEditAt || 0;
    const proved = evidence.some(
      (entry) =>
        entry?.passed &&
        entry.acceptanceId &&
        (entry.at || 0) >= editedAt &&
        fileMatchesAcceptancePaths(file, acceptanceById.get(entry.acceptanceId)?.paths),
    );
    if (!proved) untestedFiles.push(file);
  }

  if (untestedFiles.length > 0) {
    issues.push('UNTESTED_EDITS');
    const preview = untestedFiles.slice(0, 4).join(', ');
    const more = untestedFiles.length > 4 ? ` (+${untestedFiles.length - 4})` : '';
    details.push(`untested edits: ${preview}${more}`);
    const latest = evidence[evidence.length - 1];
    if (latest?.passed && !latest.acceptanceId) {
      issues.push('UNSCOPED_EVIDENCE');
      details.push(`passed command is not an acceptance: ${latest.command}`);
    }
  }

  if (state?.lastTest && state.lastTest.passed === false) {
    issues.push('FAILING_TESTS');
    details.push(`last test failed (exit=${state.lastTest.exitCode})`);
  }

  // Accepted design proposals this chat worked on, with a verify command that has not passed yet.
  const unverified = Array.isArray(context.proposals?.unverified) ? context.proposals.unverified : [];
  if (unverified.length > 0) {
    issues.push('PROPOSAL_UNVERIFIED');
    const names = unverified
      .slice(0, 2)
      .map((p) => `"${p.title || p.patternKey}" (verify: ${p.verify})`)
      .join(', ');
    details.push(`accepted proposal not verified: ${names}${unverified.length > 2 ? ` (+${unverified.length - 2})` : ''}`);
  }

  // Accepted in this chat, never started. Held by default; set harness.proposals.claimGate = "off" to disable.
  const pending = Array.isArray(context.proposals?.pending) ? context.proposals.pending : [];
  if (pending.length > 0 && cfg?.harness?.proposals?.claimGate !== "off") {
    issues.push("PROPOSAL_NOT_STARTED");
    const names = pending
      .slice(0, 2)
      .map((p) => `"${p.title || p.patternKey}"${p.anchor ? ` (${p.anchor})` : ""}`)
      .join(", ");
    details.push(`accepted in this chat but not started: ${names}${pending.length > 2 ? ` (+${pending.length - 2})` : ""}`);
  }

  const p0Findings = Array.isArray(context.diffFindings)
    ? context.diffFindings.filter((f) => f && f.severity === 'P0')
    : [];
  if (p0Findings.length > 0) {
    issues.push('GATE_P0_FINDINGS');
    details.push(`${p0Findings.length} P0 security/invariant finding(s)`);
  }

  if (issues.length === 0) {
    if (state?.stopGate) {
      state.stopGate.lastDecision = 'allow';
      state.stopGate.lastReason = '';
    }
    return {
      decision: 'allow',
      mode,
      blocked: false,
      warn: false,
      circuitBroken: false,
      issues: [],
      untestedFiles: [],
      reason: '',
      handover: null,
    };
  }

  const handover = buildHandoverSummary(state, issues);
  const baseReason = `[z-harness StopGate:${issues.join(',')}] ${details.join(' | ')}. Run verification tests and ensure exit code 0 (R_PROOF).`;

  if (mode === 'off') {
    if (state?.stopGate) {
      state.stopGate.lastDecision = 'allow';
      state.stopGate.lastReason = '';
    }
    return {
      decision: 'allow',
      mode,
      blocked: false,
      warn: false,
      circuitBroken: false,
      issues,
      untestedFiles,
      reason: '',
      handover,
    };
  }

  if (mode === 'enforce') {
    const blocks = state?.stopGate?.blocks || 0;
    if (blocks < maxBlocks) {
      if (state?.stopGate) {
        state.stopGate.blocks = blocks + 1;
        state.stopGate.lastDecision = 'block';
        state.stopGate.lastReason = baseReason;
      }
      return {
        decision: 'block',
        mode,
        blocked: true,
        warn: false,
        circuitBroken: false,
        issues,
        untestedFiles,
        reason: `${baseReason} (block ${blocks + 1}/${maxBlocks})`,
        handover,
      };
    }

    // Circuit breaker: escape after maxBlocks to prevent infinite Stop deadlock
    const cbReason = `[z-harness CircuitBreaker] Released after ${maxBlocks} stop blocks. Handover saved: ${handover}`;
    if (state?.stopGate) {
      state.stopGate.lastDecision = 'circuit_break';
      state.stopGate.lastReason = cbReason;
    }
    return {
      decision: 'allow',
      mode,
      blocked: false,
      warn: true,
      circuitBroken: true,
      issues,
      untestedFiles,
      reason: cbReason,
      handover,
    };
  }

  // Default: warn
  if (state?.stopGate) {
    state.stopGate.lastDecision = 'warn';
    state.stopGate.lastReason = baseReason;
  }
  return {
    decision: 'allow',
    mode,
    blocked: false,
    warn: true,
    circuitBroken: false,
    issues,
    untestedFiles,
    reason: baseReason,
    handover,
  };
}
