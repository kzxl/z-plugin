const BILLING_RE =
  /(?:\b(?:http(?:\/\d(?:\.\d)?)?|status(?:[_ ]?code)?|error(?:[_ ]?code)?|code|response)\s*[:=(]?\s*402\b|\b402\s+payment\s+required\b|\b(?:payment required|balance exhausted|credit balance|insufficient_quota|pricingUrl)\b)/i;

const USAGE_LIMIT_RE =
  /\b(5[- ]?hour(?:\s+(?:usage|rate|quota))?\s*(?:limit|quota|cap)?|usage[_ -]?limit(?:\s+reached)?|daily[_ -]?limit|weekly[_ -]?limit|quota\s+exceeded|(?<!rate\s)limit\s+reached)\b/i;

const QUOTA_RE =
  /(?:\b(?:http(?:\/\d(?:\.\d)?)?|status(?:[_ ]?code)?|error(?:[_ ]?code)?|code|response)\s*[:=(]?\s*429\b|\b429\s+too\s+many\s+requests\b|\b(?:rate[_ -]?limit|too many requests|overloaded|capacity\s+(?:exceeded|limit|reached)|at\s+capacity)\b)/i;

const AUTH_RE =
  /(?:\b(?:http(?:\/\d(?:\.\d)?)?|status(?:[_ ]?code)?|error(?:[_ ]?code)?|code|response)\s*[:=(]?\s*(?:401|403)\b|\b(?:401\s+unauthorized|403\s+forbidden)\b|\b(?:unauthorized|not logged in|not signed in|sign in required|login required|invalid api key|authentication failed|please run .*login|grok login|claude login|expired token|(?:invalid|missing|expired|bad)\s+credentials|credentials\s+(?:expired|invalid|missing|required|not found))\b)/i;

function parseResetDelaySec(text) {
  const retryAfter = String(text || '').match(/\bretry[- ]?after\s*[:=\s]\s*(\d+)\b/i);
  if (retryAfter) {
    const sec = Number(retryAfter[1]);
    if (Number.isFinite(sec) && sec > 0) return Math.max(300, Math.min(18000, Math.round(sec)));
  }
  const resetsIn = String(text || '').match(/\bresets?\s+in\s+(\d+)\s*h(?:ours?)?(?:\s*(\d+)\s*m(?:in(?:utes?)?)?)?\b/i);
  if (resetsIn) {
    const hours = Number(resetsIn[1]) || 0;
    const mins = Number(resetsIn[2]) || 0;
    const sec = hours * 3600 + mins * 60;
    if (sec > 0) return Math.max(300, Math.min(18000, sec));
  }
  return null;
}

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

  if (BILLING_RE.test(haystack)) {
    return { kind: 'billing_exhausted', retryable: true, cooldownSec: 21600, reason: 'Billing balance or credits exhausted.' };
  }

  if (USAGE_LIMIT_RE.test(haystack)) {
    return {
      kind: 'rate_limit',
      retryable: true,
      cooldownSec: parseResetDelaySec(haystack) ?? 1800,
      reason: 'Usage window limit reached.',
    };
  }

  if (QUOTA_RE.test(haystack)) {
    return {
      kind: 'rate_limit',
      retryable: true,
      cooldownSec: 120,
      reason: 'Quota or rate limit detected.',
    };
  }

  if (AUTH_RE.test(haystack)) {
    return {
      kind: 'auth_error',
      retryable: true,
      cooldownSec: 3600,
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
