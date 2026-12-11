/**
 * Quick probe report and verification routing.
 * Turns a surface scan into a single-call ranked risk list with falsification triggers,
 * and routes desktop UI targets away from unit-test stubs.
 */

import fs from 'node:fs';
import path from 'node:path';

const QUICK_MAX_RISKS = 5;

const PATTERN_TRIGGERS = {
  EMPTY_CATCH_SWALLOW: ['Fault-inject the call inside the try block so it throws.', 'Caller observes success; no log, rethrow, or rollback happens.'],
  LOG_ONLY_CATCH: ['Fault-inject the call inside the try block in a Release build.', 'Failure leaves no persisted log or user feedback; only Debug/Console output.'],
  MISSING_FINALLY_GUARD: ['Throw between acquiring and releasing the guard.', 'Busy flag, lock, or transaction stays held; the next call blocks or is rejected.'],
  TOCTOU_CHECK_THEN_ACT: ['Run two callers concurrently between the check and the write.', 'Duplicate row or violated invariant after both commit.'],
  TAINT_DATAFLOW_SINK: ["Pass crafted input (e.g. `' OR 1=1 --`) through the entry point.", 'The sink executes the unsanitized value.'],
  DELETED_GUARD_REGRESSION: ['Replay the scenario the removed guard used to reject.', 'Previously rejected input now succeeds.']
};

const AXIS_TRIGGERS = {
  CONCURRENCY_LOCK: ['Call from the UI thread and from two threads concurrently.', 'Deadlock (timeout) or interleaved shared state.'],
  DATA_BOUNDARY_PRECISION: ['Feed an empty collection, zero divisor, boundary date, or culture-formatted number.', 'InvalidOperationException, DivideByZeroException, or wrong rounding/timezone.'],
  DB_TRANSACTION_CONSISTENCY: ['Make the second write fail after the first SaveChanges/Execute.', 'The first write persists (partial commit).'],
  EXTERNAL_IO_RETRY: ['Simulate a timeout followed by success.', 'Duplicate side effect, or a hang with no cancellation.'],
  AUTH_SECURITY_INJECTION: ['Call without the required permission, or with crafted input.', 'The action succeeds or the input reaches the sink.'],
  STATE_LIFECYCLE_RESOURCE: ['Repeat the operation many times, throwing midway once.', 'Handle/GDI count grows or the guard is never released.'],
  UI_INTERACTION_EDGE: ['Trigger from a background thread, or double-click rapidly.', 'Cross-thread exception, frozen UI, or duplicate submit.']
};

const DESKTOP_UI_FILE_RE = /(?:^|[\\/])(?:frm|uc|dlg)\w*\.cs$|\.Designer\.cs$/i;
const DESKTOP_UI_CLASS_RE = /:\s*(?:[\w.]+\.)?(?:XtraForm|XtraUserControl|RibbonForm|BaseForm|Form|UserControl)\b/;

/**
 * Decides how surfaced risks should be verified.
 * @param {string} cwd
 * @param {string[]} targetFiles
 * @param {string} framework
 * @returns {{ route: 'desktop-ui' | 'unit-test', ui_files: string[], instruction: string }}
 */
export function detectVerificationRoute(cwd, targetFiles = [], framework = '') {
  const uiFiles = targetFiles.filter((f) => {
    if (!/\.cs$/i.test(f)) return false;
    if (DESKTOP_UI_FILE_RE.test(f)) return true;
    try {
      const abs = path.isAbsolute(f) ? f : path.resolve(cwd, f);
      return DESKTOP_UI_CLASS_RE.test(fs.readFileSync(abs, 'utf8').slice(0, 20000));
    } catch {
      return false;
    }
  });

  if (uiFiles.length > 0 && uiFiles.length === targetFiles.length) {
    return {
      route: 'desktop-ui',
      ui_files: uiFiles,
      instruction: 'WinForms/WPF views are not unit-testable: verify each risk with z-vision assertions or z-craft scripts/render-winform.ps1 state renders; extract logic into a service before writing unit tests.'
    };
  }
  return {
    route: 'unit-test',
    ui_files: uiFiles,
    instruction: framework
      ? `Write a failing ${framework} test per risk before fixing (R_TDD).`
      : 'Write a failing test per risk before fixing (R_TDD).'
  };
}

/**
 * Builds the single-call quick report from a surface scan.
 * @param {object} scan scanSurface result
 * @param {object} route detectVerificationRoute result
 * @returns {object}
 */
export function buildQuickReport(scan, route) {
  const ranked = [...(scan.anchors || [])]
    .filter((a) => a.pattern_id || a.signal !== 'context')
    .slice(0, QUICK_MAX_RISKS);

  const risks = ranked.map((a, idx) => {
    const [trigger, red] = PATTERN_TRIGGERS[a.pattern_id] || AXIS_TRIGGERS[a.axis_category] || ['Exercise the anchored line with boundary input.', 'Observable failure instead of the expected result.'];
    return {
      rank: idx + 1,
      axis: a.axis_category,
      ...(a.pattern_id ? { pattern_id: a.pattern_id } : {}),
      source_ref: a.source_ref,
      ...(a.symbol ? { symbol: a.symbol } : {}),
      evidence: a.detail || a.snippet || '',
      failure_trigger: trigger,
      expected_red_signal: red
    };
  });

  const catastrophic = ranked.some((a) => ['TAINT_DATAFLOW_SINK', 'TOCTOU_CHECK_THEN_ACT', 'DELETED_GUARD_REGRESSION'].includes(a.pattern_id)
    || (a.signal === 'risk' && ['DB_TRANSACTION_CONSISTENCY', 'AUTH_SECURITY_INJECTION'].includes(a.axis_category)));

  return {
    mode: 'quick',
    target_files: scan.target_files,
    framework: scan.framework,
    verification: route,
    risks,
    ...(scan.graph_context?.[0] ? { blast_radius: scan.graph_context[0] } : {}),
    ...(scan.related_gotchas?.length ? { related_gotchas: scan.related_gotchas.slice(0, 2) } : {}),
    next_step: catastrophic
      ? 'Catastrophic pattern present: run the full loop (zprobe_surface without quick -> branch -> challenge -> testplan -> record).'
      : risks.length === 0
        ? 'No ranked risks; no probe follow-up needed.'
        : 'Fix or test the listed risks; escalate to the full loop only for financial, concurrency, or data-loss changes.'
  };
}
