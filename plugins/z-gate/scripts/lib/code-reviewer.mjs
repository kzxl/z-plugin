/**
 * Z-Gate Unified Code Review Engine
 * Deep multi-dimensional differential reviewer combining:
 *  - P0: Critical Security & Invariants (SQLi, Secrets, Cmd Injection, BindingSource)
 *  - P1: Concurrency & Async Deadlock Defense (.Result, async void, Thread.Sleep, N+1 queries)
 *  - P2: Net Engineering Value & Architecture (Single-impl interfaces, LOC inflation, deep nesting)
 *  - P3: Cross-Plugin Historical Regression (Queries z-brain for touched file gotchas)
 *  - P4: Software Craftsmanship & Asset Reuse (UI Anti-Slop, Helper Discovery)
 */

import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadCapability, loadRuntimeModule } from './capability-loader.mjs';
import { parseDiff } from './diff-parser.mjs';
import { findHelpers } from './helper-discovery.mjs';

const CONVENTIONAL_COMMIT_REGEX = /^(feat|fix|refactor|test|docs|chore|perf|ci|style)(\([a-zA-Z0-9_\-\.\/]+\))?:\s.+/;

export const customLineReviewers = [];

/**
 * Register custom line reviewers contributed by extension DLCs (e.g. dlc-erp)
 */
export function registerLineReviewer(reviewerFn) {
  if (typeof reviewerFn === 'function' && !customLineReviewers.includes(reviewerFn)) {
    customLineReviewers.push(reviewerFn);
  }
}

/**
 * Clear all registered custom line reviewers (used by hot-reload to prevent duplicates)
 */
export function clearCustomLineReviewers() {
  customLineReviewers.length = 0;
}

/**
 * Safely lookup past gotchas for modified files from z-brain via Service Registry / Mesh
 */
async function lookupBrainGotchas(files) {
  const gotchas = [];
  try {
    let brainModule = null;

    // 1. Check Service Registry if active
    try {
      const { defaultServiceRegistry, autoBootstrapCoreServices } = await loadRuntimeModule('service-registry.mjs', { from: import.meta.url });
      if (typeof autoBootstrapCoreServices === 'function') {
        await autoBootstrapCoreServices(defaultServiceRegistry);
      }
      const knowledgeEngine = defaultServiceRegistry.get('IKnowledgeEngine') || defaultServiceRegistry.get('z-brain');
      if (knowledgeEngine && typeof knowledgeEngine.getKnowledgeByFile === 'function') {
        for (const file of files) {
          const basename = path.basename(file);
          if (basename.length > 3) {
            const res = await knowledgeEngine.getKnowledgeByFile(basename, { limit: 2 });
            if (res && res.atoms && res.atoms.length > 0) {
              for (const atom of res.atoms) {
                gotchas.push({
                  file,
                  atomId: atom.id,
                  gotcha: atom.gotcha_fix || atom.question,
                  trustLevel: atom.trust_level
                });
              }
            }
          }
        }
        return gotchas;
      }
    } catch {}

    // 2. Discover via environment override or the knowledge-engine capability provider
    const overridePath = process.env.ZBRAIN_MODULE_PATH;
    if (overridePath && fs.existsSync(overridePath)) {
      brainModule = await import(pathToFileURL(overridePath).href);
    } else {
      brainModule = await loadCapability('capability:knowledge-engine', { from: import.meta.url, module: 'scripts/lib/db.mjs' });
    }

    if (brainModule && typeof brainModule.getDb === 'function') {
      const db = brainModule.getDb();
      for (const file of files) {
        const basename = path.basename(file);
        if (basename.length > 3) {
          const res = brainModule.getKnowledgeByFile(db, basename, { limit: 2 });
          if (res && res.atoms && res.atoms.length > 0) {
            for (const atom of res.atoms) {
              gotchas.push({
                file,
                atomId: atom.id,
                gotcha: atom.gotcha_fix || atom.question,
                trustLevel: atom.trust_level
              });
            }
          }
        }
      }
    }
  } catch {}
  return gotchas;
}

const COMPOSITION_ROOT_RE = /(?:Program|Startup|Registrar|Bootstrapper|ServiceCollectionExtensions?|ServiceExtensions?|Module|Router|ContainerConfig|Registry)\.(?:cs|ts|js|jsx|tsx)$/i;
const COMPOSITION_DIR_RE = /(?:^|\/|\\)(?:Composition|Bootstrap|Registrations?|DI|Setup)(?:$|\/|\\)/i;
const TEST_FILE_RE = /(?:test|spec)s?[\/\._-]|(?:tests?|specs?)\.(?:cs|ts|js|jsx|tsx|py)$|Tests\.cs$/i;
const NON_PROD_BLAST_RE = /(?:^|\/)(?:bench|tests?|__tests__|specs?|fixtures?)\//i;

function normRelPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function isNonProdBlastPath(filePath) {
  const norm = normRelPath(filePath);
  return !norm || NON_PROD_BLAST_RE.test(norm) || TEST_FILE_RE.test(norm);
}

function matchesModifiedFile(definingFile, candidateFiles) {
  const defNorm = normRelPath(definingFile).toLowerCase();
  if (!defNorm) return false;
  for (const cand of candidateFiles) {
    const cNorm = normRelPath(cand).toLowerCase();
    if (!cNorm) continue;
    if (defNorm === cNorm || defNorm.endsWith('/' + cNorm) || cNorm.endsWith('/' + defNorm)) {
      return true;
    }
  }
  return false;
}

/**
 * Safely analyze Blast Radius & God Node sensitivity via z-token call graph
 */
