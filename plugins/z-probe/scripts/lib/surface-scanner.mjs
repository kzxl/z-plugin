/**
 * Z-Probe Static Surface Scanner (v0.2)
 * Extracts line-anchored FACT failure surfaces across 7 Zwicky risk axes,
 * runs structural TOCTOU & missing-finally detectors, performs behavioral
 * test-coverage & dead-mock analysis, synthesizes compound failure pairs,
 * and optionally pulls historical gotchas from z-brain (read-only).
 */

import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAX_LINES_PER_FILE = 500;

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
 * Strips inline comments and string/regex literals before arithmetic division checks.
 * @param {string} line
 * @returns {string}
 */
export function stripStringsAndComments(line) {
  return String(line || '')
    .replace(/`[^`]*`|'[^'\\]*(?:\\.[^'\\]*)*'|"[^"\\]*(?:\\.[^"\\]*)*"/g, '""')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/, '')
    .replace(/\/(?![/*])(?:\\.|[^/\\\r\n])+\/[gimsuy]*/g, ' ');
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
    checkLine(line) {
      if (this.patterns.some((re) => re.test(line))) return true;
      const cleaned = stripStringsAndComments(line);
      return /[a-zA-Z0-9_)\]]\s*\/\s*[a-zA-Z_][a-zA-Z0-9_.]*/.test(cleaned);
    },
    prompt: 'Zero/empty/division-by-zero boundary, floating-point drift, timezone, or truncation edge'
  },
  {
    id: 'DB_TRANSACTION_CONSISTENCY',
    label: 'Database Transactions & Cross-Table Invariants',
    defaultSeverity: 0.88,
    patterns: [
      /\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|MERGE\s+INTO)\b/i,
      /\b(SaveChanges|SaveChangesAsync|ExecuteNonQuery|ExecuteNonQueryAsync|SqlCommand|BeginTransaction|COMMIT|ROLLBACK)\b/i,
      /\b(idKho|LocationCode|Stock|Balance)\b/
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
    prompt: 'Non-idempotent retry creating duplicate side effects or uncancelled timeout hang'
  },
  {
    id: 'AUTH_SECURITY_INJECTION',
    label: 'Security, AuthZ & Untrusted Input Sinks',
    defaultSeverity: 0.92,
    patterns: [
      /`[^`]*\b(SELECT|INSERT|UPDATE|DELETE|WHERE|FROM|EXEC|DROP)\b[^`]*\$\{[^}]+\}[^`]*`/i,
      /(\$"|["'])\s*(SELECT|INSERT|UPDATE|DELETE|WHERE)\b.*(\{|\+\s*[a-zA-Z_])/i,
      /\b(eval|new Function|innerHTML|dangerouslySetInnerHTML|SqlRaw|FromSqlRaw|execSync)\b/,
      /\b(Authorize|CheckPermission|HasRole|IsAdmin|VerifyToken)\b/i
    ],
    prompt: 'Unsanitized input reaching SQL/shell/HTML sinks or missing authorization guard'
  },
  {
    id: 'STATE_LIFECYCLE_RESOURCE',
    label: 'State Transitions, Error Swallowing & Resource Leaks',
    defaultSeverity: 0.74,
    patterns: [
      /\b(IDisposable|Dispose|using\s*\(|BeginUpdate|EndUpdate)\b/,
      /catch\s*(\([^)]*\))?\s*\{\s*\}/
    ],
    prompt: 'Silent exception swallowing or leaked busy/lock/UI update guard without finally cleanup'
  },
  {
    id: 'UI_INTERACTION_EDGE',
    label: 'UI Async Dispatch, 4-State Matrix & Double Submit',
    defaultSeverity: 0.65,
    patterns: [
      /\b(useEffect|useState|Dispatcher|InvokeAsync|BeginInvoke|onClick|onSubmit)\b/
    ],
    prompt: 'Rapid double-submit, stale async response overwrite, or missing Loading/Empty/Error state'
  }
];

