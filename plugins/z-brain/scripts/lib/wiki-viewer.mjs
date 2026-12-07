/**
 * Direct Interactive Repo Wiki & Architecture Diagram Viewer (z-brain)
 *
 * - Zero external dependencies, zero CDN scripts (100% offline).
 * - Pure inline SVG layered topological diagram (Pan, Zoom, Fit, Node Focus,
 *   Incoming/Outgoing Edge Highlighting) + live Mermaid Source tab.
 * - Semantic design tokens, 1px borders, Light/Dark mode, reduced-motion gated,
 *   mandatory 4-state matrix (Populated, Loading, Empty, Error).
 * - Supports 3 runtimes transparently: standalone file:// HTML, ephemeral
 *   `--serve` HTTP server (/api/wiki), and MCP App iframe (`ui/initialize`).
 */

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import cp from "node:child_process";
import { collectWikiViewerData, checkWikiStale, initWiki } from "./wiki.mjs";
import { resolveWorkspace } from "./workspace.mjs";
import { WIKI_VIEWER_CSS, WIKI_VIEWER_CLIENT_JS } from "./wiki-viewer-assets.mjs";

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function normalizeViewerPayload(data = {}) {
  const modules = Array.isArray(data.modules) ? data.modules : [];
  const cards = Array.isArray(data.cards) ? data.cards : [];
  const edges = Array.isArray(data.edges) ? data.edges : [];
  return {
    project: data.project || "repository",
    workspace: data.workspace || "",
    generatedAt: data.generatedAt || new Date().toISOString(),
    stats: data.stats || {
      total: modules.length + cards.length + (data.overview ? 1 : 0),
      stale: modules.filter((m) => m.stale).length,
      fresh: modules.filter((m) => !m.stale).length,
      modules: modules.length,
      cards: cards.length,
    },
    meta: data.meta || {},
    overview: data.overview || null,
    cards,
    modules,
    edges,
    mermaid: data.mermaid || 'flowchart LR\n  empty["No modules"]',
    gotchasBySlug: data.gotchasBySlug || {},
  };
}

/**
 * Renders the self-contained interactive Repo Wiki & Architecture Diagram HTML.
 */
