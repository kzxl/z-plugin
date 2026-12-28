// Outline and search over the shared filesystem layer.
//
// - search() is language-agnostic: text search over every non-binary file under
//   the target, honouring .gitignore, with a short-TTL file index and an LRU
//   text cache.
// - outline() is heuristic, not a parser. It recognises declaration shapes for
//   C-family, JS/TS, Python, Ruby, PHP, Go, Rust, Swift/Kotlin, Scala, Dart,
//   shell, Lua, Perl and SQL. False negatives are expected for exotic syntax;
//   the caller can always fall back to Read with offset/limit.
// - readSymbol() provides One-Shot Method Inspection backed by persistent,
//   prefix-sharded symbol cache (.z-plugin/cache/symbols/xx.json) with sub-ms retrieval.

import fs from "node:fs";
import path from "node:path";
import { DEFAULT_CONFIG } from "./config.mjs";
import { collectFiles, readTextWithMeta } from "./fsindex.mjs";
import {
  lookupSymbol,
  storeSymbolsForFile,
  flushDirtyBuckets,
  extractFileSymbols,
  maskSourceCode,
  foldSignatureLines,
  indexWorkspace,
  getCacheStats,
  clearCache,
  tracePath,
  getCallers,
  getBlastRadius,
  traceDataFlow,
} from "./symbol-cache.mjs";
import {
  buildRepoMap,
  generateMermaidGraph,
  formatRepoMapL0,
} from "./repo-map.mjs";

export {
  lookupSymbol,
  storeSymbolsForFile,
  flushDirtyBuckets,
  extractFileSymbols,
  maskSourceCode,
  foldSignatureLines,
  indexWorkspace,
  getCacheStats,
  clearCache,
  tracePath,
  getCallers,
  getBlastRadius,
  traceDataFlow,
  buildRepoMap,
  generateMermaidGraph,
  formatRepoMapL0,
};

const CODE_EXT = new Set([
  ".cs", ".fs", ".vb", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ".java", ".kt", ".kts", ".scala", ".groovy", ".py", ".rb", ".php",
  ".go", ".rs", ".swift", ".c", ".h", ".cpp", ".cc", ".cxx", ".hpp", ".hh",
  ".m", ".mm", ".lua", ".pl", ".pm", ".r", ".jl", ".dart", ".ex", ".exs",
  ".erl", ".hrl", ".hs", ".clj", ".cljs", ".sh", ".bash", ".zsh", ".ps1", ".psm1",
  ".sql", ".vue", ".svelte", ".astro", ".zig", ".nim", ".sol",
  ".tf", ".hcl", ".proto", ".graphql", ".gql", ".xaml",
]);

// ---------------------------------------------------------------- outline

