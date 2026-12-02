/**
 * Deterministic Repository Topology & Dependency Graph Engine (z-token)
 *
 * Scans workspace source files once with zero LLM tokens to produce:
 * - Semantic module grouping (monorepo packages/plugins, src domains, top-level dirs)
 * - Deterministic content-based module fingerprints (SHA-1, mtime-independent)
 * - Cross-module dependency edges (static imports + symbol call-graph aggregation)
 * - Valid Mermaid flowchart syntax with quoted labels and subgraphs
 * - Token-capped L0 architectural overview
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { collectFiles, readTextWithMeta } from "./fsindex.mjs";
import { extractFileSymbols, getCachePaths } from "./symbol-cache.mjs";

const CODE_EXT = new Set([
  ".cs", ".fs", ".vb", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ".java", ".kt", ".kts", ".scala", ".groovy", ".py", ".rb", ".php",
  ".go", ".rs", ".swift", ".c", ".h", ".cpp", ".cc", ".cxx", ".hpp", ".hh",
  ".lua", ".dart", ".ex", ".exs", ".sql", ".vue", ".svelte", ".astro",
  ".ps1", ".psm1", ".sh", ".bash", ".proto", ".graphql", ".gql", ".xaml",
]);

const EXT_LANG = {
  ".cs": "csharp", ".fs": "fsharp", ".vb": "vb",
  ".ts": "typescript", ".tsx": "typescript",
  ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
  ".java": "java", ".kt": "kotlin", ".kts": "kotlin", ".scala": "scala", ".groovy": "groovy",
  ".py": "python", ".rb": "ruby", ".php": "php", ".go": "go", ".rs": "rust",
  ".swift": "swift", ".c": "c", ".h": "c", ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp",
  ".hpp": "cpp", ".hh": "cpp", ".lua": "lua", ".dart": "dart", ".ex": "elixir",
  ".exs": "elixir", ".sql": "sql", ".vue": "vue", ".svelte": "svelte", ".astro": "astro",
  ".ps1": "powershell", ".psm1": "powershell", ".sh": "shell", ".bash": "shell",
  ".proto": "proto", ".graphql": "graphql", ".gql": "graphql", ".xaml": "xaml",
};

const EXCLUDED_PREFIXES = [
  ".z-wiki/", ".zero-craft/", ".qoder/", ".agent/", ".agents/", ".github/",
  ".z-probe/", ".token-diet/", ".z-plugin/", ".zcode/", "coverage/", "node_modules/",
  "dist/", "build/", "out/", "bin/debug/", "bin/release/", "obj/",
];

const MONOREPO_ROOTS = new Set([
  "plugins", "packages", "extensions", "apps", "services", "modules", "crates", "libs",
]);

const DOMAIN_ROOTS = new Set([
  "src", "lib", "app", "backend", "frontend", "server", "client", "core", "api",
]);

const ENTRY_FILE_RE = /^(?:index|main|app|server|cli|mcp-server|program|startup|mod|lib|__init__)\.[^.]+$/i;
const TEST_FILE_RE = /(?:^|\/)(?:__tests__|tests?|specs?)(?:\/|$)|[._-](?:test|spec)\.[^.]+$|(?:Test|Tests|Spec)\.(?:cs|java|kt|fs)$|^test_[^/]+\.py$/i;

const GENERIC_SYMBOLS = new Set([
  "get", "set", "add", "has", "delete", "remove", "clear", "init", "main", "run",
  "start", "stop", "close", "open", "read", "write", "send", "log", "warn", "error",
  "info", "debug", "ok", "test", "help", "status", "parse", "format", "render",
  "create", "update", "list", "find", "check", "load", "save", "push", "pop",
  "map", "filter", "reduce", "join", "split", "trim", "slice", "toString", "valueOf",
]);

const JS_IMPORT_RE = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const PY_IMPORT_RE = /^\s*(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.]+))/gm;
const CS_USING_RE = /^\s*(?:global\s+)?using\s+(?:static\s+)?([A-Za-z0-9_.]+)\s*;/gm;
const GO_IMPORT_RE = /^\s*(?:[A-Za-z_]\w*\s+)?["']([^"']+)["']/gm;

function sha1Short(text) {
  return crypto.createHash("sha1").update(text).digest("hex").slice(0, 12);
}

function normRel(root, absFile) {
  return path.relative(root, absFile).replace(/\\/g, "/");
}

function isExcludedRel(rel, ignoreTests) {
  const lower = rel.toLowerCase();
  for (const prefix of EXCLUDED_PREFIXES) {
    if (lower.startsWith(prefix)) return true;
  }
  if (ignoreTests && TEST_FILE_RE.test(rel)) return true;
  return false;
}

export function classifyModuleId(relPath) {
  const norm = String(relPath || "").replace(/\\/g, "/").replace(/^\.\//, "");
  const parts = norm.split("/").filter(Boolean);
  if (parts.length <= 1) return "(root)";
  const top = parts[0].toLowerCase();
  if (MONOREPO_ROOTS.has(top)) {
    return parts.length >= 3 ? `${parts[0]}/${parts[1]}` : parts[0];
  }
  if (DOMAIN_ROOTS.has(top)) {
    return parts.length >= 3 ? `${parts[0]}/${parts[1]}` : parts[0];
  }
  return parts[0];
}

function resolveRelativeImport(relFile, specifier, knownFiles) {
  if (!specifier || !specifier.startsWith(".")) return null;
  const baseDir = path.posix.dirname(relFile);
  const rawJoined = path.posix.normalize(path.posix.join(baseDir, specifier));
  const candidates = [
    rawJoined,
    `${rawJoined}.mjs`, `${rawJoined}.js`, `${rawJoined}.ts`, `${rawJoined}.tsx`, `${rawJoined}.jsx`, `${rawJoined}.cjs`,
    `${rawJoined}/index.mjs`, `${rawJoined}/index.js`, `${rawJoined}/index.ts`, `${rawJoined}/index.tsx`,
  ];
  for (const cand of candidates) {
    if (knownFiles.has(cand)) return cand;
  }
  return null;
}

function loadCachedSymbolsMap(workspaceRoot) {
  const byFile = new Map();
  const { cacheDir } = getCachePaths(workspaceRoot);
  if (!fs.existsSync(cacheDir)) return byFile;
  let files;
  try {
    files = fs.readdirSync(cacheDir).filter((f) => f.endsWith(".json"));
  } catch {
    return byFile;
  }
  for (const bf of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(cacheDir, bf), "utf8"));
      if (!parsed?.symbols) continue;
      for (const entries of Object.values(parsed.symbols)) {
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
          if (!entry?.file) continue;
          const rel = String(entry.file).replace(/\\/g, "/");
          if (!byFile.has(rel)) byFile.set(rel, []);
          byFile.get(rel).push(entry);
        }
      }
    } catch {}
  }
  return byFile;
}

function addEdge(edgeMap, from, to, kind, sample) {
  if (!from || !to || from === to) return;
  const key = `${from}->${to}`;
  let entry = edgeMap.get(key);
  if (!entry) {
    entry = { from, to, weight: 0, kinds: new Set(), sampleSymbols: new Set() };
    edgeMap.set(key, entry);
  }
  entry.weight += 1;
  entry.kinds.add(kind);
  if (sample && entry.sampleSymbols.size < 4) {
    entry.sampleSymbols.add(sample);
  }
}

function sanitizeMermaidId(id) {
  const clean = String(id || "node").replace(/[^A-Za-z0-9_]/g, "_");
  return /^[A-Za-z_]/.test(clean) ? `m_${clean}` : `m_n_${clean}`;
}

function escapeMermaidLabel(text) {
  return String(text || "").replace(/"/g, "'").replace(/[\r\n]+/g, " ");
}

/**
 * Generates valid Mermaid flowchart syntax for module topology.
 */
