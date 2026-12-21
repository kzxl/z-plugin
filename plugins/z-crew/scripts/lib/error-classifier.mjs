const QUOTA_RE =
  /\b(402|429|payment required|balance exhausted|rate[_ -]?limit|usage[_ -]?limit|quota|too many requests|credit balance|5-hour|limit reached|overloaded|capacity|insufficient_quota)\b/i;

const AUTH_RE =
  /\b(401|403|unauthorized|not logged in|not signed in|sign in required|login required|invalid api key|authentication failed|please run .*login|grok login|claude login|expired token|credentials)\b/i;

const BINARY_MISSING_RE =
  /\b(ENOENT|not available on PATH|not recognized as an internal or external command|command not found)\b/i;

const SANDBOX_RE =
  /(setup refresh had errors|helper_unknown_error|sandbox failed|access is denied\.\s*\(os error 5\))/i;

/**
 * Classifies a worker failure so CrewEngine can decide retryability and cooldown duration.
 */
export function classifyFailure({
  exitCode = 1,
  stderrTail = '',
  stdoutTail = '',
  errorMessage = '',
  timedOut = false,
  stalled = false,
  failoverOnIdle = false,
  cancelled = false,
  verificationFailed = false,
} = {}) {
  if (cancelled) {
    return {
      kind: 'cancelled',
      retryable: false,
      cooldownSec: 0,
      reason: 'Cancelled by operator.',
    };
  }

  if (verificationFailed) {
    return {
      kind: 'verification_failed',
      retryable: false,
      cooldownSec: 0,
      reason: errorMessage || 'Verification command failed.',
    };
  }

  if (stalled) {
    return {
      kind: 'worker_stalled',
      retryable: Boolean(failoverOnIdle),
      cooldownSec: 60,
      reason: errorMessage || 'Worker produced no output before idle timeout.',
    };
  }

  if (timedOut) {
    return {
      kind: 'timeout',
      retryable: true,
      cooldownSec: 60,
      reason: errorMessage || 'Worker timed out.',
    };
  }

  const haystack = `${errorMessage}\n${stderrTail}\n${stdoutTail}`;

  if (QUOTA_RE.test(haystack)) {
    return {
      kind: 'rate_limit',
      retryable: true,
      cooldownSec: 300,
      reason: 'Quota or rate limit detected.',
    };
  }

  if (AUTH_RE.test(haystack)) {
    return {
      kind: 'auth_error',
      retryable: true,
      cooldownSec: 600,
      reason: 'Authentication or login required.',
    };
  }

  if (BINARY_MISSING_RE.test(haystack)) {
    return {
      kind: 'binary_missing',
      retryable: true,
      cooldownSec: 600,
      reason: 'Worker binary not found on PATH.',
    };
  }

  if (SANDBOX_RE.test(haystack)) {
    return {
      kind: 'sandbox_error',
      retryable: true,
      cooldownSec: 120,
      reason: 'Worker sandbox failed to initialize.',
    };
  }

  return {
    kind: 'runtime_error',
    retryable: true,
    cooldownSec: 0,
    reason: errorMessage || `Worker exited with code ${exitCode}.`,
  };
}
