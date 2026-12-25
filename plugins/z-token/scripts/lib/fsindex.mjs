// Filesystem layer shared by search and outline.
//
// - .gitignore-aware walking (pragmatic subset: negation, anchoring, dir-only,
//   *, **, ?), so generated output and node_modules-like folders stay out.
// - A short-TTL file-list cache and an LRU text cache, because the MCP server is
//   long-lived and repeated searches would otherwise re-read the whole repo.
// - UTF-8 / UTF-16 (BOM or sniffed) decoding; unreadable binaries return null.

import fs from "node:fs";
import path from "node:path";
import { isLinkedWorktree } from "./linked-worktree.mjs";

export const SKIP_DIRS = new Set([
  "node_modules", ".git", ".vs", "bin", "obj", "packages", "dist",
  "build", ".next", ".angular", "TestResults", "artifacts", ".idea",
  ".z-plugin", ".zcode",
]);

export const BINARY_EXT = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".ico", ".webp", ".tif", ".tiff",
  ".pdf", ".zip", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar",
  ".exe", ".dll", ".pdb", ".so", ".dylib", ".class", ".jar", ".war", ".ear",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".mp3", ".mp4", ".avi", ".mov", ".mkv", ".wav", ".flac", ".ogg",
  ".sqlite", ".sqlite3", ".db", ".bin", ".dat", ".cache", ".nupkg", ".snupkg",
  ".vsix", ".obj", ".o", ".a", ".lib", ".pyc", ".pyo", ".wasm", ".pfx", ".snk",
]);

const DEFAULT_TTL_MS = 30000;
const DEFAULT_CACHE_BYTES = 32 * 1024 * 1024;
const DEFAULT_LEGACY_ENCODINGS = ["windows-1258"];
const BINARY_SNIFF_BYTES = 8192;
const MAX_LIST_ENTRIES = 64;

// ---------------------------------------------------------------- decoding

function sniffUtf16(buf) {
  const n = Math.min(buf.length, 4096);
  let evenZero = 0;
  let oddZero = 0;
  let evenTotal = 0;
  let oddTotal = 0;
  for (let i = 0; i < n; i++) {
    if (i % 2 === 0) {
      evenTotal++;
      if (buf[i] === 0) evenZero++;
    } else {
      oddTotal++;
      if (buf[i] === 0) oddZero++;
    }
  }
  if (!evenTotal || !oddTotal) return null;
  const evenRatio = evenZero / evenTotal;
  const oddRatio = oddZero / oddTotal;
  // ASCII-heavy UTF-16LE puts the NULs on odd offsets; BE puts them on even.
  if (oddRatio > 0.3 && evenRatio < 0.05) return "le";
  if (evenRatio > 0.3 && oddRatio < 0.05) return "be";
  return null;
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// Decodes a buffer and reports the encoding used. Falls back to legacyEncodings
// only when UTF-8 emits U+FFFD and the first 8KB contains no NUL bytes.
export function decodeBufferWithMeta(buf, legacyEncodings = DEFAULT_LEGACY_ENCODINGS) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { text: buf.subarray(2).toString("utf16le"), encoding: "utf16le", legacy: false };
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const copy = Buffer.from(buf.subarray(2));
    copy.swap16();
    return { text: copy.toString("utf16le"), encoding: "utf16be", legacy: false };
  }
  if (buf.includes(0)) {
    const enc = sniffUtf16(buf);
    if (enc === "le") return { text: buf.toString("utf16le"), encoding: "utf16le", legacy: false };
    if (enc === "be") {
      const copy = Buffer.from(buf);
      copy.swap16();
      return { text: copy.toString("utf16le"), encoding: "utf16be", legacy: false };
    }
    return { text: null, encoding: null, legacy: false };
  }

  const text = stripBom(buf.toString("utf8"));
  if (!text.includes("\uFFFD")) {
    return { text, encoding: "utf8", legacy: false };
  }

  // Never fallback on buffers with NUL bytes in the first 8KB.
  if (buf.subarray(0, BINARY_SNIFF_BYTES).includes(0)) {
    return { text: null, encoding: null, legacy: false };
  }

  if (Array.isArray(legacyEncodings)) {
    for (const enc of legacyEncodings) {
      if (!enc) continue;
      try {
        const decoder = new TextDecoder(enc);
        const decoded = stripBom(decoder.decode(buf));
        if (!decoded.includes("\uFFFD")) {
          return { text: decoded, encoding: decoder.encoding || enc, legacy: true };
        }
      } catch {}
    }
  }

  return { text, encoding: "utf8", legacy: false };
}

