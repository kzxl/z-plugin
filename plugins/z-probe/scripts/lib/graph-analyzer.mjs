/**
 * Z-Probe Layer 1: Cross-File Call-Graph, Taint & Caller-Guard Analyzer
 * Reuses z-token's symbol-cache.mjs (extractFileSymbols + sink vocabulary)
 * with zero-disk-write in-memory indexing when .z-plugin/cache/symbols is absent.
 */

import fs from 'node:fs';
import path from 'node:path';
import { walkFiles } from './framework-detector.mjs';
import { loadCapability } from './capability-loader.mjs';

const CODE_FILE_RE = /\.(cs|fs|ts|tsx|js|jsx|mjs|cjs|py|go|java|kt|rs)$/i;
const ATOMIC_CALLER_GUARD_RE = /\b(BEGIN\s+IMMEDIATE|BEGIN\s+TRAN|BeginTransaction(?:Async)?|TransactionScope|with\w*Transaction|transact\s*\(|UPDLOCK|HOLDLOCK|lock\s*\(|SemaphoreSlim|Mutex|Atomics\.)\b/i;

const FALLBACK_SINKS = {
  SQL_INJECTION: [
    'ExecuteSql', 'ExecuteSqlRaw', 'FromSqlRaw', 'ExecuteAsync',
    'ExecuteNonQuery', 'ExecuteNonQueryAsync', 'ExecuteReader', 'SqlQuery', 'rawQuery'
  ],
  COMMAND_INJECTION: ['Process.Start', 'exec', 'execSync', 'spawn', 'fork'],
  PATH_TRAVERSAL: [
    'File.Open', 'File.ReadAllText', 'File.WriteAllText', 'File.Delete',
    'readFileSync', 'writeFileSync', 'unlinkSync'
  ]
};

const SANITIZER_NAME_RE = /(validate|sanitize|clean|escape|parse|tryparse|parameterize|encode|allowlist|whitelist|guard|check)/i;
const BUILTIN_RECEIVER_RE = /^(?:process|console|math|json|object|array|number|string|boolean|date|promise|reflect|buffer|fs|path|os|crypto|url|util|assert|child_process)\./i;
const AMBIGUOUS_METHOD_NAMES = new Set([
  'write', 'read', 'log', 'error', 'warn', 'info', 'debug', 'get', 'set',
  'add', 'has', 'delete', 'push', 'pop', 'map', 'filter', 'join', 'split',
  'trim', 'slice', 'test', 'match', 'replace', 'close', 'open', 'send',
  'emit', 'on', 'off', 'end', 'run', 'start', 'stop'
]);
const FRAMEWORK_MEMBER_NAMES = new Set([
  'showdialog', 'show', 'hide', 'dispose', 'tostring', 'equals', 'gethashcode', 'invoke', 'begininvoke',
  'refresh', 'update', 'focus', 'select', 'clear', 'load', 'save', 'execute', 'initializecomponent',
  'onload', 'onshown', 'onpaint', 'oninitialized', 'render', 'validate', 'configure', 'dispatch'
]);

let cachedSymbolMod;

/**
 * Lazily loads z-token's symbol-cache.mjs without hard-coupling.
 * @returns {Promise<object|null>}
 */
export async function loadTokenSymbolCache() {
  if (cachedSymbolMod !== undefined) return cachedSymbolMod;
  cachedSymbolMod = await loadCapability('capability:code-outline', { from: import.meta.url });
  return cachedSymbolMod;
}

function normalizeRel(cwd, filePath) {
  const abs = path.isAbsolute(filePath) ? filePath : path.resolve(cwd, filePath);
  return path.relative(cwd, abs).replace(/\\/g, '/');
}

function getCalleeBaseNames(callee) {
  const raw = String(callee || '').trim();
  if (!raw) return [];
  const lower = raw.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx >= 0 && dotIdx < lower.length - 1) {
    return [lower, lower.slice(dotIdx + 1)];
  }
  return [lower];
}

function readSymbolBody(cwd, fileLinesCache, relFile, startLine, endLine) {
  let lines = fileLinesCache.get(relFile);
  if (!lines) {
    const abs = path.isAbsolute(relFile) ? relFile : path.resolve(cwd, relFile);
    if (!fs.existsSync(abs)) return '';
    try {
      lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
      fileLinesCache.set(relFile, lines);
    } catch {
      return '';
    }
  }
  const lo = Math.max(0, (startLine || 1) - 1);
  const hi = Math.min(lines.length, endLine || lo + 40);
  return lines.slice(lo, hi).join('\n');
}

function buildDiskCallerIndex(diskCacheDir, symbolsByFile, symbolsByName, addToMap) {
  const diskCallersByTarget = new Map();
  let bucketFiles = [];
  try {
    bucketFiles = fs.readdirSync(diskCacheDir).filter((f) => f.endsWith('.json'));
  } catch {
    return { bucketCount: 0, diskCallersByTarget };
  }

  for (const bf of bucketFiles) {
    let bucket;
    try {
      bucket = JSON.parse(fs.readFileSync(path.join(diskCacheDir, bf), 'utf8'));
    } catch {
      continue;
    }
    if (!bucket?.symbols) continue;
    for (const entries of Object.values(bucket.symbols)) {
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        const normFile = String(entry.file || '').replace(/\\/g, '/');
        if (!symbolsByFile.has(normFile)) {
          addToMap(symbolsByName, entry.name, { ...entry, file: normFile });
        }
        if (!Array.isArray(entry.calls) || entry.calls.length === 0) continue;
        const callerRecord = {
          caller: entry.name,
          file: normFile,
          line: entry.line,
          endLine: entry.endLine || (entry.line + 40),
          kind: entry.kind
        };
        for (const c of entry.calls) {
          for (const base of getCalleeBaseNames(c)) {
            if (!diskCallersByTarget.has(base)) diskCallersByTarget.set(base, []);
            diskCallersByTarget.get(base).push(callerRecord);
          }
        }
      }
    }
  }
  return { bucketCount: bucketFiles.length, diskCallersByTarget };
}

