/**
 * Z-Probe Static Surface Scanner
 * Extracts line-anchored FACT failure surfaces across 7 Zwicky risk axes,
 * detects test frameworks & coverage gaps, synthesizes compound failure pairs,
 * and optionally pulls historical gotchas from z-brain (read-only).
 */

import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAX_LINES_PER_FILE = 500;

export const RISK_AXES = [
  {
    id: 'CONCURRENCY_LOCK',
    label: 'Concurrency, Locks & Async Coordination',
    defaultSeverity: 0.85,
    patterns: [
      /\b(async|await|Task\.Run|SemaphoreSlim|Mutex|Monitor\.Enter|lock\s*\()\b/,
      /\.(Result|Wait)\s*(\(\))?\b/,
      /\b(Promise\.all|Promise\.race|Worker|SharedArrayBuffer)\b/,
      /\b(UPDLOCK|HOLDLOCK|ROWLOCK|SERIALIZABLE|BEGIN\s+TRAN)\b/i
    ],
    prompts: [
      'Concurrent execution interleaving, lock contention, or deadlock under overlapping requests',
      'Sync-over-async blocking or shared mutable state corruption without atomic guards'
    ]
  },
  {
    id: 'DATA_BOUNDARY_PRECISION',
    label: 'Data Boundaries, Precision & Encoding',
    defaultSeverity: 0.72,
    patterns: [
      /\b(decimal|double|float|parseFloat|toFixed|Math\.round|Convert\.ToDecimal)\b/i,
      /\[\s*0\s*\]|\.(First|Single|Last)\s*\(/,
      /\b(DateTime\.Now|DateTime\.UtcNow|Date\.now|new Date|TimeZone|windows-1258|utf8|Encoding\.)\b/i,
      /\.(Split|Substring|slice|splice)\s*\(/,
      /\/(?![/*])\s*[a-zA-Z_][a-zA-Z0-9_.]*/
    ],
    prompts: [
      'Zero, negative, empty-collection, division-by-zero, or floating-point rounding drift',
      'Timezone boundary, legacy encoding truncation, or off-by-one pagination slice'
    ]
  },
  {
    id: 'DB_TRANSACTION_CONSISTENCY',
    label: 'Database Transactions & Cross-Table Invariants',
    defaultSeverity: 0.88,
    patterns: [
      /\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|MERGE\s+INTO)\b/i,
      /\b(SaveChanges|SaveChangesAsync|ExecuteNonQuery|SqlCommand|BeginTransaction|COMMIT|ROLLBACK)\b/i,
      /\b(idKho|LocationCode|Stock|Balance|Amount|Quantity|Transaction)\b/
    ],
    prompts: [
      'Partial commit / missing rollback leaving parent-child or inventory balances inconsistent',
      'Shared table key collision or stale read before write across sibling workflows'
    ]
  },
  {
    id: 'EXTERNAL_IO_RETRY',
    label: 'External I/O, Timeouts & Retry Storms',
    defaultSeverity: 0.76,
    patterns: [
      /\b(fetch|axios|HttpClient|WebRequest|fs\.writeFile|writeFileSync|spawn|execSync|execFile)\b/,
      /\b(retry|backoff|timeout|CancellationToken|AbortController|Socket)\b/i
    ],
    prompts: [
      'Non-idempotent retry creating duplicate side effects or cascading timeout amplification',
      'Partial I/O failure or unpropagated cancellation leaving orphaned locks/files'
    ]
  },
  {
    id: 'AUTH_SECURITY_INJECTION',
    label: 'Security, AuthZ & Untrusted Input Sinks',
    defaultSeverity: 0.92,
    patterns: [
      /(`[^`]*\$\{[^}]+\}[^`]*`|\+\s*["']\s*(WHERE|AND|SELECT|INSERT|UPDATE|DELETE)\b)/i,
      /\b(eval|new Function|innerHTML|dangerouslySetInnerHTML|SqlRaw|FromSqlRaw)\b/,
      /\b(Authorize|Role|Permission|Admin|Password|Token|Secret|Delete|Transfer|Pay)\b/i
    ],
    prompts: [
      'Unsanitized input reaching SQL, shell, path, or HTML sinks across caller boundaries',
      'Missing authorization/ownership check or bypass on destructive state transitions'
    ]
  },
  {
    id: 'STATE_LIFECYCLE_RESOURCE',
    label: 'State Transitions, Error Swallowing & Resource Leaks',
    defaultSeverity: 0.74,
    patterns: [
      /\b(IDisposable|Dispose|using\s*\(|BeginUpdate|EndUpdate|finally)\b/,
      /catch\s*(\([^)]*\))?\s*\{\s*\}/,
      /\b(switch\s*\(|status|state|lifecycle)\b/i
    ],
    prompts: [
      'Silent exception swallowing masking corrupt intermediate state',
      'Illegal state transition or leaked lock/handle/BeginUpdate on early exception path'
    ]
  },
  {
    id: 'UI_INTERACTION_EDGE',
    label: 'UI Async Dispatch, 4-State Matrix & Double Submit',
    defaultSeverity: 0.65,
    patterns: [
      /\b(useEffect|useState|Dispatcher|InvokeAsync|BeginInvoke|onClick|onSubmit|Loading|Empty)\b/
    ],
    prompts: [
      'Rapid double-submit or stale async response overwriting newer UI state',
      'Missing Loading/Empty/Error state handling or cross-thread UI update fault'
    ]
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
 * Finds related test files for each target source file and classifies coverage status.
 * @param {string} cwd
 * @param {string[]} targetFiles
 */
export function findRelatedTestFiles(cwd, targetFiles) {
  const allFiles = walkFiles(cwd, 600);
  const testFiles = allFiles.filter((f) => TEST_FILE_RE.test(f));
  const coverage = {};

  for (const tf of targetFiles) {
    const cleanRel = tf.replace(/\\/g, '/');
    const base = path.basename(cleanRel).replace(/\.[a-z0-9]+$/i, '').toLowerCase();
    const matched = [];
    for (const candidate of testFiles) {
      const cRel = path.relative(cwd, candidate).replace(/\\/g, '/');
      if (cRel.toLowerCase().includes(base)) {
        matched.push(cRel);
        continue;
      }
      try {
        const snippet = fs.readFileSync(candidate, 'utf8').slice(0, 8192).toLowerCase();
        if (base.length >= 4 && snippet.includes(base)) {
          matched.push(cRel);
        }
      } catch {}
    }
    coverage[cleanRel] = {
      status: matched.length === 0 ? 'UNCOVERED' : 'PARTIALLY_COVERED',
      related_test_files: matched.slice(0, 5)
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
 * Synthesizes 2-factor compound failure pair prompts when multiple axes coexist.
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
      if (HIGH_VALUE_PAIRS.has(key) || pairs.length < 3) {
        const a1 = anchorsByAxis[pairSorted[0]][0];
        const a2 = anchorsByAxis[pairSorted[1]][0];
        pairs.push({
          axes: pairSorted,
          relation: 'CONJUNCTION_OF',
          anchor_refs: [a1.source_ref, a2.source_ref],
          suggested_question: `What compound failure emerges if ${pairSorted[0]} (${a1.source_ref}) triggers simultaneously with ${pairSorted[1]} (${a2.source_ref})?`
        });
      }
    }
  }
  return pairs.slice(0, 6);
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
      const atoms = mod.searchKnowledge({ query, limit: 3, workspace: cwd }) || [];
      return atoms.map((a) => ({
        id: a.id,
        question: a.question,
        fix: a.gotcha_fix || a.answer,
        trust_level: a.trust_level
      }));
    }
  } catch {}
  return [];
}

/**
 * Scans files or git diff across 7 Zwicky axes, returning grounded FACT anchors and coverage gaps.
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
  const anchors = [];
  const anchorsByAxis = {};

  for (const axis of RISK_AXES) {
    anchorsByAxis[axis.id] = [];
  }

  for (const [filePath, lines] of fileLineMap.entries()) {
    for (const entry of lines) {
      for (const axis of RISK_AXES) {
        if (axis.patterns.some((re) => re.test(entry.text))) {
          const anchor = {
            epistemic_class: 'FACT',
            producer_type: 'STATIC_SCANNER',
            axis_category: axis.id,
            severity_hint: axis.defaultSeverity,
            source_ref: `${filePath}:${entry.line}`,
            snippet: entry.text.trim().slice(0, 140)
          };
          anchors.push(anchor);
          anchorsByAxis[axis.id].push(anchor);
          break; // one primary axis per line to keep anchors compact
        }
      }
    }
  }

  const detected = detectTestFramework(cwd, targetFiles);
  const coverage = findRelatedTestFiles(cwd, targetFiles);
  const coverageGaps = Object.entries(coverage)
    .filter(([, info]) => info.status === 'UNCOVERED')
    .map(([file]) => file);

  const activeAxes = RISK_AXES
    .filter((a) => anchorsByAxis[a.id].length > 0)
    .map((a) => ({
      axis: a.id,
      label: a.label,
      anchor_count: anchorsByAxis[a.id].length,
      severity_hint: a.defaultSeverity,
      sample_anchors: anchorsByAxis[a.id].slice(0, 4),
      exploration_prompts: a.prompts
    }));

  const compoundPairs = synthesizeCompoundPairs(anchorsByAxis);
  const queryText = [prompt, ...targetFiles].filter(Boolean).join(' ').slice(0, 240);
  const relatedGotchas = await fetchOptionalBrainGotchas(cwd, queryText);

  return {
    target_files: targetFiles,
    framework: detected.framework,
    secondary_frameworks: detected.secondary_frameworks,
    active_axes: activeAxes,
    anchors: anchors.slice(0, 40),
    compound_pairs: compoundPairs,
    coverage,
    coverage_gaps: coverageGaps,
    related_gotchas: relatedGotchas
  };
}
