// Smart Test Runner Condenser: strips verbose passing test output,
// isolates failed tests, assertion messages, and stack traces.

import fs from "node:fs";
import path from "node:path";
import cp from "node:child_process";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { extractFileSymbols } from "./symbol-cache.mjs";

const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const SEARCH_CMD_RE = /(?:^|[;&|]\s*)(?:grep|egrep|fgrep|rg|ripgrep)\b/i;
const FAIL_TEST_CMD_RE = /\b(dotnet\s+(?:test|build)|msbuild|pytest|python3?\s+-m\s+pytest|npm\s+(?:test|run\s+(?:test|build))|pnpm\s+(?:test|run\s+test)|yarn\s+test|vitest|jest|node\s+--test|go\s+(?:test|build)|cargo\s+(?:test|build|check)|tsc)\b/i;
const SOURCE_CODE_EXT_RE = /\.(cs|vb|fs|ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|rb|php|swift|c|cc|cpp|cxx|h|hpp)$/i;
const ROLE_RANK = { error: 0, test: 1, frame: 2 };

function clampNum(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function resolveInnermostSymbol(syms, lineNo) {
  let best = null;
  let bestSpan = Infinity;
  for (const s of syms || []) {
    const start = Number(s.line);
    const end = Number(s.endLine || s.line);
    if (start <= lineNo && end >= lineNo) {
      const span = end - start;
      if (span < bestSpan) {
        bestSpan = span;
        best = s.name || null;
      }
    }
  }
  return best;
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildWorkspacePrefixes(root) {
  const slashRoot = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const rawSet = new Set([
    `${pathToFileURL(root).href.replace(/\/+$/, "")}/`,
    `file:///${slashRoot.replace(/^\/+/, "")}/`,
    `${slashRoot}/`,
  ]);
  if (root.includes("\\")) {
    rawSet.add(`${root.replace(/\\+$/, "")}\\`);
  }
  const flags = process.platform === "win32" ? "gi" : "g";
  return [...rawSet]
    .sort((a, b) => b.length - a.length)
    .map((p) => new RegExp(`(^|[\\s("',=])${escapeRegExp(p)}`, flags));
}

export function parseSourceLocations(output, { workspaceRoot = process.cwd(), deadlineMs = null, maxLineLength = 2048 } = {}) {
  const rawOutput = String(output || "");
  const root = path.resolve(workspaceRoot);
  const wsPrefixes = buildWorkspacePrefixes(root);
  const found = new Map();
  const add = (raw, line, column, framework, role) => {
    const ln = Number(line);
    if (!raw || !Number.isFinite(ln) || ln <= 0) return;
    let file = String(raw).trim().replace(/^file:\/\//i, "");
    try { file = decodeURIComponent(file); } catch {}
    // Strip leading slash before Windows drive letter (file:///C:/...)
    if (/^\/[A-Za-z]:[\\/]/.test(file)) file = file.slice(1);
    if (!path.isAbsolute(file)) file = path.resolve(root, file);
    const abs = path.resolve(file);
    const rel = path.relative(root, abs);
    if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) || /(^|[\\/])node_modules([\\/]|$)/i.test(rel)) return;
    const normRel = rel.split(path.sep).join("/");
    const col = column ? Number(column) : null;
    const key = `${normRel}:${ln}`;
    const existing = found.get(key);
    const nextRole = /\b(?:test|spec)/i.test(normRel) && role === "frame" ? "test" : role;
    if (!existing || (ROLE_RANK[nextRole] ?? 9) < (ROLE_RANK[existing.role] ?? 9)) {
      const item = { file: normRel, line: ln, framework, role: nextRole };
      if (col && Number.isFinite(col)) item.column = col;
      found.set(key, item);
    }
  };
  let pos = 0;
  let lineIdx = 0;
  const totalLen = rawOutput.length;
  while (pos <= totalLen) {
    if (deadlineMs !== null && (lineIdx & 7) === 0 && performance.now() > deadlineMs) break;
    const nl = rawOutput.indexOf("\n", pos);
    const end = nl === -1 ? totalLen : nl;
    let l = rawOutput.slice(pos, Math.min(end, pos + maxLineLength));
    pos = nl === -1 ? totalLen + 1 : nl + 1;
    lineIdx++;
    if (!l || l.length < 4) continue;
    l = l.replace(ANSI_RE, "");
    if (!/:\d+|\(\d+,\d+\)|\bline\s+\d+/i.test(l)) continue;
    for (const prefixRe of wsPrefixes) {
      l = l.replace(prefixRe, "$1./");
    }
    let m;
    if ((m = l.match(/(?<=^|[\s("',=])((?:\.\/|file:\/\/\/?|[A-Za-z]:[\\/])[\w./\\ %+-]+\.(?:cs|vb|fs|tsx?|jsx?|m?js|cjs)|[\w./\\-]+\.(?:cs|vb|fs|tsx?|jsx?|m?js|cjs))\((\d+),(\d+)\)/i))) {
      const fw = /\.(?:cs|vb|fs)$/i.test(m[1]) ? "dotnet" : "tsc";
      add(m[1], m[2], m[3], fw, "error");
    }
    if ((m = l.match(/\bin\s+((?:\.\/|file:\/\/\/?|[A-Za-z]:[\\/])[\w./\\ %+-]+\.(?:cs|vb|fs)|[\w./\\-]+\.(?:cs|vb|fs)):line\s+(\d+)/i))) {
      add(m[1], m[2], null, "dotnet", "frame");
    }
    if ((m = l.match(/File\s+["']([^"']+)["'],\s*line\s+(\d+)/i))) {
      add(m[1], m[2], null, "pytest", "frame");
    }
    if ((m = l.match(/(?:at\s+[^\n(]{0,120}\(|(?<=^|[\s("',=]))((?:file:\/\/\/?|\.?\/|[A-Za-z]:[\\/])[\w./\\ %+-]+\.(?:m?js|cjs|tsx?|jsx?)|[\w./\\-]+\.(?:m?js|cjs|tsx?|jsx?)):(\d+)(?::(\d+))?\)?/i))) {
      add(m[1], m[2], m[3], "node", /:\s*error\b|SyntaxError|TypeError|AssertionError/i.test(l) ? "error" : "frame");
    }
    if ((m = l.match(/(?:-->|panicked at[^\n,]{0,120},)\s*((?:\.\/|file:\/\/\/?|[A-Za-z]:[\\/])[\w./\\ %+-]+\.rs|[\w./\\-]+\.rs):(\d+):(\d+)/i))) {
      add(m[1], m[2], m[3], "rust", "error");
    }
    if ((m = l.match(/(?<=^|[\s("',=])((?:\.\/|file:\/\/\/?|[A-Za-z]:[\\/])[\w./\\ %+-]+\.go|[\w./\\-]+\.go):(\d+):(\d+)/i))) {
      add(m[1], m[2], m[3], "go", "error");
    }
    if ((m = l.match(/(?:(?<=^|[\s("',=])|FAILED\s+)((?:\.\/|file:\/\/\/?|[A-Za-z]:[\\/])[\w./\\ %+-]+\.(?:py|tsx?|jsx?|m?js|cjs|cs|go|rs)|[\w./\\-]+\.(?:py|tsx?|jsx?|m?js|cjs|cs|go|rs)):(\d+)(?::(\d+))?/i))) {
      const fw = /\.py$/i.test(m[1]) ? "pytest" : /\.rs$/i.test(m[1]) ? "rust" : /\.go$/i.test(m[1]) ? "go" : /\.cs$/i.test(m[1]) ? "dotnet" : "test";
      const role = /^(?:FAILED|ERROR)/i.test(l.trim()) || /\b(?:error|assert|fail)\b/i.test(l) ? "error" : "frame";
      add(m[1], m[2], m[3], fw, role);
    }
  }
  return [...found.values()].sort((a, b) => (ROLE_RANK[a.role] ?? 9) - (ROLE_RANK[b.role] ?? 9));
}

export function enrichFailureContext(output, opts = {}) {
  const root = path.resolve(opts.workspaceRoot || process.cwd());
  const maxSnippets = clampNum(opts.maxSnippets, 3, 0, 20);
  const maxLinesPerSnippet = clampNum(opts.maxLinesPerSnippet, 12, 1, 80);
  const maxTotalBytes = clampNum(opts.maxTotalBytes, 4096, 0, 32768);
  const includeSnippets = opts.includeSnippets === true;
  const maxLocations = clampNum(opts.maxLocations ?? Math.max(maxSnippets, 8), 8, 1, 32);
  const locs = parseSourceLocations(output, { workspaceRoot: root }).slice(0, maxLocations);
  const symsByFile = new Map();
  const rowsByFile = new Map();
  let remainingBytes = maxTotalBytes;
  let snippetCount = 0;

  const matches = locs.map((loc) => {
    let symbol = null;
    let snippet;
    const abs = path.join(root, loc.file);
    if (SOURCE_CODE_EXT_RE.test(loc.file)) {
      if (!symsByFile.has(abs)) {
        let syms = [];
        let rows = null;
        try {
          const st = fs.statSync(abs);
          if (st.size <= 2_000_000) {
            const src = fs.readFileSync(abs, "utf8");
            if (!src.includes("\0")) {
              syms = extractFileSymbols(src);
              if (includeSnippets) rows = src.split(/\r?\n/);
            }
          }
        } catch {}
        symsByFile.set(abs, syms);
        rowsByFile.set(abs, rows);
      }
      symbol = resolveInnermostSymbol(symsByFile.get(abs), loc.line);
      const rows = rowsByFile.get(abs);
      if (includeSnippets && rows && snippetCount < maxSnippets && remainingBytes > 0) {
        const start = Math.max(0, loc.line - 1);
        const candidate = rows.slice(start, start + maxLinesPerSnippet).join("\n");
        const size = Buffer.byteLength(candidate, "utf8");
        if (size > 0 && size <= remainingBytes) {
          snippet = candidate;
          remainingBytes -= size;
          snippetCount++;
        }
      }
    }
    const address = `${loc.file}:${loc.line}${symbol ? `::${symbol}` : ""}`;
    return { ...loc, symbol, address, ...(snippet !== undefined ? { snippet } : {}) };
  });

  const text = matches
    .map((m) => (m.snippet ? `${m.address}\n${m.snippet}` : m.address))
    .join("\n");
  return { matches, text };
}

/**
 * Isolated synchronous PostToolUse helper (Pillar 3).
 * Emits compact `additionalContext` mappings (`path:line -> Symbol`) for grep/rg
 * or failing test/build outputs without ever rewriting raw stdout/stderr.
 */
export function buildSymbolContextForShell({ command = "", output = "", workspaceRoot = process.cwd(), cfg = null, exitCode = null } = {}) {
  const hookCfg = cfg?.hooks;
  if (hookCfg?.postToolSymbolContext !== true) return null;
  const cmd = String(command || "");
  const out = String(output || "");
  if (!cmd || !out.trim()) return null;

  const isSearch = SEARCH_CMD_RE.test(cmd);
  const isTestOrBuild = FAIL_TEST_CMD_RE.test(cmd);
  if (!isSearch && !isTestOrBuild) return null;
  if (!isSearch) {
    const failed =
      (typeof exitCode === "number" && exitCode !== 0) ||
      /\b(FAIL(?:ED)?|error\s+[A-Z]+\d+|Traceback \(most recent call last\)|panicked at|AssertionError)\b/i.test(out);
    if (!failed) return null;
  }

  const maxLocations = clampNum(hookCfg.maxLocations, 8, 1, 32);
  const maxContextBytes = clampNum(hookCfg.maxContextBytes, 2048, 64, 8192);
  const maxLatencyMs = clampNum(hookCfg.maxLatencyMs, 10, 1, 200);
  const t0 = performance.now();

  const locs = parseSourceLocations(out, { workspaceRoot, deadlineMs: t0 + maxLatencyMs });
  if (locs.length === 0 || locs.length > maxLocations) return null;
  if (performance.now() - t0 > maxLatencyMs) return null;

  const root = path.resolve(workspaceRoot);
  const symsByFile = new Map();
  const lines = [];
  for (const loc of locs) {
    if (performance.now() - t0 > maxLatencyMs) return null;
    if (!SOURCE_CODE_EXT_RE.test(loc.file)) continue;
    const abs = path.join(root, loc.file);
    if (!symsByFile.has(abs)) {
      let syms = [];
      try {
        const st = fs.statSync(abs);
        if (st.size <= 2_000_000) {
          const src = fs.readFileSync(abs, "utf8");
          if (!src.includes("\0")) syms = extractFileSymbols(src);
        }
      } catch {}
      symsByFile.set(abs, syms);
    }
    const sym = resolveInnermostSymbol(symsByFile.get(abs), loc.line);
    if (sym) lines.push(`${loc.file}:${loc.line} -> ${sym}`);
  }

  if (lines.length === 0) return null;
  if (performance.now() - t0 > maxLatencyMs) return null;
  const text = `[z-token symbols]\n${lines.join("\n")}`;
  if (Buffer.byteLength(text, "utf8") > maxContextBytes) return null;
  return text;
}

export function compactTestLog(rawOutput, opts = {}) {
  const cleanOutput = String(rawOutput || "").replace(/\x1b\[[0-9;]*m/g, "");
  const lines = cleanOutput.split(/\r?\n/);
  const failures = [];
  const failureByKey = new Map();
  let currentFailure = null;
  let totalPassed = 0;
  let totalFailed = 0;
  let totalSkipped = 0;
  let duration = "";
  let sawFailureSignal = false;
  let goVerbosePassed = 0;
  let goVerboseFailed = 0;
  let goVerboseSkipped = 0;
  let goPkgPassed = 0;
  let nodeTestSeen = false;
  let nodePass = 0;
  let nodeFail = 0;
  let nodeSkipped = 0;
  let cargoSeen = false;

  const normalizeFailureKey = (name) => name.trim().replace(/\s+/g, " ").toLowerCase();

  const startOrFocusFailure = (name, initialError = "") => {
    const cleanName = name.trim();
    const key = normalizeFailureKey(cleanName);
    let entry = failureByKey.get(key);
    if (!entry) {
      // Merge pytest `___ test_name ___` header with subsequent `FAILED path::test_name`
      const shortName = cleanName.includes("::") ? cleanName.split("::").pop().trim().toLowerCase() : null;
      if (shortName && failureByKey.has(shortName)) {
        entry = failureByKey.get(shortName);
        failureByKey.delete(shortName);
        entry.name = cleanName;
        failureByKey.set(key, entry);
      } else {
        entry = { name: cleanName, errorLines: [], stackLines: [] };
        failureByKey.set(key, entry);
        failures.push(entry);
      }
    }
    if (initialError && !entry.errorLines.includes(initialError)) {
      entry.errorLines.push(initialError);
    }
    currentFailure = entry;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^failures:$/.test(trimmed) || /^={3,}$/.test(trimmed) || /^={3,}\s+short test summary info\s+={3,}$/i.test(trimmed)) {
      currentFailure = null;
      continue;
    }

    // dotnet test / vstest summary match
    const dotnetSummary = trimmed.match(/(?:Passed|Failed)!\s*-\s*Failed:\s*(\d+),\s*Passed:\s*(\d+)(?:,\s*Skipped:\s*(\d+))?.*Total:\s*(\d+)(?:,\s*Duration:\s*([^\]\r\n]+))?/i);
    if (dotnetSummary) {
      currentFailure = null;
      totalFailed = parseInt(dotnetSummary[1], 10);
      totalPassed = parseInt(dotnetSummary[2], 10);
      totalSkipped = parseInt(dotnetSummary[3] || "0", 10);
      duration = (dotnetSummary[5] || "").trim();
      if (totalFailed > 0) sawFailureSignal = true;
      continue;
    }

    // jest / npm test summary match
    const jestSummary = trimmed.match(/Tests:\s*(?:(\d+)\s*failed,)?\s*(?:(\d+)\s*passed,)?\s*(\d+)\s*total/i);
    if (jestSummary) {
      currentFailure = null;
      totalFailed = parseInt(jestSummary[1] || "0", 10);
      totalPassed = parseInt(jestSummary[2] || "0", 10);
      if (totalFailed > 0) sawFailureSignal = true;
      continue;
    }

    // vitest summary match: "Tests  1 failed | 4 passed | 1 skipped (6)"
    const vitestSummary = trimmed.match(/^Tests\s+(?:(\d+)\s+failed\s*\|\s*)?(?:(\d+)\s+passed)?(?:\s*\|\s*(\d+)\s+skipped)?\s*\((\d+)\)$/);
    if (vitestSummary && (vitestSummary[1] || vitestSummary[2] || vitestSummary[3])) {
      currentFailure = null;
      totalFailed = parseInt(vitestSummary[1] || "0", 10);
      totalPassed = parseInt(vitestSummary[2] || "0", 10);
      totalSkipped = parseInt(vitestSummary[3] || "0", 10);
      if (totalFailed > 0) sawFailureSignal = true;
      continue;
    }

    const vitestDuration = trimmed.match(/^Duration\s+([\d.]+\s*m?s)\b/);
    if (vitestDuration) {
      currentFailure = null;
      duration = vitestDuration[1];
      continue;
    }

    // node:test (spec / TAP) counters
    const nodePassMatch = trimmed.match(/^(?:ℹ|#)\s*pass\s+(\d+)$/);
    if (nodePassMatch) {
      currentFailure = null;
      nodeTestSeen = true;
      nodePass = parseInt(nodePassMatch[1], 10);
      continue;
    }
    const nodeFailMatch = trimmed.match(/^(?:ℹ|#)\s*fail\s+(\d+)$/);
    if (nodeFailMatch) {
      currentFailure = null;
      nodeTestSeen = true;
      nodeFail = parseInt(nodeFailMatch[1], 10);
      if (nodeFail > 0) sawFailureSignal = true;
      continue;
    }
    const nodeSkipMatch = trimmed.match(/^(?:ℹ|#)\s*skipped\s+(\d+)$/);
    if (nodeSkipMatch) {
      currentFailure = null;
      nodeTestSeen = true;
      nodeSkipped = parseInt(nodeSkipMatch[1], 10);
      continue;
    }
    const nodeDurMatch = trimmed.match(/^(?:ℹ|#)\s*duration_ms\s+([\d.]+)$/);
    if (nodeDurMatch) {
      currentFailure = null;
      duration = `${nodeDurMatch[1]} ms`;
      continue;
    }
    if (/^(?:ℹ|#)\s*(?:tests|suites|cancelled|todo)\s+\d+$/.test(trimmed)) {
      currentFailure = null;
      continue;
    }

    // cargo test summary (accumulate across multiple test binaries)
    const cargoSummary = trimmed.match(/^test result:\s*(ok|FAILED)\.\s*(\d+)\s+passed;\s*(\d+)\s+failed;\s*(\d+)\s+ignored/);
    if (cargoSummary) {
      currentFailure = null;
      cargoSeen = true;
      totalPassed += parseInt(cargoSummary[2], 10);
      totalFailed += parseInt(cargoSummary[3], 10);
      totalSkipped += parseInt(cargoSummary[4], 10);
      if (cargoSummary[1] === "FAILED") sawFailureSignal = true;
      continue;
    }

    // pytest summary line (strip leading/trailing =)
    const pytestStripped = trimmed.replace(/^=+\s*|\s*=+$/g, "");
    if (/\bin\s+[\d.]+s\b/.test(pytestStripped) && /\b\d+\s+(?:failed|passed|skipped|errors?)\b/i.test(pytestStripped)) {
      currentFailure = null;
      const pFailed = pytestStripped.match(/\b(\d+)\s+failed\b/i);
      const pErrors = pytestStripped.match(/\b(\d+)\s+errors?\b/i);
      const pPassed = pytestStripped.match(/\b(\d+)\s+passed\b/i);
      const pSkipped = pytestStripped.match(/\b(\d+)\s+skipped\b/i);
      const pDur = pytestStripped.match(/\bin\s+([\d.]+s)\b/);
      totalFailed = (pFailed ? parseInt(pFailed[1], 10) : 0) + (pErrors ? parseInt(pErrors[1], 10) : 0);
      totalPassed = pPassed ? parseInt(pPassed[1], 10) : 0;
      totalSkipped = pSkipped ? parseInt(pSkipped[1], 10) : 0;
      if (pDur) duration = pDur[1];
      if (totalFailed > 0) sawFailureSignal = true;
      continue;
    }

    // go test verbose status & package summaries
    if (/^\s*--- PASS:\s+(\S+)/.test(line)) {
      currentFailure = null;
      goVerbosePassed++;
      continue;
    }
    if (/^\s*--- SKIP:\s+(\S+)/.test(line)) {
      currentFailure = null;
      goVerboseSkipped++;
      continue;
    }
    const goFail = line.match(/^\s*--- FAIL:\s+(\S+)/);
    if (goFail) {
      goVerboseFailed++;
      sawFailureSignal = true;
      startOrFocusFailure(goFail[1]);
      continue;
    }
    if (/^ok\s+\S+\s+(?:[\d.]+s|\(cached\))/.test(trimmed)) {
      currentFailure = null;
      goPkgPassed++;
      continue;
    }
    if (/^FAIL\t\S+/.test(line)) {
      currentFailure = null;
      sawFailureSignal = true;
      continue;
    }

    // dotnet test failure header
    const failHeader = line.match(/^\s*(?:\[FAILED\]|Failed)\s+([A-Za-z0-9_.]+)(?:\s*\[.*\])?/);
    if (failHeader) {
      startOrFocusFailure(failHeader[1]);
      continue;
    }

    // jest failure header
    const jestFail = line.match(/^\s*●\s+(.+)/);
    if (jestFail) {
      startOrFocusFailure(jestFail[1]);
      continue;
    }

    // node:test spec & TAP failure headers
    const nodeSpecFail = line.match(/^\s*✖\s+(.+?)(?:\s+\([\d.]+m?s\))?$/);
    if (nodeSpecFail) {
      if (/^failing tests:?$/i.test(nodeSpecFail[1].trim())) {
        currentFailure = null;
      } else {
        sawFailureSignal = true;
        startOrFocusFailure(nodeSpecFail[1]);
      }
      continue;
    }
    const nodeTapFail = line.match(/^\s*not ok\s+\d+\s*-\s*(.+)$/);
    if (nodeTapFail) {
      sawFailureSignal = true;
      startOrFocusFailure(nodeTapFail[1]);
      continue;
    }

    // vitest failure headers
    const vitestFailBlock = line.match(/^\s*FAIL\s+(.+\s+>\s+.+)$/);
    if (vitestFailBlock) {
      sawFailureSignal = true;
      startOrFocusFailure(vitestFailBlock[1]);
      continue;
    }
    const vitestCrossFail = line.match(/^\s*[×✕]\s+(.+?)(?:\s+\d+\s*m?s)?$/);
    if (vitestCrossFail) {
      sawFailureSignal = true;
      startOrFocusFailure(vitestCrossFail[1]);
      continue;
    }

    // pytest failure headers
    const pytestFailLine = trimmed.match(/^FAILED\s+(\S+)(?:\s+-\s+(.+))?$/);
    if (pytestFailLine) {
      sawFailureSignal = true;
      startOrFocusFailure(pytestFailLine[1], pytestFailLine[2] ? pytestFailLine[2].trim() : "");
      continue;
    }
    const pytestSectionFail = trimmed.match(/^_{3,}\s+(.+?)\s+_{3,}$/);
    if (pytestSectionFail) {
      startOrFocusFailure(pytestSectionFail[1]);
      continue;
    }

    // cargo test failure stdout block
    const cargoFailHeader = trimmed.match(/^----\s+(\S+)\s+stdout\s+----$/);
    if (cargoFailHeader) {
      sawFailureSignal = true;
      startOrFocusFailure(cargoFailHeader[1]);
      continue;
    }

    // Error message / stack trace in active failure
    if (currentFailure) {
      if (/^\s*at\s+/.test(line) || /^\s*Stack Trace:/.test(line)) {
        if (currentFailure.stackLines.length < 5) {
          currentFailure.stackLines.push(trimmed);
        }
      } else if (
        /^\s*(?:Error:|error:|Assert\.|AssertionError|Expected|Actual|Received|Message:|operator:|code:|left:|right:|thread\s+'.*'\s+panicked|assertion\b|[-+]\s+(?:Expected|Received))/i.test(line) ||
        /^E\s+/.test(trimmed) ||
        /^>\s+/.test(trimmed) ||
        /^\s*\S+_test\.go:\d+:\s*/.test(line)
      ) {
        if (currentFailure.errorLines.length < 6 && !currentFailure.errorLines.includes(trimmed)) {
          currentFailure.errorLines.push(trimmed);
        }
      } else if (trimmed.length > 0 && currentFailure.errorLines.length < 3 && !currentFailure.errorLines.includes(trimmed)) {
        currentFailure.errorLines.push(trimmed);
      }
    }
  }

  if (nodeTestSeen && totalPassed === 0 && totalFailed === 0 && !cargoSeen) {
    totalPassed = nodePass;
    totalFailed = nodeFail;
    totalSkipped = nodeSkipped;
  } else if (totalPassed === 0 && totalFailed === 0 && !cargoSeen) {
    if (goVerbosePassed > 0 || goVerboseFailed > 0 || goVerboseSkipped > 0) {
      totalPassed = goVerbosePassed;
      totalFailed = goVerboseFailed;
      totalSkipped = goVerboseSkipped;
    } else if (goPkgPassed > 0) {
      totalPassed = goPkgPassed;
    }
  }

  const exitFailed = typeof opts.exitCode === "number" && opts.exitCode !== 0;

  // Synthesize concise report
  const output = [];
  const total = totalPassed + totalFailed + totalSkipped;

  if (totalFailed === 0 && failures.length === 0 && !exitFailed && !sawFailureSignal) {
    output.push(`✅ ALL TESTS PASSED: ${totalPassed} passed, 0 failed${totalSkipped ? `, ${totalSkipped} skipped` : ""}${duration ? ` (${duration})` : ""}`);
    return {
      text: output.join("\n"),
      passed: true,
      totalPassed,
      totalFailed: 0,
      totalSkipped
    };
  }

  if (totalFailed === 0 && failures.length === 0) {
    const tail = lines.map((l) => l.trim()).filter(Boolean).slice(-12);
    const reason = exitFailed ? `exit ${opts.exitCode}` : "failure signal detected";
    output.push(`❌ TESTS FAILED (${reason}, ${totalPassed} passed)\n`);
    if (tail.length) {
      output.push(...tail.map((l) => `  ${l}`));
    }
    return {
      text: output.join("\n").trim(),
      passed: false,
      totalPassed,
      totalFailed: 1,
      totalSkipped,
      failures
    };
  }

  const failCount = totalFailed || failures.length;
  output.push(`❌ ${failCount} FAILED, ${totalPassed} PASSED (${total || failCount + totalPassed} total${duration ? `, ${duration}` : ""})\n`);

  for (const f of failures.slice(0, 10)) {
    output.push(`[FAILED] ${f.name}`);
    if (f.errorLines.length) {
      output.push(`  ${f.errorLines.join("\n  ")}`);
    }
    if (f.stackLines.length) {
      output.push(`  ${f.stackLines.slice(0, 2).join("\n  ")}`);
    }
    output.push("");
  }

  if (failures.length > 10) {
    output.push(`... and ${failures.length - 10} more failing tests (see full test.log)`);
  }

  return {
    text: output.join("\n").trim(),
    passed: false,
    totalPassed,
    totalFailed: failCount,
    totalSkipped,
    failures
  };
}

export function runTests(opts = {}) {
  const cwd = path.resolve(opts.project || opts.cwd || process.cwd());
  const logDir = path.join(cwd, ".zero-token");
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, "test.log");

  // Detect runner
  let cmd = "dotnet";
  let args = ["test", "--no-restore", "-v:q", "--logger", "console;verbosity=normal"];

  const hasPackageJson = fs.existsSync(path.join(cwd, "package.json"));
  const hasDotnet = fs.readdirSync(cwd).some(f => /\.(sln|csproj|fsproj)$/i.test(f));

  if (hasPackageJson && !hasDotnet) {
    cmd = process.platform === "win32" ? "npm.cmd" : "npm";
    args = ["test", "--", "--silent"];
  }

  if (opts.filter) {
    args.push("--filter", opts.filter);
  }

  try {
    const res = cp.spawnSync(cmd, args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"]
    });

    const raw = (res.stdout || "") + "\n" + (res.stderr || "");
    fs.writeFileSync(logFile, raw, "utf8");

    const compacted = compactTestLog(raw, { exitCode: res.status ?? 0 });
    return {
      text: compacted.text,
      passed: compacted.passed,
      exitCode: res.status ?? 0,
      logFile: path.relative(process.cwd(), logFile)
    };
  } catch (err) {
    return {
      text: `Test runner failed to execute: ${err.message}`,
      passed: false,
      exitCode: 1,
      logFile
    };
  }
}