/**
 * Builds an in-memory cross-file call graph and analyzes inter-procedural taint,
 * caller-side atomic guards, blast radius, and cross-file call edges.
 */
export async function analyzeCallGraph({ cwd = process.cwd(), targetFiles = [], fullContextMap = new Map() }) {
  const emptyResult = {
    enabled: false,
    taintFindings: [],
    graphContext: [],
    isProtectedByAllCallers: () => ({ protected: false, callers: [] }),
    findCallEdge: () => null
  };

  const symMod = await loadTokenSymbolCache();
  if (!symMod || typeof symMod.extractFileSymbols !== 'function') {
    return emptyResult;
  }

  const sinkSource = symMod.SENSITIVE_SINKS || FALLBACK_SINKS;
  const sinkMap = new Map();
  for (const [sinkType, methods] of Object.entries(sinkSource)) {
    for (const m of methods) {
      sinkMap.set(String(m).toLowerCase(), { sinkType, method: m });
    }
  }

  const fileLinesCache = new Map();
  const fileContents = new Map();

  for (const tf of targetFiles) {
    const norm = tf.replace(/\\/g, '/').replace(/^\.\//, '');
    if (fullContextMap.has(norm)) {
      const lines = fullContextMap.get(norm).map((l) => l.text);
      fileLinesCache.set(norm, lines);
      fileContents.set(norm, lines.join('\n'));
    } else {
      const abs = path.isAbsolute(norm) ? norm : path.resolve(cwd, norm);
      if (fs.existsSync(abs)) {
        try {
          const text = fs.readFileSync(abs, 'utf8');
          fileLinesCache.set(norm, text.split(/\r?\n/));
          fileContents.set(norm, text);
        } catch {}
      }
    }
  }

  const diskCacheDir = path.join(cwd, '.z-plugin', 'cache', 'symbols');
  let hasDiskCache = false;
  try {
    hasDiskCache = fs.existsSync(diskCacheDir) && fs.readdirSync(diskCacheDir).some((f) => f.endsWith('.json'));
  } catch {}

  // Only walk 60 nearby code files in memory when no pre-built z-token disk symbol cache exists
  if (!hasDiskCache) {
    const nearbyFiles = walkFiles(cwd, 60, [], {
      maxDepth: 6,
      filter: (_full, name) => CODE_FILE_RE.test(name)
    });
    for (const abs of nearbyFiles) {
      const rel = normalizeRel(cwd, abs);
      if (fileContents.has(rel)) continue;
      try {
        const text = fs.readFileSync(abs, 'utf8').slice(0, 128 * 1024);
        fileLinesCache.set(rel, text.split(/\r?\n/));
        fileContents.set(rel, text);
      } catch {}
    }
  }

  const symbolsByName = new Map();
  const symbolsByFile = new Map();
  const callersByName = new Map();

  const addToMap = (map, key, val) => {
    if (!key) return;
    const k = key.toLowerCase();
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(val);
  };

  for (const [relFile, text] of fileContents.entries()) {
    let syms = [];
    try {
      syms = symMod.extractFileSymbols(text) || [];
    } catch {
      continue;
    }
    const enriched = syms.map((s) => ({ ...s, file: relFile }));
    symbolsByFile.set(relFile, enriched);

    for (const s of enriched) {
      addToMap(symbolsByName, s.name, s);
      if (s.kind === 'func' || s.kind === 'method') {
        for (const c of s.calls || []) {
          for (const base of getCalleeBaseNames(c)) {
            addToMap(callersByName, base, s);
          }
        }
      }
    }
  }

  // Single-pass disk cache index read (O(buckets) once instead of O(buckets * symbols))
  const diskIndex = hasDiskCache
    ? buildDiskCallerIndex(diskCacheDir, symbolsByFile, symbolsByName, addToMap)
    : { bucketCount: 0, diskCallersByTarget: new Map() };

  function resolveCallersForSymbol(symbolName, targetRelFile = null) {
    const clean = String(symbolName || '').trim();
    const shortName = clean.includes('.') ? clean.split('.').pop() : clean;
    if (!shortName) return [];
    const shortLower = shortName.toLowerCase();
    const lookupKeys = [shortLower];
    if (shortName.startsWith('I') && shortName.length > 2 && /^[A-Z]/.test(shortName[1])) {
      lookupKeys.push(shortName.slice(1).toLowerCase());
    } else {
      lookupKeys.push(`i${shortLower}`);
    }

    const seen = new Set();
    const out = [];

    const memCallers = callersByName.get(shortLower) || [];
    for (const c of memCallers) {
      if (targetRelFile && c.file === targetRelFile && c.name === shortName) continue;
      const key = `${c.file}:${c.name}:${c.line}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ caller: c.name, file: c.file, line: c.line, endLine: c.endLine, kind: c.kind });
      }
    }

    if (diskIndex.bucketCount > 0) {
      for (const lk of lookupKeys) {
        for (const dc of diskIndex.diskCallersByTarget.get(lk) || []) {
          if (targetRelFile && dc.file === targetRelFile && dc.caller === shortName) continue;
          const key = `${dc.file}:${dc.caller}:${dc.line}`;
          if (!seen.has(key)) {
            seen.add(key);
            out.push(dc);
          }
        }
      }
    }
    return out;
  }

  function lookupCandidates(name, callerFile = null) {
    const clean = String(name || '').trim();
    if (!clean || BUILTIN_RECEIVER_RE.test(clean)) return [];
    const shortName = clean.includes('.') ? clean.split('.').pop() : clean;
    const shortLower = shortName.toLowerCase();
    const out = [...(symbolsByName.get(shortLower) || [])];
    if (shortName.startsWith('I') && shortName.length > 2 && /^[A-Z]/.test(shortName[1])) {
      out.push(...(symbolsByName.get(shortName.slice(1).toLowerCase()) || []));
    }
    if (/(?:Command|Event|Notification)$/.test(shortName)) {
      out.push(...(symbolsByName.get(`${shortName}handler`.toLowerCase()) || []));
    }
    if (callerFile && AMBIGUOUS_METHOD_NAMES.has(shortLower)) {
      return out.filter((s) => s.file === callerFile);
    }
    return out;
  }

  // 1. Inter-procedural Taint Tracing on targetFiles (cross-file, depth <= 6)
  const taintFindings = [];
  const seenTaint = new Set();
  const targetNorms = targetFiles.map((f) => f.replace(/\\/g, '/').replace(/^\.\//, ''));

  for (const relFile of targetNorms) {
    const syms = (symbolsByFile.get(relFile) || []).filter(
      (s) => (s.kind === 'func' || s.kind === 'method') && (s.params?.length > 0 || /controller|handler|service|route|endpoint|export|api/i.test(relFile + s.name))
    );

    for (const entry of syms) {
      const queue = [{ sym: entry, pathNames: [entry.name], depth: 0, sanitized: Boolean(entry.hasGuard) }];
      const visited = new Set([`${entry.file}:${entry.name.toLowerCase()}`]);

      while (queue.length > 0) {
        const cur = queue.shift();
        if (cur.depth >= 6) continue;
        const sanitizedHere = cur.sanitized || Boolean(cur.sym.hasGuard);

        for (const callee of cur.sym.calls || []) {
          if (BUILTIN_RECEIVER_RE.test(String(callee || '').trim())) continue;
          const bases = getCalleeBaseNames(callee);
          const isSanitizer = bases.some((b) => SANITIZER_NAME_RE.test(b));
          const nextSanitized = sanitizedHere || isSanitizer;

          const sinkMatch = bases.map((b) => sinkMap.get(b)).find(Boolean);
          if (sinkMatch && !nextSanitized && cur.depth >= 1) {
            const key = `${relFile}:${entry.line}:${sinkMatch.sinkType}`;
            if (!seenTaint.has(key)) {
              seenTaint.add(key);
              taintFindings.push({
                epistemic_class: 'FACT',
                axis_category: 'AUTH_SECURITY_INJECTION',
                pattern_id: 'TAINT_DATAFLOW_SINK',
                severity_hint: 0.93,
                source_ref: `${relFile}:${entry.line}`,
                symbol: entry.name,
                detail: `Cross-function flow ${[...cur.pathNames, callee].join(' -> ')} reaches ${sinkMatch.sinkType} without guard/sanitizer.`
              });
            }
          }

          for (const base of bases) {
            for (const nextSym of lookupCandidates(base, cur.sym.file)) {
              if (nextSym.kind !== 'func' && nextSym.kind !== 'method') continue;
              const vKey = `${nextSym.file}:${nextSym.name.toLowerCase()}`;
              if (visited.has(vKey)) continue;
              visited.add(vKey);
              queue.push({
                sym: nextSym,
                pathNames: [...cur.pathNames, nextSym.name],
                depth: cur.depth + 1,
                sanitized: nextSanitized
              });
            }
          }
        }
      }
    }
  }

  // 2. Caller-Guard Verification (suppresses false TOCTOU when all external callers hold a transaction/lock)
  function isProtectedByAllCallers(symbolName, filePath) {
    const callers = resolveCallersForSymbol(symbolName, filePath);
    if (callers.length === 0) return { protected: false, callers: [] };
    for (const c of callers) {
      const body = readSymbolBody(cwd, fileLinesCache, c.file, c.line, c.endLine);
      if (!ATOMIC_CALLER_GUARD_RE.test(body)) {
        return { protected: false, callers };
      }
    }
    return { protected: true, callers };
  }

  // 3. Call-edge lookup between two symbols (direct or 2-hop)
  function findCallEdge(symA, symB) {
    if (!symA || !symB || symA === symB) return null;
    const shortA = symA.includes('.') ? symA.split('.').pop() : symA;
    const shortB = symB.includes('.') ? symB.split('.').pop() : symB;

    const reaches = (fromShort, toShort) => {
      const starts = lookupCandidates(fromShort);
      for (const st of starts) {
        const direct = (st.calls || []).flatMap(getCalleeBaseNames);
        if (direct.includes(toShort.toLowerCase())) return `${fromShort}->${toShort}`;
        for (const mid of direct) {
          for (const midSym of lookupCandidates(mid, st.file)) {
            const hop2 = (midSym.calls || []).flatMap(getCalleeBaseNames);
            if (hop2.includes(toShort.toLowerCase())) {
              return `${fromShort}->${midSym.name}->${toShort}`;
            }
          }
        }
      }
      return null;
    };

    return reaches(shortA, shortB) || reaches(shortB, shortA);
  }

  // 4. Compact blast radius context (top 2 highest-caller symbols)
  const rawContext = [];
  for (const relFile of targetNorms) {
    for (const s of symbolsByFile.get(relFile) || []) {
      if (s.kind !== 'func' && s.kind !== 'method') continue;
      const callers = resolveCallersForSymbol(s.name, relFile);
      if (callers.length === 0) continue;
      const distinctFiles = [...new Set(callers.map((c) => c.file))];
      const shortLower = s.name.toLowerCase();
      const definingFiles = new Set((symbolsByName.get(shortLower) || []).map((d) => d.file));
      const ambiguous = shortLower.length <= 2 || FRAMEWORK_MEMBER_NAMES.has(shortLower) || AMBIGUOUS_METHOD_NAMES.has(shortLower) || definingFiles.size > 1;
      const moduleCounts = new Map();
      for (const f of distinctFiles) {
        const mod = f.split('/').slice(0, 2).join('/');
        moduleCounts.set(mod, (moduleCounts.get(mod) || 0) + 1);
      }
      rawContext.push({
        symbol: s.name,
        callers_count: callers.length,
        resolution: ambiguous ? 'name-only' : 'unique-name',
        impacted_files_total: distinctFiles.length,
        impacted_modules: [...moduleCounts.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([module, files]) => ({ module, files })),
        is_god_node: !ambiguous && callers.length >= 6
      });
    }
  }
  const graphContext = rawContext
    .sort((a, b) => (a.resolution === 'name-only') - (b.resolution === 'name-only') || b.callers_count - a.callers_count)
    .slice(0, 2);

  return {
    enabled: true,
    taintFindings,
    graphContext,
    isProtectedByAllCallers,
    findCallEdge
  };
}