export function generateMermaidGraph(modules = [], edges = [], opts = {}) {
  const maxNodes = opts.maxNodes ?? 25;
  const maxEdges = opts.maxEdges ?? 45;
  const direction = opts.direction || "LR";

  if (!Array.isArray(modules) || modules.length === 0) {
    return `flowchart ${direction}\n  empty["No modules detected"]`;
  }

  const ranked = [...modules]
    .sort((a, b) => ((b.inDegree + b.outDegree) - (a.inDegree + a.outDegree)) || (b.fileCount - a.fileCount))
    .slice(0, maxNodes);
  const keptIds = new Set(ranked.map((m) => m.id));

  // Group modules with shared top-level prefix (>= 2 members) into Mermaid subgraphs
  const groups = new Map();
  const ungrouped = [];
  for (const mod of ranked) {
    const slash = mod.id.indexOf("/");
    if (slash > 0) {
      const prefix = mod.id.slice(0, slash);
      if (!groups.has(prefix)) groups.set(prefix, []);
      groups.get(prefix).push(mod);
    } else {
      ungrouped.push(mod);
    }
  }

  const lines = [`flowchart ${direction}`];
  const nodeLine = (mod, indent = "  ") => {
    const nid = sanitizeMermaidId(mod.id);
    const label = escapeMermaidLabel(`${mod.id} (${mod.fileCount}f)`);
    return `${indent}${nid}["${label}"]`;
  };

  for (const [prefix, mods] of groups.entries()) {
    if (mods.length >= 2) {
      const sgId = sanitizeMermaidId(`sg_${prefix}`);
      lines.push(`  subgraph ${sgId}["${escapeMermaidLabel(prefix)}"]`);
      for (const mod of mods) lines.push(nodeLine(mod, "    "));
      lines.push("  end");
    } else {
      ungrouped.push(...mods);
    }
  }
  for (const mod of ungrouped) {
    lines.push(nodeLine(mod, "  "));
  }

  const keptEdges = (edges || [])
    .filter((e) => keptIds.has(e.from) && keptIds.has(e.to))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, maxEdges);

  for (const edge of keptEdges) {
    const fromId = sanitizeMermaidId(edge.from);
    const toId = sanitizeMermaidId(edge.to);
    const label = edge.weight > 1 ? `|${edge.weight}|` : "";
    lines.push(`  ${fromId} -->${label} ${toId}`);
  }

  const hubs = ranked.filter((m) => m.isHub).map((m) => sanitizeMermaidId(m.id));
  if (hubs.length > 0) {
    lines.push("  classDef hub stroke-width:2px,stroke-dasharray:4 2;");
    lines.push(`  class ${hubs.join(",")} hub;`);
  }

  return lines.join("\n");
}

