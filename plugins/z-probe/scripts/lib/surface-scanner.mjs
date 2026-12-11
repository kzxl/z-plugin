/**
 * Z-Probe Static Surface Scanner (v0.4)
 * Extracts line-anchored & symbol-scoped FACT failure surfaces across 7 Zwicky risk axes,
 * runs structural TOCTOU, missing-finally, multi-line empty-catch, and deleted-guard detectors,
 * supports diff-aware enclosing-function recovery, accurate behavioral test-coverage & dead-mock
 * analysis, co-located compound failure pairs, and optional z-brain gotcha retrieval.
 */

import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import {
  IGNORE_DIRS,
  walkFiles,
  detectLanguageFromPath,
  detectTestFramework
} from './framework-detector.mjs';
import { analyzeCallGraph } from './graph-analyzer.mjs';
import { collectRealCoverage, collectGitChurnAsync } from './evidence-collector.mjs';
import { runDeepAnalysis } from './deep-analyzer.mjs';
import { loadCapability } from './capability-loader.mjs';

export { detectTestFramework };

const MAX_LINES_PER_FILE = 2000;
const MAX_COMPACT_ANCHORS = 5;

/**
 * Returns true for blank lines, comments, and import/using boilerplate that should not trigger line rules.
 * @param {string} rawLine
 * @returns {boolean}
 */