// Returns text, or null when the buffer looks binary.
export function decodeBuffer(buf) {
  return decodeBufferWithMeta(buf, []).text;
}

// ---------------------------------------------------------------- gitignore

function globToRegExp(glob) {
  let pattern = glob;
  let anchored = false;
  if (pattern.startsWith("/")) {
    anchored = true;
    pattern = pattern.slice(1);
  }
  let dirOnly = false;
  if (pattern.endsWith("/")) {
    dirOnly = true;
    pattern = pattern.slice(0, -1);
  }
  const hasSlash = pattern.includes("/");
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "*" && pattern[i + 1] === "*") {
      if (pattern[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (c === "*") {
      out += "[^/]*";
    } else if (c === "?") {
      out += "[^/]";
    } else {
      out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  const prefix = anchored || hasSlash ? "^" : "(?:^|/)";
  return new RegExp(prefix + out + (dirOnly ? "(?:/.*)?$" : "$"));
}

export function parseGitignore(content, baseDir) {
  const rules = [];
  for (const raw of content.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    let negate = false;
    if (line.startsWith("!")) {
      negate = true;
      line = line.slice(1);
    }
    if (line.startsWith("\\#") || line.startsWith("\\!")) line = line.slice(1);
    try {
      rules.push({ baseDir, negate, re: globToRegExp(line) });
    } catch {}
  }
  return rules;
}

function loadRules(dir) {
  const file = path.join(dir, ".gitignore");
  try {
    return parseGitignore(fs.readFileSync(file, "utf8"), dir);
  } catch {
    return [];
  }
}

export function isIgnored(fullPath, rules) {
  let ignored = false;
  for (const rule of rules) {
    const rel = path.relative(rule.baseDir, fullPath);
    if (!rel || rel.startsWith("..")) continue;
    if (rule.re.test(rel.split(path.sep).join("/"))) ignored = !rule.negate;
  }
  return ignored;
}

// ---------------------------------------------------------------- caching

const listCache = new Map();
const textCache = new Map();
let textBytes = 0;

export function clearCaches() {
  listCache.clear();
  textCache.clear();
  textBytes = 0;
}

function normalizeReadArgs(file, statOrOpts, maybeOpts) {
  let stat = null;
  let opts = {};
  let maxBytes = DEFAULT_CACHE_BYTES;

  if (statOrOpts && typeof statOrOpts === "object" && typeof statOrOpts.mtimeMs === "number" && typeof statOrOpts.size === "number") {
    stat = statOrOpts;
    if (typeof maybeOpts === "number") {
      maxBytes = maybeOpts;
    } else if (maybeOpts && typeof maybeOpts === "object") {
      opts = maybeOpts;
      maxBytes = opts.cacheMaxBytes ?? opts.maxBytes ?? DEFAULT_CACHE_BYTES;
    }
  } else {
    if (statOrOpts && typeof statOrOpts === "object") {
      opts = statOrOpts;
    }
    stat = opts.stat ?? null;
    maxBytes = opts.cacheMaxBytes ?? opts.maxBytes ?? DEFAULT_CACHE_BYTES;
    if (!stat) {
      try {
        stat = fs.statSync(file);
      } catch {
        return null;
      }
    }
  }

  return { stat, opts, maxBytes };
}

export function readTextWithMeta(file, statOrOpts, maybeOpts) {
  const normalized = normalizeReadArgs(file, statOrOpts, maybeOpts);
  if (!normalized) return null;
  const { stat, opts, maxBytes } = normalized;
  const legacyEncodings = opts.legacyEncodings === undefined ? DEFAULT_LEGACY_ENCODINGS : opts.legacyEncodings;
  const encKey = Array.isArray(legacyEncodings) && legacyEncodings.length > 0 ? legacyEncodings.join(",") : "";
  const key = `${file}|${stat.mtimeMs}|${stat.size}|${encKey}`;
  const hit = textCache.get(key);
  if (hit !== undefined) {
    textCache.delete(key);
    textCache.set(key, hit);
    return hit;
  }
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch {
    return null;
  }
  const meta = decodeBufferWithMeta(buf, legacyEncodings);
  if (meta.text === null) return null;
  const cost = meta.text.length * 2 + 64;
  if (cost <= maxBytes) {
    textCache.set(key, meta);
    textBytes += cost;
    for (const [k, v] of textCache) {
      if (textBytes <= maxBytes) break;
      textCache.delete(k);
      textBytes -= v.text.length * 2 + 64;
    }
  }
  return meta;
}

export function readTextCached(file, statOrOpts, maybeOpts) {
  let optsWithLegacy = maybeOpts;
  if (!(statOrOpts && typeof statOrOpts === "object" && typeof statOrOpts.mtimeMs === "number")) {
    const opts = statOrOpts && typeof statOrOpts === "object" ? statOrOpts : {};
    optsWithLegacy = { ...opts, legacyEncodings: opts.legacyEncodings ?? [] };
    const meta = readTextWithMeta(file, optsWithLegacy);
    return meta ? meta.text : null;
  }
  if (typeof maybeOpts === "number") {
    optsWithLegacy = { cacheMaxBytes: maybeOpts, legacyEncodings: [] };
  } else if (maybeOpts && typeof maybeOpts === "object") {
    optsWithLegacy = { ...maybeOpts, legacyEncodings: maybeOpts.legacyEncodings ?? [] };
  } else {
    optsWithLegacy = { legacyEncodings: [] };
  }
  const meta = readTextWithMeta(file, statOrOpts, optsWithLegacy);
  return meta ? meta.text : null;
}

// ---------------------------------------------------------------- walking

function walk(dir, rules, out, exts, opts, nested = false) {
  const local = opts.respectGitignore ? [...rules, ...loadRules(dir)] : rules;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  if (nested && isLinkedWorktree(dir, entries)) return out;
  for (const e of entries) {
    if (out.length >= opts.limit) return out;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      if (opts.respectGitignore && isIgnored(full, local)) continue;
      walk(full, local, out, exts, opts, true);
    } else if (e.isFile()) {
      const ext = path.extname(e.name).toLowerCase();
      if (BINARY_EXT.has(ext)) continue;
      if (exts && !exts.has(ext)) continue;
      if (opts.respectGitignore && isIgnored(full, local)) continue;
      out.push(full);
    }
  }
  return out;
}

export function collectFiles(target, exts, opts = {}) {
  const root = path.resolve(target);
  let st;
  try {
    st = fs.statSync(root);
  } catch {
    return { files: [], error: `Path not found: ${target}` };
  }
  const allow = exts ? new Set([...exts].map((x) => x.toLowerCase())) : null;
  const respect = opts.respectGitignore !== false;
  if (st.isFile()) {
    const ext = path.extname(root).toLowerCase();
    if (BINARY_EXT.has(ext) || (allow && !allow.has(ext))) return { files: [] };
    return { files: [root] };
  }

  const ttl = opts.cacheTtlMs ?? DEFAULT_TTL_MS;
  const key = `${root}|${respect}|${allow ? [...allow].sort().join(",") : "*"}`;
  const now = Date.now();
  const cached = listCache.get(key);
  // A non-positive TTL means "always rebuild"; without the explicit check a
  // second call in the same millisecond would still hit the cache.
  if (cached && ttl > 0 && now - cached.at <= ttl) return { files: cached.files };

  const files = walk(root, [], [], allow, { respectGitignore: respect, limit: opts.limit ?? 20000 });
  listCache.set(key, { at: now, files });
  if (listCache.size > MAX_LIST_ENTRIES) listCache.delete(listCache.keys().next().value);
  return { files };
}
