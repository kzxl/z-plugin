/**
 * Semantic Repo Wiki Engine & Bidirectional Markdown Sync (z-brain)
 *
 * Bridges deterministic z-token topology (zero LLM tokens) with persistent
 * SQLite FTS5 wiki pages, content-hash stale detection, episodic gotcha
 * cross-referencing, and bidirectional `.z-wiki/` Markdown synchronization.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  upsertWikiPage,
  getWikiPage,
  listWikiPages,
  searchWikiPages,
  getWikiStats,
  getKnowledgeByFile,
  resolveProjectId,
  transact,
} from "./db.mjs";
import { resolveWorkspace } from "./workspace.mjs";

async function optionalImport(relativeUrl) {
  try {
    return await import(new URL(relativeUrl, import.meta.url).href);
  } catch {
    return null;
  }
}

function sha1Short(text) {
  return crypto.createHash("sha1").update(String(text || "")).digest("hex").slice(0, 12);
}

function normalizeRelPath(p) {
  return String(p || "").replace(/\\/g, "/").replace(/^\.\//, "");
}

function sanitizeSlugToFilename(slug) {
  const s = String(slug || "").trim().replace(/\\/g, "/");
  if (!s || s.includes("..") || path.isAbsolute(s)) {
    throw new Error(`Invalid wiki slug: ${slug}`);
  }
  return `${s.replace(/\//g, "--").replace(/[^A-Za-z0-9._-]/g, "_")}.md`;
}

function safeResolveOutDir(workspace, outDir = ".z-wiki") {
  const root = path.resolve(workspace);
  const target = path.resolve(root, outDir || ".z-wiki");
  const rel = path.relative(root, target);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Wiki output directory must stay inside workspace: ${outDir}`);
  }
  return target;
}

/**
 * Computes a deterministic content-based SHA-1 fingerprint over a sorted list
 * of workspace-relative file paths. Touching mtime without content edits does
 * not alter the fingerprint.
 */
export function computeFilesFingerprint(workspace, relPaths = []) {
  const root = path.resolve(workspace);
  const sorted = [...new Set((relPaths || []).map(normalizeRelPath).filter(Boolean))].sort();
  if (sorted.length === 0) return sha1Short("empty");
  const parts = [];
  for (const rel of sorted) {
    const abs = path.resolve(root, rel);
    try {
      const buf = fs.readFileSync(abs);
      parts.push(`${rel}:${sha1Short(buf)}`);
    } catch {
      parts.push(`${rel}:missing`);
    }
  }
  return sha1Short(parts.join("\n"));
}

function fallbackRepoMap(workspace) {
  const root = path.resolve(workspace);
  const entries = fs.readdirSync(root, { withFileTypes: true });
  const modules = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith(".") || e.name === "node_modules") continue;
    const files = [];
    const subRoot = path.join(root, e.name);
    for (const child of fs.readdirSync(subRoot, { withFileTypes: true })) {
      if (child.isFile()) files.push(`${e.name}/${child.name}`);
    }
    if (files.length === 0) continue;
    modules.push({
      id: e.name,
      title: e.name,
      rootPath: e.name,
      languages: [],
      fileCount: files.length,
      symbolCount: 0,
      files,
      entryPoints: [],
      keySymbols: [],
      inDegree: 0,
      outDegree: 0,
      isHub: false,
      fingerprint: computeFilesFingerprint(root, files),
    });
  }
  return {
    workspace: root,
    projectName: path.basename(root),
    generatedAt: new Date().toISOString(),
    stats: {
      totalFiles: modules.reduce((s, m) => s + m.fileCount, 0),
      totalModules: modules.length,
      totalSymbols: 0,
      totalEdges: 0,
      languages: {},
    },
    modules,
    edges: [],
    mermaid: `flowchart LR\n${modules.map((m) => `  m_${m.id.replace(/[^A-Za-z0-9_]/g, "_")}["${m.id}"]`).join("\n") || '  empty["Empty"]'}`,
  };
}

async function buildMapWithToken(workspace, opts = {}) {
  const mod = await optionalImport("../../../z-token/scripts/lib/repo-map.mjs");
  if (mod && typeof mod.buildRepoMap === "function") {
    return { map: mod.buildRepoMap(workspace, opts), generateMermaidGraph: mod.generateMermaidGraph };
  }
  return { map: fallbackRepoMap(workspace), generateMermaidGraph: null };
}