export function isNoiseLine(rawLine) {
  const trimmed = String(rawLine || '').trim();
  if (!trimmed) return true;
  if (/^(\/\/|\/\*|\*\/|\*|#|--)/.test(trimmed)) return true;
  if (/^(import\b|export\s+[^=]*\s+from\b|using\s+[A-Za-z0-9_.]+;|const\s+.*=\s*require\s*\()/.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Strips inline comments and string/regex literals before non-string pattern & arithmetic checks.
 * Preserves regex literal safety so division (a / b) is not stripped.
 * @param {string} line
 * @returns {string}
 */
export function stripStringsAndComments(line) {
  return String(line || '')
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|`(?:\\[\s\S]|[^`\\])*`|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/g, (m) => (m.startsWith('/') ? ' ' : '""'))
    .replace(/(?:^|[=(,[!:&|?{;])\s*\/(?![/*])(?:\\.|[^/\\\r\n])+\/[gimsuy]*/g, ' ');
}

/**
 * Strips block/line comments, string literals, and JS regex literals across multi-line code in single-pass order.
 * @param {string} code
 * @returns {string}
 */
export function stripCommentsAndStrings(code) {
  return String(code || '')
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|`(?:\\[\s\S]|[^`\\])*`|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/g, (m) => (m.startsWith('/') ? ' ' : '""'))
    .replace(/(?:^|[=(,[!:&|?{;])\s*\/(?![/*])(?:\\.|[^/\\\r\n])+\/[gimsuy]*/gm, ' ');
}

function stripBlockAndLineComments(code) {
  return String(code || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

export const RISK_AXES = [
  {
    id: 'CONCURRENCY_LOCK',
    label: 'Concurrency, Locks & Async Coordination',
    defaultSeverity: 0.85,
    patterns: [
      /\b(async|await|Task\.Run|SemaphoreSlim|Mutex|Monitor\.Enter|lock\s*\()\b/,
      /\.(Result|Wait)\s*(\(\))?\b/,
      /\b(Promise\.all|Promise\.race|Worker|SharedArrayBuffer)\b/,
      /\b(UPDLOCK|HOLDLOCK|ROWLOCK|SERIALIZABLE|BEGIN\s+TRAN|BEGIN\s+IMMEDIATE)\b/i
    ],
    riskPatterns: [
      /\)\s*\.Result\b|\.Wait\s*\(\s*\)|\.GetAwaiter\s*\(\s*\)\s*\.GetResult\s*\(/,
      /\basync\s+void\b/,
      /\bThread\.Sleep\s*\(/,
      /\b_\s*=\s*Task\.Run\b/,
      /\bPromise\.race\b/
    ],
    prompt: 'Concurrent interleaving, lock contention, or sync-over-async deadlock without atomic guards'
  },
  {
    id: 'DATA_BOUNDARY_PRECISION',
    label: 'Data Boundaries, Precision & Encoding',
    defaultSeverity: 0.72,
    patterns: [
      /\b(decimal|double|float|parseFloat|toFixed|Math\.round|Convert\.ToDecimal)\b/i,
      /\[\s*0\s*\]|\.(First|Single|Last)\s*\(/,
      /\b(DateTime\.Now|DateTime\.UtcNow|Date\.now|new Date|TimeZone|windows-1258|Encoding\.)\b/i,
      /\.(Split|Substring|slice|splice)\s*\(/
    ],
    riskPatterns: [
      /\bDateTime\.Now\b/,
      /\.(First|Single|Last)\s*\(/,
      /\[\s*0\s*\]/,
      /\b(?:int|long|decimal|double)\.Parse\s*\(|\bConvert\.To(?:Int32|Int64|Decimal|Double)\s*\(/,
      /\.Substring\s*\(/,
      /\b(?:float|double)\s+\w*(?:amount|price|total|qty|quantity|cost|money)\w*\b/i,
      /[a-zA-Z0-9_)\]]\s*\/\s*[a-zA-Z_][a-zA-Z0-9_.]*/
    ],
    checkLine(cleanedLine) {
      if (this.patterns.some((re) => re.test(cleanedLine))) return true;
      return /[a-zA-Z0-9_)\]]\s*\/\s*[a-zA-Z_][a-zA-Z0-9_.]*/.test(cleanedLine);
    },
    prompt: 'Zero/empty/division-by-zero boundary, floating-point drift, timezone, or truncation edge'
  },
  {
    id: 'DB_TRANSACTION_CONSISTENCY',
    label: 'Database Transactions & Cross-Table Invariants',
    defaultSeverity: 0.88,
    rawPatterns: [
      /\bINSERT\s+INTO\s+[A-Za-z_[\].`]+\s*(?:\(|VALUES\b|SELECT\b)/i,
      /\bUPDATE\s+[A-Za-z_[\].`]+\s+SET\s+[A-Za-z_[\].`]+\s*=/i,
      /\bDELETE\s+FROM\s+[A-Za-z_[\].`]+(?:\s+WHERE\b|\s*[;"'`])/i,
      /\bMERGE\s+INTO\s+[A-Za-z_[\].`]+\s+(?:USING|AS)\b/i
    ],
    patterns: [
      /\b(SaveChanges|SaveChangesAsync|ExecuteNonQuery|ExecuteNonQueryAsync|ExecuteAsync|QueryAsync|SqlCommand|BeginTransaction|BeginTransactionAsync|TransactionScope|COMMIT|ROLLBACK|db\.prepare)\b/i,
      /\bprisma\.\w+\.(create|update|delete|upsert)\b/i,
      /\.transaction\s*\(/i
    ],
    riskPatterns: [
      /\b(SaveChanges|SaveChangesAsync|ExecuteNonQuery|ExecuteNonQueryAsync|ExecuteAsync|ExecuteSqlCommand|ExecuteSqlCommandAsync|SqlBulkCopy)\b/,
      /\bprisma\.\w+\.(create|update|delete|upsert)\b/i
    ],
    prompt: 'Partial commit / missing rollback or shared key race across sibling workflows'
  },
  {
    id: 'EXTERNAL_IO_RETRY',
    label: 'External I/O, Timeouts & Retry Storms',
    defaultSeverity: 0.76,
    patterns: [
      /\b(fetch|axios|HttpClient|WebRequest|fs\.writeFile|writeFileSync|appendFileSync|spawn|execFile)\b/,
      /\b(maxRetries|backoff|timeout|CancellationToken|AbortController)\b/i
    ],
    riskPatterns: [
      /\b(fetch|axios|HttpClient|WebRequest|fs\.writeFile|writeFileSync|appendFileSync|spawn|execFile|File\.(?:WriteAll\w*|Delete|Move|Copy))\b/
    ],
    prompt: 'Non-idempotent retry creating duplicate side effects or uncancelled timeout hang'
  },
  {
    id: 'AUTH_SECURITY_INJECTION',
    label: 'Security, AuthZ & Untrusted Input Sinks',
    defaultSeverity: 0.92,
    rawPatterns: [
      /`[^`]*\b(?:SELECT\s+.+\bFROM\b|INSERT\s+INTO\b|UPDATE\s+\S+\s+SET\b|DELETE\s+FROM\b|DROP\s+(?:TABLE|DATABASE|VIEW|INDEX)\b|EXEC(?:UTE)?\s+\w+)[^`]*\$\{[^}]+\}[^`]*`/i,
      /(\$"|["'])\s*(SELECT\s+.+\bFROM\b|INSERT\s+INTO\b|UPDATE\s+\S+\s+SET\b|DELETE\s+FROM\b).*(\{|\+\s*[a-zA-Z_])/i,
      /\b(child_process\.)?exec\s*\(\s*`[^`]*\$\{[^}]+\}[^`]*`/
    ],
    patterns: [
      /\b(eval|new Function|innerHTML|dangerouslySetInnerHTML|SqlRaw|FromSqlRaw|execSync)\b/,
      /\b(Authorize|CheckPermission|HasRole|IsAdmin|VerifyToken)\b/i,
      /\bpath\.(join|resolve)\s*\([^)]*(req\.|params\.|query\.|body\.|userInput)/i
    ],
    riskPatterns: [
      /\b(eval|new Function|innerHTML|dangerouslySetInnerHTML|SqlRaw|FromSqlRaw|execSync)\b/,
      /\bpath\.(join|resolve)\s*\([^)]*(req\.|params\.|query\.|body\.|userInput)/i
    ],
    prompt: 'Unsanitized input reaching SQL/shell/HTML/path sinks or missing authorization guard'
  },
  {
    id: 'STATE_LIFECYCLE_RESOURCE',
    label: 'State Transitions, Error Swallowing & Resource Leaks',
    defaultSeverity: 0.74,
    patterns: [
      /\b(IDisposable|Dispose|using\s*\(|BeginUpdate|EndUpdate)\b/,
      /catch\s*(\([^)]*\))?\s*\{\s*\}/,
      /\bnew\s+(?:System\.Drawing\.)?(?:Font|Bitmap|Pen|SolidBrush|Icon|Region|FileStream|StreamReader|StreamWriter|SqlConnection|SqlCommand|HttpClient|Timer)\s*\(/
    ],
    riskPatterns: [
      /catch\s*(\([^)]*\))?\s*\{\s*\}/,
      /\bBeginUpdate\s*\(/
    ],
    riskCheck(cleanedLine, filePath) {
      if (this.riskPatterns.some((re) => re.test(cleanedLine))) return true;
      if (/\.Designer\.cs$/i.test(filePath) || /^\s*(?:await\s+)?using\b/.test(cleanedLine)) return false;
      return /\bnew\s+(?:System\.Drawing\.)?(?:Font|Bitmap|Pen|SolidBrush|Icon|Region|FileStream|StreamReader|StreamWriter|SqlConnection|SqlCommand|HttpClient|Timer)\s*\(/.test(cleanedLine);
    },
    prompt: 'Silent exception swallowing or leaked busy/lock/UI update guard without finally cleanup'
  },
  {
    id: 'UI_INTERACTION_EDGE',
    label: 'UI Async Dispatch, 4-State Matrix & Double Submit',
    defaultSeverity: 0.65,
    patterns: [
      /\b(useEffect|useState|Dispatcher|InvokeAsync|BeginInvoke|onClick|onSubmit)\b/,
      /\.(Click|CellValueChanged|SelectedIndexChanged)\s*\+=/,
      /\b(Form\.ActiveForm|InvokeRequired|Application\.DoEvents|CheckForIllegalCrossThreadCalls)\b|\.Invoke\s*\(/
    ],
    riskPatterns: [
      /\bForm\.ActiveForm\b/,
      /\bApplication\.DoEvents\s*\(/,
      /\bCheckForIllegalCrossThreadCalls\b/,
      /(?<!Begin)\.Invoke\s*\(\s*new\s+(?:Action|MethodInvoker)\b/,
      /\basync\s+void\s+\w+_\w+\s*\(/
    ],
    prompt: 'Rapid double-submit, stale async response overwrite, or missing Loading/Empty/Error state'
  }
];

/**
 * Classifies a matched line as a risk form (ranked) or context only (counted, not ranked).
 * @param {object} axis
 * @param {string} cleanedLine
 * @param {string} filePath
 * @returns {boolean}
 */
export function isRiskLine(axis, cleanedLine, filePath = '') {
  if (typeof axis.riskCheck === 'function') return axis.riskCheck(cleanedLine, filePath);
  return Array.isArray(axis.riskPatterns) && axis.riskPatterns.some((re) => re.test(cleanedLine));
}

const TEST_FILE_RE = new RegExp(
  '(^|[\\\\/])(__tests__|tests?|specs?|bench)([\\\\/]|$)' +
  '|[._-](test|spec)\\.[a-z0-9]+$' +
  '|(Test|Tests|Spec)\\.(cs|java|kt|fs)$' +
  '|(^|[\\\\/])test_[^\\\\/]+\\.py$' +
  '|_test\\.go$',
  'i'
);

const SYMBOL_DECL_PATTERNS = [
  /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([a-zA-Z_]\w*)\s*\(/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+([a-zA-Z_]\w*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[a-zA-Z_]\w*)\s*=>/,
  /^\s*(?:public|private|protected|internal)\s+(?:(?:static|virtual|override|sealed|async|partial|extern|new)\s+)*[\w<>?[\],.\s]+\s+([a-zA-Z_]\w*)\s*\(/,
  /^\s*(?:async\s+)?def\s+([a-zA-Z_]\w*)\s*\(/,
  /^\s*func\s+(?:\([^)]+\)\s*)?([a-zA-Z_]\w*)\s*\(/,
  /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([a-zA-Z_]\w*)\s*\(/,
  /^\s*(?!(?:if|for|while|switch|catch|with|else|try|finally|using)\b)(?:async\s+)?([a-zA-Z_]\w*)\s*\([^;{]*\)\s*\{/
];

const CLASS_DECL_RE = /^\s*(?:export\s+(?:default\s+)?)?(?:public|private|internal|protected|abstract|sealed|static|partial|\s)*class\s+([A-Za-z_]\w*)/;

/**
 * Extracts enclosing symbol spans for lines so anchors and diffs resolve to full functions.
 * @param {Array<{ line: number, text: string }>} lines
 * @param {string} lang
 * @returns {Array<{ symbol: string, startIdx: number, endIdx: number, startLine: number, endLine: number }>}
 */
export function extractEnclosingSymbols(lines, lang = 'unknown') {
  const spans = [];
  if (!Array.isArray(lines) || lines.length === 0) return spans;

  let currentClass = null;
  let classDepth = -1;
  let braceDepth = 0;
  const activeFns = [];

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i].text;
    const cleaned = stripStringsAndComments(raw);
    if (!isNoiseLine(raw)) {
      const clsMatch = cleaned.match(CLASS_DECL_RE);
      if (clsMatch) {
        currentClass = clsMatch[1];
        classDepth = braceDepth;
      }

      if (lang === 'python') {
        const pyMatch = cleaned.match(/^(\s*)(?:async\s+)?def\s+([a-zA-Z_]\w*)\s*\(/);
        if (pyMatch) {
          const indent = pyMatch[1].length;
          while (activeFns.length > 0 && activeFns[activeFns.length - 1].indent >= indent) {
            const closed = activeFns.pop();
            closed.endIdx = i - 1;
            closed.endLine = lines[closed.endIdx].line;
            spans.push(closed);
          }
          activeFns.push({
            symbol: currentClass ? `${currentClass}.${pyMatch[2]}` : pyMatch[2],
            startIdx: i,
            startLine: lines[i].line,
            endIdx: lines.length - 1,
            endLine: lines[lines.length - 1].line,
            indent
          });
        }
      } else {
        for (const re of SYMBOL_DECL_PATTERNS) {
          const m = cleaned.match(re);
          if (m && m[1]) {
            const symName = currentClass && !cleaned.includes('function ')
              ? `${currentClass}.${m[1]}`
              : m[1];
            activeFns.push({
              symbol: symName,
              startIdx: i,
              startLine: lines[i].line,
              endIdx: lines.length - 1,
              endLine: lines[lines.length - 1].line,
              enterDepth: braceDepth
            });
            break;
          }
        }
      }
    }

    if (lang !== 'python') {
      for (const ch of cleaned) {
        if (ch === '{') braceDepth += 1;
        else if (ch === '}') {
          braceDepth = Math.max(0, braceDepth - 1);
          while (activeFns.length > 0 && braceDepth <= activeFns[activeFns.length - 1].enterDepth) {
            const closed = activeFns.pop();
            closed.endIdx = i;
            closed.endLine = lines[i].line;
            spans.push(closed);
          }
          if (currentClass && braceDepth <= classDepth) {
            currentClass = null;
            classDepth = -1;
          }
        }
      }
    }
  }

  while (activeFns.length > 0) {
    const remaining = activeFns.pop();
    remaining.endIdx = lines.length - 1;
    remaining.endLine = lines[lines.length - 1].line;
    spans.push(remaining);
  }

  return spans.sort((a, b) => a.startLine - b.startLine);
}

function findSymbolAtLine(spans, lineNo) {
  let best = null;
  for (const s of spans) {
    if (lineNo >= s.startLine && lineNo <= s.endLine) {
      if (!best || (s.endLine - s.startLine) <= (best.endLine - best.startLine)) {
        best = s;
      }
    }
  }
  return best ? best.symbol : null;
}

/**
 * Structural Detector 1: Finds busy/BeginUpdate/Semaphore/Monitor/Transaction guards without try/finally cleanup.
 * Ignores unrelated inner using() statements on subsequent lines.
 * @param {string} filePath
 * @param {Array<{ line: number, text: string }>} lines
 */
export function detectMissingFinallyGuard(filePath, lines) {
  const findings = [];
  const guardRe = /((?:this\.|_)[a-zA-Z0-9_]*(?:processing|busy|running|locked|inFlight|updating|submitting)\w*\s*=\s*true|\bBeginUpdate\s*\(|\b(?:SemaphoreSlim|semaphore|\w*Lock|\w*Gate)\w*\.Wait(?:Async)?\s*\(|\bMonitor\.Enter\s*\(|\bBeginTransaction(?:Async)?\s*\()/i;

  for (let i = 0; i < lines.length; i += 1) {
    const entry = lines[i];
    const codeOnly = stripStringsAndComments(entry.text);
    if (isNoiseLine(entry.text) || !guardRe.test(codeOnly)) continue;

    // Auto-disposed on the exact acquisition line (e.g. `using var tx = conn.BeginTransaction();`)
    if (/^\s*(?:await\s+)?using\b/.test(codeOnly)) continue;

    const isSemaphore = /\.(Wait|WaitAsync)\s*\(/i.test(codeOnly);
    const isMonitor = /\bMonitor\.Enter\s*\(/i.test(codeOnly);
    const isTx = /\bBeginTransaction(?:Async)?\s*\(/i.test(codeOnly);

    const windowEnd = Math.min(lines.length, i + 120);
    let hasFinally = false;
    let hasUsingGuard = false;
    let braceDepth = 0;

    for (let j = i; j < windowEnd; j += 1) {
      const txt = stripStringsAndComments(lines[j].text);
      if (/\bfinally\b/.test(txt)) {
        hasFinally = true;
        break;
      }
      // Only treat using() as protection for BeginTransaction if it wraps the transaction variable on the same line or directly before
      if (isTx && j === i && /\busing\s*\(/.test(txt)) {
        hasUsingGuard = true;
        break;
      }
      if (j > i) {
        for (const ch of txt) {
          if (ch === '{') braceDepth += 1;
          else if (ch === '}') braceDepth -= 1;
        }
        if (braceDepth < 0) break;
      }
    }

    if (!hasFinally && !hasUsingGuard) {
      const kind = isSemaphore
        ? 'Semaphore wait without try/finally Release()'
        : isMonitor
          ? 'Monitor.Enter without try/finally Monitor.Exit()'
          : isTx
            ? 'BeginTransaction without using/try-finally cleanup'
            : 'Guard set without try/finally cleanup; exception/throwing callback can wedge state.';

      findings.push({
        epistemic_class: 'FACT',
        axis_category: isSemaphore || isMonitor ? 'CONCURRENCY_LOCK' : 'STATE_LIFECYCLE_RESOURCE',
        pattern_id: 'MISSING_FINALLY_GUARD',
        severity_hint: 0.88,
        source_ref: `${filePath}:${entry.line}`,
        detail: kind
      });
    }
  }
  return findings;
}

const FN_START_RE = /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\s+\w+\s*\(|(?:const|let|var)\s+\w+\s*=\s*(?:async\s*)?(?:\([^)]*\)|[a-zA-Z_]\w*)\s*=>|(?:public|private|protected|internal)\s+(?:(?:static|virtual|override|async|sealed)\s+)*[\w<>?[\]]+\s+\w+\s*\(|def\s+\w+\s*\(|func\s+(?:\([^)]+\)\s*)?\w+\s*\(|(?!(?:if|for|while|switch|catch|with|else|try|finally|using)\b)[a-zA-Z_]\w*\s*\([^;{]*\)\s*\{)/;
const READ_CALL_RE = /\b(getMeta|leaseStatus|get[A-Z]\w*|read[A-Z]\w*|find[A-Z]\w*|exists\w*|Select\w*|FirstOrDefault)\s*\(/;
const WRITE_CALL_RE = /\b(setMeta|set[A-Z]\w*|writeFile\w*|appendFile\w*|save[A-Z]\w*|SaveChanges\w*|ExecuteNonQuery\w*|update[A-Z]\w*|insert[A-Z]\w*|delete[A-Z]\w*)\s*\(/;
const ATOMIC_GUARD_RE = /\b(?:BEGIN\s+IMMEDIATE\b|BEGIN\s+TRAN\b|BeginTransaction|TransactionScope|with\w*Transaction\b|transact\s*\(|UPDLOCK\b|HOLDLOCK\b|lock\s*\(|SemaphoreSlim\b|Mutex\b|Atomics\.)/i;
const BENIGN_IF_RE = /\bif\s*\([^)]*(?:existsSync\s*\(|\)\s*throw\b)/;

/**
 * Structural Detector 2: Finds non-atomic Check-Then-Act (read -> if -> write) blocks without locks/transactions.
 * @param {string} filePath
 * @param {Array<{ line: number, text: string }>} lines
 */
export function detectCheckThenActToctou(filePath, lines) {
  const findings = [];
  const blockStarts = [];

  for (let i = 0; i < lines.length; i += 1) {
    if (!isNoiseLine(lines[i].text) && FN_START_RE.test(lines[i].text)) {
      blockStarts.push(i);
    }
  }

  for (let b = 0; b < blockStarts.length; b += 1) {
    const startIdx = blockStarts[b];
    const nextStart = b + 1 < blockStarts.length ? blockStarts[b + 1] : lines.length;
    const endIdx = Math.min(nextStart, startIdx + 160);

    let readLine = null;
    let ifLine = null;
    let writeLine = null;
    let hasAtomicGuard = false;

    for (let i = startIdx; i < endIdx; i += 1) {
      const rawText = lines[i].text;
      if (isNoiseLine(rawText)) continue;
      const text = stripStringsAndComments(rawText);
      if (ATOMIC_GUARD_RE.test(text)) {
        hasAtomicGuard = true;
        break;
      }
      if (readLine === null && READ_CALL_RE.test(text)) {
        readLine = lines[i].line;
      } else if (readLine !== null && ifLine === null && /\bif\s*\(/.test(text) && !BENIGN_IF_RE.test(text)) {
        ifLine = lines[i].line;
      } else if (ifLine !== null && writeLine === null && WRITE_CALL_RE.test(text)) {
        writeLine = lines[i].line;
      }
    }

    if (!hasAtomicGuard && readLine !== null && ifLine !== null && writeLine !== null) {
      findings.push({
        epistemic_class: 'FACT',
        axis_category: 'CONCURRENCY_LOCK',
        pattern_id: 'TOCTOU_CHECK_THEN_ACT',
        severity_hint: 0.90,
        source_ref: `${filePath}:${readLine}-${writeLine}`,
        detail: 'Non-atomic read -> if -> write without transaction/lock; vulnerable to TOCTOU race.'
      });
    }
  }
  return findings;
}

/**
 * Structural Detector 3: Finds single-line and multi-line empty catch / Python except-pass blocks.
 * Does NOT flag non-empty catches (e.g. `catch { return []; }`).
 * @param {string} filePath
 * @param {Array<{ line: number, text: string }>} lines
 */
export function detectMultilineEmptyCatch(filePath, lines) {
  const findings = [];
  const lang = detectLanguageFromPath(filePath);

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i].text;
    const cleaned = stripStringsAndComments(raw);
    if (isNoiseLine(raw)) continue;

    if (lang === 'python') {
      const pyExcept = cleaned.match(/^(\s*)except\b.*:\s*(#.*)?$/);
      if (pyExcept) {
        let j = i + 1;
        while (j < lines.length && isNoiseLine(lines[j].text)) j += 1;
        if (j < lines.length && /^\s*pass\s*(#.*)?$/.test(lines[j].text)) {
          findings.push({
            epistemic_class: 'FACT',
            axis_category: 'STATE_LIFECYCLE_RESOURCE',
            pattern_id: 'EMPTY_CATCH_SWALLOW',
            severity_hint: 0.84,
            source_ref: `${filePath}:${lines[i].line}`,
            detail: 'Python except block contains only pass; silently swallows exceptions.'
          });
        }
      }
      continue;
    }

    let catchMatch = cleaned.match(/\bcatch\b(?:\s*\([^)]*\))?\s*\{(.*)$/);
    let openIdx = i;
    if (!catchMatch && /\bcatch\b(?:\s*\([^)]*\))?\s*$/.test(cleaned)) {
      let j = i + 1;
      while (j < lines.length && !stripStringsAndComments(lines[j].text).trim()) j += 1;
      const nextCleaned = j < lines.length ? stripStringsAndComments(lines[j].text) : '';
      const braceMatch = nextCleaned.match(/^\s*\{(.*)$/);
      if (braceMatch) {
        catchMatch = braceMatch;
        openIdx = j;
      }
    }
    if (!catchMatch) continue;
    // Skip intentional one-line best-effort cleanup guards like `try { db.close(); } catch {}`
    if (/\btry\s*\{[^}]+\}\s*catch\b(?:\s*\([^)]*\))?\s*\{\s*\}/.test(cleaned)) continue;

    let body = '';
    let depth = 1;
    let closedAt = -1;
    const afterOpen = catchMatch[1] || '';

    for (let k = 0; k < afterOpen.length; k += 1) {
      const ch = afterOpen[k];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          closedAt = lines[openIdx].line;
          break;
        }
      }
      if (depth > 0) body += ch;
    }

    if (closedAt === -1) {
      const maxLook = Math.min(lines.length, openIdx + 25);
      for (let j = openIdx + 1; j < maxLook; j += 1) {
        const lineCleaned = stripStringsAndComments(lines[j].text);
        if (isNoiseLine(lines[j].text)) continue;
        body += '\n';
        for (const ch of lineCleaned) {
          if (ch === '{') depth += 1;
          else if (ch === '}') {
            depth -= 1;
            if (depth === 0) {
              closedAt = lines[j].line;
              break;
            }
          }
          if (depth > 0) body += ch;
        }
        if (closedAt !== -1) break;
      }
    }

    if (closedAt !== -1) {
      const meaningful = body.replace(/[\s;]/g, '');
      if (meaningful.length === 0) {
        findings.push({
          epistemic_class: 'FACT',
          axis_category: 'STATE_LIFECYCLE_RESOURCE',
          pattern_id: 'EMPTY_CATCH_SWALLOW',
          severity_hint: 0.84,
          source_ref: `${filePath}:${lines[i].line}`,
          detail: 'Empty catch block silently swallows exceptions without logging, rollback, or rethrow.'
        });
      } else if (isLogOnlyBody(body)) {
        findings.push({
          epistemic_class: 'FACT',
          axis_category: 'STATE_LIFECYCLE_RESOURCE',
          pattern_id: 'LOG_ONLY_CATCH',
          severity_hint: 0.72,
          source_ref: `${filePath}:${lines[i].line}`,
          detail: 'Catch block only writes to Debug/Trace/Console (stripped or invisible in production); the failure is effectively swallowed.'
        });
      }
    }
  }

  return findings;
}

const LOG_ONLY_STATEMENT_RE = /^(?:System\.)?(?:Diagnostics\.)?(?:Debug|Trace|Console)\.(?:Write|WriteLine|Print|Fail|Assert|TraceError|TraceWarning|TraceInformation)\b|^console\.(?:log|warn|error|debug|info)\b/;

function isLogOnlyBody(body) {
  const statements = body.split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
  return statements.length > 0 && statements.every((s) => LOG_ONLY_STATEMENT_RE.test(s));
}

const DELETED_GUARD_RULES = [
  {
    name: 'concurrency-guard',
    axis: 'CONCURRENCY_LOCK',
    re: /\b(lock\s*\(|BEGIN\s+IMMEDIATE|BeginTransaction(?:Async)?|UPDLOCK|HOLDLOCK|SemaphoreSlim|\.Wait(?:Async)?\s*\(|CancellationToken)\b/i
  },
  {
    name: 'auth-guard',
    axis: 'AUTH_SECURITY_INJECTION',
    re: /(\[Authorize\b|\bCheckPermission\b|\bHasRole\b|\bIsAdmin\b|\bVerifyToken\b)/i
  },
  {
    name: 'finally-guard',
    axis: 'STATE_LIFECYCLE_RESOURCE',
    re: /\bfinally\b/
  }
];

/**
 * Structural Detector 4: Detects critical synchronization/auth/finally guards deleted in a diff hunk
 * without a replacement guard in the added lines.
 * @param {string} filePath
 * @param {Array<{ newStart: number, added: Array<{ line: number, text: string }>, deleted: Array<{ line: number, text: string }> }>} hunks
 */
export function detectDeletedGuardRegression(filePath, hunks = []) {
  const findings = [];
  for (const hunk of hunks) {
    const addedText = (hunk.added || []).map((l) => stripStringsAndComments(l.text)).join('\n');
    for (const del of hunk.deleted || []) {
      if (isNoiseLine(del.text)) continue;
      const cleanedDel = stripStringsAndComments(del.text);
      for (const rule of DELETED_GUARD_RULES) {
        if (rule.re.test(cleanedDel) && !rule.re.test(addedText)) {
          const anchorLine = hunk.added?.[0]?.line || hunk.newStart || del.line;
          findings.push({
            epistemic_class: 'FACT',
            axis_category: rule.axis,
            pattern_id: 'DELETED_GUARD_REGRESSION',
            severity_hint: 0.90,
            source_ref: `${filePath}:${anchorLine}`,
            detail: `Diff removed ${rule.name} (${cleanedDel.trim().slice(0, 60)}) without replacement in hunk.`
          });
          break;
        }
      }
    }
  }
  return findings;
}

/**
 * Extracts public function/method names from target source lines for behavioral coverage gap analysis.
 * @param {string} absPath
 * @param {Array<{ line: number, text: string }>|null} cachedLines
 */
function extractPublicMethods(absPath, cachedLines = null) {
  let raw = '';
  if (cachedLines && cachedLines.length > 0) {
    raw = cachedLines.map((l) => l.text).join('\n');
  } else if (fs.existsSync(absPath)) {
    try {
      raw = fs.readFileSync(absPath, 'utf8');
    } catch {
      return [];
    }
  }
  const names = new Set();
  const skip = new Set(['constructor', 'if', 'for', 'while', 'switch', 'catch', 'return', 'new', 'typeof']);
  const patterns = [
    /export\s+(?:async\s+)?function\s+([a-zA-Z_]\w*)\s*\(/g,
    /export\s+(?:const|let)\s+([a-zA-Z_]\w*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/g,
    /^\s*(?:async\s+)?([a-zA-Z][a-zA-Z0-9_]*)\s*\([^)]*\)\s*\{/gm,
    /\bpublic\s+(?:(?:static|virtual|override|async)\s+)*[\w<>?[\]]+\s+([A-Z]\w*)\s*\(/g,
    /^\s*(?:async\s+)?def\s+([a-zA-Z][a-zA-Z0-9_]*)\s*\(/gm,
    /^\s*func\s+(?:\([^)]+\)\s*)?([A-Z][a-zA-Z0-9_]*)\s*\(/gm
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(raw)) !== null) {
      const name = m[1];
      if (name && !skip.has(name) && !name.startsWith('_')) {
        names.add(name);
      }
    }
  }
  return Array.from(names);
}

/**
 * Finds related test files and evaluates behavioral coverage (fault paths, concurrency, dead mocks, untested methods).
 * @param {string} cwd
 * @param {string[]} targetFiles
 * @param {Map<string, Array<{ line: number, text: string }>>|null} fileLineMap
 */
export function findRelatedTestFiles(cwd, targetFiles, fileLineMap = null) {
  const allFiles = walkFiles(cwd, 2500);
  const testFiles = allFiles.filter((f) => TEST_FILE_RE.test(f));
  const coverage = {};

  for (const tf of targetFiles) {
    const cleanRel = tf.replace(/\\/g, '/').replace(/^\.\//, '');
    const base = path.basename(cleanRel).replace(/\.[a-z0-9]+$/i, '').toLowerCase();
    const matched = [];

    for (const candidate of testFiles) {
      const cRel = path.relative(cwd, candidate).replace(/\\/g, '/');
      if (cRel === 'test/probe-test.mjs' && !cleanRel.startsWith('plugins/z-probe/')) {
        continue;
      }
      let rawText = '';
      try {
        rawText = fs.readFileSync(candidate, 'utf8').slice(0, 65536);
      } catch {
        continue;
      }
      const lowerRel = cRel.toLowerCase();
      const lowerText = rawText.toLowerCase();
      const hasImportMatch = base.length >= 3 && (
        new RegExp(`['"\`][^'"\`]*/${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.[a-z0-9]+)?['"\`]`).test(lowerText) ||
        new RegExp(`\\busing\\s+[^;]*\\.${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lowerText)
      );
      const hasFilenameMatch = base.length >= 3 && lowerRel.includes(base);
      const hasTextFallback = base.length >= 6 && lowerText.includes(base);

      if (hasImportMatch || hasFilenameMatch || hasTextFallback) {
        matched.push({ rel: cRel, text: rawText, score: hasImportMatch ? 3 : hasFilenameMatch ? 2 : 1 });
      }
    }

    matched.sort((a, b) => b.score - a.score);

    if (matched.length === 0) {
      coverage[cleanRel] = {
        status: 'UNCOVERED',
        related_test_files: [],
        tests_fault_paths: false,
        tests_concurrency: false,
        untested_methods: [],
        suspicious_dead_mocks: []
      };
      continue;
    }

    const combinedRaw = matched.map((m) => m.text).join('\n');
    const combinedStrippedComments = stripBlockAndLineComments(combinedRaw);
    const combinedCodeOnly = stripCommentsAndStrings(combinedRaw);

    const faultTestRe = /\b(assert\.(rejects|throws)|expect\([^)]+\)\.(rejects|toThrow)|ThrowsAsync|Assert\.Throws(?:Exception)?|pytest\.raises|Should\(\)\.Throw|mockRejectedValue|Throws\s*\(|false_positive)\b/i;
    const testsFaultPaths = faultTestRe.test(combinedStrippedComments);
    const testsConcurrency = /\b(Promise\.all|Task\.WhenAll|Parallel\.For|SemaphoreSlim|concurrent)\b/i.test(combinedStrippedComments);

    const absTarget = path.isAbsolute(cleanRel) ? cleanRel : path.resolve(cwd, cleanRel);
    const publicMethods = extractPublicMethods(absTarget, fileLineMap?.get(cleanRel) || null);
    const untestedMethods = publicMethods.filter((name) => !new RegExp(`\\b${name}\\s*\\(`).test(combinedCodeOnly));

    const deadMocks = [];
    for (const m of matched) {
      const codeOnly = stripCommentsAndStrings(m.text);
      const mockClassRe = /\bclass\s+((?:Mock|Fake|Stub)[A-Za-z0-9_]*)\b/g;
      let cm;
      while ((cm = mockClassRe.exec(codeOnly)) !== null) {
        const cls = cm[1];
        const usedAsNew = new RegExp(`\\bnew\\s+${cls}\\b`).test(codeOnly);
        const usedAsGeneric = new RegExp(`<[^>]*\\b${cls}\\b[^>]*>`).test(codeOnly);
        if (!usedAsNew && !usedAsGeneric) {
          deadMocks.push(cls);
        }
      }
    }

    const isHappyPathOnly = !testsFaultPaths || deadMocks.length > 0 || untestedMethods.length > 0;

    coverage[cleanRel] = {
      status: isHappyPathOnly ? 'HAPPY_PATH_ONLY' : 'COVERED_WITH_FAULTS',
      related_test_files: matched.slice(0, 5).map((m) => m.rel),
      tests_fault_paths: testsFaultPaths,
      tests_concurrency: testsConcurrency,
      untested_methods: untestedMethods.slice(0, 8),
      suspicious_dead_mocks: deadMocks
    };
  }
  return coverage;
}

/**
 * Parses unified diff text into per-file added lines, deleted lines, and hunk metadata.
 * @param {string} diffText
 * @returns {Map<string, { addedLines: Array<{ line: number, text: string }>, deletedLines: Array<{ line: number, text: string }>, hunks: Array<{ newStart: number, added: Array<{ line: number, text: string }>, deleted: Array<{ line: number, text: string }> }> }>}
 */
export function parseUnifiedDiff(diffText) {
  const files = new Map();
  let currentFile = null;
  let currentHunk = null;
  let newLineNo = 0;
  let oldLineNo = 0;

  for (const rawLine of String(diffText || '').split(/\r?\n/)) {
    if (rawLine.startsWith('+++ b/')) {
      currentFile = rawLine.slice(6).trim().replace(/\\/g, '/');
      if (!files.has(currentFile)) {
        files.set(currentFile, { addedLines: [], deletedLines: [], hunks: [] });
      }
      currentHunk = null;
      continue;
    }
    if (rawLine.startsWith('@@')) {
      const m = rawLine.match(/@@\s*-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s*@@/);
      oldLineNo = m ? Number(m[1]) : 1;
      newLineNo = m ? Number(m[2]) : 1;
      if (currentFile) {
        currentHunk = { newStart: newLineNo, added: [], deleted: [] };
        files.get(currentFile).hunks.push(currentHunk);
      }
      continue;
    }
    if (!currentFile) continue;
    const entry = files.get(currentFile);
    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      const item = { line: newLineNo, text: rawLine.slice(1) };
      entry.addedLines.push(item);
      if (currentHunk) currentHunk.added.push(item);
      newLineNo += 1;
    } else if (rawLine.startsWith('-') && !rawLine.startsWith('---')) {
      const item = { line: oldLineNo, text: rawLine.slice(1) };
      entry.deletedLines.push(item);
      if (currentHunk) currentHunk.deleted.push(item);
      oldLineNo += 1;
    } else {
      oldLineNo += 1;
      newLineNo += 1;
    }
  }
  return files;
}

/**
 * Parses unified diff text into per-file added lines with target line numbers (backwards-compatible wrapper).
 * @param {string} diffText
 */
export function parseUnifiedDiffLines(diffText) {
  const parsed = parseUnifiedDiff(diffText);
  const out = new Map();
  for (const [file, info] of parsed.entries()) {
    out.set(file, info.addedLines);
  }
  return out;
}

function getFileFromRef(sourceRef) {
  return String(sourceRef || '').replace(/\\/g, '/').replace(/:\d+(?:-\d+)?$/, '');
}

/**
 * Synthesizes 2-factor compound failure pair prompts, prioritizing co-located anchors
 * (same enclosing symbol -> same file -> structural findings).
 * @param {Record<string, Array<object>>} anchorsByAxis
 */
export function synthesizeCompoundPairs(anchorsByAxis, findCallEdge = null) {
  const presentAxes = Object.keys(anchorsByAxis).filter((k) => anchorsByAxis[k].length > 0);
  const pairs = [];
  const HIGH_VALUE_PAIRS = new Set([
    'CONCURRENCY_LOCK+DB_TRANSACTION_CONSISTENCY',
    'CONCURRENCY_LOCK+EXTERNAL_IO_RETRY',
    'DB_TRANSACTION_CONSISTENCY+EXTERNAL_IO_RETRY',
    'CONCURRENCY_LOCK+STATE_LIFECYCLE_RESOURCE',
    'DATA_BOUNDARY_PRECISION+DB_TRANSACTION_CONSISTENCY',
    'AUTH_SECURITY_INJECTION+DB_TRANSACTION_CONSISTENCY'
  ]);

  for (let i = 0; i < presentAxes.length; i += 1) {
    for (let j = i + 1; j < presentAxes.length; j += 1) {
      const pairSorted = [presentAxes[i], presentAxes[j]].sort();
      const key = pairSorted.join('+');
      const list1 = anchorsByAxis[pairSorted[0]];
      const list2 = anchorsByAxis[pairSorted[1]];

      let bestPair = null;
      let bestScopeScore = -1;
      let sharedScope = 'cross-file';

      for (const x1 of list1) {
        const f1 = getFileFromRef(x1.source_ref);
        for (const x2 of list2) {
          const f2 = getFileFromRef(x2.source_ref);
          const sameSym = x1.symbol && x2.symbol && x1.symbol === x2.symbol && f1 === f2;
          const sameFile = f1 && f1 === f2;
          const callEdge = (!sameSym && !sameFile && findCallEdge && x1.symbol && x2.symbol)
            ? findCallEdge(x1.symbol, x2.symbol)
            : null;
          const structBonus = (x1.pattern_id ? 0.5 : 0) + (x2.pattern_id ? 0.5 : 0);
          const scopeScore = (sameSym ? 6 : callEdge ? 4 : sameFile ? 3 : 0) + structBonus;
          if (scopeScore > bestScopeScore) {
            bestScopeScore = scopeScore;
            bestPair = [x1, x2];
            sharedScope = sameSym
              ? `symbol:${x1.symbol}`
              : callEdge
                ? `call-path:${callEdge}`
                : sameFile
                  ? `file:${f1}`
                  : 'cross-file';
          }
        }
      }

      const [a1, a2] = bestPair || [list1[0], list2[0]];
      const priority = bestScopeScore + (HIGH_VALUE_PAIRS.has(key) ? 1 : 0);
      pairs.push({
        priority,
        axes: pairSorted,
        relation: 'CONJUNCTION_OF',
        shared_scope: sharedScope,
        anchor_refs: [a1.source_ref, a2.source_ref]
      });
    }
  }

  return pairs
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 3)
    .map(({ priority, ...rest }) => rest);
}

/**
 * Optionally queries z-brain for historical gotchas without hard-coupling.
 * @param {string} cwd
 * @param {string} query
 */
export async function fetchOptionalBrainGotchas(cwd, query) {
  if (!query) return [];
  try {
    const mod = await loadCapability('capability:knowledge-engine', { from: import.meta.url });
    if (mod && typeof mod.searchKnowledge === 'function') {
      const atoms = mod.searchKnowledge({ query, limit: 2, workspace: cwd }) || [];
      return atoms.map((a) => ({
        id: a.id,
        question: String(a.question || '').slice(0, 100),
        fix: String(a.gotcha_fix || a.answer || '').slice(0, 120)
      }));
    }
  } catch {}
  return [];
}

function readCappedFileLines(absPath, relPath, truncatedFiles) {
  const content = fs.readFileSync(absPath, 'utf8');
  const allRawLines = content.split(/\r?\n/);
  if (allRawLines.length > MAX_LINES_PER_FILE) {
    truncatedFiles.push({
      file: relPath,
      total_lines: allRawLines.length,
      scanned_lines: MAX_LINES_PER_FILE
    });
  }
  return allRawLines.slice(0, MAX_LINES_PER_FILE).map((text, idx) => ({
    line: idx + 1,
    text
  }));
}

function selectRankedAnchors(structuralFindings, lineAnchors, activeAxes, coverage, realCoverage = {}, gitChurn = {}) {
  const axisWeight = new Map(RISK_AXES.map((a) => [a.id, a.defaultSeverity]));
  const pool = [...structuralFindings, ...lineAnchors];
  const combined = pool.map((item) => {
    const file = getFileFromRef(item.source_ref);
    const lineNo = Number((item.source_ref.split(':')[1] || '').split('-')[0]);
    const covStatus = coverage[file]?.status;
    const covBonus = covStatus === 'UNCOVERED' ? 0.15 : covStatus === 'HAPPY_PATH_ONLY' ? 0.08 : 0;
    const realCovBonus = Number.isFinite(lineNo) && realCoverage[file]?.uncovered_lines?.includes(lineNo) ? 0.12 : 0;
    const churnBonus = (gitChurn[file]?.bugfix_commits || 0) >= 2 ? 0.10 : 0;
    const baseSev = item.severity_hint ?? axisWeight.get(item.axis_category) ?? 0.5;
    const structBonus = item.pattern_id ? 0.5 : 0;
    const signalBonus = item.signal === 'risk' ? 0.25 : item.signal === 'context' ? -0.25 : 0;
    return { item, rank: baseSev + structBonus + signalBonus + covBonus + realCovBonus + churnBonus };
  });

  combined.sort((a, b) => b.rank - a.rank);

  const selected = [];
  const seenRefs = new Set();

  // Round 1: pick top anchor from each active axis (sorted by axis severity descending)
  const axesDesc = [...activeAxes].filter((a) => a.risk_count === undefined || a.risk_count > 0).sort((a, b) => b.severity_hint - a.severity_hint);
  for (const axisInfo of axesDesc) {
    if (selected.length >= MAX_COMPACT_ANCHORS) break;
    const best = combined.find((c) => {
      if (c.item.axis_category !== axisInfo.axis) return false;
      const key = `${c.item.axis_category}:${c.item.source_ref}`;
      return !seenRefs.has(key);
    });
    if (best) {
      seenRefs.add(`${best.item.axis_category}:${best.item.source_ref}`);
      selected.push(best.item);
    }
  }

  // Round 2: fill remaining slots with highest-ranked remaining anchors
  for (const c of combined) {
    if (selected.length >= MAX_COMPACT_ANCHORS) break;
    const key = `${c.item.axis_category}:${c.item.source_ref}`;
    if (seenRefs.has(key)) continue;
    seenRefs.add(key);
    selected.push(c.item);
  }

  return selected;
}

/**
 * Scans files or git diff across 7 Zwicky axes + structural detectors, returning compact FACT anchors and behavioral coverage gaps.
 */
export async function scanSurface({ cwd = process.cwd(), files = [], diff = '', use_git_diff = false, prompt = '', deep = false }) {
  let effectiveDiff = diff;
  if (!effectiveDiff && use_git_diff) {
    try {
      effectiveDiff = cp.execSync('git diff --cached', { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
      if (!effectiveDiff.trim()) {
        effectiveDiff = cp.execSync('git diff', { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
      }
    } catch {
      effectiveDiff = '';
    }
  }

  const fileLineMap = new Map();
  const fullContextMap = new Map();
  const diffHunkMap = new Map();
  const diffTouchedLineSets = new Map();
  const truncatedFiles = [];

  if (effectiveDiff && effectiveDiff.trim()) {
    const parsed = parseUnifiedDiff(effectiveDiff);
    for (const [f, info] of parsed.entries()) {
      fileLineMap.set(f, info.addedLines);
      diffHunkMap.set(f, info.hunks);
      diffTouchedLineSets.set(f, new Set(info.addedLines.map((l) => l.line)));

      const absPath = path.isAbsolute(f) ? f : path.resolve(cwd, f);
      if (fs.existsSync(absPath)) {
        try {
          fullContextMap.set(f, readCappedFileLines(absPath, f, truncatedFiles));
        } catch {}
      }
    }
  }

  for (const relOrAbs of files || []) {
    const absPath = path.isAbsolute(relOrAbs) ? relOrAbs : path.resolve(cwd, relOrAbs);
    const relPath = path.relative(cwd, absPath).replace(/\\/g, '/');
    if (fileLineMap.has(relPath) || !fs.existsSync(absPath)) continue;
    try {
      const lines = readCappedFileLines(absPath, relPath, truncatedFiles);
      fileLineMap.set(relPath, lines);
      fullContextMap.set(relPath, lines);
    } catch {}
  }

  const targetFiles = Array.from(fileLineMap.keys());
  const gitChurnPromise = collectGitChurnAsync(cwd, targetFiles);
  const lineAnchors = [];
  const structuralFindings = [];
  const anchorsByAxis = {};

  for (const axis of RISK_AXES) {
    anchorsByAxis[axis.id] = [];
  }

  for (const [filePath, lines] of fileLineMap.entries()) {
    const lang = detectLanguageFromPath(filePath);
    const fullLines = fullContextMap.get(filePath) || lines;
    const symbols = extractEnclosingSymbols(fullLines, lang);
    const touchedSet = diffTouchedLineSets.get(filePath) || null;

    // For diffs with disk context, scope structural detection to enclosing functions overlapping touched lines
    let structInputLines = fullLines;
    let touchedRanges = null;
    if (touchedSet && fullContextMap.has(filePath)) {
      const overlappingSpans = symbols.filter((s) => {
        for (const ln of touchedSet) {
          if (ln >= s.startLine && ln <= s.endLine) return true;
        }
        return false;
      });
      if (overlappingSpans.length > 0) {
        touchedRanges = overlappingSpans.map((s) => [s.startLine, s.endLine]);
        const lineSet = new Set();
        for (const s of overlappingSpans) {
          for (let k = s.startIdx; k <= s.endIdx; k += 1) lineSet.add(k);
        }
        structInputLines = [...lineSet].sort((a, b) => a - b).map((idx) => fullLines[idx]);
      } else {
        structInputLines = lines;
      }
    }

    const missingFinally = detectMissingFinallyGuard(filePath, structInputLines);
    const toctou = detectCheckThenActToctou(filePath, structInputLines);
    const emptyCatches = detectMultilineEmptyCatch(filePath, structInputLines);
    const deletedGuards = detectDeletedGuardRegression(filePath, diffHunkMap.get(filePath) || []);

    for (const sf of [...missingFinally, ...toctou, ...emptyCatches, ...deletedGuards]) {
      const startLn = Number((sf.source_ref.split(':')[1] || '').split('-')[0]);
      if (touchedRanges && sf.pattern_id !== 'DELETED_GUARD_REGRESSION' && Number.isFinite(startLn)) {
        const insideTouched = touchedRanges.some(([lo, hi]) => startLn >= lo && startLn <= hi);
        if (!insideTouched) continue;
      }
      const sym = Number.isFinite(startLn) ? findSymbolAtLine(symbols, startLn) : null;
      if (sym) sf.symbol = sym;
      structuralFindings.push(sf);
      if (anchorsByAxis[sf.axis_category]) {
        anchorsByAxis[sf.axis_category].unshift(sf);
      }
    }

    // Multi-axis line scan (NO break; so a line can contribute to all matching risk axes)
    for (const entry of lines) {
      if (isNoiseLine(entry.text)) continue;
      const cleanedLine = stripStringsAndComments(entry.text);
      const sym = findSymbolAtLine(symbols, entry.line);

      for (const axis of RISK_AXES) {
        const matchedRaw = Array.isArray(axis.rawPatterns) && axis.rawPatterns.some((re) => re.test(entry.text));
        const matchedClean = typeof axis.checkLine === 'function'
          ? axis.checkLine(cleanedLine)
          : axis.patterns.some((re) => re.test(cleanedLine));
        if (matchedRaw || matchedClean) {
          const isRisk = matchedRaw || isRiskLine(axis, cleanedLine, filePath);
          const anchor = {
            epistemic_class: 'FACT',
            axis_category: axis.id,
            signal: isRisk ? 'risk' : 'context',
            source_ref: `${filePath}:${entry.line}`,
            ...(sym ? { symbol: sym } : {}),
            snippet: entry.text.trim().slice(0, 72)
          };
          lineAnchors.push(anchor);
          anchorsByAxis[axis.id].push(anchor);
        }
      }
    }
  }

  // Layer 1: Cross-file Call-Graph, Taint & Caller-Guard Analysis (z-token symbol-cache reuse)
  const graph = await analyzeCallGraph({ cwd, targetFiles, fullContextMap });
  let suppressedByCallerGuard = 0;

  if (graph.enabled) {
    for (let i = structuralFindings.length - 1; i >= 0; i -= 1) {
      const sf = structuralFindings[i];
      if (sf.pattern_id === 'TOCTOU_CHECK_THEN_ACT' && sf.symbol) {
        const file = getFileFromRef(sf.source_ref);
        const check = graph.isProtectedByAllCallers(sf.symbol, file);
        if (check.protected) {
          structuralFindings.splice(i, 1);
          const axisList = anchorsByAxis[sf.axis_category];
          const axIdx = axisList ? axisList.indexOf(sf) : -1;
          if (axIdx >= 0) axisList.splice(axIdx, 1);
          suppressedByCallerGuard += 1;
        }
      }
    }

    const seenFindingKeys = new Set(structuralFindings.map((f) => `${f.pattern_id}:${f.source_ref}`));
    for (const tf of graph.taintFindings) {
      const key = `${tf.pattern_id}:${tf.source_ref}`;
      if (seenFindingKeys.has(key)) continue;
      seenFindingKeys.add(key);
      structuralFindings.unshift(tf);
      if (anchorsByAxis[tf.axis_category]) {
        anchorsByAxis[tf.axis_category].unshift(tf);
      }
    }
  }

  // Layer 3 (Opt-in `deep: true`): Native compiler / SARIF / AST checks
  let deepInfo = null;
  if (deep) {
    const deepRes = await runDeepAnalysis({ cwd, targetFiles });
    deepInfo = { tools_used: deepRes.tools_used, finding_count: deepRes.findings.length };
    const seenKeys = new Set(structuralFindings.map((f) => `${f.pattern_id}:${f.source_ref}`));
    for (const df of deepRes.findings) {
      const key = `${df.pattern_id}:${df.source_ref}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      structuralFindings.unshift(df);
      if (anchorsByAxis[df.axis_category]) {
        anchorsByAxis[df.axis_category].unshift(df);
      }
    }
  }

  // Layer 2: Real Coverage Reports (LCOV / Cobertura / Istanbul) + Git Churn (already running in parallel)
  const detected = detectTestFramework(cwd, targetFiles);
  const coverage = findRelatedTestFiles(cwd, targetFiles, fullContextMap.size > 0 ? fullContextMap : fileLineMap);
  const realCoverage = collectRealCoverage(cwd, targetFiles);
  const gitChurn = await gitChurnPromise;

  for (const [file, rc] of Object.entries(realCoverage)) {
    if (coverage[file]) {
      coverage[file] = { ...coverage[file], ...rc };
    }
  }

  const coverageGaps = Object.entries(coverage)
    .filter(([, info]) =>
      info.status === 'UNCOVERED' ||
      info.status === 'HAPPY_PATH_ONLY' ||
      info.line_coverage_pct === 0 ||
      (info.branch_coverage_pct !== null && info.branch_coverage_pct !== undefined && info.branch_coverage_pct < 50)
    )
    .map(([file]) => file);

  const activeAxes = RISK_AXES
    .filter((a) => anchorsByAxis[a.id].length > 0)
    .map((a) => {
      const anchors = anchorsByAxis[a.id];
      const riskAnchors = anchors.filter((x) => x.pattern_id || x.signal === 'risk');
      const riskCount = riskAnchors.length;
      if (riskCount === 0) {
        return {
          axis: a.id,
          anchor_count: anchors.length,
          risk_count: 0,
          signal: 'context-only',
          severity_hint: Math.round(a.defaultSeverity * 0.6 * 100) / 100
        };
      }
      return {
        axis: a.id,
        anchor_count: anchors.length,
        risk_count: riskCount,
        severity_hint: a.defaultSeverity,
        sample_refs: riskAnchors.slice(0, 2).map((x) => x.source_ref),
        exploration_prompt: a.prompt
      };
    })
    .sort((x, y) => (y.risk_count > 0) - (x.risk_count > 0) || y.severity_hint - x.severity_hint);

  const compactAnchors = selectRankedAnchors(structuralFindings, lineAnchors, activeAxes, coverage, realCoverage, gitChurn);
  const compoundPairs = synthesizeCompoundPairs(anchorsByAxis, graph.enabled ? graph.findCallEdge : null);
  const baseKeywords = targetFiles.map((f) => path.basename(f).replace(/\.[a-z0-9]+$/i, ''));
  const patternKeywords = [...new Set(structuralFindings.map((s) => s.pattern_id.toLowerCase()))];
  const queryText = [prompt, ...baseKeywords, ...patternKeywords].filter(Boolean).join(' ').slice(0, 180);
  const relatedGotchas = await fetchOptionalBrainGotchas(cwd, queryText);

  const hotspots = Object.entries(gitChurn)
    .filter(([, ch]) => ch.bugfix_commits >= 2)
    .map(([file, ch]) => ({ file, ...ch }))
    .slice(0, 5);

  const result = {
    target_files: targetFiles,
    framework: detected.framework,
    secondary_frameworks: detected.secondary_frameworks,
    structural_findings: structuralFindings.slice(0, 10),
    active_axes: activeAxes,
    anchors: compactAnchors,
    compound_pairs: compoundPairs,
    coverage,
    coverage_gaps: coverageGaps,
    related_gotchas: relatedGotchas
  };

  if (graph.graphContext.length > 0) {
    result.graph_context = graph.graphContext;
  }
  if (suppressedByCallerGuard > 0) {
    result.suppressed_by_caller_guard = suppressedByCallerGuard;
  }
  if (hotspots.length > 0) {
    result.hotspots = hotspots;
  }
  if (deepInfo) {
    result.deep_analysis = deepInfo;
  }
  if (truncatedFiles.length > 0) {
    result.truncated_files = truncatedFiles;
  }

  return result;
}