/**
 * Formats a RepoMap into an ultra-compact L0 overview (~300-600 tokens).
 */
export function formatRepoMapL0(map, opts = {}) {
  const budgetChars = Math.max(400, opts.budgetChars ?? 2800);
  const includeMermaid = Boolean(opts.includeMermaid);
  if (!map || !Array.isArray(map.modules)) {
    return "[REPO MAP] No repository data available.";
  }

  const { stats, modules, edges } = map;
  const langs = Object.entries(stats.languages || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([l, c]) => `${l}:${c}`)
    .join(", ");

  const lines = [
    `[REPO MAP] ${map.projectName} | ${stats.totalModules} modules, ${stats.totalFiles} files, ${stats.totalSymbols} symbols, ${stats.totalEdges} edges`,
    langs ? `Languages: ${langs}` : null,
    "",
    "Modules (id | files | syms | in/out | entrypoints | exports):",
  ].filter((l) => l !== null);

  for (const mod of modules) {
    const ep = mod.entryPoints.slice(0, 2).map((f) => path.posix.basename(f)).join(",") || "-";
    const exp = mod.keySymbols.slice(0, 4).map((s) => s.name).join(",") || "-";
    const hub = mod.isHub ? " [HUB]" : "";
    lines.push(`- ${mod.id}${hub} | ${mod.fileCount}f | ${mod.symbolCount}s | ${mod.inDegree}/${mod.outDegree} | ${ep} | ${exp}`);
  }

  if (edges.length > 0) {
    lines.push("", "Dependencies:");
    for (const e of edges.slice(0, 12)) {
      const hint = e.sampleSymbols?.length ? ` (${e.sampleSymbols.slice(0, 2).join(", ")})` : "";
      lines.push(`- ${e.from} -> ${e.to} [${e.weight}]${hint}`);
    }
  }

  if (includeMermaid && map.mermaid) {
    lines.push("", "```mermaid", map.mermaid, "```");
  }

  const out = [];
  let used = 0;
  for (const line of lines) {
    const cost = line.length + 1;
    if (used + cost > budgetChars) {
      const footer = "... (repo map capped; raise budgetChars or inspect specific module)";
      if (out.length > 0 && used + footer.length + 1 <= budgetChars) out.push(footer);
      break;
    }
    out.push(line);
    used += cost;
  }
  return out.join("\n");
}