function buildSkeletonSummaryL0(mod) {
  const langs = mod.languages?.length ? mod.languages.join("/") : "mixed";
  const ep = mod.entryPoints?.length ? `entry: ${mod.entryPoints.slice(0, 2).map((f) => path.posix.basename(f)).join(", ")}` : "";
  const exportsList = mod.keySymbols?.slice(0, 4).map((s) => s.name).join(", ");
  const parts = [`${mod.fileCount} files (${langs})`, `${mod.symbolCount} symbols`];
  if (ep) parts.push(ep);
  if (exportsList) parts.push(`exports: ${exportsList}`);
  return parts.join(" · ");
}

function buildSkeletonContentL1(mod, outgoingEdges, incomingEdges) {
  const lines = [
    `## Module Structure`,
    `- **Root**: \`${mod.rootPath}\``,
    `- **Languages**: ${mod.languages?.length ? mod.languages.join(", ") : "unknown"}`,
    `- **Files**: ${mod.fileCount} | **Symbols**: ${mod.symbolCount} | **Hub**: ${mod.isHub ? "Yes" : "No"}`,
  ];
  if (mod.entryPoints?.length) {
    lines.push(`- **Entry Points**: ${mod.entryPoints.map((f) => `\`${f}\``).join(", ")}`);
  }
  if (mod.keySymbols?.length) {
    lines.push("", "## Key Symbols");
    for (const s of mod.keySymbols.slice(0, 10)) {
      lines.push(`- \`${s.name}\` (${s.kind}) — \`${s.file}:${s.line}\``);
    }
  }
  if (outgoingEdges.length > 0 || incomingEdges.length > 0) {
    lines.push("", "## Dependencies");
    for (const e of outgoingEdges) {
      const hint = e.sampleSymbols?.length ? ` (${e.sampleSymbols.slice(0, 3).join(", ")})` : "";
      lines.push(`- Depends on \`${e.to}\` [weight ${e.weight}, ${e.kind}]${hint}`);
    }
    for (const e of incomingEdges) {
      lines.push(`- Used by \`${e.from}\` [weight ${e.weight}, ${e.kind}]`);
    }
  }
  if (mod.files?.length) {
    lines.push("", "## Files");
    for (const f of mod.files.slice(0, 25)) {
      lines.push(`- \`${f}\``);
    }
    if (mod.files.length > 25) lines.push(`- ... and ${mod.files.length - 25} more files`);
  }
  return lines.join("\n");
}

function buildModuleMermaid(mod, outgoingEdges, incomingEdges, generateMermaidGraph) {
  const relatedIds = new Set([mod.id, ...outgoingEdges.map((e) => e.to), ...incomingEdges.map((e) => e.from)]);
  if (generateMermaidGraph) {
    const pseudoModules = [...relatedIds].map((id) => ({
      id,
      fileCount: id === mod.id ? mod.fileCount : 1,
      inDegree: id === mod.id ? incomingEdges.length : 1,
      outDegree: id === mod.id ? outgoingEdges.length : 1,
      isHub: id === mod.id ? mod.isHub : false,
    }));
    return generateMermaidGraph(pseudoModules, [...outgoingEdges, ...incomingEdges], { maxNodes: 12, maxEdges: 20 });
  }
  const san = (id) => `m_${String(id).replace(/[^A-Za-z0-9_]/g, "_")}`;
  const lines = ["flowchart LR", `  ${san(mod.id)}["${mod.id}"]`];
  for (const e of outgoingEdges) lines.push(`  ${san(mod.id)} --> ${san(e.to)}["${e.to}"]`);
  for (const e of incomingEdges) lines.push(`  ${san(e.from)}["${e.from}"] --> ${san(mod.id)}`);
  return lines.join("\n");
}

function normalizeDepsField(deps) {
  if (!Array.isArray(deps)) return [];
  return deps.map((d) => {
    if (typeof d === "string") return { target: d, weight: 1, kind: "manual", sampleSymbols: [] };
    return {
      target: d.target || d.to || d.slug || "",
      weight: d.weight || 1,
      kind: d.kind || "import",
      sampleSymbols: Array.isArray(d.sampleSymbols) ? d.sampleSymbols : [],
    };
  }).filter((d) => d.target);
}

/**
 * Scans workspace and initializes or refreshes the deterministic Repo Wiki skeleton.
 * Never overwrites agent/human-authored semantic prose; marks changed modules stale instead.
 */