async function analyzeBlastRadius(files, addedLines, cwd) {
  const blastFindings = [];
  try {
    let getBlastRadiusFn = null;
    let traceDataFlowFn = null;
    try {
      const tokenMod = await loadCapability('capability:code-outline', { from: import.meta.url });
      getBlastRadiusFn = tokenMod?.getBlastRadius;
      traceDataFlowFn = tokenMod?.traceDataFlow;
    } catch {}

    if (typeof getBlastRadiusFn !== 'function') return blastFindings;

    const targetSymbols = new Set();
    const symbolFiles = new Map();
    const addTargetSymbol = (sym, file) => {
      if (!sym) return;
      targetSymbols.add(sym);
      if (!symbolFiles.has(sym)) symbolFiles.set(sym, new Set());
      if (file) symbolFiles.get(sym).add(normRelPath(file));
    };

    for (const l of addedLines) {
      if (isNonProdBlastPath(l.file)) continue;
      const code = l.code;
      const methodMatch = code.match(/(?:public|private|protected|internal|static|async|virtual|override)\s+(?:[\w<>[\],.?*&]+\s+)+([A-Za-z_$][\w$]*)\s*\(/);
      if (methodMatch) addTargetSymbol(methodMatch[1], l.file);
      const fnMatch = code.match(/\b(?:function|def|defp|defn|func|fn)\s+([A-Za-z_$][\w$]*)/);
      if (fnMatch) addTargetSymbol(fnMatch[1], l.file);
      const clsMatch = code.match(/\b(?:class|interface|record)\s+([A-Za-z_$][\w$]*)/);
      if (clsMatch) addTargetSymbol(clsMatch[1], l.file);
    }

    const prodModifiedFiles = (files || []).map(normRelPath).filter(f => !isNonProdBlastPath(f));
    const analyzed = new Set();
    for (const sym of targetSymbols) {
      if (analyzed.has(sym.toLowerCase())) continue;
      analyzed.add(sym.toLowerCase());

      const res = getBlastRadiusFn(cwd, sym);
      if (res && !res.error) {
        const definingFiles = (res.definingFiles || []).map(normRelPath);
        const touchedForSym = symbolFiles.get(sym);
        const scopedFiles = touchedForSym && touchedForSym.size > 0 ? touchedForSym : new Set(prodModifiedFiles);
        const prodDefiningFiles = definingFiles.filter(
          f => !isNonProdBlastPath(f) && matchesModifiedFile(f, scopedFiles)
        );
        if (prodDefiningFiles.length === 0) continue;

        const isCompositionRoot = prodDefiningFiles.some(f => COMPOSITION_ROOT_RE.test(path.basename(f)) || COMPOSITION_DIR_RE.test(f)) ||
          prodModifiedFiles.some(f => COMPOSITION_ROOT_RE.test(path.basename(f)) || COMPOSITION_DIR_RE.test(f));

        if (isCompositionRoot) {
          if (res.isGodNode || res.totalDegree >= 8) {
            blastFindings.push({
              severity: 'P2',
              category: 'BLAST_RADIUS',
              file: prodDefiningFiles[0] || 'GRAPH',
              line: 1,
              rule: 'Composition Root Wiring Update (Graphify Blast Radius)',
              message: `Composition Root update: '${sym}' wires ${res.outDegree} dependencies (total degree ${res.totalDegree}, risk score ${res.riskScore ?? 0}/100). Exempt from P0 God Node check.`,
              suggestion: `Verify container lifetime bindings (Transient/Scoped/Singleton) and prevent circular dependency registrations.`
            });
          }
        } else if (res.isGodNode) {
          const score = res.riskScore ?? Math.min(100, Math.round((res.inDegree * 8) + (res.outDegree * 5) + ((res.impactedFiles?.length || 1) * 5)));
          blastFindings.push({
            severity: 'P0',
            category: 'BLAST_RADIUS',
            file: prodDefiningFiles[0] || 'GRAPH',
            line: 1,
            rule: 'God Node Modification Hazard (Graphify Blast Radius)',
            message: `High architectural risk (Score: ${score}/100): '${sym}' is a God Node with total degree ${res.totalDegree} (calls/called by ${res.impactedSymbols?.length || 0} symbols across ${res.impactedFiles?.length || 0} files).`,
            suggestion: `Ensure thorough regression tests covering all ${res.impactedFiles?.length || 0} downstream/upstream files before modifying this central hub.`
          });
        } else if (res.impactedFiles && res.impactedFiles.length >= 4) {
          blastFindings.push({
            severity: 'P1',
            category: 'BLAST_RADIUS',
            file: prodDefiningFiles[0] || 'GRAPH',
            line: 1,
            rule: 'Wide Blast Radius Impact (Graphify Blast Radius)',
            message: `Wide blast radius: Modifying '${sym}' impacts ${res.impactedFiles.length} files (${res.impactedFiles.slice(0, 3).join(', ')}...).`,
            suggestion: `Run integration tests across impacted modules: ${res.impactedFiles.slice(0, 4).join(', ')}.`
          });
        }

        // Inter-procedural Data-Flow Taint Hazard Check
        if (typeof traceDataFlowFn === 'function') {
          const taintRes = traceDataFlowFn(cwd, sym);
          if (taintRes && taintRes.taintedSinksCount > 0) {
            const worstSink = taintRes.sinks.find(s => s.isTainted);
            if (worstSink) {
              blastFindings.push({
                severity: 'P1',
                category: 'SECURITY',
                file: prodDefiningFiles[0] || 'GRAPH',
                line: 1,
                rule: `Taint Sink Hazard (Graphify Data-Flow: ${worstSink.sinkType})`,
                message: `Untrusted data-flow: Symbol '${sym}' reaches sensitive sink '${worstSink.sinkMethod}' (${worstSink.sinkType}) via [${worstSink.path.join(' -> ')}] without detected validation.`,
                suggestion: `Add parameter validation, type parsing, or parameterized query binding along call path to sanitize tainted inputs.`
              });
            }
          }
        }
      }
    }
  } catch {}

  return blastFindings;
}

// -------------------------------------------------------------
// New-Symbol Churn Guard (MSR '26, arXiv:2601.17627): duplicate helpers & orphan new symbols
// -------------------------------------------------------------
const CHURN_ENTRYPOINT_PATH_RE = /(?:^|\/)bin\/|(?:^|\/)cli\.(?:mjs|cjs|js|ts)$/i;
const CHURN_EXCLUDED_NAMES = new Set([
  'main', 'constructor', 'render', 'setup', 'data', 'computed', 'watch', 'dispose', 'configure', 'configureservices',
  'componentdidmount', 'componentdidupdate', 'componentwillunmount', 'shouldcomponentupdate', 'componentdidcatch',
  'getderivedstatefromprops', 'getsnapshotbeforeupdate', 'beforecreate', 'created', 'beforemount', 'mounted',
  'beforeupdate', 'updated', 'beforeunmount', 'unmounted', 'beforedestroy', 'destroyed', 'activated', 'deactivated',
  'onmounted', 'onunmounted', 'onbeforemount', 'onupdated', 'ngoninit', 'ngondestroy', 'ngonchanges', 'ngafterviewinit',
  'oninitialized', 'oninitializedasync', 'onparametersset', 'onparameterssetasync', 'onafterrender', 'onafterrenderasync'
]);
const CHURN_EVENT_HANDLER_RE = /_(?:Click|Load|Loaded|Changed|Checked|Closing|Closed|Shown|KeyDown|KeyUp|Validating|Validated)$/;
const HELPER_NAME_SUFFIX_RE = /(?:helpers?|utils?|utilities|extensions?|common)$/i;
const HELPER_PATH_RE = /(?:^|\/)(?:helpers?|utils?|utilities|extensions?|common|shared)\//i;
const CS_LIKE_FILE_RE = /\.(?:cs|java|kt)$/i;
const CS_MODIFIERS = '(?:public|private|protected|internal|static|async|virtual|override|sealed|abstract|partial|extern|new|unsafe)';
const CS_METHOD_RE = new RegExp(`^\\s*((?:${CS_MODIFIERS}\\s+)+)(?:[\\w<>\\[\\],.?]+\\s+)+([A-Za-z_][\\w]*)\\s*\\(`);
const TS_MEMBER_RE = /^\s*(public|private|protected)\s+(?:static\s+)?(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(/;
const JS_FUNCTION_RE = /^\s*(export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/;
const JS_ARROW_RE = /^\s*(export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/;
const CLASS_RE = /^\s*((?:export\s+(?:default\s+)?)?(?:(?:public|private|protected|internal|static|sealed|abstract|partial)\s+)*)class\s+([A-Za-z_$][\w$]*)/;
const PY_DEF_RE = /^\s*(?:async\s+)?def\s+([A-Za-z_][\w]*)\s*\(/;
const HIDDEN_DIR_RE = /(?:^|\/)\.(?!\.?\/)[^/]+\//;
const SOURCE_FILE_RE = /\.(?:cs|vb|fs|ts|tsx|js|jsx|mjs|cjs|vue|svelte|py|go|rs|java|kt|razor|cshtml|xaml|html)$/i;
const DUPLICATE_SIMILARITY_THRESHOLD = 0.72;
const MAX_ORPHAN_LOOKUPS = 12;

/**
 * Extract a declared function/method/class from one source line.
 * Returns { name, kind: 'function'|'class', exported, isOverride } or null.
 */
function extractDeclaredSymbol(code, file) {
  const f = normRelPath(file);
  let m = code.match(CLASS_RE);
  if (m) {
    const mods = m[1] || '';
    const exported = /\bexport\b|\bpublic\b|\bprotected\b/.test(mods) || (CS_LIKE_FILE_RE.test(f) && !/\b(?:private|internal)\b/.test(mods));
    return { name: m[2], kind: 'class', exported, isOverride: false };
  }
  m = code.match(JS_FUNCTION_RE);
  if (m) return { name: m[2], kind: 'function', exported: Boolean(m[1]), isOverride: false };
  m = code.match(JS_ARROW_RE);
  if (m) return { name: m[2], kind: 'function', exported: Boolean(m[1]), isOverride: false };
  m = code.match(PY_DEF_RE);
  if (m) return { name: m[1], kind: 'function', exported: !m[1].startsWith('_'), isOverride: false };
  m = code.match(TS_MEMBER_RE);
  if (m) {
    // In C#/Java/Kotlin "<access> Name(" without a return type is a constructor -> ignored.
    if (CS_LIKE_FILE_RE.test(f)) return null;
    return { name: m[2], kind: 'function', exported: m[1] === 'public', isOverride: false };
  }
  m = code.match(CS_METHOD_RE);
  if (m) {
    const mods = m[1];
    if (/^(?:return|await|throw|new|else)$/.test(m[2])) return null;
    return {
      name: m[2],
      kind: 'function',
      exported: /\b(?:public|protected)\b/.test(mods),
      isOverride: /\b(?:override|abstract|extern|partial)\b/.test(mods)
    };
  }
  return null;
}

function isChurnExcludedFile(file) {
  const f = normRelPath(file);
  if (!f || !SOURCE_FILE_RE.test(f) || isNonProdBlastPath(f)) return true;
  if (CHURN_ENTRYPOINT_PATH_RE.test(f)) return true;
  return COMPOSITION_ROOT_RE.test(path.basename(f)) || COMPOSITION_DIR_RE.test(f);
}

const OPPOSITE_TOKEN_PAIRS = [
  ['from', 'to'], ['encode', 'decode'], ['encrypt', 'decrypt'], ['escape', 'unescape'],
  ['serialize', 'deserialize'], ['parse', 'format'], ['parse', 'stringify'], ['read', 'write'],
  ['load', 'save'], ['get', 'set'], ['add', 'remove'], ['push', 'pop'], ['open', 'close'],
  ['show', 'hide'], ['enable', 'disable'], ['start', 'stop'], ['lock', 'unlock'],
  ['import', 'export'], ['pack', 'unpack'], ['wrap', 'unwrap'], ['compress', 'decompress'],
  ['min', 'max'], ['asc', 'desc'], ['in', 'out'], ['before', 'after'], ['left', 'right'],
  ['prev', 'next'], ['first', 'last'], ['create', 'delete'], ['insert', 'delete'],
];
const OPPOSITE_TOKEN_MAP = new Map();
for (const [a, b] of OPPOSITE_TOKEN_PAIRS) {
  if (!OPPOSITE_TOKEN_MAP.has(a)) OPPOSITE_TOKEN_MAP.set(a, new Set());
  if (!OPPOSITE_TOKEN_MAP.has(b)) OPPOSITE_TOKEN_MAP.set(b, new Set());
  OPPOSITE_TOKEN_MAP.get(a).add(b);
  OPPOSITE_TOKEN_MAP.get(b).add(a);
}

function splitIdentifierTokens(name) {
  return String(name || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function isSingularPluralPair(a, b) {
  if (!a || !b || a === b) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long === `${short}s` || long === `${short}es`) return true;
  if (short.length >= 2 && short.endsWith('y') && long === `${short.slice(0, -1)}ies`) return true;
  return false;
}

function isOppositePrefixedStem(a, b) {
  if (!a || !b || a === b) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 3 && (long === `un${short}` || long === `de${short}` || long === `dis${short}` || long === `non${short}` || long === `not${short}`)) {
    return true;
  }
  const hasEnA = a.startsWith('en') && a.length >= 5;
  const hasEnB = b.startsWith('en') && b.length >= 5;
  if (hasEnA && (b === `de${a.slice(2)}` || b === `dis${a.slice(2)}`)) return true;
  if (hasEnB && (a === `de${b.slice(2)}` || a === `dis${b.slice(2)}`)) return true;
  return false;
}

function areDistinctSemanticNames(nameA, nameB) {
  const stemA = normalizeSymbolStem(nameA);
  const stemB = normalizeSymbolStem(nameB);
  if (!stemA || !stemB || stemA === stemB) return false;
  if (isOppositePrefixedStem(stemA, stemB) || isSingularPluralPair(stemA, stemB)) return true;

  const toksA = splitIdentifierTokens(nameA);
  const toksB = splitIdentifierTokens(nameB);
  if (toksA.length === toksB.length && toksA.length > 0) {
    const diffs = [];
    for (let i = 0; i < toksA.length; i++) {
      if (toksA[i] !== toksB[i]) diffs.push(i);
    }
    if (diffs.length === 1) {
      const idx = diffs[0];
      const ta = toksA[idx];
      const tb = toksB[idx];
      if (isSingularPluralPair(ta, tb) || isOppositePrefixedStem(ta, tb)) return true;
      if (OPPOSITE_TOKEN_MAP.get(ta)?.has(tb)) return true;
    }
  }
  return false;
}

const ATTR_LINE_RE = /^\[[A-Za-z_][\w.]*(?:\s*\([^)]*\))?(?:\s*,\s*[A-Za-z_][\w.]*(?:\s*\([^)]*\))?)*\]$/;
const DECORATOR_LINE_RE = /^@[A-Za-z_][\w.]*/;

function hasPrecedingAttributeOrDecorator(addedLines, idx, file, symbolName, cwd) {
  const normFile = normRelPath(file);
  for (let k = idx - 1; k >= 0; k--) {
    if (normRelPath(addedLines[k]?.file) !== normFile) break;
    const t = String(addedLines[k]?.code || '').trim();
    if (!t || t.startsWith('//') || t.startsWith('#')) continue;
    if (ATTR_LINE_RE.test(t) || DECORATOR_LINE_RE.test(t)) return true;
    break;
  }
  if (CS_LIKE_FILE_RE.test(normFile) && cwd && symbolName) {
    try {
      const abs = path.resolve(cwd, normFile);
      if (fs.existsSync(abs)) {
        const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
        const declRe = new RegExp(`\\b${escapeRegExp(symbolName)}\\s*\\(`);
        for (let i = 0; i < lines.length; i++) {
          if (!declRe.test(lines[i])) continue;
          if (!extractDeclaredSymbol(lines[i], normFile)) continue;
          for (let k = i - 1; k >= 0 && k >= i - 8; k--) {
            const t = lines[k].trim();
            if (!t || t.startsWith('//')) continue;
            if (ATTR_LINE_RE.test(t)) return true;
            break;
          }
        }
      }
    } catch {}
  }
  return false;
}

function isChurnExcludedName(name) {
  if (!name || name.length < 4) return true;
  return CHURN_EXCLUDED_NAMES.has(name.toLowerCase()) || CHURN_EVENT_HANDLER_RE.test(name);
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeSymbolStem(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/async$/, '')
    .replace(HELPER_NAME_SUFFIX_RE, '');
}

function charTrigrams(s) {
  const padded = `  ${s} `;
  const grams = new Set();
  for (let i = 0; i + 3 <= padded.length; i++) grams.add(padded.slice(i, i + 3));
  return grams;
}

/** Char-trigram Dice coefficient on normalized stems (0..1). */
export function symbolSimilarity(a, b) {
  const sa = normalizeSymbolStem(a);
  const sb = normalizeSymbolStem(b);
  if (!sa || !sb) return 0;
  if (sa === sb) return 1;
  const ga = charTrigrams(sa);
  const gb = charTrigrams(sb);
  let shared = 0;
  for (const g of ga) if (gb.has(g)) shared++;
  return (2 * shared) / (ga.size + gb.size);
}

/**
 * Detect symbol churn risk on newly introduced production symbols:
 *  - Check A: DUPLICATE_HELPER_SYMBOL — new helper closely duplicates an existing project helper (R_REUSE).
 *  - Check B: ORPHAN_NEW_SYMBOL — new private/internal helper with no callers in the diff or repo (R_NEV).
 * Degrades silently when helper discovery or z-token is unavailable.
 */
export async function analyzeNewSymbolChurn(files, addedLines, removedLines, cwd) {
  const churnFindings = [];
  try {
    const removedText = (removedLines || []).map((l) => l.code || '').join('\n');
    const newSymbols = [];
    const seen = new Set();
    let runningIndex = 0;

    for (const l of addedLines || []) {
      runningIndex++;
      if (isChurnExcludedFile(l.file)) continue;
      const sym = extractDeclaredSymbol(l.code || '', l.file);
      if (!sym || isChurnExcludedName(sym.name)) continue;
      if (new RegExp(`\\b${escapeRegExp(sym.name)}\\b`).test(removedText)) continue;
      const key = `${normRelPath(l.file).toLowerCase()}::${sym.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      newSymbols.push({
        ...sym,
        file: normRelPath(l.file),
        line: runningIndex,
        rawIndex: runningIndex - 1,
        hasAttribute: hasPrecedingAttributeOrDecorator(addedLines, runningIndex - 1, l.file, sym.name, cwd),
      });
    }
    if (newSymbols.length === 0) return churnFindings;

    // ---- Check A: Duplicate Helper Risk (R_REUSE)
    let helpers = [];
    try {
      helpers = typeof findHelpers === 'function' ? (findHelpers({ query: '', cwd, maxMatches: 5000, writeCache: false }) || []) : [];
    } catch {
      helpers = [];
    }
    helpers = helpers.filter((h) => h && h.methodName && !isNonProdBlastPath(h.file));

    const duplicated = new Set();
    if (helpers.length > 0) {
      for (const sym of newSymbols) {
        const isClass = sym.kind === 'class';
        if (isClass && !HELPER_NAME_SUFFIX_RE.test(sym.name) && !HELPER_PATH_RE.test(sym.file)) continue;
        if (normalizeSymbolStem(sym.name).length < 4) continue;

        let best = null;
        for (const h of helpers) {
          const helperFile = normRelPath(h.file);
          if (matchesModifiedFile(helperFile, [sym.file])) continue;
          const candidateName = isClass ? path.basename(helperFile, path.extname(helperFile)) : h.methodName;
          if (normalizeSymbolStem(candidateName).length < 4) continue;
          if (areDistinctSemanticNames(sym.name, candidateName)) continue;
          const score = symbolSimilarity(sym.name, candidateName);
          if (score >= DUPLICATE_SIMILARITY_THRESHOLD && (!best || score > best.score)) {
            best = { score, file: helperFile, name: candidateName, line: h.line };
          }
        }
        if (best) {
          duplicated.add(sym);
          churnFindings.push({
            severity: 'P2',
            category: 'DUPLICATE_HELPER_SYMBOL',
            file: sym.file,
            line: sym.line,
            rule: 'Duplicate Helper Risk (R_REUSE, MSR \'26 churn guard)',
            message: `New ${sym.kind} '${sym.name}' closely duplicates existing helper '${best.name}' in ${best.file}:${best.line} (similarity ${best.score.toFixed(2)}).`,
            suggestion: `Reuse '${best.name}' from ${best.file} (R_REUSE) instead of introducing a parallel helper; AI-authored duplicates churn out fastest.`
          });
        }
      }
    }

    // ---- Check B: Orphan New Non-Exported Symbol (R_NEV)
    const privateCandidates = newSymbols.filter((s) => s.kind === 'function' && !s.exported && !s.isOverride && !s.hasAttribute && !duplicated.has(s));
    if (privateCandidates.length === 0) return churnFindings;

    let getBlastRadiusFn = null;
    let searchFn = null;
    try {
      const tokenMod = await loadCapability('capability:code-outline', { from: import.meta.url });
      getBlastRadiusFn = typeof tokenMod?.getBlastRadius === 'function' ? tokenMod.getBlastRadius : null;
    } catch {}
    try {
      const scanMod = await loadCapability('capability:code-outline', { from: import.meta.url, module: 'scripts/lib/scan.mjs' });
      searchFn = typeof scanMod?.search === 'function' ? scanMod.search : null;
    } catch {}
    // Without z-token we cannot prove "0 callers in repo" -> skip to preserve 0% false positives.
    if (!getBlastRadiusFn && !searchFn) return churnFindings;

    for (const sym of privateCandidates.slice(0, MAX_ORPHAN_LOOKUPS)) {
      const wordRe = new RegExp(`\\b${escapeRegExp(sym.name)}\\b`);
      const commandRe = CS_LIKE_FILE_RE.test(sym.file)
        ? new RegExp(`\\b${escapeRegExp(sym.name.replace(/Async$/, ''))}Command\\b`)
        : null;

      // 1. Referenced elsewhere in the diff (any added line other than its own declaration)?
      const referencedInDiff = (addedLines || []).some(
        (l, idx) => idx !== sym.rawIndex && (wordRe.test(l.code || '') || (commandRe ? commandRe.test(l.code || '') : false))
      );
      if (referencedInDiff) continue;

      // 2. Callers in the z-token call graph?
      let graphCallers = 0;
      if (getBlastRadiusFn) {
        try {
          const res = getBlastRadiusFn(cwd, sym.name);
          graphCallers = res && !res.error ? (res.inDegree || 0) : 0;
        } catch {}
      }
      if (graphCallers > 0) continue;

      // 3. Textual references in the repository (excluding declaration lines)?
      let repoRefs = 0;
      if (searchFn) {
        const searchNames = commandRe ? [sym.name, `${sym.name.replace(/Async$/, '')}Command`] : [sym.name];
        for (const qName of searchNames) {
          if (repoRefs > 0) break;
          try {
            const res = searchFn({ pattern: `/\\b${escapeRegExp(qName)}\\b/`, path: cwd, contextLines: 0, maxMatches: 50 });
            for (const row of String(res?.text || '').split(/\r?\n/)) {
              const hit = row.match(/^(.*?):(\d+): (.*)$/);
              if (!hit) continue;
              const hitPath = normRelPath(path.relative(cwd, path.resolve(hit[1])));
              if (HIDDEN_DIR_RE.test(hitPath) || !SOURCE_FILE_RE.test(hitPath)) continue;
              const declared = extractDeclaredSymbol(hit[3], hit[1]);
              if (declared && declared.name === qName) continue;
              repoRefs++;
              break;
            }
          } catch {
            repoRefs = 1; // unknown -> be conservative
          }
        }
      }
      if (repoRefs > 0) continue;

      churnFindings.push({
        severity: 'P2',
        category: 'ORPHAN_NEW_SYMBOL',
        file: sym.file,
        line: sym.line,
        rule: 'Orphan New Symbol (R_NEV, MSR \'26 churn guard)',
        message: `New non-exported helper '${sym.name}' has 0 callers in the diff and 0 callers in the repository (z-token graph/search).`,
        suggestion: `Wire '${sym.name}' into its intended call site or delete it; unused AI-added boilerplate is the most frequently churned code (R_NEV).`
      });
    }
  } catch {}
  return churnFindings;
}

const UI_LINT_FILE_RE = /\.(tsx|jsx|html|vue|svelte|xaml|css|scss|cs)$/i;
const WEB_UI_FILE_RE = /\.(tsx|jsx|html|vue|svelte|xaml|css|scss)$/i;
const CANONICAL_UI_ERROR_RE = /^(?:AS-0[1-9](?:[a-z])?|AS-I1|AS-D[13]|AS-C[23])$/;
const DESKTOP_CS_RULE_RE = /^AS-D[1-4]$/;

/**
 * Lazy-load z-craft's canonical Anti-Slop linter: ZCRAFT_LINTER_PATH override first, then the ui-craftsmanship capability.
 */
async function loadCanonicalUiLinter() {
  const overridePath = process.env.ZCRAFT_LINTER_PATH;
  if (overridePath && fs.existsSync(overridePath)) {
    try {
      const mod = await import(pathToFileURL(overridePath).href);
      if (typeof mod?.lintUiContent === 'function') return mod;
    } catch {}
  }
  const provided = await loadCapability('capability:ui-craftsmanship', { from: import.meta.url });
  return typeof provided?.lintUiContent === 'function' ? provided : null;
}

/**
 * Delegate UI craftsmanship & desktop anti-slop checks on added lines to z-craft.
 */
async function runCanonicalUiReview(addedLines, cwd) {
  const uiLinesByFile = new Map();
  let runningIndex = 0;

  for (const lineObj of addedLines) {
    runningIndex++;
    const file = lineObj.file || '';
    if (!UI_LINT_FILE_RE.test(file)) continue;
    if (!uiLinesByFile.has(file)) uiLinesByFile.set(file, []);
    uiLinesByFile.get(file).push({ code: lineObj.code, lineIndex: runningIndex });
  }

  if (uiLinesByFile.size === 0) return [];

  const linter = await loadCanonicalUiLinter();
  if (!linter || typeof linter.lintUiContent !== 'function') return [];

  const profile = typeof linter.resolveProfile === 'function' ? linter.resolveProfile(cwd) : undefined;
  const uiFindings = [];

  for (const [file, entries] of uiLinesByFile) {
    const isWebUi = WEB_UI_FILE_RE.test(file);
    const content = entries.map((e) => e.code).join('\n');
    const report = linter.lintUiContent(content, file, { cwd, profile });
    if (!report || !Array.isArray(report.violations)) continue;

    for (const v of report.violations) {
      if (v.severity !== 'error') continue;
      const inScope = isWebUi
        ? CANONICAL_UI_ERROR_RE.test(v.ruleId)
        : DESKTOP_CS_RULE_RE.test(v.ruleId);
      if (!inScope) continue;

      const mappedLine = entries[v.line - 1]?.lineIndex ?? v.line;
      uiFindings.push({
        severity: 'P2',
        category: 'CRAFTSMANSHIP',
        file,
        line: mappedLine,
        rule: `AI Slop UI Defense (R_ANTI_SLOP, ${v.ruleId})`,
        message: v.message,
        suggestion: v.fixHint || 'Follow Z-Craft canonical UI design tokens and invariants.'
      });
    }
  }

  return uiFindings;
}

/**
 * Main review function
 */
export async function reviewCode({
  diff = '',
  commitMessage = '',
  cwd = process.cwd(),
  isRefactor = null,
  focus = 'all'
}) {
  const parsed = parseDiff(diff);
  const findings = [];
  const metrics = {
    filesCount: parsed.files.length,
    addedLinesCount: parsed.addedLines.length,
    deletedLinesCount: parsed.deletedLines.length,
    netChange: parsed.netChange,
    locRatio: parsed.locRatio
  };

  const isRefactoringTask = isRefactor !== null ? isRefactor : (
    /refactor/i.test(commitMessage) ||
    /cleanup|clean\s+up|modularize|reorganize/i.test(commitMessage)
  );

  // -------------------------------------------------------------
  // 1. Commit Message Auditing (R_GIT & R_PROOF)
  // -------------------------------------------------------------
  if (commitMessage && (focus === 'all' || focus === 'git')) {
    const firstLine = commitMessage.trim().split(/\r?\n/)[0];
    if (!CONVENTIONAL_COMMIT_REGEX.test(firstLine)) {
      findings.push({
        severity: 'P3',
        category: 'R_GIT',
        file: 'COMMIT_MSG',
        line: 1,
        rule: 'Conventional Commits',
        message: `Commit subject '${firstLine}' does not follow Conventional Commits format '<type>(<scope>): <subject>'.`,
        suggestion: 'Format as feat(scope): message, fix(scope): message, or refactor(scope): message.'
      });
    }

    if (/\b(optimal|perfect|flawless|completely clean|best practice)\b/i.test(commitMessage)) {
      findings.push({
        severity: 'P1',
        category: 'R_PROOF',
        file: 'COMMIT_MSG',
        line: 1,
        rule: 'Zero-Trust Empirical Proof',
        message: "Commit message contains subjective self-praise ('optimal', 'perfect').",
        suggestion: 'Cite Level 3+ empirical proof instead: test assertion counts, compiler exit code 0, or profiler delta.'
      });
    }
  }

  // -------------------------------------------------------------
  // 2. Line-by-Line AST & Heuristics Inspection on Added Lines
  // -------------------------------------------------------------
  let currentFile = '';
  let lineIndex = 0;
  let inAsyncMethod = false;

  for (const lineObj of parsed.addedLines) {
    lineIndex++;
    currentFile = lineObj.file || 'unknown';
    const code = lineObj.code;
    const trimmed = code.trim();

    // Track async context
    if (/\basync\s+[A-Za-z0-9_<>]+\s+[A-Za-z0-9_]+\s*\(/.test(trimmed)) {
      inAsyncMethod = true;
    }
    if (trimmed.startsWith('}') && inAsyncMethod) {
      inAsyncMethod = false;
    }

    // A. [P0] SQL Injection / String Concatenation in Queries (R_DB)
    if (focus === 'all' || focus === 'security') {
      if (/(\bSELECT\b|\bINSERT\b|\bUPDATE\b|\bDELETE\b).*\+\s*[$a-zA-Z0-9_]/i.test(code) ||
          /\$\"(\bSELECT\b|\bINSERT\b|\bUPDATE\b|\bDELETE\b).*\{/i.test(code)) {
        findings.push({
          severity: 'P0',
          category: 'SECURITY',
          file: currentFile,
          line: lineIndex,
          rule: 'Database Parameterization (R_DB)',
          message: 'Raw SQL concatenation or string interpolation detected.',
          suggestion: 'Use parameterized queries (@param, SqlParameter, Dapper args) to eliminate SQL injection vulnerabilities.'
        });
      }

      // B. [P0] Hardcoded Secrets / Tokens
      const secretMatch = code.match(/\b(api_key|apikey|secret|password|passwd|private_key|token)\s*[:=]\s*["']([A-Za-z0-9_\-\.]{12,})["']/i) ||
                          code.match(/\b(sk-[a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16})\b/);
      if (secretMatch) {
        findings.push({
          severity: 'P0',
          category: 'SECURITY',
          file: currentFile,
          line: lineIndex,
          rule: 'Secret Leak Prevention',
          message: `Potential hardcoded credential or token detected: "${secretMatch[1]}".`,
          suggestion: 'Extract credentials to environment variables, .env, or cloud secret manager.'
        });
      }

      // C. [P0] Command Injection via shell execution
      if (/\b(exec|execSync|system)\s*\(\s*[`"'].*\+/i.test(code) ||
          /\bProcess\.Start\s*\([^)]*\+/i.test(code)) {
        findings.push({
          severity: 'P0',
          category: 'SECURITY',
          file: currentFile,
          line: lineIndex,
          rule: 'Command Injection Defense',
          message: 'Shell command execution using string concatenation.',
          suggestion: 'Use structured argument arrays: spawn(cmd, [arg1, arg2]) without shell evaluation.'
        });
      }

      // D. [P0] WinForms/WPF BindingSource Invariant (R_WPF)
      // E. [P1] Cache Invalidation Trap / Volatile Prefix Concatenation (R_CACHE)
      if (/(SystemPrompt|SystemContext|system_prompt|system_instruction)\s*[:=]\s*.*\b(DateTime\.Now|Date\.now\(\)|new Date\(\)|Guid\.NewGuid\(\)|randomUUID\(\))/i.test(code)) {
        findings.push({
          severity: 'P1',
          category: 'PERFORMANCE',
          file: currentFile,
          line: lineIndex,
          rule: 'Prefix Cache Invariance (R_CACHE)',
          message: 'Dynamic timestamp or volatile nonce concatenated into System Prompt breaks 100% LLM KV-cache.',
          suggestion: 'Isolate System Prompt into an immutable prefix and pass dynamic context inside the latest user message envelope.'
        });
      }
    }

    // E. [P1] Concurrency & Async Deadlock Defense (.Result, .Wait(), async void)
    if (focus === 'all' || focus === 'performance' || focus === 'concurrency') {
      if (/\.(Result|GetAwaiter\(\)\.GetResult\(\)|Wait\(\))\b/.test(trimmed) &&
          !/Task\.WhenAll|Task\.WhenAny/.test(trimmed)) {
        findings.push({
          severity: 'P1',
          category: 'CONCURRENCY',
          file: currentFile,
          line: lineIndex,
          rule: 'Async/Await Deadlock Defense (R_CS, R_ASYNC)',
          message: `Sync-over-async blocking call '${trimmed.slice(0, 45)}' detected.`,
          suggestion: 'Use "await" throughout the entire call stack. Blocking on Tasks causes threadpool starvation and desktop UI freezes.'
        });
      }

      if (/async\s+void\s+([A-Za-z0-9_]+)\s*\(/.test(trimmed) &&
          !/(EventHandler|_Click|_Load|_Checked|_Closing|_Changed)\b/.test(trimmed)) {
        findings.push({
          severity: 'P1',
          category: 'CONCURRENCY',
          file: currentFile,
          line: lineIndex,
          rule: 'Async Void Hazard (R_CS)',
          message: 'Async void method detected on non-event handler.',
          suggestion: 'Return Task instead of void so caller can await and catch unhandled exceptions without process crash.'
        });
      }

      if (/Thread\.Sleep\s*\(/.test(trimmed) && inAsyncMethod) {
        findings.push({
          severity: 'P1',
          category: 'PERFORMANCE',
          file: currentFile,
          line: lineIndex,
          rule: 'Non-Blocking Async Delay',
          message: 'Thread.Sleep called inside async execution flow.',
          suggestion: 'Replace Thread.Sleep with await Task.Delay(...) to avoid blocking the OS thread.'
        });
      }
    }

    // F. Custom DLC Review Checks (extensible review hooks)
    for (const rev of customLineReviewers) {
      try {
        const finding = rev(code, currentFile, lineIndex);
        if (finding) findings.push(finding);
      } catch {}
    }

    // G. [P3] Cognitive Complexity: Excessive Indentation
    const indentMatch = code.match(/^(\s+)/);
    if (indentMatch && indentMatch[1].length >= 20) {
      findings.push({
        severity: 'P3',
        category: 'CLEAN_CODE',
        file: currentFile,
        line: lineIndex,
        rule: 'Cognitive Complexity (R_NEV)',
        message: `Deep nesting detected (indentation depth ${indentMatch[1].length / 4} levels).`,
        suggestion: 'Flatten nested if/else blocks using early returns / guard clauses.'
      });
    }
  }

  // -------------------------------------------------------------
  // 2b. UI Software Craftsmanship & Anti-Slop (delegated to z-craft)
  // -------------------------------------------------------------
  if (focus === 'all' || focus === 'ui') {
    const uiFindings = await runCanonicalUiReview(parsed.addedLines, cwd);
    for (const uf of uiFindings) {
      findings.push(uf);
    }
  }

  // -------------------------------------------------------------
  // 3. Architectural Wrapper Hell & Net Engineering Value (R_NEV)
  // -------------------------------------------------------------
  if (focus === 'all' || focus === 'architecture') {
    for (const iface of parsed.interfaces) {
      const expectedClass = iface.startsWith('I') ? iface.slice(1) : iface;
      const matchingClass = parsed.classes.find(c => c.toLowerCase() === expectedClass.toLowerCase());
      if (matchingClass && parsed.interfaces.length > 0) {
        findings.push({
          severity: 'P1',
          category: 'ARCHITECTURE',
          file: currentFile,
          line: 1,
          rule: 'Single-Implementation Interface (R_NEV, R_CORE)',
          message: `Wrapper hell risk: Interface '${iface}' has only 1 implementation '${matchingClass}'.`,
          suggestion: `Apply Deletion Test: Delete '${iface}' and inject '${matchingClass}' directly unless 2+ concrete implementations or mock seams are required.`
        });
      }
    }

    if (isRefactoringTask && parsed.addedLines.length > 0) {
      const added = parsed.addedLines.filter((l) => !TEST_FILE_RE.test(l.file || '')).length;
      const deleted = parsed.deletedLines.filter((l) => !TEST_FILE_RE.test(l.file || '')).length;

      if (deleted > 0 && (added - deleted) / deleted > 0.3) {
        const inflation = Math.round(((added - deleted) / deleted) * 100);
        findings.push({
          severity: 'P1',
          category: 'R_NEV',
          file: 'METRICS',
          line: 1,
          rule: 'Net Engineering Value LOC Inflation',
          message: `Refactoring expanded code by +${inflation}% (+${added} / -${deleted} lines).`,
          suggestion: 'Net Engineering Value must deliver negative or neutral line growth (R_NEV). Prune wrapper overhead.'
        });
      }
    }
  }

  // -------------------------------------------------------------
  // 4. Cross-Plugin Mesh: Historical Regression Lookup (z-brain)
  // -------------------------------------------------------------
  if (focus === 'all' || focus === 'regression') {
    const brainGotchas = await lookupBrainGotchas(parsed.files);
    for (const g of brainGotchas) {
      findings.push({
        severity: 'P2',
        category: 'HISTORICAL_REGRESSION',
        file: g.file,
        line: 1,
        rule: `Z-Brain Historical Gotcha Guard [#${g.atomId}]`,
        message: `File was previously involved in regression: "${g.gotcha.slice(0, 100)}..."`,
        suggestion: `Verify that changes do not reintroduce past failure mode (z-brain view ${g.atomId}).`
      });
    }
  }

  // -------------------------------------------------------------
  // 5. Cross-Plugin Mesh: Graphify Blast Radius & God Node Detection (z-token)
  // -------------------------------------------------------------
  if (focus === 'all' || focus === 'architecture' || focus === 'blast') {
    const blastFindings = await analyzeBlastRadius(parsed.files, parsed.addedLines, cwd);
    for (const b of blastFindings) {
      findings.push(b);
    }
  }

  // -------------------------------------------------------------
  // 5b. New-Symbol Churn Guard: duplicate helpers & orphan new symbols (MSR '26)
  // -------------------------------------------------------------
  if (focus === 'all' || focus === 'architecture' || focus === 'reuse') {
    const churnFindings = await analyzeNewSymbolChurn(parsed.files, parsed.addedLines, parsed.deletedLines, cwd);
    for (const c of churnFindings) {
      findings.push(c);
    }
  }

  // -------------------------------------------------------------
  // 6. Score Calculation
  // -------------------------------------------------------------
  let score = 100;
  for (const f of findings) {
    if (f.severity === 'P0') score -= 30;
    else if (f.severity === 'P1') score -= 15;
    else if (f.severity === 'P2') score -= 10;
    else if (f.severity === 'P3') score -= 5;
  }
  score = Math.max(0, Math.min(100, score));

  const hasP0 = findings.some(f => f.severity === 'P0');
  const status = hasP0 ? 'FAIL' : (score >= 80 ? 'PASS' : (score >= 60 ? 'WARN' : 'FAIL'));

  return {
    passed: status === 'PASS' || status === 'WARN',
    status,
    score,
    metrics,
    findings,
    summary: {
      p0Count: findings.filter(f => f.severity === 'P0').length,
      p1Count: findings.filter(f => f.severity === 'P1').length,
      p2Count: findings.filter(f => f.severity === 'P2').length,
      p3Count: findings.filter(f => f.severity === 'P3').length
    }
  };
}