/**
 * Builds deterministic topology map for a repository with zero LLM calls.
 */
export function buildRepoMap(workspaceRoot = process.cwd(), opts = {}) {
  const root = path.resolve(workspaceRoot);
  const maxModules = Math.max(1, opts.maxModules ?? 40);
  const maxSymbolsPerModule = Math.max(1, opts.maxSymbolsPerModule ?? 12);
  const ignoreTests = Boolean(opts.ignoreTests);

  const collected = collectFiles(root, CODE_EXT, {
    respectGitignore: opts.respectGitignore !== false,
    cacheTtlMs: opts.cacheTtlMs ?? 5000,
    limit: opts.limit ?? 20000,
  });

  if (collected.error) {
    return {
      workspace: root,
      projectName: path.basename(root),
      generatedAt: new Date().toISOString(),
      error: collected.error,
      stats: { totalFiles: 0, totalModules: 0, totalSymbols: 0, totalEdges: 0, languages: {} },
      modules: [],
      edges: [],
      mermaid: "flowchart LR\n  empty[\"Path not found\"]",
    };
  }

  const rawFiles = (collected.files || [])
    .map((abs) => ({ abs, rel: normRel(root, abs) }))
    .filter((item) => !isExcludedRel(item.rel, ignoreTests));

  const knownFiles = new Set(rawFiles.map((f) => f.rel));
  const cachedByFile = opts.useCache === false ? new Map() : loadCachedSymbolsMap(root);

  const fileRecords = [];
  const languageCounts = {};
  const symbolToModules = new Map(); // lowerName -> Set<moduleId>
  const namespaceToModule = new Map(); // lowerNamespace -> moduleId

  for (const { abs, rel } of rawFiles) {
    let stat;
    try {
      stat = fs.statSync(abs);
      if (stat.size > 2_000_000) continue;
    } catch {
      continue;
    }

    const meta = readTextWithMeta(abs, stat, { cacheMaxBytes: opts.cacheMaxBytes });
    if (!meta || meta.text === null) continue;
    const text = meta.text;
    const fileHash = sha1Short(text);
    const ext = path.extname(rel).toLowerCase();
    const lang = EXT_LANG[ext] || ext.replace(/^\./, "") || "text";
    languageCounts[lang] = (languageCounts[lang] || 0) + 1;

    const moduleId = classifyModuleId(rel);

    // Reuse mtime-matching cached symbols if available; otherwise extract in-memory without touching disk
    let symbols = null;
    const cached = cachedByFile.get(rel);
    if (cached && cached.length > 0 && Math.abs((cached[0].mtime || 0) - stat.mtimeMs) < 2) {
      symbols = cached;
    } else {
      symbols = extractFileSymbols(text);
    }

    for (const sym of symbols) {
      if (sym.kind === "ns" && sym.name) {
        namespaceToModule.set(String(sym.name).toLowerCase(), moduleId);
      }
      if (sym.name && ["type", "func", "method", "sql"].includes(sym.kind)) {
        const lower = String(sym.name).toLowerCase();
        if (!GENERIC_SYMBOLS.has(lower) && lower.length >= 3) {
          if (!symbolToModules.has(lower)) symbolToModules.set(lower, new Set());
          symbolToModules.get(lower).add(moduleId);
        }
      }
    }

    fileRecords.push({ rel, ext, lang, fileHash, text, moduleId, symbols });
  }

  // Group into modules
  const modMap = new Map();
  for (const rec of fileRecords) {
    let mod = modMap.get(rec.moduleId);
    if (!mod) {
      mod = {
        id: rec.moduleId,
        title: rec.moduleId === "(root)" ? "Root" : rec.moduleId,
        rootPath: rec.moduleId === "(root)" ? "." : rec.moduleId,
        languagesSet: new Set(),
        files: [],
        fileHashes: [],
        entryPoints: [],
        symbols: [],
        symbolCount: 0,
      };
      modMap.set(rec.moduleId, mod);
    }
    mod.languagesSet.add(rec.lang);
    mod.files.push(rec.rel);
    mod.fileHashes.push(`${rec.rel}:${rec.fileHash}`);
    const base = path.posix.basename(rec.rel);
    if (ENTRY_FILE_RE.test(base) || rec.moduleId === "bin") {
      mod.entryPoints.push(rec.rel);
    }
    mod.symbolCount += rec.symbols.length;
    for (const sym of rec.symbols) {
      if (["type", "func", "method", "sql"].includes(sym.kind)) {
        mod.symbols.push({
          name: sym.name,
          kind: sym.kind,
          file: rec.rel,
          line: sym.line,
          callsCount: Array.isArray(sym.calls) ? sym.calls.length : 0,
        });
      }
    }
  }

  // Build dependency edges (static imports + symbol call aggregation)
  const edgeMap = new Map();
  for (const rec of fileRecords) {
    const fromMod = rec.moduleId;
    if (/\.(?:mjs|cjs|js|jsx|ts|tsx|vue|svelte|astro)$/i.test(rec.rel)) {
      JS_IMPORT_RE.lastIndex = 0;
      let m;
      while ((m = JS_IMPORT_RE.exec(rec.text)) !== null) {
        const spec = m[1] || m[2] || m[3];
        const targetRel = resolveRelativeImport(rec.rel, spec, knownFiles);
        if (targetRel) {
          const toMod = classifyModuleId(targetRel);
          addEdge(edgeMap, fromMod, toMod, "import", path.posix.basename(targetRel));
        }
      }
    } else if (rec.ext === ".py") {
      PY_IMPORT_RE.lastIndex = 0;
      let m;
      while ((m = PY_IMPORT_RE.exec(rec.text)) !== null) {
        const modName = (m[1] || m[2] || "").replace(/\./g, "/");
        if (!modName) continue;
        for (const cand of [`${modName}.py`, `${modName}/__init__.py`]) {
          if (knownFiles.has(cand)) {
            addEdge(edgeMap, fromMod, classifyModuleId(cand), "import", modName);
            break;
          }
        }
      }
    } else if (rec.ext === ".cs") {
      CS_USING_RE.lastIndex = 0;
      let m;
      while ((m = CS_USING_RE.exec(rec.text)) !== null) {
        const ns = (m[1] || "").toLowerCase();
        const targetMod = namespaceToModule.get(ns);
        if (targetMod) addEdge(edgeMap, fromMod, targetMod, "import", m[1]);
      }
    } else if (rec.ext === ".go") {
      GO_IMPORT_RE.lastIndex = 0;
      let m;
      while ((m = GO_IMPORT_RE.exec(rec.text)) !== null) {
        const pkg = m[1];
        for (const modId of modMap.keys()) {
          if (modId !== "(root)" && pkg.endsWith(`/${modId}`)) {
            addEdge(edgeMap, fromMod, modId, "import", pkg);
          }
        }
      }
    }

    // Symbol call-graph aggregation (restricted to unambiguous cross-module targets <= 2 modules)
    for (const sym of rec.symbols) {
      if (!Array.isArray(sym.calls)) continue;
      for (const rawCallee of sym.calls) {
        const dotIdx = rawCallee.lastIndexOf(".");
        const bare = (dotIdx >= 0 ? rawCallee.slice(dotIdx + 1) : rawCallee).toLowerCase();
        if (!bare || GENERIC_SYMBOLS.has(bare) || bare.length < 4) continue;
        const targets = symbolToModules.get(bare);
        if (!targets || targets.size === 0 || targets.size > 2) continue;
        for (const toMod of targets) {
          addEdge(edgeMap, fromMod, toMod, "call", rawCallee);
        }
      }
    }
  }

  // Finalize modules list (cap at maxModules, preserving highest fileCount/connectivity)
  let modules = [...modMap.values()].map((mod) => {
    mod.files.sort();
    mod.fileHashes.sort();
    mod.entryPoints.sort();
    const kindRank = { type: 0, func: 1, sql: 2, method: 3 };
    mod.symbols.sort((a, b) => (kindRank[a.kind] ?? 9) - (kindRank[b.kind] ?? 9) || a.line - b.line);
    const seenSym = new Set();
    const keySymbols = [];
    for (const s of mod.symbols) {
      if (seenSym.has(s.name)) continue;
      seenSym.add(s.name);
      keySymbols.push({ name: s.name, kind: s.kind, file: s.file, line: s.line });
      if (keySymbols.length >= maxSymbolsPerModule) break;
    }
    return {
      id: mod.id,
      title: mod.title,
      rootPath: mod.rootPath,
      languages: [...mod.languagesSet].sort(),
      fileCount: mod.files.length,
      symbolCount: mod.symbolCount,
      files: mod.files,
      entryPoints: mod.entryPoints,
      keySymbols,
      inDegree: 0,
      outDegree: 0,
      isHub: false,
      fingerprint: sha1Short(mod.fileHashes.join("\n")),
    };
  });

  modules.sort((a, b) => b.fileCount - a.fileCount || a.id.localeCompare(b.id));
  if (modules.length > maxModules) {
    modules = modules.slice(0, maxModules);
  }
  const activeIds = new Set(modules.map((m) => m.id));
  const modLookup = new Map(modules.map((m) => [m.id, m]));

  const edges = [];
  for (const e of edgeMap.values()) {
    if (!activeIds.has(e.from) || !activeIds.has(e.to)) continue;
    const kind = e.kinds.has("import") && e.kinds.has("call")
      ? "both"
      : e.kinds.has("import") ? "import" : "call";
    edges.push({
      from: e.from,
      to: e.to,
      weight: e.weight,
      kind,
      sampleSymbols: [...e.sampleSymbols],
    });
    modLookup.get(e.from).outDegree += 1;
    modLookup.get(e.to).inDegree += 1;
  }
  edges.sort((a, b) => b.weight - a.weight || a.from.localeCompare(b.from));

  // Hub detection
  if (modules.length > 0 && edges.length > 0) {
    const degrees = modules.map((m) => m.inDegree + m.outDegree).sort((a, b) => a - b);
    const median = degrees[Math.floor(degrees.length / 2)] || 0;
    const threshold = Math.max(3, median * 2);
    for (const m of modules) {
      if (m.inDegree + m.outDegree >= threshold) m.isHub = true;
    }
    if (!modules.some((m) => m.isHub) && edges.length >= 3) {
      const top = [...modules].sort((a, b) => (b.inDegree + b.outDegree) - (a.inDegree + a.outDegree))[0];
      if (top && top.inDegree + top.outDegree > 0) top.isHub = true;
    }
  }

  const totalSymbols = modules.reduce((s, m) => s + m.symbolCount, 0);
  const mermaid = generateMermaidGraph(modules, edges);

  return {
    workspace: root,
    projectName: path.basename(root),
    generatedAt: new Date().toISOString(),
    stats: {
      totalFiles: fileRecords.length,
      totalModules: modules.length,
      totalSymbols,
      totalEdges: edges.length,
      languages: languageCounts,
    },
    modules,
    edges,
    mermaid,
  };
}