export async function initWiki(db, workspace = process.cwd(), opts = {}) {
  const t0 = performance.now();
  const root = resolveWorkspace(workspace);
  const project = opts.project || resolveProjectId(db, root);
  const { map, generateMermaidGraph } = await buildMapWithToken(root, { cacheTtlMs: 0, ...opts });

  const outByMod = new Map();
  const inByMod = new Map();
  for (const e of map.edges || []) {
    if (!outByMod.has(e.from)) outByMod.set(e.from, []);
    outByMod.get(e.from).push(e);
    if (!inByMod.has(e.to)) inByMod.set(e.to, []);
    inByMod.get(e.to).push(e);
  }

  let created = 0;
  let updated = 0;
  let preserved = 0;
  let staleCount = 0;

  transact(db, () => {
    // 1. Module pages
    for (const mod of map.modules) {
      const existing = getWikiPage(db, root, mod.id);
      const outgoing = outByMod.get(mod.id) || [];
      const incoming = inByMod.get(mod.id) || [];
      const deps = outgoing.map((e) => ({
        target: e.to,
        weight: e.weight,
        kind: e.kind,
        sampleSymbols: e.sampleSymbols || [],
      }));
      const citations = (mod.keySymbols || []).map((s) => ({
        file: s.file,
        line: s.line,
        symbol: s.name,
        kind: s.kind,
      }));
      const mermaid = buildModuleMermaid(mod, outgoing, incoming, generateMermaidGraph);

      if (!existing) {
        upsertWikiPage(db, {
          project_id: project,
          workspace: root,
          slug: mod.id,
          title: mod.title || mod.id,
          kind: "module",
          summary_l0: buildSkeletonSummaryL0(mod),
          content_l1: buildSkeletonContentL1(mod, outgoing, incoming),
          mermaid,
          source_files: mod.files,
          citations,
          dependencies: deps,
          fingerprint: mod.fingerprint,
          stale: false,
          stale_reason: null,
          updated_by: "skeleton",
        });
        created++;
      } else if (existing.updated_by === "skeleton") {
        upsertWikiPage(db, {
          ...existing,
          project_id: project,
          workspace: root,
          title: mod.title || mod.id,
          summary_l0: buildSkeletonSummaryL0(mod),
          content_l1: buildSkeletonContentL1(mod, outgoing, incoming),
          mermaid,
          source_files: mod.files,
          citations,
          dependencies: deps,
          fingerprint: mod.fingerprint,
          stale: false,
          stale_reason: null,
          updated_by: "skeleton",
        });
        updated++;
      } else {
        const changed = existing.fingerprint !== mod.fingerprint;
        const stale = changed ? true : existing.stale;
        const staleReason = changed ? "fingerprint_changed" : existing.stale_reason;
        if (stale) staleCount++;
        upsertWikiPage(db, {
          ...existing,
          project_id: project,
          workspace: root,
          mermaid,
          source_files: mod.files,
          citations,
          dependencies: deps,
          fingerprint: existing.fingerprint,
          stale,
          stale_reason: staleReason,
        });
        preserved++;
      }
    }

    // 2. Overview page
    const overviewFp = sha1Short(
      map.modules.map((m) => `${m.id}:${m.fingerprint}`).sort().join("\n") + `|edges:${map.edges.length}`
    );
    const existingOverview = getWikiPage(db, root, "overview");
    const langs = Object.entries(map.stats.languages || {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([l, c]) => `${l}(${c})`)
      .join(", ");
    const overviewL0 = `${map.projectName}: ${map.stats.totalModules} modules, ${map.stats.totalFiles} files, ${map.stats.totalEdges} edges [${langs || "mixed"}]`;
    const overviewL1 = [
      `## Architecture Summary`,
      `- **Project**: \`${map.projectName}\``,
      `- **Modules**: ${map.stats.totalModules} | **Files**: ${map.stats.totalFiles} | **Symbols**: ${map.stats.totalSymbols} | **Cross-Module Edges**: ${map.stats.totalEdges}`,
      langs ? `- **Languages**: ${langs}` : null,
      "",
      "## Top Modules",
      ...map.modules.slice(0, 15).map((m) => `- **${m.id}**${m.isHub ? " `[HUB]`" : ""}: ${buildSkeletonSummaryL0(m)}`),
    ].filter((l) => l !== null).join("\n");

    if (!existingOverview) {
      upsertWikiPage(db, {
        project_id: project,
        workspace: root,
        slug: "overview",
        title: `${map.projectName} — Architecture Overview`,
        kind: "overview",
        summary_l0: overviewL0,
        content_l1: overviewL1,
        mermaid: map.mermaid,
        source_files: map.modules.map((m) => m.id),
        citations: [],
        dependencies: map.edges.map((e) => ({ from: e.from, target: e.to, weight: e.weight, kind: e.kind, sampleSymbols: e.sampleSymbols || [] })),
        fingerprint: overviewFp,
        stale: false,
        stale_reason: null,
        updated_by: "skeleton",
      });
      created++;
    } else if (existingOverview.updated_by === "skeleton") {
      upsertWikiPage(db, {
        ...existingOverview,
        project_id: project,
        workspace: root,
        title: `${map.projectName} — Architecture Overview`,
        summary_l0: overviewL0,
        content_l1: overviewL1,
        mermaid: map.mermaid,
        source_files: map.modules.map((m) => m.id),
        dependencies: map.edges.map((e) => ({ from: e.from, target: e.to, weight: e.weight, kind: e.kind, sampleSymbols: e.sampleSymbols || [] })),
        fingerprint: overviewFp,
        stale: false,
        stale_reason: null,
        updated_by: "skeleton",
      });
      updated++;
    } else {
      const changed = existingOverview.fingerprint !== overviewFp;
      const stale = changed ? true : existingOverview.stale;
      if (stale) staleCount++;
      upsertWikiPage(db, {
        ...existingOverview,
        project_id: project,
        workspace: root,
        mermaid: map.mermaid,
        source_files: map.modules.map((m) => m.id),
        dependencies: map.edges.map((e) => ({ from: e.from, target: e.to, weight: e.weight, kind: e.kind, sampleSymbols: e.sampleSymbols || [] })),
        stale,
        stale_reason: changed ? "topology_changed" : existingOverview.stale_reason,
      });
      preserved++;
    }
  });

  let markdownDir = null;
  if (opts.writeMarkdown !== false) {
    const syncRes = syncWikiMarkdown(db, root, { direction: "export", outDir: opts.outDir || ".z-wiki" });
    markdownDir = syncRes.outDir;
  }

  return {
    workspace: root,
    project,
    totalPages: getWikiStats(db, root).total,
    created,
    updated,
    preserved,
    staleCount,
    markdownDir,
    durationMs: Math.round((performance.now() - t0) * 100) / 100,
  };
}

/**
 * Verifies live content fingerprints and detects new untracked modules.
 */
export async function checkWikiStale(db, workspace = process.cwd(), opts = {}) {
  const root = resolveWorkspace(workspace);
  const pages = listWikiPages(db, { workspace: root });
  const now = new Date().toISOString();
  const stalePages = [];

  transact(db, () => {
    for (const page of pages) {
      if (page.slug === "overview") {
        if (page.stale) stalePages.push({ slug: page.slug, title: page.title, stale_reason: page.stale_reason, updated_by: page.updated_by });
        continue;
      }
      if (!Array.isArray(page.source_files) || page.source_files.length === 0) {
        if (page.stale) stalePages.push({ slug: page.slug, title: page.title, stale_reason: page.stale_reason, updated_by: page.updated_by });
        continue;
      }
      const liveFp = computeFilesFingerprint(root, page.source_files);
      if (page.fingerprint && liveFp !== page.fingerprint) {
        const missing = page.source_files.filter((rel) => !fs.existsSync(path.resolve(root, rel)));
        const reason = missing.length > 0 ? `missing: ${missing[0]}` : "content_changed";
        db.prepare("UPDATE wiki_pages SET stale = 1, stale_reason = ?, updated_at = ? WHERE id = ?").run(reason, now, page.id);
        stalePages.push({ slug: page.slug, title: page.title, stale_reason: reason, updated_by: page.updated_by });
      } else if (page.stale) {
        stalePages.push({ slug: page.slug, title: page.title, stale_reason: page.stale_reason, updated_by: page.updated_by });
      }
    }
  });

  let newModules = [];
  if (opts.checkNewModules !== false) {
    try {
      const { map } = await buildMapWithToken(root, { cacheTtlMs: 0, ignoreTests: opts.ignoreTests });
      const tracked = new Set(pages.map((p) => p.slug));
      newModules = map.modules.filter((m) => !tracked.has(m.id)).map((m) => m.id);
      if (newModules.length > 0) {
        const overview = getWikiPage(db, root, "overview");
        if (overview && !overview.stale) {
          db.prepare("UPDATE wiki_pages SET stale = 1, stale_reason = ?, updated_at = ? WHERE id = ?")
            .run(`new_modules: ${newModules.slice(0, 3).join(", ")}`, now, overview.id);
          stalePages.push({ slug: "overview", title: overview.title, stale_reason: `new_modules: ${newModules.slice(0, 3).join(", ")}`, updated_by: overview.updated_by });
        }
      }
    } catch {}
  }

  return {
    workspace: root,
    totalPages: pages.length,
    staleCount: stalePages.length,
    stalePages,
    newModules,
  };
}

/**
 * Updates or creates a semantic wiki page (e.g., enriched by Agent or human)
 * and clears its stale flag against the current file fingerprint.
 */
export function upsertWikiSemantic(db, workspace = process.cwd(), payload = {}) {
  const root = resolveWorkspace(workspace);
  const slug = String(payload.slug || "").trim();
  if (!slug) throw new Error("Wiki slug is required for update");

  const existing = getWikiPage(db, root, slug);
  const project = payload.project || existing?.project_id || resolveProjectId(db, root);
  const sourceFiles = Array.isArray(payload.source_files)
    ? payload.source_files.map(normalizeRelPath)
    : (existing?.source_files || []);
  const fingerprint = payload.fingerprint || (
    slug === "overview"
      ? (existing?.fingerprint || sha1Short(payload.content_l1 || payload.summary_l0 || slug))
      : computeFilesFingerprint(root, sourceFiles)
  );

  const saved = upsertWikiPage(db, {
    project_id: project,
    workspace: root,
    slug,
    title: payload.title || existing?.title || slug,
    kind: payload.kind || existing?.kind || (slug === "overview" ? "overview" : "module"),
    summary_l0: payload.summary_l0 !== undefined ? payload.summary_l0 : (existing?.summary_l0 || ""),
    content_l1: payload.content_l1 !== undefined ? payload.content_l1 : (existing?.content_l1 || ""),
    mermaid: payload.mermaid !== undefined ? payload.mermaid : (existing?.mermaid || ""),
    source_files: sourceFiles,
    citations: Array.isArray(payload.citations) ? payload.citations : (existing?.citations || []),
    dependencies: Array.isArray(payload.dependencies) ? payload.dependencies : (existing?.dependencies || []),
    fingerprint,
    stale: false,
    stale_reason: null,
    updated_by: payload.updated_by || "agent",
    created_at: existing?.created_at,
  });

  if (payload.syncMarkdown !== false) {
    try {
      syncWikiMarkdown(db, root, { direction: "export", outDir: payload.outDir || ".z-wiki" });
    } catch {}
  }

  return saved;
}

function parseFrontmatterAndBody(rawText) {
  const text = String(rawText || "");
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: text.trim() };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim();
    let v = line.slice(idx + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    meta[k] = v;
  }
  return { meta, body: m[2].trim() };
}

