/**
 * Desktop WinForms/WPF & DevExpress Domain Linters
 * Packaged within dlc-desktop-devexpress extension
 */

function shouldSkipFile(filename = '', codeLine = '') {
  if (!codeLine || /^\s*(?:\/\/|\*|#|\/\*|\*\/)/.test(codeLine)) return true;
  if (/(?:^|[\\/])(?:test|tests|fixtures)[\\/]|-checks\.mjs$|-test\.mjs$/i.test(String(filename || ''))) {
    return true;
  }
  return false;
}

/**
 * DX-BINDING-SOURCE: Detects legacy BindingSource coupling in WinForms views
 */
export function checkNoBindingSource(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  if (/\bBindingSource\b/.test(codeLine)) {
    return {
      severity: 'P1',
      category: 'DOMAIN_DESKTOP',
      file: filename,
      line: lineIndex,
      rule: 'Desktop Mapping Discipline (DX-BINDING-SOURCE)',
      message: 'Usage of mutable WinForms BindingSource detected.',
      suggestion: 'Use explicit one-way DTO-to-control mapping helpers instead of BindingSource.'
    };
  }
  return null;
}

/**
 * DX-DO-EVENTS: Detects Application.DoEvents() re-entrancy hazard
 */
export function checkApplicationDoEvents(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  if (/\bApplication\.DoEvents\s*\(/.test(codeLine)) {
    return {
      severity: 'P1',
      category: 'DOMAIN_DESKTOP',
      file: filename,
      line: lineIndex,
      rule: 'WinForms Re-entrancy Hazard (DX-DO-EVENTS)',
      message: 'Application.DoEvents() pumps messages mid-execution and causes re-entrancy bugs.',
      suggestion: 'Offload work with async/await and marshal UI progress cleanly via IProgress<T>.'
    };
  }
  return null;
}

/**
 * DX-CROSS-THREAD-BYPASS: Detects disabling WinForms cross-thread safety checks
 */
export function checkCrossThreadUiBypass(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  if (/CheckForIllegalCrossThreadCalls\s*=\s*false\b/.test(codeLine)) {
    return {
      severity: 'P0',
      category: 'DOMAIN_DESKTOP',
      file: filename,
      line: lineIndex,
      rule: 'Cross-Thread UI Safety Bypass (DX-CROSS-THREAD-BYPASS)',
      message: 'CheckForIllegalCrossThreadCalls = false disables UI thread-affinity protection.',
      suggestion: 'Marshal cross-thread UI mutations via BeginInvoke or await Dispatcher.InvokeAsync.'
    };
  }
  return null;
}