const TEST_FILE_RE = new RegExp(
  '(^|[\\\\/])(__tests__|tests?|specs?|bench)([\\\\/]|$)' +
  '|[._-](test|spec)\\.[a-z0-9]+$' +
  '|(Test|Tests|Spec)\\.(cs|java|kt|fs)$' +
  '|(^|[\\\\/])test_[^\\\\/]+\\.py$',
  'i'
);

const IGNORE_DIRS = new Set(['node_modules', '.git', 'bin', 'obj', 'dist', 'build', '.z-probe', '.vs']);

function walkFiles(dir, maxFiles = 600, out = []) {
  if (!fs.existsSync(dir) || out.length >= maxFiles) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    if (out.length >= maxFiles) break;
    if (ent.isDirectory()) {
      if (!IGNORE_DIRS.has(ent.name)) {
        walkFiles(path.join(dir, ent.name), maxFiles, out);
      }
    } else if (ent.isFile()) {
      out.push(path.join(dir, ent.name));
    }
  }
  return out;
}

/**
 * Structural Detector 1: Finds busy/processing/BeginUpdate guards set without an enclosing finally cleanup.
 * @param {string} filePath
 * @param {Array<{ line: number, text: string }>} lines
 */
export function detectMissingFinallyGuard(filePath, lines) {
  const findings = [];
  const guardRe = /(this\.\w*(processing|busy|running|locked|inFlight|updating)\w*\s*=\s*true|\bBeginUpdate\s*\()/i;

  for (let i = 0; i < lines.length; i += 1) {
    const entry = lines[i];
    const codeOnly = stripStringsAndComments(entry.text);
    if (isNoiseLine(entry.text) || !guardRe.test(codeOnly)) continue;

    const windowEnd = Math.min(lines.length, i + 120);
    let hasFinally = false;
    let braceDepth = 0;
    for (let j = i; j < windowEnd; j += 1) {
      const txt = stripStringsAndComments(lines[j].text);
      if (/\bfinally\b/.test(txt) || /\busing\s*\(/.test(txt)) {
        hasFinally = true;
        break;
      }
      for (const ch of txt) {
        if (ch === '{') braceDepth += 1;
        else if (ch === '}') braceDepth -= 1;
      }
      if (j > i && braceDepth < 0) break;
    }

    if (!hasFinally) {
      findings.push({
        epistemic_class: 'FACT',
        axis_category: 'STATE_LIFECYCLE_RESOURCE',
        pattern_id: 'MISSING_FINALLY_GUARD',
        severity_hint: 0.88,
        source_ref: `${filePath}:${entry.line}`,
        detail: 'Guard set without try/finally cleanup; exception/throwing callback can wedge state.'
      });
    }
  }
  return findings;
}

const FN_START_RE = /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\s+\w+\s*\(|(?:public|private|protected|internal)\s+(?:async\s+)?[\w<>?[\]]+\s+\w+\s*\(|(?!(?:if|for|while|switch|catch|with)\b)[a-zA-Z_]\w*\s*\([^;{]*\)\s*\{)/;
const READ_CALL_RE = /\b(getMeta|leaseStatus|get[A-Z]\w*|read[A-Z]\w*|find[A-Z]\w*|exists\w*|Select\w*|FirstOrDefault)\s*\(/;
const WRITE_CALL_RE = /\b(setMeta|set[A-Z]\w*|writeFile\w*|appendFile\w*|save[A-Z]\w*|SaveChanges\w*|ExecuteNonQuery\w*|update[A-Z]\w*|insert[A-Z]\w*|delete[A-Z]\w*)\s*\(/;
const ATOMIC_GUARD_RE = /\b(BEGIN\s+IMMEDIATE|BEGIN\s+TRAN|BeginTransaction|TransactionScope|with\w*Transaction|transact\s*\(|UPDLOCK|HOLDLOCK|lock\s*\(|SemaphoreSlim|Mutex|Atomics\.)\b/i;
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
    const endIdx = Math.min(nextStart, startIdx + 60);

    let readLine = null;
    let ifLine = null;
    let writeLine = null;
    let writeSnippet = '';
    let hasAtomicGuard = false;

    for (let i = startIdx; i < endIdx; i += 1) {
      const text = lines[i].text;
      if (isNoiseLine(text)) continue;
      if (readLine === null && ATOMIC_GUARD_RE.test(text)) {
        hasAtomicGuard = true;
        break;
      }
      if (readLine === null && READ_CALL_RE.test(text)) {
        readLine = lines[i].line;
      } else if (readLine !== null && ifLine === null && /\bif\s*\(/.test(text) && !BENIGN_IF_RE.test(text)) {
        ifLine = lines[i].line;
      } else if (ifLine !== null && writeLine === null && WRITE_CALL_RE.test(text)) {
        writeLine = lines[i].line;
        writeSnippet = text.trim().slice(0, 140);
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
    /^\s*(?:async\s+)?([a-zA-Z][a-zA-Z0-9_]*)\s*\([^)]*\)\s*\{/gm,
    /\bpublic\s+(?:async\s+)?[\w<>?[\]]+\s+([A-Z]\w*)\s*\(/g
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
 * Detects the repository's primary test framework and optional secondary UI verification tools.
 * @param {string} cwd
 * @param {string[]} targetFiles
 */
export function detectTestFramework(cwd, targetFiles = []) {
  const allFiles = walkFiles(cwd, 400);
  const relNames = allFiles.map((f) => path.relative(cwd, f).replace(/\\/g, '/'));

  let framework = 'node-assert';
  const secondary = [];

  const csprojFiles = allFiles.filter((f) => f.endsWith('.csproj'));
  for (const proj of csprojFiles) {
    try {
      const txt = fs.readFileSync(proj, 'utf8');
      if (/xunit/i.test(txt)) { framework = 'xunit'; break; }
      if (/nunit/i.test(txt)) { framework = 'nunit'; break; }
      if (/MSTest/i.test(txt)) { framework = 'xunit'; break; }
    } catch {}
  }

  if (framework === 'node-assert') {
    if (relNames.some((n) => /^vitest\.config\./i.test(path.basename(n)))) {
      framework = 'vitest';
    } else if (relNames.some((n) => /^jest\.config\./i.test(path.basename(n)))) {
      framework = 'jest';
    } else if (relNames.some((n) => /^(pytest\.ini|pyproject\.toml|conftest\.py)$/i.test(path.basename(n)))) {
      framework = 'pytest';
    } else {
      const pkgPath = path.join(cwd, 'package.json');
      if (fs.existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
          const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
          if (deps.vitest) framework = 'vitest';
          else if (deps.jest) framework = 'jest';
        } catch {}
      }
    }
  }

  const hasDesktopUi = targetFiles.some((f) => /\.(xaml|Designer\.cs)$/i.test(f));
  if (hasDesktopUi) secondary.push('z-vision');

  return { framework, secondary_frameworks: secondary };
}

/**
 * Finds related test files and evaluates behavioral coverage (fault paths, concurrency, dead mocks, untested methods).
 * @param {string} cwd
 * @param {string[]} targetFiles
 * @param {Map<string, Array<{ line: number, text: string }>>|null} fileLineMap
 */
export function findRelatedTestFiles(cwd, targetFiles, fileLineMap = null) {
  const allFiles = walkFiles(cwd, 600);
  const testFiles = allFiles.filter((f) => TEST_FILE_RE.test(f));
  const coverage = {};

  for (const tf of targetFiles) {
    const cleanRel = tf.replace(/\\/g, '/');
    const base = path.basename(cleanRel).replace(/\.[a-z0-9]+$/i, '').toLowerCase();
    const matched = [];
    const matchedContents = [];

    for (const candidate of testFiles) {
      const cRel = path.relative(cwd, candidate).replace(/\\/g, '/');
      if (cRel === 'bench/probe-test.mjs' && !cleanRel.startsWith('plugins/z-probe/')) {
        continue;
      }
      let rawText = '';
      try {
        rawText = fs.readFileSync(candidate, 'utf8').slice(0, 32768);
      } catch {
        continue;
      }
      if (cRel.toLowerCase().includes(base) || (base.length >= 4 && rawText.toLowerCase().includes(base))) {
        matched.push({ rel: cRel, text: rawText });
      }
    }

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
    const combinedStripped = stripBlockAndLineComments(combinedRaw);
    const faultTestRe = /\b(assert\.(rejects|throws)|expect\([^)]+\)\.(rejects|toThrow)|ThrowsAsync|Assert\.Throws|new\s+Error\s*\(|catch\s*\(|false_positive)\b/i;
    const testsFaultPaths = faultTestRe.test(combinedStripped);
    const testsConcurrency = /\b(Promise\.all|Task\.WhenAll|Parallel\.For|SemaphoreSlim|concurrent)\b/i.test(combinedStripped);

    const absTarget = path.isAbsolute(cleanRel) ? cleanRel : path.resolve(cwd, cleanRel);
    const publicMethods = extractPublicMethods(absTarget, fileLineMap?.get(cleanRel) || null);
    const untestedMethods = publicMethods.filter((name) => !new RegExp(`\\b${name}\\s*\\(`).test(combinedStripped));

    const deadMocks = [];
    for (const m of matched) {
      const stripped = stripBlockAndLineComments(m.text);
      const mockClassRe = /\bclass\s+((?:Mock|Fake|Stub)[A-Za-z0-9_]*)\b/g;
      let cm;
      while ((cm = mockClassRe.exec(stripped)) !== null) {
        const cls = cm[1];
        if (!new RegExp(`\\bnew\\s+${cls}\\b`).test(stripped)) {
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
 * Parses unified diff text into per-file added/context lines with target line numbers.
 * @param {string} diffText
 */
export function parseUnifiedDiffLines(diffText) {
  const files = new Map();
  let currentFile = null;
  let newLineNo = 0;

  for (const rawLine of String(diffText || '').split(/\r?\n/)) {
    if (rawLine.startsWith('+++ b/')) {
      currentFile = rawLine.slice(6).trim();
      if (!files.has(currentFile)) files.set(currentFile, []);
      continue;
    }
    if (rawLine.startsWith('@@')) {
      const m = rawLine.match(/\+(\d+)/);
      newLineNo = m ? Number(m[1]) : 1;
      continue;
    }
    if (!currentFile) continue;
    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      files.get(currentFile).push({ line: newLineNo, text: rawLine.slice(1) });
      newLineNo += 1;
    } else if (!rawLine.startsWith('-')) {
      newLineNo += 1;
    }
  }
  return files;
}

/**
 * Synthesizes 2-factor compound failure pair prompts, prioritizing structural findings.
 * @param {Record<string, Array<object>>} anchorsByAxis
 */
export function synthesizeCompoundPairs(anchorsByAxis) {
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
      const a1 = list1.find((x) => x.pattern_id) || list1[0];
      const a2 = list2.find((x) => x.pattern_id) || list2[0];
      const priority = (a1.pattern_id || a2.pattern_id ? 2 : 0) + (HIGH_VALUE_PAIRS.has(key) ? 1 : 0);
      pairs.push({
        priority,
        axes: pairSorted,
        relation: 'CONJUNCTION_OF',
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
    const searchUrl = pathToFileURL(path.resolve(__dirname, '..', '..', '..', 'z-brain', 'scripts', 'lib', 'search.mjs')).href;
    const mod = await import(searchUrl);
    if (typeof mod.searchKnowledge === 'function') {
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

/**
 * Scans files or git diff across 7 Zwicky axes + structural detectors, returning compact FACT anchors and behavioral coverage gaps.
 */
export async function scanSurface({ cwd = process.cwd(), files = [], diff = '', use_git_diff = false, prompt = '' }) {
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
  if (effectiveDiff && effectiveDiff.trim()) {
    for (const [f, lines] of parseUnifiedDiffLines(effectiveDiff).entries()) {
      fileLineMap.set(f, lines);
    }
  }

  for (const relOrAbs of files || []) {
    const absPath = path.isAbsolute(relOrAbs) ? relOrAbs : path.resolve(cwd, relOrAbs);
    const relPath = path.relative(cwd, absPath).replace(/\\/g, '/');
    if (fileLineMap.has(relPath) || !fs.existsSync(absPath)) continue;
    try {
      const content = fs.readFileSync(absPath, 'utf8');
      const lines = content.split(/\r?\n/).slice(0, MAX_LINES_PER_FILE).map((text, idx) => ({
        line: idx + 1,
        text
      }));
      fileLineMap.set(relPath, lines);
    } catch {}
  }

  const targetFiles = Array.from(fileLineMap.keys());
  const lineAnchors = [];
  const structuralFindings = [];
  const anchorsByAxis = {};

  for (const axis of RISK_AXES) {
    anchorsByAxis[axis.id] = [];
  }

  for (const [filePath, lines] of fileLineMap.entries()) {
    const missingFinally = detectMissingFinallyGuard(filePath, lines);
    const toctou = detectCheckThenActToctou(filePath, lines);
    for (const sf of [...missingFinally, ...toctou]) {
      structuralFindings.push(sf);
      if (anchorsByAxis[sf.axis_category]) {
        anchorsByAxis[sf.axis_category].unshift(sf);
      }
    }

    for (const entry of lines) {
      if (isNoiseLine(entry.text)) continue;
      for (const axis of RISK_AXES) {
        const matched = typeof axis.checkLine === 'function'
          ? axis.checkLine(entry.text)
          : axis.patterns.some((re) => re.test(entry.text));
        if (matched) {
          const anchor = {
            epistemic_class: 'FACT',
            axis_category: axis.id,
            source_ref: `${filePath}:${entry.line}`,
            snippet: entry.text.trim().slice(0, 72)
          };
          lineAnchors.push(anchor);
          anchorsByAxis[axis.id].push(anchor);
          break;
        }
      }
    }
  }

  const detected = detectTestFramework(cwd, targetFiles);
  const coverage = findRelatedTestFiles(cwd, targetFiles, fileLineMap);
  const coverageGaps = Object.entries(coverage)
    .filter(([, info]) => info.status === 'UNCOVERED' || info.status === 'HAPPY_PATH_ONLY')
    .map(([file]) => file);

  const activeAxes = RISK_AXES
    .filter((a) => anchorsByAxis[a.id].length > 0)
    .map((a) => ({
      axis: a.id,
      anchor_count: anchorsByAxis[a.id].length,
      severity_hint: a.defaultSeverity,
      sample_refs: anchorsByAxis[a.id].slice(0, 2).map((x) => x.source_ref),
      exploration_prompt: a.prompt
    }));

  const seenRefs = new Set();
  const compactAnchors = [];
  const anchorPool = lineAnchors.length >= 4 ? lineAnchors : [...structuralFindings, ...lineAnchors];
  for (const item of anchorPool) {
    const key = `${item.axis_category}:${item.source_ref}`;
    if (seenRefs.has(key)) continue;
    seenRefs.add(key);
    compactAnchors.push(item);
    if (compactAnchors.length >= 5) break;
  }

  const compoundPairs = synthesizeCompoundPairs(anchorsByAxis);
  const baseKeywords = targetFiles.map((f) => path.basename(f).replace(/\.[a-z0-9]+$/i, ''));
  const patternKeywords = [...new Set(structuralFindings.map((s) => s.pattern_id.toLowerCase()))];
  const queryText = [prompt, ...baseKeywords, ...patternKeywords].filter(Boolean).join(' ').slice(0, 180);
  const relatedGotchas = await fetchOptionalBrainGotchas(cwd, queryText);

  return {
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
}