function extractSectionsFromMarkdown(body, fallbackTitle, fallbackL0) {
  const lines = body.split(/\r?\n/);
  let title = fallbackTitle;
  let summaryL0 = fallbackL0 || "";
  const l1Lines = [];
  let inSummary = false;
  let inDetails = false;

  for (const line of lines) {
    if (/^#\s+/.test(line) && !title) {
      title = line.replace(/^#\s+/, "").trim();
      continue;
    }
    if (/^##\s+Summary\s*\(L0\)/i.test(line)) {
      inSummary = true;
      inDetails = false;
      continue;
    }
    if (/^##\s+Details\s*\(L1\)/i.test(line)) {
      inSummary = false;
      inDetails = true;
      continue;
    }
    if (/^##\s+(?:Architecture Diagram|Citations|Modules)\b/i.test(line)) {
      inSummary = false;
      inDetails = false;
      continue;
    }
    if (inSummary) {
      if (line.trim() && !summaryL0) summaryL0 = line.trim();
      else if (line.trim()) summaryL0 += ` ${line.trim()}`;
      continue;
    }
    if (inDetails) {
      l1Lines.push(line);
    }
  }

  const contentL1 = l1Lines.length > 0 ? l1Lines.join("\n").trim() : body;
  return { title, summaryL0: summaryL0 || fallbackL0 || "", contentL1 };
}

function renderModuleMarkdown(page) {
  const lines = [
    "---",
    `slug: ${JSON.stringify(page.slug)}`,
    `title: ${JSON.stringify(page.title)}`,
    `kind: ${JSON.stringify(page.kind)}`,
    `updated_by: ${JSON.stringify(page.updated_by)}`,
    `fingerprint: ${JSON.stringify(page.fingerprint)}`,
    `stale: ${page.stale ? "true" : "false"}`,
    "---",
    "",
    `# ${page.title}`,
    "",
    `> Status: \`${page.stale ? `STALE (${page.stale_reason || "modified"})` : "FRESH"}\` · Author: \`${page.updated_by}\``,
    "",
    "## Summary (L0)",
    page.summary_l0 || "_No summary yet._",
    "",
  ];
  if (page.mermaid) {
    lines.push("## Architecture Diagram", "```mermaid", page.mermaid, "```", "");
  }
  lines.push("## Details (L1)", page.content_l1 || "_No details yet._", "");
  if (Array.isArray(page.citations) && page.citations.length > 0) {
    lines.push("## Citations", "| Symbol | Kind | Location |", "| :--- | :--- | :--- |");
    for (const c of page.citations.slice(0, 20)) {
      lines.push(`| \`${c.symbol || "-"}\` | ${c.kind || "-"} | \`${c.file}:${c.line}\` |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function renderIndexMarkdown(overview, modules) {
  const lines = [
    "---",
    `slug: "overview"`,
    `title: ${JSON.stringify(overview?.title || "Architecture Overview")}`,
    `kind: "overview"`,
    `updated_by: ${JSON.stringify(overview?.updated_by || "skeleton")}`,
    `fingerprint: ${JSON.stringify(overview?.fingerprint || "")}`,
    `stale: ${overview?.stale ? "true" : "false"}`,
    "---",
    "",
    `# ${overview?.title || "Repository Wiki"}`,
    "",
    "## Summary (L0)",
    overview?.summary_l0 || "_Run `zbrain_wiki(action:\"init\")` to generate overview._",
    "",
  ];
  if (overview?.mermaid) {
    lines.push("## Architecture Diagram", "```mermaid", overview.mermaid, "```", "");
  }
  lines.push("## Modules", "| Module | Status | Summary | Link |", "| :--- | :---: | :--- | :--- |");
  for (const m of modules) {
    const badge = m.stale ? "STALE" : "FRESH";
    const file = sanitizeSlugToFilename(m.slug);
    const sum = String(m.summary_l0 || "").replace(/\|/g, "\\|").slice(0, 120);
    lines.push(`| \`${m.slug}\` | ${badge} | ${sum} | [Details](./modules/${file}) |`);
  }
  if (overview?.content_l1) {
    lines.push("", "## Details (L1)", overview.content_l1);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Synchronizes `.z-wiki/` Markdown files <-> SQLite `wiki_pages`.
 * `direction`: 'export' | 'import' | 'both' (imports newer disk edits first, then exports).
 */
export function syncWikiMarkdown(db, workspace = process.cwd(), { direction = "both", outDir = ".z-wiki" } = {}) {
  const root = resolveWorkspace(workspace);
  const wikiDir = safeResolveOutDir(root, outDir);
  const modulesDir = path.join(wikiDir, "modules");
  const project = resolveProjectId(db, root);

  let imported = 0;
  let exported = 0;

  if (direction === "import" || direction === "both") {
    const candidates = [];
    const indexPath = path.join(wikiDir, "index.md");
    if (fs.existsSync(indexPath)) candidates.push({ file: indexPath, defaultSlug: "overview" });
    if (fs.existsSync(modulesDir)) {
      for (const name of fs.readdirSync(modulesDir)) {
        if (!name.endsWith(".md")) continue;
        candidates.push({ file: path.join(modulesDir, name), defaultSlug: name.replace(/\.md$/, "").replace(/--/g, "/") });
      }
    }

    transact(db, () => {
      for (const item of candidates) {
        let stat;
        try {
          stat = fs.statSync(item.file);
        } catch {
          continue;
        }
        const raw = fs.readFileSync(item.file, "utf8");
        const { meta, body } = parseFrontmatterAndBody(raw);
        const slug = meta.slug || item.defaultSlug;
        const existing = getWikiPage(db, root, slug);
        const dbUpdatedMs = existing ? Date.parse(existing.updated_at || "") || 0 : 0;

        // Import when disk file is newer than DB or DB doesn't have the page
        if (!existing || stat.mtimeMs > dbUpdatedMs + 500) {
          const parsed = extractSectionsFromMarkdown(body, meta.title || existing?.title || slug, existing?.summary_l0 || "");
          const nextAuthor = meta.updated_by && meta.updated_by !== "skeleton"
            ? meta.updated_by
            : (existing ? "human" : "human");
          upsertWikiPage(db, {
            project_id: existing?.project_id || project,
            workspace: root,
            slug,
            title: parsed.title || slug,
            kind: meta.kind || existing?.kind || (slug === "overview" ? "overview" : "module"),
            summary_l0: parsed.summaryL0 || existing?.summary_l0 || "",
            content_l1: parsed.contentL1 || existing?.content_l1 || "",
            mermaid: existing?.mermaid || "",
            source_files: existing?.source_files || [],
            citations: existing?.citations || [],
            dependencies: existing?.dependencies || [],
            fingerprint: meta.fingerprint || existing?.fingerprint || "",
            stale: meta.stale === "true",
            stale_reason: meta.stale === "true" ? (existing?.stale_reason || "markdown_import") : null,
            updated_by: nextAuthor,
            created_at: existing?.created_at,
          });
          imported++;
        }
      }
    });
  }

  if (direction === "export" || direction === "both") {
    const pages = listWikiPages(db, { workspace: root });
    const overview = pages.find((p) => p.slug === "overview" || p.kind === "overview") || null;
    const modules = pages.filter((p) => p.slug !== "overview" && p.kind !== "overview");

    fs.mkdirSync(modulesDir, { recursive: true });
    fs.writeFileSync(path.join(wikiDir, "index.md"), renderIndexMarkdown(overview, modules), "utf8");
    exported++;

    for (const mod of modules) {
      const fname = sanitizeSlugToFilename(mod.slug);
      fs.writeFileSync(path.join(modulesDir, fname), renderModuleMarkdown(mod), "utf8");
      exported++;
    }
  }

  return { workspace: root, outDir: wikiDir, direction, imported, exported };
}

/**
 * Formats the ultra-lean L0 Wiki Map for Agent cold-start (~300-500 tokens).
 */
export function getWikiL0Map(db, workspace = process.cwd(), { budgetChars = 2400 } = {}) {
  const root = resolveWorkspace(workspace);
  const pages = listWikiPages(db, { workspace: root });
  if (pages.length === 0) {
    return `[Z-BRAIN WIKI] No wiki initialized for "${path.basename(root)}". Call zbrain_wiki(action:"init") to scan and create the repository wiki.`;
  }

  const overview = pages.find((p) => p.slug === "overview" || p.kind === "overview");
  const modules = pages.filter((p) => p.slug !== "overview" && p.kind !== "overview");
  const staleCount = pages.filter((p) => p.stale).length;

  const lines = [
    `[Z-BRAIN WIKI L0] ${overview?.title || path.basename(root)} (${modules.length} modules, ${staleCount} stale)`,
    overview?.summary_l0 ? `Overview: ${overview.summary_l0}` : null,
    "",
    "Modules:",
  ].filter((l) => l !== null);

  for (const m of modules) {
    const badge = m.stale ? "[STALE]" : "[FRESH]";
    const deps = normalizeDepsField(m.dependencies).slice(0, 3).map((d) => d.target).join(",");
    const depHint = deps ? ` -> ${deps}` : "";
    lines.push(`- ${m.slug} ${badge} (${m.updated_by}) — ${m.summary_l0}${depHint}`);
  }

  lines.push("", 'Tip: Call zbrain_wiki(action:"page", slug:"<module>") for L1 details or zbrain_wiki(action:"view") for interactive architecture diagram.');

  const out = [];
  let used = 0;
  for (const line of lines) {
    const cost = line.length + 1;
    if (used + cost > budgetChars) {
      const footer = "... (wiki map capped; use zbrain_wiki(action:\"search\", query:\"...\") or action:\"page\")";
      if (out.length > 0 && used + footer.length + 1 <= budgetChars) out.push(footer);
      break;
    }
    out.push(line);
    used += cost;
  }
  return out.join("\n");
}

/**
 * Returns formatted L1 Module Card joined with related episodic Z-Brain gotchas.
 */
export function getWikiPageView(db, workspace = process.cwd(), slug) {
  const root = resolveWorkspace(workspace);
  const page = getWikiPage(db, root, slug);
  if (!page) {
    return `[Z-BRAIN WIKI] Page "${slug}" not found. Call zbrain_wiki(action:"map") to list available modules.`;
  }

  const badge = page.stale ? `STALE (${page.stale_reason || "modified"})` : "FRESH";
  const lines = [
    `# ${page.title} [${badge}]`,
    `Slug: \`${page.slug}\` | Kind: ${page.kind} | Author: ${page.updated_by} | Updated: ${page.updated_at}`,
    "",
    `**Summary (L0):** ${page.summary_l0 || "-"}`,
  ];

  const deps = normalizeDepsField(page.dependencies);
  if (deps.length > 0) {
    lines.push(`**Dependencies:** ${deps.map((d) => `${d.target} (${d.weight})`).join(", ")}`);
  }

  if (page.content_l1) {
    lines.push("", page.content_l1);
  }

  if (Array.isArray(page.citations) && page.citations.length > 0) {
    lines.push("", "## Code Citations");
    for (const c of page.citations.slice(0, 12)) {
      lines.push(`- \`${c.file}:${c.line}\` — ${c.symbol} (${c.kind})`);
    }
  }

  // Join related episodic gotchas from z-brain for this module's source files
  const relatedGotchas = [];
  const seenAtomIds = new Set();
  for (const rel of (page.source_files || []).slice(0, 8)) {
    try {
      const found = getKnowledgeByFile(db, rel, { limit: 2 });
      for (const atom of found.atoms || []) {
        if (!seenAtomIds.has(atom.id)) {
          seenAtomIds.add(atom.id);
          relatedGotchas.push(atom);
        }
      }
    } catch {}
    if (relatedGotchas.length >= 3) break;
  }
  if (relatedGotchas.length > 0) {
    lines.push("", "## Related Z-Brain Gotchas");
    for (const a of relatedGotchas.slice(0, 3)) {
      lines.push(`- [#${a.id}] (${a.trust_level}) ${a.question} -> ${a.gotcha_fix || a.answer}`);
    }
  }

  return lines.join("\n");
}

/**
 * Builds structured JSON payload for the interactive Wiki & Architecture Diagram Viewer.
 */
export async function collectWikiViewerData(db, workspace = process.cwd(), opts = {}) {
  const root = resolveWorkspace(workspace);
  let pages = listWikiPages(db, { workspace: root });
  if (pages.length === 0 && opts.autoInit !== false) {
    await initWiki(db, root, { writeMarkdown: opts.writeMarkdown === true });
    pages = listWikiPages(db, { workspace: root });
  }

  const stats = getWikiStats(db, root);
  const overview = pages.find((p) => p.slug === "overview" || p.kind === "overview") || null;
  const modulePages = pages.filter((p) => p.slug !== "overview" && p.kind !== "overview");

  // Reconstruct directed module edges
  const edgeMap = new Map();
  const validSlugs = new Set(modulePages.map((m) => m.slug));

  if (overview && Array.isArray(overview.dependencies)) {
    for (const d of overview.dependencies) {
      const from = d.from;
      const to = d.target || d.to;
      if (from && to && validSlugs.has(from) && validSlugs.has(to)) {
        edgeMap.set(`${from}->${to}`, {
          from,
          to,
          weight: d.weight || 1,
          kind: d.kind || "import",
          sampleSymbols: Array.isArray(d.sampleSymbols) ? d.sampleSymbols : [],
        });
      }
    }
  }
  for (const mod of modulePages) {
    for (const d of normalizeDepsField(mod.dependencies)) {
      if (validSlugs.has(d.target) && d.target !== mod.slug) {
        const key = `${mod.slug}->${d.target}`;
        if (!edgeMap.has(key)) {
          edgeMap.set(key, {
            from: mod.slug,
            to: d.target,
            weight: d.weight || 1,
            kind: d.kind || "import",
            sampleSymbols: d.sampleSymbols || [],
          });
        }
      }
    }
  }

  const edges = [...edgeMap.values()];
  const inDeg = new Map();
  const outDeg = new Map();
  for (const e of edges) {
    outDeg.set(e.from, (outDeg.get(e.from) || 0) + 1);
    inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
  }

  const gotchasBySlug = {};
  for (const mod of modulePages) {
    const items = [];
    const seen = new Set();
    for (const rel of (mod.source_files || []).slice(0, 6)) {
      try {
        const res = getKnowledgeByFile(db, rel, { limit: 2 });
        for (const a of res.atoms || []) {
          if (!seen.has(a.id)) {
            seen.add(a.id);
            items.push({
              id: a.id,
              trust_level: a.trust_level,
              question: a.question,
              fix: a.gotcha_fix || a.answer,
            });
          }
        }
      } catch {}
      if (items.length >= 3) break;
    }
    if (items.length > 0) gotchasBySlug[mod.slug] = items;
  }

  const modules = modulePages.map((m) => {
    const ind = inDeg.get(m.slug) || 0;
    const outd = outDeg.get(m.slug) || 0;
    return {
      slug: m.slug,
      title: m.title,
      kind: m.kind,
      summary_l0: m.summary_l0,
      content_l1: m.content_l1,
      mermaid: m.mermaid,
      source_files: m.source_files || [],
      citations: m.citations || [],
      dependencies: normalizeDepsField(m.dependencies),
      stale: Boolean(m.stale),
      stale_reason: m.stale_reason,
      updated_by: m.updated_by,
      updated_at: m.updated_at,
      inDegree: ind,
      outDegree: outd,
      isHub: ind + outd >= 3,
      gotchas: gotchasBySlug[m.slug] || [],
    };
  });

  return {
    project: resolveProjectId(db, root),
    workspace: root,
    generatedAt: new Date().toISOString(),
    stats,
    overview: overview
      ? {
          slug: overview.slug,
          title: overview.title,
          summary_l0: overview.summary_l0,
          content_l1: overview.content_l1,
          mermaid: overview.mermaid,
          stale: Boolean(overview.stale),
          stale_reason: overview.stale_reason,
          updated_by: overview.updated_by,
          updated_at: overview.updated_at,
        }
      : null,
    modules,
    edges,
    mermaid: overview?.mermaid || "flowchart LR\n  empty[\"No overview\"]",
    gotchasBySlug,
  };
}

export { searchWikiPages, listWikiPages, getWikiPage, getWikiStats };