export function renderWikiViewerHtml(rawData = {}, opts = {}) {
  const payload = normalizeViewerPayload(rawData);
  const title = escHtml(opts.title || `${payload.project} — Repo Wiki`);
  const embeddedJson = safeJsonForScript(payload);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
${WIKI_VIEWER_CSS}
</style>
</head>
<body>
<div class="app">
  <header class="topbar">
    <div class="brand">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="1.5" y="2" width="4.5" height="4.5" rx="1"/><rect x="10" y="2" width="4.5" height="4.5" rx="1"/><rect x="5.75" y="9.5" width="4.5" height="4.5" rx="1"/><path d="M6 4.25h4M3.75 6.5V8.5h4.25M12.25 6.5V8.5H8"/></svg>
      <span id="projectTitle">${escHtml(payload.project)} Repo Wiki</span>
    </div>
    <div class="stats-bar" id="statsBar">
      <span class="pill"><strong id="statModules">${payload.modules.length}</strong> modules</span>
      <span class="pill"><strong id="statEdges">${payload.edges.length}</strong> edges</span>
      <span class="pill ok" id="statFreshPill"><strong id="statFresh">${payload.stats.fresh ?? payload.modules.filter((m) => !m.stale).length}</strong> fresh</span>
      <span class="pill warn" id="statStalePill"><strong id="statStale">${payload.stats.stale ?? payload.modules.filter((m) => m.stale).length}</strong> stale</span>
      <span class="pill meta-pill hidden" id="statBranchPill"></span>
    </div>
    <div class="topbar-actions">
      <button type="button" class="btn" id="btnOverview" title="Show project overview">Overview</button>
      <button type="button" class="btn" id="btnReload" title="Refresh wiki state">Reload</button>
      <button type="button" class="btn" id="btnTheme" title="Toggle Light/Dark theme">Theme</button>
    </div>
  </header>

  <div class="err-banner" id="errorBanner" role="alert">
    <span id="errorText">Failed to refresh wiki data.</span>
    <button type="button" class="btn" id="btnRetry">Retry</button>
  </div>

  <main class="workspace">
    <aside class="sidebar" aria-label="Modules">
      <div class="sidebar-head">
        <input type="search" id="moduleSearch" class="search" placeholder="Filter modules or files..." aria-label="Filter modules">
      </div>
      <div class="module-list" id="moduleList"></div>
    </aside>

    <section class="canvas-pane" aria-label="Architecture Diagram">
      <div class="canvas-toolbar">
        <div class="tabs" role="tablist">
          <button type="button" class="tab active" id="tabDiagram" role="tab" aria-selected="true">Diagram</button>
          <button type="button" class="tab" id="tabMermaid" role="tab" aria-selected="false">Mermaid Source</button>
        </div>
        <div class="diagram-controls" id="zoomControls">
          <select id="layoutMode" class="select" aria-label="Diagram layout" title="Auto-arrange layout">
            <option value="grouped">Grouped</option>
            <option value="layered">Layered</option>
            <option value="radial">Radial</option>
            <option value="grid">Grid</option>
          </select>
          <button type="button" class="btn" id="btnRelayout" title="Reset manual positions and auto-arrange">Arrange</button>
          <button type="button" class="btn" id="btnEdgeMode" title="Cycle edge density: Top / All / Focus">Edges: Top</button>
          <span class="sep" aria-hidden="true"></span>
          <button type="button" class="btn" id="btnZoomOut" title="Zoom out">-</button>
          <span id="zoomLabel" class="pill" style="min-width:48px;justify-content:center">100%</span>
          <button type="button" class="btn" id="btnZoomIn" title="Zoom in">+</button>
          <button type="button" class="btn" id="btnZoomFit" title="Fit diagram">Fit</button>
        </div>
      </div>

      <div class="svg-wrap" id="diagramView">
        <svg id="diagramSvg" viewBox="0 0 960 560" aria-label="Module dependency graph">
          <defs>
            <marker id="arrowDefault" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1L10 5L0 9z" fill="var(--muted)"/></marker>
            <marker id="arrowOut" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1L10 5L0 9z" fill="var(--accent)"/></marker>
            <marker id="arrowIn" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1L10 5L0 9z" fill="var(--ok)"/></marker>
          </defs>
          <g id="viewport">
            <g id="groupsLayer"></g>
            <g id="edgesLayer"></g>
            <g id="nodesLayer"></g>
          </g>
        </svg>
        <div class="tooltip" id="nodeTooltip"></div>
      </div>

      <div class="mermaid-wrap hidden" id="mermaidView">
        <div class="mermaid-bar">
          <div class="tabs">
            <button type="button" class="tab active" id="mermaidScopeFull">Full Repo</button>
            <button type="button" class="tab" id="mermaidScopeMod">Selected Module</button>
          </div>
          <button type="button" class="btn primary" id="btnCopyMermaid">Copy Mermaid</button>
        </div>
        <pre class="mermaid-pre" id="mermaidSource"></pre>
      </div>

      <div class="state-overlay hidden" id="loadingOverlay" aria-busy="true">
        <div class="skeleton" style="width:180px"></div>
        <div class="skeleton" style="width:280px"></div>
        <div class="skeleton" style="width:220px"></div>
        <span style="font-size:12px;color:var(--muted)">Loading repository topology...</span>
      </div>

      <div class="state-overlay hidden" id="emptyOverlay">
        <svg width="24" height="24" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="2"/><path d="M5 6h6M5 9h4"/></svg>
        <div style="font-weight:600">No wiki modules indexed yet</div>
        <div style="font-size:12px;color:var(--muted);max-width:320px">Run <code>z-plugin wiki init</code> or <code>zbrain_wiki(action:"init")</code> to map modules and generate diagrams.</div>
        <button type="button" class="btn primary" id="btnInitEmpty">Initialize Wiki</button>
      </div>
    </section>

    <aside class="inspector" id="inspector" aria-label="Module Details"></aside>
  </main>
</div>

<script id="wiki-data" type="application/json">${embeddedJson}</script>
<script>
${WIKI_VIEWER_CLIENT_JS}
</script>
</body>
</html>`;
}

export async function openInBrowser(target) {
  if (process.platform === "win32") {
    const escaped = String(target).replace(/'/g, "''");
    cp.spawnSync("powershell", ["-NoProfile", "-Command", `Start-Process -FilePath '${escaped}'`], {
      stdio: "ignore",
      windowsHide: true,
    });
  } else if (process.platform === "darwin") {
    cp.spawn("open", [target], { detached: true, stdio: "ignore" }).unref();
  } else {
    cp.spawn("xdg-open", [target], { detached: true, stdio: "ignore" }).unref();
  }
}

/**
 * Generates and writes `.z-wiki/viewer.html` (auto-initializing skeleton if empty).
 */
export async function writeWikiViewer(db, workspace = process.cwd(), { outPath = null, open = false, autoInit = true } = {}) {
  const root = resolveWorkspace(workspace);
  const data = await collectWikiViewerData(db, root, { autoInit });
  const targetPath = outPath
    ? path.resolve(root, outPath)
    : path.join(root, ".z-wiki", "viewer.html");

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const html = renderWikiViewerHtml(data);
  fs.writeFileSync(targetPath, html, "utf8");

  if (open) {
    await openInBrowser(targetPath);
  }

  return {
    outPath: targetPath,
    project: data.project,
    moduleCount: data.modules.length,
    edgeCount: data.edges.length,
    staleCount: data.stats.stale,
    data,
  };
}

/**
 * Starts an ephemeral zero-daemon HTTP server on 127.0.0.1 for live diagram viewing.
 */
export async function startWikiViewerServer(db, workspace = process.cwd(), { port = 0, host = "127.0.0.1" } = {}) {
  const root = resolveWorkspace(workspace);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${host}`);
    if (url.pathname === "/api/wiki") {
      try {
        if (url.searchParams.get("init") === "1") {
          await initWiki(db, root);
        } else if (url.searchParams.get("refresh") === "1") {
          await checkWikiStale(db, root);
        }
        const data = await collectWikiViewerData(db, root, { autoInit: true });
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify(data));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
      try {
        const data = await collectWikiViewerData(db, root, { autoInit: true });
        const html = renderWikiViewerHtml(data);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(html);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(`Wiki viewer error: ${err.message}`);
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  return {
    url: `http://${host}:${actualPort}/`,
    port: actualPort,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