const COMMENT_RE = /^\s*(?:\/\/|#(?!\[)|--|\*|\/\*|<!--)/;
const CONTROL_RE = /^\s*(?:if|for|while|switch|catch|return|new|using|lock|foreach|do|else|try|throw|await|yield|case|default|break|continue|goto|sizeof|typeof|nameof|assert|raise|pass|del|import|from|require|include|echo|print|puts)\b/;

const PATTERNS = [
  { kind: "ns", re: /^\s*(?:namespace|package|module|defmodule)\s+[A-Za-z_$@]/ },
  {
    kind: "type",
    re: /^\s*(?:\[[^\]]*\]\s*)*(?:(?:public|private|protected|internal|static|sealed|abstract|partial|readonly|async|virtual|override|new|extern|unsafe|const|event|required|file|scoped|ref|pub|export|default|declare|inline|final|open|data|value|case|actor)\s+)*(?:class|interface|struct|enum|record|delegate|trait|impl|object|protocol|contract|extension|union|type)\b/,
  },
  {
    kind: "func",
    re: /^\s*(?:(?:export|default|pub(?:\([^)]*\))?|async|static|inline|unsafe|extern|public|private|protected|internal|local|constexpr|virtual|override)\s+)*(?:function|def|defp|defn|func|fun|fn|sub|proc|method|constructor|task)\b/,
  },
  { kind: "sql", re: /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?(?:TABLE|PROCEDURE|PROC|FUNCTION|VIEW|INDEX|TRIGGER|TYPE|SCHEMA|DATABASE)\b/i },
  {
    kind: "func",
    re: /^\s*(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*(?:\s*:\s*[^=]+)?\s*=\s*(?:async\s*)?(?:function\b|class\b|[A-Za-z_$][\w$]*\s*=>|(?:<[^>]+>\s*)?\(.*\)\s*(?::\s*[^=]+)?=>)/,
  },
  { kind: "func", re: /^\s*(?:function\s+[A-Za-z_][\w-]*|[A-Za-z_][\w-]*\s*\(\)\s*\{)/ },
  {
    kind: "method",
    re: /^\s*(?:(?:public|private|protected|internal|static|sealed|abstract|partial|async|virtual|override|extern|unsafe|new|synchronized|final|native|default)\s+)+(?:[\w.:]+(?:<[\w\s,.<>[\]?():]+>)?(?:\[\]|\?)*)\s+[A-Za-z_]\w*\s*(?:<[\w\s,.<>[\]?():]+>)?\s*\(/,
  },
  {
    kind: "method",
    re: /^\s*(?:(?:public|private|protected|abstract|override|readonly|static|async)\s+)*(?:get\s+|set\s+)?[A-Za-z_$][\w$]*\s*(?:<[^;{}]+>\s*)?\(.*\)\s*(?::\s*[^;={]+(?:\{|;)|\{)/,
  },
  {
    kind: "prop",
    re: /^\s*(?:(?:public|private|protected|internal|static|readonly|virtual|override|required|lateinit|const)\s+)+(?:[\w.]+(?:<[\w\s,.<>[\]?]+>)?(?:\[\]|\?)?)\s+[A-Za-z_]\w*\s*(?::\s*[\w<>[\],.?]+)?\s*(?:=|\{\s*(?:get|set|init))/,
  },
  {
    kind: "func",
    re: /^\s*(?:[\w:*&<>,[\].]+\s+)+[*&]?\s*[A-Za-z_]\w*\s*\([^;{}]*\)\s*(?:const)?\s*\{?\s*$/,
  },
];

function symbolKind(line) {
  if (!line.trim()) return null;
  if (COMMENT_RE.test(line)) return null;
  if (CONTROL_RE.test(line)) return null;
  for (const p of PATTERNS) if (p.re.test(line)) return p.kind;
  return null;
}

function updateSigBalance(maskedLine, state) {
  const cleaned = maskedLine.replace(/=>|->|<=|>=/g, "  ");
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === "(") state.paren++;
    else if (ch === ")") state.paren = Math.max(0, state.paren - 1);
    else if (ch === "<") {
      const prev = i > 0 ? cleaned[i - 1] : " ";
      const next = i + 1 < cleaned.length ? cleaned[i + 1] : " ";
      if (prev !== " " || next !== " ") state.angle++;
    } else if (ch === ">" && state.angle > 0) {
      state.angle--;
    }
  }
}

function isSignatureContinuation(curMasked, nextMasked, isMultiline) {
  if (!nextMasked) return false;
  if (/^where\s+[A-Za-z_]\w*\s*:/.test(nextMasked)) return true;
  if (/^(?:extends|implements)\b/.test(nextMasked)) return true;
  if (/^:\s*[A-Za-z_$([{]/.test(nextMasked)) return true;
  if (/^=>/.test(nextMasked)) return true;
  if (/^,\s*[A-Za-z_]/.test(nextMasked)) return true;
  if (curMasked.endsWith(",") && /^[A-Za-z_][\w.<>,\s?]*$/.test(nextMasked)) return true;
  if (isMultiline && nextMasked === "{") return true;
  return false;
}

function foldOutlineSignature(rows, maskedRows, startIdx, maxFoldLines = 12, initialKind = null) {
  const firstMasked = (maskedRows[startIdx] || "").trim();
  if (!firstMasked || COMMENT_RE.test(firstMasked) || CONTROL_RE.test(firstMasked)) return null;

  const state = { paren: 0, angle: 0 };
  updateSigBalance(firstMasked, state);

  const braceIdx = firstMasked.indexOf("{");
  const parenIdx = firstMasked.indexOf("(");
  const angleIdx = firstMasked.indexOf("<");
  const openerIdx = parenIdx === -1 ? angleIdx : angleIdx === -1 ? parenIdx : Math.min(parenIdx, angleIdx);
  if (braceIdx !== -1 && (openerIdx === -1 || braceIdx < openerIdx)) {
    return null;
  }

  let endIdx = startIdx;
  const limit = Math.min(rows.length - 1, startIdx + maxFoldLines);
  let enteredMultiline = state.paren > 0 || state.angle > 0;

  if (!enteredMultiline && !initialKind && startIdx < limit && !/[{;]$/.test(firstMasked) && !firstMasked.includes("=>")) {
    const nextMasked = (maskedRows[startIdx + 1] || "").trim();
    const isSplitReturn =
      /^(?:(?:public|private|protected|internal|static|sealed|abstract|partial|async|virtual|override|extern|unsafe|export|pub)\s+)+[\w.<>,[\]\s?*&:]+$/.test(firstMasked) &&
      /^[A-Za-z_$][\w$]*\s*(?:<[^>]+>)?\s*\(/.test(nextMasked);
    const isSplitConst =
      /^(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*(?:\s*:\s*[^=]+)?\s*=\s*(?:async\s*)?$/.test(firstMasked) &&
      /^(?:async\s*)?(?:function\b|\(|<|[A-Za-z_$][\w$]*\s*=>)/.test(nextMasked);
    if (isSplitReturn || isSplitConst) {
      endIdx = startIdx + 1;
      enteredMultiline = true;
      updateSigBalance(nextMasked, state);
    }
  }

  if (enteredMultiline) {
    while ((state.paren > 0 || state.angle > 0) && endIdx < limit) {
      endIdx++;
      const mLine = (maskedRows[endIdx] || "").trim();
      updateSigBalance(mLine, state);
      if (state.paren === 0 && state.angle === 0 && /[{};]$/.test(mLine)) break;
    }
  }

  while (endIdx < limit && state.paren === 0 && state.angle === 0) {
    const curMasked = (maskedRows[endIdx] || "").trim();
    if (/[{};]$/.test(curMasked) || curMasked.includes("{")) break;
    if (curMasked.includes("=>") && (endIdx === startIdx || !/^\s*=>/.test(curMasked))) break;
    const nextMasked = (maskedRows[endIdx + 1] || "").trim();
    if (!isSignatureContinuation(curMasked, nextMasked, endIdx > startIdx || enteredMultiline)) break;
    endIdx++;
    updateSigBalance(nextMasked, state);
    while ((state.paren > 0 || state.angle > 0) && endIdx < limit) {
      endIdx++;
      updateSigBalance((maskedRows[endIdx] || "").trim(), state);
    }
  }

  if (endIdx === startIdx) return null;

  const rawParts = [];
  const maskedParts = [];
  for (let k = startIdx; k <= endIdx; k++) {
    const rawPart = rows[k].trim();
    const maskedPart = (maskedRows[k] || "").trim();
    if (rawPart) rawParts.push(rawPart);
    if (maskedPart) maskedParts.push(maskedPart);
  }
  return {
    combinedRaw: rawParts.join(" "),
    combinedMasked: maskedParts.join(" "),
    endSigIdx: endIdx,
  };
}

export function outline(target, opts = {}) {
  if (opts.symbol) {
    return readSymbol(target, opts.symbol, opts);
  }
  const maxFiles = opts.maxFiles ?? 10;
  const maxPerFile = opts.maxPerFile ?? 60;
  const legacyEncodings = opts.legacyEncodings ?? DEFAULT_CONFIG.search.legacyEncodings;
  const { files, error } = collectFiles(target, CODE_EXT, opts);
  if (error) return { text: error, stats: { files: 0, symbols: 0 } };
  if (files.length === 0) {
    return { text: `No source files under ${target}`, stats: { files: 0, symbols: 0 } };
  }

  const sized = files
    .map((f) => {
      try {
        return { f, stat: fs.statSync(f) };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.stat.size - a.stat.size);

  const selected = sized.slice(0, maxFiles);
  const lines = [];
  let symbols = 0;
  const workspaceRoot = opts.workspaceRoot ? path.resolve(opts.workspaceRoot) : process.cwd();

  for (const { f, stat } of selected) {
    const meta = readTextWithMeta(f, stat, { cacheMaxBytes: opts.cacheMaxBytes, legacyEncodings });
    if (!meta || meta.text === null) continue;
    const { text, encoding, legacy } = meta;
    const rows = text.split(/\r?\n/);
    const maskedRows = maskSourceCode(text).split(/\r?\n/);
    const rel = path.relative(process.cwd(), f) || f;
    const found = [];
    for (let i = 0; i < rows.length; i++) {
      const mLine = maskedRows[i] || "";
      if (!mLine.trim() || COMMENT_RE.test(mLine) || CONTROL_RE.test(mLine)) continue;
      const initialKind = symbolKind(mLine);
      const folded = foldOutlineSignature(rows, maskedRows, i, 12, initialKind);
      let kind = initialKind;
      let displayLine = rows[i].trim();
      let skipTo = i;
      if (folded && folded.endSigIdx > i) {
        const foldedKind = symbolKind(folded.combinedMasked);
        if (foldedKind || initialKind) {
          kind = initialKind || foldedKind;
          displayLine = folded.combinedRaw;
          skipTo = folded.endSigIdx;
        }
      }
      if (kind) {
        found.push(`${String(i + 1).padStart(5)}  ${displayLine.slice(0, 160)}`);
        i = skipTo;
      }
      if (found.length > maxPerFile) break;
    }
    if (found.length === 0) continue;
    symbols += found.length;
    lines.push(`${rel} (${rows.length} lines)${legacy ? ` [encoding: ${encoding}]` : ""}`);
    lines.push(...found.slice(0, maxPerFile));
    if (found.length > maxPerFile) lines.push(`      ... more symbols omitted`);
    lines.push("");

    // Prime symbol cache for outlined file with deferred disk flush
    try {
      const fileSyms = extractFileSymbols(text);
      if (fileSyms.length > 0) {
        storeSymbolsForFile(workspaceRoot, rel, fileSyms, stat.mtimeMs, { deferFlush: true });
      }
    } catch {}
  }

  try {
    flushDirtyBuckets(workspaceRoot);
  } catch {}

  const body = lines.join("\n").trimEnd();
  const skipped = sized.length - selected.length;
  const header =
    `Outline: ${selected.length} file(s), ${symbols} symbols` +
    (skipped > 0 ? `, ${skipped} smaller file(s) not shown (raise maxFiles)` : "");
  return { text: `${header}\n\n${body}`, stats: { files: selected.length, symbols } };
}

// ---------------------------------------------------------------- readSymbol (One-Shot Method Inspection)

function extractSymbolBody(fullPath, cleanSym, rows, declIdx, cachedEndLine = null) {
  // Scan backwards for decorators, attributes, doc comments, or multi-line access modifiers (up to 8 lines)
  let startIdx = declIdx;
  while (startIdx > 0 && declIdx - startIdx < 8) {
    const prev = rows[startIdx - 1].trim();
    if (/^\s*(?:\[[^\]]+\]|@\w+|(?:\/\/|#|\*|\/\*\*|\/\/\/))/.test(prev)) {
      startIdx--;
    } else if (/^\s*(?:(?:public|private|protected|internal|static|sealed|abstract|partial|async|virtual|override|extern|unsafe)\s+)/.test(prev)) {
      startIdx--;
    } else {
      break;
    }
  }

  const ext = path.extname(fullPath).toLowerCase();
  const isPython = ext === ".py";

  let endIdx = declIdx;
  if (isPython) {
    const declIndent = (rows[declIdx].match(/^\s*/) || [""])[0].length;
    for (let j = declIdx + 1; j < rows.length; j++) {
      const line = rows[j];
      if (!line.trim()) continue;
      const lineIndent = (line.match(/^\s*/) || [""])[0].length;
      if (lineIndent <= declIndent) {
        endIdx = j - 1;
        break;
      }
      endIdx = j;
    }
  } else if (cachedEndLine && cachedEndLine > declIdx + 1 && cachedEndLine <= rows.length) {
    endIdx = cachedEndLine - 1;
  } else {
    const sliceLimit = Math.min(rows.length, declIdx + 355);
    const maskedSlice = maskSourceCode(rows.slice(declIdx, sliceLimit).join("\n")).split(/\r?\n/);
    const declLine = maskedSlice[0] || "";
    if (/=>[^;]+;/.test(declLine)) {
      endIdx = declIdx;
    } else {
      let braceCount = 0;
      let foundOpen = false;
      for (let offset = 0; offset < maskedSlice.length; offset++) {
        const line = maskedSlice[offset];
        const j = declIdx + offset;
        for (let c = 0; c < line.length; c++) {
          const char = line[c];
          if (char === "{") {
            braceCount++;
            foundOpen = true;
          } else if (char === "}") {
            braceCount--;
            if (foundOpen && braceCount === 0) {
              endIdx = j;
              break;
            }
          }
        }
        if (foundOpen && braceCount === 0) {
          endIdx = j;
          break;
        }
        if (offset > 350) {
          endIdx = j;
          break;
        }
      }
    }
  }

  const padBefore = Math.max(0, startIdx - 1);
  const padAfter = Math.min(rows.length - 1, endIdx + 1);

  const extractedLines = [];
  for (let k = padBefore; k <= padAfter; k++) {
    extractedLines.push(`${String(k + 1).padStart(5)}  ${rows[k]}`);
  }

  return {
    startLine: startIdx + 1,
    endLine: endIdx + 1,
    lineCount: endIdx - startIdx + 1,
    extractedLines,
  };
}

export function readSymbol(target, symbolName, opts = {}) {
  const cleanSym = String(symbolName || "").trim();
  if (!cleanSym) {
    return { text: "readSymbol: symbol parameter is required", error: true };
  }

  const workspaceRoot = opts.workspaceRoot ? path.resolve(opts.workspaceRoot) : process.cwd();
  const rawTarget = target || ".";
  const fullPath = path.isAbsolute(rawTarget) ? rawTarget : path.resolve(workspaceRoot, rawTarget);

  let isDir = false;
  if (fs.existsSync(fullPath)) {
    try {
      isDir = fs.statSync(fullPath).isDirectory();
    } catch {}
  } else if (!path.extname(fullPath)) {
    isDir = true;
  }

  // 1. Directory / Workspace Mode: fast cache lookup across the workspace
  if (isDir) {
    const cachedHits = lookupSymbol(workspaceRoot, cleanSym);
    if (cachedHits.length > 0) {
      const hit = cachedHits[0];
      try {
        const text = fs.readFileSync(hit.absPath, "utf8");
        const rows = text.split(/\r?\n/);
        const declIdx = Math.max(0, Math.min(rows.length - 1, hit.line - 1));
        const body = extractSymbolBody(hit.absPath, cleanSym, rows, declIdx, hit.endLine);
        const header = `// One-Shot Symbol: ${hit.name} (${hit.file}#L${body.startLine}-L${body.endLine}, ${body.lineCount} lines) [cache hit]`;
        return {
          text: `${header}\n\n${body.extractedLines.join("\n")}`,
          found: true,
          cached: true,
          symbol: hit.name,
          file: hit.file,
          startLine: body.startLine,
          endLine: body.endLine,
          lineCount: body.lineCount,
        };
      } catch {}
    }

    // Cache miss on directory target: scan files under directory to locate symbol
    const { files, error } = collectFiles(fullPath, CODE_EXT, opts);
    if (error || files.length === 0) {
      return {
        text: `Symbol '${cleanSym}' not found under ${rawTarget}.`,
        found: false,
      };
    }

    const symRe = new RegExp(`\\b${cleanSym}\\b`);
    for (const f of files) {
      let stat;
      try {
        stat = fs.statSync(f);
        if (stat.size > 2_000_000) continue;
      } catch { continue; }

      let text;
      try { text = fs.readFileSync(f, "utf8"); } catch { continue; }
      if (!symRe.test(text)) continue;

      const rows = text.split(/\r?\n/);
      const maskedRows = maskSourceCode(text).split(/\r?\n/);
      let declIdx = -1;
      for (let i = 0; i < rows.length; i++) {
        const line = maskedRows[i] || "";
        if (!line.trim() || COMMENT_RE.test(line)) continue;
        const folded = foldSignatureLines(rows, maskedRows, i, 8);
        if (symRe.test(line) && (symbolKind(line) || symbolKind(folded.combinedMasked) || /\b(?:def|function|class|interface|record|struct|enum)\b/.test(line) || /\(.*\)/.test(folded.combinedMasked) || (i > 0 && symbolKind(`${(maskedRows[i - 1] || "").trim()} ${line.trim()}`)))) {
          declIdx = i;
          break;
        }
      }

      if (declIdx !== -1) {
        const rel = path.relative(workspaceRoot, f).replace(/\\/g, "/");
        let cachedEnd = null;
        try {
          const fileSyms = extractFileSymbols(text);
          storeSymbolsForFile(workspaceRoot, rel, fileSyms, stat.mtimeMs);
          const matchedSym = fileSyms.find((s) => s.name === cleanSym);
          if (matchedSym && matchedSym.endLine) cachedEnd = matchedSym.endLine;
        } catch {}

        const body = extractSymbolBody(f, cleanSym, rows, declIdx, cachedEnd);
        const header = `// One-Shot Symbol: ${cleanSym} (${rel}#L${body.startLine}-L${body.endLine}, ${body.lineCount} lines) [cache miss -> indexed]`;
        return {
          text: `${header}\n\n${body.extractedLines.join("\n")}`,
          found: true,
          cached: false,
          symbol: cleanSym,
          file: rel,
          startLine: body.startLine,
          endLine: body.endLine,
          lineCount: body.lineCount,
        };
      }
    }

    return {
      text: `Symbol '${cleanSym}' not found in ${files.length} file(s) under ${rawTarget}.`,
      found: false,
    };
  }

  // 2. Specific File Mode
  if (!fs.existsSync(fullPath)) {
    return { text: `Target file not found: ${rawTarget}`, error: true };
  }

  let stat;
  try {
    stat = fs.statSync(fullPath);
  } catch (e) {
    return { text: `Failed to stat ${rawTarget}: ${e.message}`, error: true };
  }

  const rel = path.relative(workspaceRoot, fullPath).replace(/\\/g, "/");

  // Check cache for this specific file
  const cachedHits = lookupSymbol(workspaceRoot, cleanSym, { file: rel });
  if (cachedHits.length > 0) {
    const hit = cachedHits[0];
    try {
      const text = fs.readFileSync(fullPath, "utf8");
      const rows = text.split(/\r?\n/);
      const declIdx = Math.max(0, Math.min(rows.length - 1, hit.line - 1));
      const body = extractSymbolBody(fullPath, cleanSym, rows, declIdx, hit.endLine);
      const header = `// One-Shot Symbol: ${cleanSym} (${path.basename(rawTarget)}#L${body.startLine}-L${body.endLine}, ${body.lineCount} lines) [cache hit]`;
      return {
        text: `${header}\n\n${body.extractedLines.join("\n")}`,
        found: true,
        cached: true,
        symbol: cleanSym,
        file: rel,
        startLine: body.startLine,
        endLine: body.endLine,
        lineCount: body.lineCount,
      };
    } catch {}
  }

  // File cache miss: parse file
  let text = "";
  try {
    text = fs.readFileSync(fullPath, "utf8");
  } catch (e) {
    return { text: `Failed to read ${rawTarget}: ${e.message}`, error: true };
  }

  const rows = text.split(/\r?\n/);
  const maskedRows = maskSourceCode(text).split(/\r?\n/);
  const symRe = new RegExp(`\\b${cleanSym}\\b`);

  let declIdx = -1;
  for (let i = 0; i < rows.length; i++) {
    const line = maskedRows[i] || "";
    if (!line.trim() || COMMENT_RE.test(line)) continue;
    const folded = foldSignatureLines(rows, maskedRows, i, 8);
    if (symRe.test(line) && (symbolKind(line) || symbolKind(folded.combinedMasked) || /\b(?:def|function|class|interface|record|struct|enum)\b/.test(line) || /\(.*\)/.test(folded.combinedMasked) || (i > 0 && symbolKind(`${(maskedRows[i - 1] || "").trim()} ${line.trim()}`)))) {
      declIdx = i;
      break;
    }
  }

  if (declIdx === -1) {
    for (let i = 0; i < rows.length; i++) {
      const mLine = maskedRows[i] || "";
      if (!mLine.trim() || COMMENT_RE.test(mLine)) continue;
      if (new RegExp(`\\b${cleanSym}\\s*\\(`).test(mLine)) {
        declIdx = i;
        break;
      }
    }
  }

  if (declIdx === -1) {
    return {
      text: `Symbol '${cleanSym}' not found in ${path.basename(rawTarget)}. Run 'outline' without symbol to view all available declarations in this file.`,
      found: false,
    };
  }

  // Populate cache for this file
  let cachedEnd = null;
  try {
    const fileSyms = extractFileSymbols(text);
    storeSymbolsForFile(workspaceRoot, rel, fileSyms, stat.mtimeMs);
    const matchedSym = fileSyms.find((s) => s.name === cleanSym);
    if (matchedSym && matchedSym.endLine) cachedEnd = matchedSym.endLine;
  } catch {}

  const body = extractSymbolBody(fullPath, cleanSym, rows, declIdx, cachedEnd);
  const header = `// One-Shot Symbol: ${cleanSym} (${path.basename(rawTarget)}#L${body.startLine}-L${body.endLine}, ${body.lineCount} lines)`;
  return {
    text: `${header}\n\n${body.extractedLines.join("\n")}`,
    found: true,
    cached: false,
    symbol: cleanSym,
    file: rel,
    startLine: body.startLine,
    endLine: body.endLine,
    lineCount: body.lineCount,
  };
}

// ---------------------------------------------------------------- search

export function search(opts) {
  const pattern = String(opts.pattern ?? "");
  if (!pattern) return { text: "search: pattern is required", stats: { matches: 0 } };
  const maxMatches = Math.min(opts.maxMatches ?? 30, 200);
  const explicitContext = opts.contextLines ?? opts.context;
  const hasExplicitContext = explicitContext !== undefined && explicitContext !== null;
  const defaultContext = 2;
  const contextSparse = opts.contextSparse ?? DEFAULT_CONFIG.search.contextSparse;
  const sparseThreshold = opts.sparseThreshold ?? DEFAULT_CONFIG.search.sparseThreshold;
  const legacyEncodings = opts.legacyEncodings ?? DEFAULT_CONFIG.search.legacyEncodings;
  const maxBytes = opts.maxBytes ?? 8192;

  let re;
  const m = pattern.match(/^\/(.*)\/([gimsuy]*)$/);
  try {
    re = m ? new RegExp(m[1], m[2].replace("g", "")) : new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  } catch (e) {
    return { text: `search: invalid pattern (${e.message})`, stats: { matches: 0 } };
  }

  const target = opts.path || ".";
  const allow = Array.isArray(opts.extensions) && opts.extensions.length > 0 ? opts.extensions : null;
  const { files, error } = collectFiles(target, allow, opts);
  if (error) return { text: error, stats: { matches: 0 } };

  const out = [];
  const enrichedMatches = [];
  const symbolByFile = new Map();
  let matches = 0;
  let totalMatches = 0;
  const hitFiles = new Set();
  const emittedFileHeaders = new Set();
  let bytes = 0;
  let stoppedEarly = false;

  const renderHit = (hit, ctxLines) => {
    if (hit.legacy && !emittedFileHeaders.has(hit.rel)) {
      emittedFileHeaders.add(hit.rel);
      const fileHeader = `${hit.rel} [encoding: ${hit.encoding}]`;
      bytes += fileHeader.length + 1;
      out.push(fileHeader);
    }
    const from = Math.max(0, hit.lineIdx - ctxLines);
    const to = Math.min(hit.rows.length - 1, hit.lineIdx + ctxLines);
    const wsRoot = path.resolve(opts.workspaceRoot || process.cwd());
    const wantEnrich = opts.enrichSymbols === true || opts.groupBySymbol === true;
    for (let j = from; j <= to; j++) {
      let suffix = "";
      if (j === hit.lineIdx && wantEnrich) {
        const abs = hit.file ? path.resolve(hit.file) : path.resolve(wsRoot, hit.rel);
        const relRaw = path.relative(wsRoot, abs);
        const relNorm = relRaw.split(path.sep).join("/");
        const isInsideWs = Boolean(relNorm) && relNorm !== ".." && !relNorm.startsWith("../") && !path.isAbsolute(relRaw);
        const fileKey = isInsideWs ? relNorm : hit.rel.split(path.sep).join("/");
        const code = CODE_EXT.has(path.extname(abs).toLowerCase());
        let sym = null;
        if (code) {
          if (!symbolByFile.has(abs)) {
            let syms = [];
            try {
              const st = fs.statSync(abs);
              if (st.size <= 2_000_000) {
                const raw = fs.readFileSync(abs, "utf8");
                if (!raw.includes("\0")) {
                  syms = extractFileSymbols(raw);
                  if (isInsideWs) {
                    try { storeSymbolsForFile(wsRoot, fileKey, syms, st.mtimeMs); } catch {}
                  }
                }
              }
            } catch {}
            symbolByFile.set(abs, syms);
          }
          const syms = symbolByFile.get(abs);
          const lineNo = j + 1;
          const containing = syms
            .filter((s) => Number(s.line) <= lineNo && Number(s.endLine || s.line) >= lineNo)
            .sort((a, b) => (Number(a.endLine || a.line) - Number(a.line)) - (Number(b.endLine || b.line) - Number(b.line)));
          sym = containing[0]?.name || null;
        }
        const address = `${fileKey}:${j + 1}${sym ? `::${sym}` : ""}`;
        enrichedMatches.push({ file: fileKey, line: j + 1, text: hit.rows[j], symbol: sym, address });
        if (opts.enrichSymbols === true && sym) suffix = `::${sym}`;
      }
      const prefix = j === hit.lineIdx ? `${hit.rel}:${j + 1}${suffix}: ` : `  ${j + 1}| `;
      const line = prefix + hit.rows[j].slice(0, 240);
      bytes += line.length + 1;
      out.push(line);
    }
    out.push("");
    if (bytes >= maxBytes) {
      stoppedEarly = true;
      return false;
    }
    return true;
  };

  let resolvedContext = hasExplicitContext ? Math.min(Math.max(0, Number(explicitContext)), 5) : null;
  const pendingHits = [];

  for (const f of files) {
    if (stoppedEarly) break;
    let stat;
    try {
      stat = fs.statSync(f);
      if (stat.size > 2_000_000) continue;
    } catch {
      continue;
    }
    const meta = readTextWithMeta(f, stat, { cacheMaxBytes: opts.cacheMaxBytes, legacyEncodings });
    if (!meta || meta.text === null) continue;
    const { text, encoding, legacy } = meta;
    const rows = text.split(/\r?\n/);
    const rel = path.relative(process.cwd(), f) || f;
    for (let i = 0; i < rows.length; i++) {
      const hit = re.test(rows[i]);
      re.lastIndex = 0;
      if (!hit) continue;
      totalMatches++;

      if (resolvedContext === null) {
        if (pendingHits.length < maxMatches) {
          pendingHits.push({ file: f, rel, encoding, legacy, rows, lineIdx: i });
        }
        if (totalMatches > sparseThreshold) {
          resolvedContext = Math.min(defaultContext, 5);
          for (const ph of pendingHits) {
            matches++;
            hitFiles.add(ph.rel);
            if (!renderHit(ph, resolvedContext)) break;
          }
          pendingHits.length = 0;
          if (stoppedEarly) break;
        }
        continue;
      }

      if (matches >= maxMatches) continue;
      matches++;
      hitFiles.add(rel);
      if (!renderHit({ file: f, rel, encoding, legacy, rows, lineIdx: i }, resolvedContext)) {
        break;
      }
    }
  }

  if (resolvedContext === null && pendingHits.length > 0) {
    resolvedContext = Math.min(Math.max(0, contextSparse), 5);
    for (const ph of pendingHits) {
      matches++;
      hitFiles.add(ph.rel);
      if (!renderHit(ph, resolvedContext)) break;
    }
  }

  // A byte-cap stop means the scan never finished, so the count is a lower bound.
  const header = stoppedEarly
    ? `Found at least ${totalMatches} match(es); output cap (${Math.round(maxBytes / 1024)} KB) reached after ` +
      `${hitFiles.size} file(s), showing ${matches}. Narrow the pattern or reduce context.`
    : `Found ${totalMatches} match(es) in ${hitFiles.size} file(s)` +
      (totalMatches > matches ? `, showing ${matches} (capped; narrow the pattern or set maxMatches)` : "");
  if (out.length === 0) return { text: `${header}\nNo matching lines.`, stats: { matches: 0, totalMatches: 0, contextLines: resolvedContext ?? 0 } };
  let text = `${header}\n\n${out.join("\n").trimEnd()}`;
  const result = { text, stats: { matches, totalMatches, contextLines: resolvedContext ?? 0 } };
  if (opts.enrichSymbols === true || opts.groupBySymbol === true) result.matches = enrichedMatches;
  if (opts.groupBySymbol === true) {
    const tree = Object.create(null);
    for (const m of enrichedMatches) {
      const bucket = m.symbol || (m.file ? "(top-level)" : "(unresolved)");
      if (!tree[m.file]) tree[m.file] = Object.create(null);
      if (!tree[m.file][bucket]) tree[m.file][bucket] = { references: 0, matches: [] };
      tree[m.file][bucket].references++;
      tree[m.file][bucket].matches.push({ line: m.line, text: m.text });
    }
    const refLines = [];
    for (const [f, groups] of Object.entries(tree).sort(([a], [b]) => a.localeCompare(b))) {
      refLines.push(f);
      for (const [sym, info] of Object.entries(groups).sort(([a], [b]) => a.localeCompare(b))) {
        const ls = info.matches.map((x) => `L${x.line}`).join(", ");
        refLines.push(`  ${sym} (${info.references}): ${ls}`);
      }
    }
    result.text += `\n\n## References\n${refLines.join("\n")}`;
    result.references = tree;
  }
  return result;
}
