/**
 * Z-Runtime Execution Harness Gate & Thrash Detector
 * Pure decision functions shared between unified-hook.mjs and eval-harness.mjs.
 */

import { buildHandoverSummary } from './harness-state.mjs';

export const TEST_COMMAND_REGEX =
  /\b(dotnet\s+test|npm\s+(test|run\s+test)|pnpm\s+test|yarn\s+test|vitest|jest|pytest|cargo\s+test|go\s+test|mvn\s+test)\b/i;

export function isTestCommand(command) {
  return TEST_COMMAND_REGEX.test(String(command || ''));
}

export function parseTestOutcome(toolResult = {}) {
  if (typeof toolResult === 'string') {
    const failed =
      /\b(build failed|test run failed|err_assertion|assertionerror)\b/i.test(toolResult) ||
      /\b(?:failed|failures?)\s*[:=]\s*[1-9]\d*/i.test(toolResult) ||
      /\b[1-9]\d*\s+tests?\s+failed\b/i.test(toolResult);
    return { passed: !failed, exitCode: failed ? 1 : 0 };
  }

  const exitCode =
    typeof toolResult?.exit_code === 'number'
      ? toolResult.exit_code
      : typeof toolResult?.exitCode === 'number'
        ? toolResult.exitCode
        : 0;
  const output = String(toolResult?.output || toolResult?.stdout || toolResult?.stderr || '');
  const hasFailText =
    /\b(build failed|test run failed|err_assertion|assertionerror)\b/i.test(output) ||
    /\b(?:failed|failures?)\s*[:=]\s*[1-9]\d*/i.test(output) ||
    /\b[1-9]\d*\s+tests?\s+failed\b/i.test(output);

  const passed = exitCode === 0 && !hasFailText;
  return { passed, exitCode: passed ? 0 : exitCode || 1 };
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

  const lastTestAt = state?.lastTest?.at || 0;
  const untestedFiles = [];
  for (const [file, meta] of Object.entries(state?.dirtyFiles || {})) {
    if ((meta?.lastEditAt || 0) > lastTestAt || state?.lastTest?.passed !== true) {
      untestedFiles.push(file);
    }
  }

  if (untestedFiles.length > 0) {
    issues.push('UNTESTED_EDITS');
    const preview = untestedFiles.slice(0, 4).join(', ');
    const more = untestedFiles.length > 4 ? ` (+${untestedFiles.length - 4})` : '';
    details.push(`untested edits: ${preview}${more}`);
  }

  if (state?.lastTest && state.lastTest.passed === false) {
    issues.push('FAILING_TESTS');
    details.push(`last test failed (exit=${state.lastTest.exitCode})`);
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
