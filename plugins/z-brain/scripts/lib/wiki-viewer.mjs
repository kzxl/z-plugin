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
:root{
  color-scheme:light dark;
  --bg:hsl(220 20% 98%);
  --surface:hsl(0 0% 100%);
  --surface-2:hsl(220 16% 95%);
  --border:hsl(220 14% 86%);
  --fg:hsl(222 28% 12%);
  --muted:hsl(220 10% 45%);
  --accent:hsl(214 82% 46%);
  --accent-soft:hsl(214 82% 94%);
  --accent-fg:hsl(0 0% 100%);
  --ok:hsl(152 62% 34%);
  --ok-soft:hsl(152 55% 93%);
  --warn:hsl(36 86% 42%);
  --warn-soft:hsl(38 92% 93%);
  --danger:hsl(0 72% 48%);
  --danger-soft:hsl(0 75% 94%);
  --mono:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;
  --sans:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
}
@media (prefers-color-scheme:dark){
  :root:not([data-theme="light"]){
    --bg:hsl(222 18% 9%);
    --surface:hsl(222 16% 12%);
    --surface-2:hsl(222 15% 16%);
    --border:hsl(222 14% 22%);
    --fg:hsl(220 20% 93%);
    --muted:hsl(220 10% 62%);
    --accent:hsl(212 92% 62%);
    --accent-soft:hsl(212 52% 20%);
    --accent-fg:hsl(222 28% 10%);
    --ok:hsl(152 58% 54%);
    --ok-soft:hsl(152 40% 18%);
    --warn:hsl(38 90% 58%);
    --warn-soft:hsl(38 45% 18%);
    --danger:hsl(0 78% 62%);
    --danger-soft:hsl(0 45% 20%);
  }
}
:root[data-theme="dark"]{
  --bg:hsl(222 18% 9%);
  --surface:hsl(222 16% 12%);
  --surface-2:hsl(222 15% 16%);
  --border:hsl(222 14% 22%);
  --fg:hsl(220 20% 93%);
  --muted:hsl(220 10% 62%);
  --accent:hsl(212 92% 62%);
  --accent-soft:hsl(212 52% 20%);
  --accent-fg:hsl(222 28% 10%);
  --ok:hsl(152 58% 54%);
  --ok-soft:hsl(152 40% 18%);
  --warn:hsl(38 90% 58%);
  --warn-soft:hsl(38 45% 18%);
  --danger:hsl(0 78% 62%);
  --danger-soft:hsl(0 45% 20%);
}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);font:13px/1.45 var(--sans);-webkit-font-smoothing:antialiased}
button,input,select{font:inherit;color:inherit}
button:focus-visible,input:focus-visible,select:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.app{display:grid;grid-template-rows:44px 1fr;height:100vh;overflow:hidden}
.topbar{display:flex;align-items:center;gap:10px;padding:0 12px;background:var(--surface);border-bottom:1px solid var(--border)}
.brand{display:flex;align-items:center;gap:7px;font-weight:650;font-size:13px;white-space:nowrap}
.brand svg{color:var(--accent);flex:none}
.stats-bar{display:flex;align-items:center;gap:6px;margin-left:8px;font-size:11.5px;font-variant-numeric:tabular-nums}
.pill{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border:1px solid var(--border);border-radius:4px;background:var(--surface-2);color:var(--muted)}
.pill strong{color:var(--fg);font-weight:600}
.pill.ok{color:var(--ok);background:var(--ok-soft);border-color:transparent}
.pill.warn{color:var(--warn);background:var(--warn-soft);border-color:transparent}
.topbar-actions{margin-left:auto;display:flex;align-items:center;gap:6px}
.btn{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border:1px solid var(--border);border-radius:5px;background:var(--surface);cursor:pointer;font-size:12px;font-weight:500}
.btn:hover{background:var(--surface-2);border-color:var(--accent)}
.btn.primary{background:var(--accent);color:var(--accent-fg);border-color:var(--accent)}
.btn.active{background:var(--accent-soft);color:var(--accent);border-color:var(--accent)}
.workspace{display:grid;grid-template-columns:250px minmax(360px,1fr) 360px;min-height:0;overflow:hidden}
@media (max-width:1080px){.workspace{grid-template-columns:220px 1fr 310px}}
@media (max-width:860px){.workspace{grid-template-columns:1fr;grid-template-rows:170px 340px 1fr;overflow:auto}}
@media (max-width:780px){
  .topbar{flex-wrap:wrap;height:auto;min-height:44px;padding:6px 10px;gap:6px}
  .app{grid-template-rows:auto 1fr}
  .stats-bar{margin-left:0}
  .workspace{grid-template-columns:1fr;grid-template-rows:160px 340px minmax(220px,auto);overflow:auto}
  .sidebar{border-right:0;border-bottom:1px solid var(--border)}
  .inspector{border-left:0;border-top:1px solid var(--border)}
}
@media (max-width:520px){
  .stats-bar .pill:not(.ok):not(.warn){display:none}
}
.sidebar{display:flex;flex-direction:column;border-right:1px solid var(--border);background:var(--surface);min-height:0}
.sidebar-head{padding:8px;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:6px}
.search{width:100%;padding:5px 8px;border:1px solid var(--border);border-radius:5px;background:var(--bg);font-size:12px}
.module-list{flex:1;overflow:auto;padding:4px}
.mod-item{width:100%;text-align:left;display:flex;flex-direction:column;gap:2px;padding:7px 8px;border:1px solid transparent;border-radius:5px;background:transparent;cursor:pointer;margin-bottom:2px}
.mod-item:hover{background:var(--surface-2)}
.mod-item.selected{background:var(--accent-soft);border-color:var(--accent)}
.mod-row{display:flex;align-items:center;justify-content:space-between;gap:6px}
.mod-name{font-family:var(--mono);font-size:11.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.badge{font-size:10px;font-weight:650;padding:1px 5px;border-radius:3px;text-transform:uppercase;letter-spacing:.03em;flex:none}
.badge.fresh{background:var(--ok-soft);color:var(--ok)}
.badge.stale{background:var(--warn-soft);color:var(--warn)}
.badge.hub{background:var(--accent-soft);color:var(--accent)}
.badge.card{background:var(--surface-2);color:var(--muted);border:1px solid var(--border)}
.meta-pill{font-family:var(--mono);font-size:11px}
.side-section-title{font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:650;padding:6px 8px 3px}
.tree-group{margin-bottom:4px}
.tree-head{width:100%;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px;border:0;border-radius:4px;background:transparent;cursor:pointer;font-size:11px;font-weight:650;color:var(--muted);text-align:left}
.tree-head:hover{background:var(--surface-2);color:var(--fg)}
.tree-children{padding-left:8px;border-left:1px solid var(--border);margin-left:9px}
.mod-meta{font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.canvas-pane{display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--bg);position:relative}
.canvas-toolbar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:6px 10px;border-bottom:1px solid var(--border);background:var(--surface)}
.tabs{display:inline-flex;border:1px solid var(--border);border-radius:5px;padding:2px;background:var(--surface-2);gap:2px}
.tab{padding:3px 9px;border:0;border-radius:4px;background:transparent;cursor:pointer;font-size:11.5px;font-weight:500;color:var(--muted)}
.tab.active{background:var(--surface);color:var(--fg)}
.select{padding:3px 7px;border:1px solid var(--border);border-radius:5px;background:var(--surface);font-size:11.5px;font-weight:500;cursor:pointer}
.select:hover{border-color:var(--accent)}
.diagram-controls,.zoom-group{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.sep{width:1px;height:16px;background:var(--border)}
.svg-wrap{flex:1;position:relative;overflow:hidden;cursor:grab;user-select:none}
.svg-wrap.dragging{cursor:grabbing}
svg#diagramSvg{width:100%;height:100%;display:block}
.group-box{fill:var(--surface-2);fill-opacity:.38;stroke:var(--border);stroke-width:1;stroke-dasharray:4 3}
.group-label{fill:var(--muted);font-family:var(--sans);font-size:10.5px;font-weight:650;letter-spacing:.04em;text-transform:uppercase;pointer-events:none}
.node-group{cursor:grab}
.node-group.node-dragging{cursor:grabbing}
.node-group rect.node-box{fill:var(--surface);stroke:var(--border);stroke-width:1.25}
.node-group.hub rect.node-box{stroke:var(--accent);stroke-width:1.6}
.node-group.stale rect.node-box{stroke:var(--warn);stroke-dasharray:4 2}
.node-group.selected rect.node-box{fill:var(--accent-soft);stroke:var(--accent);stroke-width:2}
.node-group.node-dragging rect.node-box{stroke:var(--accent);stroke-width:2.2}
.node-group.dimmed{opacity:.24}
.edge-path{fill:none;stroke:var(--border);stroke-width:1.3;opacity:.85}
.edge-path.subtle{opacity:.38}
.edge-path.out{stroke:var(--accent);stroke-width:2.1;opacity:1}
.edge-path.in{stroke:var(--ok);stroke-width:2.1;opacity:1}
.edge-path.dimmed{opacity:.12}
.tooltip{position:absolute;pointer-events:none;z-index:20;max-width:280px;padding:7px 9px;background:var(--surface);border:1px solid var(--border);border-radius:5px;font-size:11.5px;display:none}
.mermaid-wrap{flex:1;display:flex;flex-direction:column;padding:10px;min-height:0;gap:8px}
.mermaid-bar{display:flex;align-items:center;justify-content:space-between;gap:8px}
.mermaid-pre{flex:1;margin:0;padding:12px;overflow:auto;background:var(--surface);border:1px solid var(--border);border-radius:6px;font-family:var(--mono);font-size:12px;line-height:1.5;white-space:pre}
.inspector{display:flex;flex-direction:column;border-left:1px solid var(--border);background:var(--surface);min-height:0;overflow:auto;padding:12px;gap:12px}
.insp-head{border-bottom:1px solid var(--border);padding-bottom:8px}
.insp-title{font-size:14px;font-weight:650;margin:0;word-break:break-word}
.insp-sub{font-family:var(--mono);font-size:11px;color:var(--muted);margin-top:3px;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.section-label{font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:650;margin-bottom:5px}
.summary-box{padding:8px 10px;border:1px solid var(--border);border-radius:5px;background:var(--surface-2);font-size:12px}
.dep-list{display:flex;flex-wrap:wrap;gap:5px}
.dep-pill{padding:3px 7px;border:1px solid var(--border);border-radius:4px;background:var(--bg);font-family:var(--mono);font-size:11px;cursor:pointer}
.dep-pill:hover{border-color:var(--accent);color:var(--accent)}
.md-body{font-size:12px;line-height:1.55}
.md-body h2,.md-body h3{font-size:12.5px;margin:10px 0 4px;font-weight:650}
.md-body ul{margin:4px 0;padding-left:18px}
.md-body li{margin:2px 0}
.md-body code{font-family:var(--mono);font-size:11px;padding:1px 4px;border-radius:3px;background:var(--surface-2)}
.md-body pre{padding:8px;border:1px solid var(--border);border-radius:5px;background:var(--bg);overflow:auto;font-family:var(--mono);font-size:11px}
.cite-list{display:flex;flex-direction:column;gap:4px}
.cite-row{display:flex;justify-content:space-between;gap:8px;font-size:11.5px;padding:4px 6px;border:1px solid var(--border);border-radius:4px;background:var(--bg);width:100%;text-align:left}
button.cite-row{cursor:pointer}
button.cite-row:hover{border-color:var(--accent);background:var(--surface-2)}
.cite-sym{font-family:var(--mono);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cite-loc{font-family:var(--mono);color:var(--muted);font-size:11px;flex:none}
.gotcha-card{padding:7px 9px;border:1px solid var(--border);border-left:3px solid var(--warn);border-radius:4px;background:var(--bg);font-size:11.5px}
.state-overlay{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;text-align:center;background:var(--bg);z-index:30;gap:10px}
.state-overlay.hidden{display:none}
.skeleton{height:14px;width:240px;max-width:80%;border-radius:4px;background:var(--surface-2);border:1px solid var(--border)}
.err-banner{display:none;padding:7px 12px;background:var(--danger-soft);color:var(--danger);border-bottom:1px solid var(--border);font-size:12px;align-items:center;justify-content:space-between;gap:8px}
.err-banner.visible{display:flex}
.hidden{display:none !important}
@media (prefers-reduced-motion:no-preference){
  .skeleton{animation:pulse 1.2s ease-in-out infinite}
  @keyframes pulse{0%,100%{opacity:.55}50%{opacity:1}}
}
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
(function () {
  var data = JSON.parse(document.getElementById("wiki-data").textContent || "{}");
  var selectedSlug = null;
  var selectedCardSlug = null;
  var collapsedGroups = {};
  var filterText = "";
  var activeTab = "diagram";
  var mermaidScope = "full";
  var cam = { x: 24, y: 24, scale: 1 };
  var dragging = false;
  var dragStart = { x: 0, y: 0 };
  var dragMoved = false;
  var dragNode = null;
  var suppressNodeClick = false;
  var layoutMode = "grouped";
  var edgeMode = "all";
  var edgeModeManual = false;
  var manualPos = {};
  var pendingRpc = {}, rpcId = 1, inIframe = window.parent && window.parent !== window;

  function workspaceKey() {
    return (data && (data.workspace || data.project)) || "default";
  }

  function loadLayoutState() {
    try {
      var savedMode = localStorage.getItem("zbrain-wiki-layout:" + workspaceKey());
      layoutMode = (savedMode === "grouped" || savedMode === "layered" || savedMode === "radial" || savedMode === "grid") ? savedMode : "grouped";
    } catch (e) {
      layoutMode = "grouped";
    }
    loadManualPos();
    if (!edgeModeManual) {
      edgeMode = (data.edges && data.edges.length > 50) ? "top" : "all";
    }
    syncLayoutControls();
  }

  function saveLayoutMode() {
    try { localStorage.setItem("zbrain-wiki-layout:" + workspaceKey(), layoutMode); } catch (e) {}
  }

  function loadManualPos() {
    try {
      var raw = localStorage.getItem("zbrain-wiki-pos:" + workspaceKey() + ":" + layoutMode);
      manualPos = raw ? (JSON.parse(raw) || {}) : {};
    } catch (e) {
      manualPos = {};
    }
  }

  function saveManualPos() {
    try { localStorage.setItem("zbrain-wiki-pos:" + workspaceKey() + ":" + layoutMode, JSON.stringify(manualPos)); } catch (e) {}
  }

  function clearManualPos() {
    manualPos = {};
    try { localStorage.removeItem("zbrain-wiki-pos:" + workspaceKey() + ":" + layoutMode); } catch (e) {}
  }

  function syncLayoutControls() {
    var sel = document.getElementById("layoutMode");
    if (sel) sel.value = layoutMode;
    var edgeBtn = document.getElementById("btnEdgeMode");
    if (edgeBtn) {
      var label = edgeMode === "top" ? "Edges: Top" : (edgeMode === "focus" ? "Edges: Focus" : "Edges: All");
      edgeBtn.textContent = label;
      edgeBtn.classList.toggle("active", edgeMode === "focus");
    }
  }

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function renderMd(md) {
    var lines = String(md || "").split(/\\r?\\n/);
    var out = [], inUl = false, inPre = false, preBuf = [];
    function closeUl() { if (inUl) { out.push("</ul>"); inUl = false; } }
    function inline(s) {
      return esc(s)
        .replace(/\`([^\`]+)\`/g, "<code>$1</code>")
        .replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>");
    }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (/^\`\`\`/.test(line.trim())) {
        closeUl();
        if (!inPre) { inPre = true; preBuf = []; }
        else { out.push("<pre>" + esc(preBuf.join("\\n")) + "</pre>"); inPre = false; }
        continue;
      }
      if (inPre) { preBuf.push(line); continue; }
      if (/^###\\s+/.test(line)) { closeUl(); out.push("<h3>" + inline(line.replace(/^###\\s+/, "")) + "</h3>"); }
      else if (/^##\\s+/.test(line)) { closeUl(); out.push("<h2>" + inline(line.replace(/^##\\s+/, "")) + "</h2>"); }
      else if (/^[-*]\\s+/.test(line.trim())) {
        if (!inUl) { out.push("<ul>"); inUl = true; }
        out.push("<li>" + inline(line.trim().replace(/^[-*]\\s+/, "")) + "</li>");
      } else if (line.trim()) {
        closeUl();
        out.push("<p>" + inline(line) + "</p>");
      } else {
        closeUl();
      }
    }
    closeUl();
    if (inPre) out.push("<pre>" + esc(preBuf.join("\\n")) + "</pre>");
    return out.join("");
  }

  function recomputeLayoutBounds(layout) {
    if (!layout) return layout;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    (layout.placed || []).forEach(function (item) {
      if (item.x < minX) minX = item.x;
      if (item.y < minY) minY = item.y;
      if (item.x + item.w > maxX) maxX = item.x + item.w;
      if (item.y + item.h > maxY) maxY = item.y + item.h;
    });
    (layout.groups || []).forEach(function (g) {
      if (g.x < minX) minX = g.x;
      if (g.y < minY) minY = g.y;
      if (g.x + g.w > maxX) maxX = g.x + g.w;
      if (g.y + g.h > maxY) maxY = g.y + g.h;
    });
    if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 600; maxY = 400; }
    layout.minX = minX - 20;
    layout.minY = minY - 20;
    layout.maxX = maxX + 20;
    layout.maxY = maxY + 20;
    layout.width = Math.max(240, layout.maxX - layout.minX);
    layout.height = Math.max(180, layout.maxY - layout.minY);
    return layout;
  }

  function groupNameOf(slug) {
    if (slug.indexOf("/") !== -1) return slug.split("/")[0];
    if (/^(Winform|Web|WPF|WCF|Updater|AutoCallApiTool|Client|Mobile|Desktop|App)$/i.test(slug)) return "Apps / UI";
    if (/^(Shared|Common|Database|DB|Infra|Infrastructure|Contracts)$/i.test(slug)) return "Foundation";
    if (/^(tests?|scripts|Tools|_dev-tools|temp_old_designers|docs)$/i.test(slug)) return "Tooling & Tests";
    return "Modules";
  }

  function layoutGraph(modules, edges, mode, manualPositions) {
    var nodeW = 192, nodeH = 58;
    var map = new Map();
    var inDeg = new Map(), outDeg = new Map(), adjOut = new Map(), adjIn = new Map();
    modules.forEach(function (m) {
      map.set(m.slug, m);
      inDeg.set(m.slug, 0);
      outDeg.set(m.slug, 0);
      adjOut.set(m.slug, []);
      adjIn.set(m.slug, []);
    });
    edges.forEach(function (e) {
      if (map.has(e.from) && map.has(e.to) && e.from !== e.to) {
        adjOut.get(e.from).push(e.to);
        adjIn.get(e.to).push(e.from);
        outDeg.set(e.from, (outDeg.get(e.from) || 0) + 1);
        inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
      }
    });
    function totalDeg(slug) { return (inDeg.get(slug) || 0) + (outDeg.get(slug) || 0); }

    var placed = [];
    var pos = new Map();
    var groups = [];
    function putNode(m, x, y) {
      var item = { mod: m, x: Math.round(x), y: Math.round(y), w: nodeW, h: nodeH };
      placed.push(item);
      pos.set(m.slug, item);
    }

    if (mode === "grid") {
      var sortedGrid = modules.slice().sort(function (a, b) {
        if (Boolean(a.isHub) !== Boolean(b.isHub)) return a.isHub ? -1 : 1;
        if (Boolean(a.stale) !== Boolean(b.stale)) return a.stale ? -1 : 1;
        var dd = totalDeg(b.slug) - totalDeg(a.slug);
        return dd !== 0 ? dd : a.slug.localeCompare(b.slug);
      });
      var colsCount = Math.max(2, Math.ceil(Math.sqrt(sortedGrid.length * 1.25)));
      var gGapX = 44, gGapY = 24;
      sortedGrid.forEach(function (m, idx) {
        var c = idx % colsCount;
        var r = Math.floor(idx / colsCount);
        putNode(m, c * (nodeW + gGapX), r * (nodeH + gGapY));
      });
    } else if (mode === "radial") {
      var hubs = modules.filter(function (m) { return m.isHub; }).sort(function (a, b) {
        return totalDeg(b.slug) - totalDeg(a.slug) || a.slug.localeCompare(b.slug);
      });
      if (hubs.length === 0) {
        hubs = modules.slice().sort(function (a, b) {
          return totalDeg(b.slug) - totalDeg(a.slug) || a.slug.localeCompare(b.slug);
        }).slice(0, Math.min(8, Math.max(1, Math.ceil(modules.length / 3))));
      }
      if (modules.length > 3 && hubs.length > 10) hubs = hubs.slice(0, 10);
      var hubSet = new Set(hubs.map(function (h) { return h.slug; }));
      var outer = modules.filter(function (m) { return !hubSet.has(m.slug); });

      function ringRadius(count, baseR) {
        if (count <= 1) return 0;
        var r = Math.max(baseR, (count * (nodeW + 24)) / (2 * Math.PI));
        var step = (2 * Math.PI) / count;
        for (var guard = 0; guard < 40; guard++) {
          var ok = true;
          for (var i = 0; i < count; i++) {
            var a1 = step * i - Math.PI / 2;
            var a2 = step * ((i + 1) % count) - Math.PI / 2;
            var dx = Math.abs(Math.cos(a1) - Math.cos(a2)) * r;
            var dy = Math.abs(Math.sin(a1) - Math.sin(a2)) * r;
            if (dx < nodeW + 16 && dy < nodeH + 14) { ok = false; break; }
          }
          if (ok) break;
          r += 24;
        }
        return r;
      }

      var innerR = ringRadius(hubs.length, 190);
      var hubAngle = new Map();
      hubs.forEach(function (h, i) {
        var ang = (2 * Math.PI * i) / Math.max(1, hubs.length) - Math.PI / 2;
        hubAngle.set(h.slug, ang);
        var cx = hubs.length === 1 ? 0 : Math.cos(ang) * innerR;
        var cy = hubs.length === 1 ? 0 : Math.sin(ang) * innerR;
        putNode(h, cx - nodeW / 2, cy - nodeH / 2);
      });

      var outerSorted = outer.map(function (m, idx) {
        var sx = 0, sy = 0, wSum = 0;
        edges.forEach(function (e) {
          var other = e.from === m.slug ? e.to : (e.to === m.slug ? e.from : null);
          if (other && hubAngle.has(other)) {
            var a = hubAngle.get(other);
            var w = e.weight || 1;
            sx += Math.cos(a) * w;
            sy += Math.sin(a) * w;
            wSum += w;
          }
        });
        var ang = wSum > 0 ? Math.atan2(sy, sx) : ((2 * Math.PI * idx) / Math.max(1, outer.length) - Math.PI / 2);
        return { mod: m, ang: ang };
      }).sort(function (a, b) { return a.ang - b.ang || a.mod.slug.localeCompare(b.mod.slug); });

      var outerR = ringRadius(outerSorted.length, innerR + 240);
      outerSorted.forEach(function (entry, i) {
        var ang = (2 * Math.PI * i) / Math.max(1, outerSorted.length) - Math.PI / 2;
        var cx = Math.cos(ang) * outerR;
        var cy = Math.sin(ang) * outerR;
        putNode(entry.mod, cx - nodeW / 2, cy - nodeH / 2);
      });
    } else if (mode === "layered") {
      var rankList = modules.slice().sort(function (a, b) {
        var aRoot = (inDeg.get(a.slug) || 0) === 0 ? 0 : 1;
        var bRoot = (inDeg.get(b.slug) || 0) === 0 ? 0 : 1;
        if (aRoot !== bRoot) return aRoot - bRoot;
        var flowDiff = ((outDeg.get(b.slug) || 0) - (inDeg.get(b.slug) || 0)) - ((outDeg.get(a.slug) || 0) - (inDeg.get(a.slug) || 0));
        return flowDiff !== 0 ? flowDiff : a.slug.localeCompare(b.slug);
      });
      var rankIdx = new Map();
      rankList.forEach(function (m, i) { rankIdx.set(m.slug, i); });
      var layer = new Map();
      modules.forEach(function (m) { layer.set(m.slug, 0); });
      for (var pass = 0; pass < Math.min(6, modules.length); pass++) {
        var changed = false;
        edges.forEach(function (e) {
          if (!map.has(e.from) || !map.has(e.to) || e.from === e.to) return;
          if ((rankIdx.get(e.from) || 0) >= (rankIdx.get(e.to) || 0)) return;
          var next = Math.min(5, (layer.get(e.from) || 0) + 1);
          if ((layer.get(e.to) || 0) < next) { layer.set(e.to, next); changed = true; }
        });
        if (!changed) break;
      }
      var cols = new Map();
      modules.forEach(function (m) {
        var l = layer.get(m.slug) || 0;
        if (!cols.has(l)) cols.set(l, []);
        cols.get(l).push(m);
      });
      var colKeys = Array.from(cols.keys()).sort(function (a, b) { return a - b; });
      colKeys.forEach(function (ck) {
        cols.get(ck).sort(function (a, b) { return totalDeg(b.slug) - totalDeg(a.slug) || a.slug.localeCompare(b.slug); });
      });
      var rowPos = new Map();
      function indexRows() {
        colKeys.forEach(function (ck) {
          cols.get(ck).forEach(function (m, ri) { rowPos.set(m.slug, ri); });
        });
      }
      indexRows();
      for (var bp = 0; bp < 2; bp++) {
        for (var ci = 1; ci < colKeys.length; ci++) {
          var ck = colKeys[ci];
          cols.get(ck).sort(function (a, b) {
            function avgIn(m) {
              var list = adjIn.get(m.slug) || [];
              if (list.length === 0) return rowPos.get(m.slug) || 0;
              var sum = 0;
              list.forEach(function (s) { sum += (rowPos.get(s) || 0); });
              return sum / list.length;
            }
            return avgIn(a) - avgIn(b) || a.slug.localeCompare(b.slug);
          });
          indexRows();
        }
        for (var ci2 = colKeys.length - 2; ci2 >= 0; ci2--) {
          var ck2 = colKeys[ci2];
          cols.get(ck2).sort(function (a, b) {
            function avgOut(m) {
              var list = adjOut.get(m.slug) || [];
              if (list.length === 0) return rowPos.get(m.slug) || 0;
              var sum = 0;
              list.forEach(function (s) { sum += (rowPos.get(s) || 0); });
              return sum / list.length;
            }
            return avgOut(a) - avgOut(b) || a.slug.localeCompare(b.slug);
          });
          indexRows();
        }
      }
      var colGap = 72, rowGap = 22, subGap = 32, curX = 0;
      colKeys.forEach(function (ck) {
        var list = cols.get(ck);
        var subCols = Math.max(1, Math.ceil(list.length / 8));
        var perSub = Math.ceil(list.length / subCols);
        for (var sc = 0; sc < subCols; sc++) {
          var slice = list.slice(sc * perSub, (sc + 1) * perSub);
          slice.forEach(function (m, ri) {
            putNode(m, curX, ri * (nodeH + rowGap));
          });
          curX += nodeW + (sc < subCols - 1 ? subGap : colGap);
        }
      });
    } else {
      var groupMap = new Map();
      modules.forEach(function (m) {
        var gName = groupNameOf(m.slug);
        if (!groupMap.has(gName)) groupMap.set(gName, []);
        groupMap.get(gName).push(m);
      });
      var tierPriority = { "Apps / UI": 0, "API": 1, "Core": 2, "Foundation": 4, "Tooling & Tests": 5, "Modules": 6 };
      var groupEntries = Array.from(groupMap.keys()).map(function (name) {
        var list = groupMap.get(name).sort(function (a, b) {
          if (Boolean(a.isHub) !== Boolean(b.isHub)) return a.isHub ? -1 : 1;
          var dd = totalDeg(b.slug) - totalDeg(a.slug);
          return dd !== 0 ? dd : a.slug.localeCompare(b.slug);
        });
        var flowSum = 0;
        list.forEach(function (m) { flowSum += (outDeg.get(m.slug) || 0) - (inDeg.get(m.slug) || 0); });
        return {
          name: name,
          list: list,
          prio: Object.prototype.hasOwnProperty.call(tierPriority, name) ? tierPriority[name] : 3,
          avgFlow: flowSum / Math.max(1, list.length)
        };
      }).sort(function (a, b) {
        if (a.prio !== b.prio) return a.prio - b.prio;
        if (b.avgFlow !== a.avgFlow) return b.avgFlow - a.avgFlow;
        return a.name.localeCompare(b.name);
      });

      var curGX = 0, groupGap = 52, padX = 14, padTop = 30, padBottom = 14, subColGap = 24, gRowGap = 18;
      groupEntries.forEach(function (ge) {
        var subCols = Math.max(1, Math.ceil(ge.list.length / 7));
        var perSub = Math.ceil(ge.list.length / subCols);
        var maxRows = 0;
        for (var sc = 0; sc < subCols; sc++) {
          var slice = ge.list.slice(sc * perSub, (sc + 1) * perSub);
          if (slice.length > maxRows) maxRows = slice.length;
          slice.forEach(function (m, ri) {
            var nx = curGX + padX + sc * (nodeW + subColGap);
            var ny = padTop + ri * (nodeH + gRowGap);
            putNode(m, nx, ny);
          });
        }
        var gw = padX * 2 + subCols * nodeW + Math.max(0, subCols - 1) * subColGap;
        var gh = padTop + maxRows * nodeH + Math.max(0, maxRows - 1) * gRowGap + padBottom;
        groups.push({ label: ge.name + " (" + ge.list.length + ")", x: curGX, y: 0, w: gw, h: gh });
        curGX += gw + groupGap;
      });
    }

    if (manualPositions) {
      placed.forEach(function (item) {
        var ov = manualPositions[item.mod.slug];
        if (ov && typeof ov.x === "number" && typeof ov.y === "number") {
          item.x = ov.x;
          item.y = ov.y;
        }
      });
    }

    return recomputeLayoutBounds({ placed: placed, pos: pos, groups: groups });
  }

  function buildEdgePath(a, b) {
    var acx = a.x + a.w / 2, acy = a.y + a.h / 2;
    var bcx = b.x + b.w / 2, bcy = b.y + b.h / 2;
    if (bcx - acx > a.w * 0.65) {
      var x1 = a.x + a.w, y1 = acy, x2 = b.x, y2 = bcy;
      var dx = Math.max(32, Math.abs(x2 - x1) * 0.45);
      return "M" + x1 + " " + y1 + " C" + (x1 + dx) + " " + y1 + " " + (x2 - dx) + " " + y2 + " " + x2 + " " + y2;
    }
    if (acx - bcx > a.w * 0.65) {
      var rx1 = a.x, ry1 = acy, rx2 = b.x + b.w, ry2 = bcy;
      var rdx = Math.max(32, Math.abs(rx2 - rx1) * 0.45);
      return "M" + rx1 + " " + ry1 + " C" + (rx1 - rdx) + " " + ry1 + " " + (rx2 + rdx) + " " + ry2 + " " + rx2 + " " + ry2;
    }
    if (Math.abs(bcy - acy) > a.h * 1.8) {
      var sx1 = a.x + a.w, sy1 = acy, sx2 = b.x + b.w, sy2 = bcy;
      var arc = Math.min(110, 32 + Math.abs(sy2 - sy1) * 0.14);
      var cx = Math.max(sx1, sx2) + arc;
      return "M" + sx1 + " " + sy1 + " C" + cx + " " + sy1 + " " + cx + " " + sy2 + " " + sx2 + " " + sy2;
    }
    var goingDown = bcy >= acy;
    var vx1 = acx, vy1 = goingDown ? (a.y + a.h) : a.y;
    var vx2 = bcx, vy2 = goingDown ? b.y : (b.y + b.h);
    var vdy = Math.max(24, Math.abs(vy2 - vy1) * 0.45);
    return "M" + vx1 + " " + vy1 + " C" + vx1 + " " + (goingDown ? vy1 + vdy : vy1 - vdy) + " " + vx2 + " " + (goingDown ? vy2 - vdy : vy2 + vdy) + " " + vx2 + " " + vy2;
  }

  function applyTransform() {
    var vp = document.getElementById("viewport");
    if (vp) vp.setAttribute("transform", "translate(" + cam.x + "," + cam.y + ") scale(" + cam.scale + ")");
    var zl = document.getElementById("zoomLabel");
    if (zl) zl.textContent = Math.round(cam.scale * 100) + "%";
  }

  function fitDiagram() {
    var wrap = document.getElementById("diagramView");
    if (!wrap || !data._layout) return;
    var rect = wrap.getBoundingClientRect();
    var w = Math.max(320, rect.width || 680);
    var h = Math.max(240, rect.height || 460);
    var layout = data._layout;
    var sx = (w - 32) / Math.max(240, layout.width);
    var sy = (h - 32) / Math.max(180, layout.height);
    cam.scale = Math.max(0.25, Math.min(1.25, Math.min(sx, sy)));
    cam.x = (w - layout.width * cam.scale) / 2 - layout.minX * cam.scale;
    cam.y = (h - layout.height * cam.scale) / 2 - layout.minY * cam.scale;
    applyTransform();
  }

  function renderDiagram() {
    var modules = data.modules || [];
    var edges = data.edges || [];
    var emptyEl = document.getElementById("emptyOverlay");
    if (modules.length === 0) {
      emptyEl.classList.remove("hidden");
      document.getElementById("groupsLayer").innerHTML = "";
      document.getElementById("nodesLayer").innerHTML = "";
      document.getElementById("edgesLayer").innerHTML = "";
      return;
    }
    emptyEl.classList.add("hidden");

    var layout = layoutGraph(modules, edges, layoutMode, manualPos);
    data._layout = layout;

    var groupsSvg = (layout.groups || []).map(function (g) {
      return '<g class="group-container">'
        + '<rect class="group-box" x="' + g.x + '" y="' + g.y + '" width="' + g.w + '" height="' + g.h + '" rx="8"/>'
        + '<text class="group-label" x="' + (g.x + 12) + '" y="' + (g.y + 19) + '">' + esc(g.label) + '</text>'
        + '</g>';
    }).join("");
    document.getElementById("groupsLayer").innerHTML = groupsSvg;

    var neighbors = new Set();
    if (selectedSlug) {
      neighbors.add(selectedSlug);
      edges.forEach(function (e) {
        if (e.from === selectedSlug) neighbors.add(e.to);
        if (e.to === selectedSlug) neighbors.add(e.from);
      });
    }

    var visibleEdges;
    if (selectedSlug) {
      visibleEdges = edgeMode === "focus"
        ? edges.filter(function (e) { return e.from === selectedSlug || e.to === selectedSlug; })
        : edges;
    } else if (edgeMode === "focus") {
      visibleEdges = [];
    } else if (edgeMode === "top") {
      visibleEdges = edges.slice().sort(function (a, b) { return (b.weight || 1) - (a.weight || 1); }).slice(0, 45);
    } else {
      visibleEdges = edges;
    }

    var edgesSvg = visibleEdges.map(function (e) {
      var a = layout.pos.get(e.from), b = layout.pos.get(e.to);
      if (!a || !b) return "";
      var d = buildEdgePath(a, b);
      var cls = "edge-path";
      var marker = "url(#arrowDefault)";
      if (selectedSlug) {
        if (e.from === selectedSlug) { cls += " out"; marker = "url(#arrowOut)"; }
        else if (e.to === selectedSlug) { cls += " in"; marker = "url(#arrowIn)"; }
        else { cls += " dimmed"; }
      } else if (edgeMode === "top") {
        cls += " subtle";
      }
      return '<path class="' + cls + '" data-from="' + esc(e.from) + '" data-to="' + esc(e.to) + '" d="' + d + '" marker-end="' + marker + '"><title>' + esc(e.from + " -> " + e.to + " (" + (e.weight || 1) + ")") + '</title></path>';
    }).join("");

    var nodesSvg = layout.placed.map(function (p) {
      var m = p.mod;
      var cls = "node-group";
      if (m.isHub) cls += " hub";
      if (m.stale) cls += " stale";
      if (m.slug === selectedSlug) cls += " selected";
      else if (selectedSlug && !neighbors.has(m.slug)) cls += " dimmed";
      var label = m.slug.length > 24 ? "..." + m.slug.slice(-21) : m.slug;
      var meta = (m.source_files ? m.source_files.length : 0) + "f · in " + (m.inDegree || 0) + " · out " + (m.outDegree || 0);
      return '<g class="' + cls + '" data-slug="' + esc(m.slug) + '" transform="translate(' + p.x + ',' + p.y + ')">'
        + '<rect class="node-box" width="' + p.w + '" height="' + p.h + '" rx="6"/>'
        + '<text x="10" y="22" font-family="var(--mono)" font-size="11.5" font-weight="650" fill="var(--fg)">' + esc(label) + '</text>'
        + '<text x="10" y="42" font-family="var(--sans)" font-size="10.5" fill="var(--muted)">' + esc(meta) + (m.stale ? ' · STALE' : '') + '</text>'
        + '</g>';
    }).join("");

    document.getElementById("edgesLayer").innerHTML = edgesSvg;
    document.getElementById("nodesLayer").innerHTML = nodesSvg;

    document.querySelectorAll(".node-group").forEach(function (g) {
      g.addEventListener("pointerdown", function (ev) {
        if (ev.button !== 0) return;
        ev.stopPropagation();
        var slug = g.getAttribute("data-slug");
        var item = data._layout && data._layout.pos && data._layout.pos.get(slug);
        if (!item) return;
        dragNode = {
          slug: slug,
          el: g,
          item: item,
          startX: ev.clientX,
          startY: ev.clientY,
          origX: item.x,
          origY: item.y,
          moved: false
        };
      });
      g.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (dragMoved || suppressNodeClick) return;
        selectModule(g.getAttribute("data-slug"));
      });
      g.addEventListener("mouseenter", function (ev) {
        if (dragNode) return;
        var slug = g.getAttribute("data-slug");
        var mod = (data.modules || []).find(function (x) { return x.slug === slug; });
        if (!mod) return;
        var tip = document.getElementById("nodeTooltip");
        tip.innerHTML = "<strong>" + esc(mod.slug) + "</strong><div style='color:var(--muted);margin-top:2px'>" + esc(mod.summary_l0 || "") + "</div>";
        tip.style.display = "block";
        var wrapRect = document.getElementById("diagramView").getBoundingClientRect();
        tip.style.left = Math.min(wrapRect.width - 290, Math.max(8, ev.clientX - wrapRect.left + 12)) + "px";
        tip.style.top = Math.min(wrapRect.height - 80, Math.max(8, ev.clientY - wrapRect.top + 12)) + "px";
      });
      g.addEventListener("mouseleave", function () {
        document.getElementById("nodeTooltip").style.display = "none";
      });
    });
  }

  function renderModButton(m, displayName) {
    var sel = m.slug === selectedSlug ? " selected" : "";
    var badge = m.stale ? '<span class="badge stale">stale</span>' : '<span class="badge fresh">fresh</span>';
    return '<button type="button" class="mod-item' + sel + '" data-slug="' + esc(m.slug) + '">'
      + '<div class="mod-row"><span class="mod-name">' + esc(displayName || m.slug) + '</span>' + badge + '</div>'
      + '<div class="mod-meta">' + (m.source_files ? m.source_files.length : 0) + ' files · ' + esc(m.updated_by || "skeleton") + '</div>'
      + '</button>';
  }

  function renderSidebar() {
    var list = document.getElementById("moduleList");
    var q = filterText.toLowerCase();
    var cards = (data.cards || []).filter(function (c) {
      if (!q) return true;
      return c.slug.toLowerCase().includes(q) || (c.title || "").toLowerCase().includes(q) || (c.summary_l0 || "").toLowerCase().includes(q);
    });
    var mods = (data.modules || []).filter(function (m) {
      if (!q) return true;
      if (m.slug.toLowerCase().includes(q) || (m.summary_l0 || "").toLowerCase().includes(q)) return true;
      return (m.source_files || []).some(function (f) { return f.toLowerCase().includes(q); });
    });

    if (cards.length === 0 && mods.length === 0) {
      list.innerHTML = '<div style="padding:12px;color:var(--muted);font-size:12px">No matching modules or cards.</div>';
      return;
    }

    var html = "";
    if (cards.length > 0) {
      html += '<div class="side-section-title">System Cards (' + cards.length + ')</div>';
      html += cards.map(function (c) {
        var sel = c.slug === selectedCardSlug ? " selected" : "";
        return '<button type="button" class="mod-item' + sel + '" data-card="' + esc(c.slug) + '">'
          + '<div class="mod-row"><span class="mod-name">' + esc(c.title || c.slug) + '</span><span class="badge card">card</span></div>'
          + '<div class="mod-meta">' + esc(c.summary_l0 || "") + '</div>'
          + '</button>';
      }).join("");
    }

    if (mods.length > 0) {
      html += '<div class="side-section-title">Modules (' + mods.length + ')</div>';
      var groups = new Map();
      var rootItems = [];
      mods.forEach(function (m) {
        var parentKey = m.parent_slug || (m.slug.indexOf("/") !== -1 ? m.slug.split("/")[0] : "");
        if (parentKey) {
          if (!groups.has(parentKey)) groups.set(parentKey, []);
          groups.get(parentKey).push(m);
        } else {
          rootItems.push(m);
        }
      });
      var groupKeys = Array.from(groups.keys()).sort(function (a, b) { return a.localeCompare(b); });
      groupKeys.forEach(function (gk) {
        var children = groups.get(gk);
        var collapsed = !q && Boolean(collapsedGroups[gk]);
        var staleInGroup = children.filter(function (c) { return c.stale; }).length;
        var caret = collapsed ? "&#9656;" : "&#9662;";
        var staleTag = staleInGroup > 0 ? '<span class="badge stale">' + staleInGroup + '</span>' : '<span class="pill" style="padding:0 5px;font-size:10px">' + children.length + '</span>';
        html += '<div class="tree-group">'
          + '<button type="button" class="tree-head" data-group="' + esc(gk) + '"><span>' + caret + ' ' + esc(gk) + '</span>' + staleTag + '</button>'
          + (collapsed ? '' : '<div class="tree-children">' + children.map(function (m) {
              var shortName = m.slug.indexOf(gk + "/") === 0 ? m.slug.slice(gk.length + 1) : m.slug;
              return renderModButton(m, shortName);
            }).join("") + '</div>')
          + '</div>';
      });
      if (rootItems.length > 0) {
        if (groupKeys.length > 0) {
          var rootCollapsed = !q && Boolean(collapsedGroups["__root__"]);
          var rootStale = rootItems.filter(function (c) { return c.stale; }).length;
          var rootCaret = rootCollapsed ? "&#9656;" : "&#9662;";
          var rootTag = rootStale > 0 ? '<span class="badge stale">' + rootStale + '</span>' : '<span class="pill" style="padding:0 5px;font-size:10px">' + rootItems.length + '</span>';
          html += '<div class="tree-group">'
            + '<button type="button" class="tree-head" data-group="__root__"><span>' + rootCaret + ' Root Modules</span>' + rootTag + '</button>'
            + (rootCollapsed ? '' : '<div class="tree-children">' + rootItems.map(function (m) { return renderModButton(m, m.slug); }).join("") + '</div>')
            + '</div>';
        } else {
          html += rootItems.map(function (m) { return renderModButton(m, m.slug); }).join("");
        }
      }
    }

    list.innerHTML = html;
    list.querySelectorAll("[data-card]").forEach(function (btn) {
      btn.addEventListener("click", function () { selectCard(btn.getAttribute("data-card")); });
    });
    list.querySelectorAll("[data-group]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var gk = btn.getAttribute("data-group");
        collapsedGroups[gk] = !collapsedGroups[gk];
        renderSidebar();
      });
    });
    list.querySelectorAll(".mod-item[data-slug]").forEach(function (btn) {
      btn.addEventListener("click", function () { selectModule(btn.getAttribute("data-slug")); });
    });
  }

  function renderInspector() {
    var el = document.getElementById("inspector");
    if (selectedCardSlug) {
      var card = (data.cards || []).find(function (c) { return c.slug === selectedCardSlug; });
      if (card) {
        var cBadge = card.stale ? '<span class="badge stale">stale</span>' : '<span class="badge fresh">fresh</span>';
        var cCites = card.citations || [];
        var cHtml = '<div class="insp-head">'
          + '<h1 class="insp-title">' + esc(card.title || card.slug) + '</h1>'
          + '<div class="insp-sub"><span>' + esc(card.slug) + '</span>' + cBadge + '<span class="badge card">system card</span></div>'
          + '</div>'
          + '<div><div class="section-label">Summary (L0)</div><div class="summary-box">' + esc(card.summary_l0 || "-") + '</div></div>';
        if (card.content_l1) {
          cHtml += '<div><div class="section-label">Card Details (L1)</div><div class="md-body">' + renderMd(card.content_l1) + '</div></div>';
        }
        if (cCites.length > 0) {
          cHtml += '<div><div class="section-label">Referenced Files (' + cCites.length + ')</div><div class="cite-list">'
            + cCites.slice(0, 12).map(function (c) {
                return '<button type="button" class="cite-row" data-open-file="' + esc(c.file) + '" title="Open ' + esc(c.file) + '"><span class="cite-sym">' + esc(c.symbol || c.file) + '</span><span class="cite-loc">' + esc(c.file) + '</span></button>';
              }).join("")
            + '</div></div>';
        }
        el.innerHTML = cHtml;
        el.querySelectorAll("[data-open-file]").forEach(function (btn) {
          btn.addEventListener("click", function () { openCitationInSidePane(btn.getAttribute("data-open-file")); });
        });
        return;
      }
    }
    var mod = selectedSlug ? (data.modules || []).find(function (m) { return m.slug === selectedSlug; }) : null;
    if (!mod) {
      var ov = data.overview;
      el.innerHTML = '<div class="insp-head">'
        + '<h1 class="insp-title">' + esc(ov ? ov.title : (data.project + " Overview")) + '</h1>'
        + '<div class="insp-sub"><span>' + (data.modules ? data.modules.length : 0) + ' modules</span><span>' + (data.edges ? data.edges.length : 0) + ' dependencies</span></div>'
        + '</div>'
        + '<div><div class="section-label">Summary (L0)</div><div class="summary-box">' + esc(ov ? ov.summary_l0 : "Select a module in the diagram or sidebar to inspect details.") + '</div></div>'
        + (ov && ov.content_l1 ? '<div><div class="section-label">Architecture Notes (L1)</div><div class="md-body">' + renderMd(ov.content_l1) + '</div></div>' : '');
      return;
    }

    var badge = mod.stale
      ? '<span class="badge stale">stale' + (mod.stale_reason ? ': ' + esc(mod.stale_reason) : '') + '</span>'
      : '<span class="badge fresh">fresh</span>';
    var hubBadge = mod.isHub ? '<span class="badge hub">hub</span>' : '';
    var deps = mod.dependencies || [];
    var cites = mod.citations || [];
    var gotchas = mod.gotchas || [];

    var html = '<div class="insp-head">'
      + '<h1 class="insp-title">' + esc(mod.title || mod.slug) + '</h1>'
      + '<div class="insp-sub"><span>' + esc(mod.slug) + '</span>' + badge + hubBadge + '<span>by ' + esc(mod.updated_by || "skeleton") + '</span></div>'
      + '</div>'
      + '<div><div class="section-label">Summary (L0)</div><div class="summary-box">' + esc(mod.summary_l0 || "-") + '</div></div>';

    if (deps.length > 0) {
      html += '<div><div class="section-label">Dependencies (' + deps.length + ')</div><div class="dep-list">'
        + deps.map(function (d) {
            return '<button type="button" class="dep-pill" data-jump="' + esc(d.target) + '">' + esc(d.target) + ' (' + (d.weight || 1) + ')</button>';
          }).join("")
        + '</div></div>';
    }

    if (mod.content_l1) {
      html += '<div><div class="section-label">Module Documentation (L1)</div><div class="md-body">' + renderMd(mod.content_l1) + '</div></div>';
    }

    if (cites.length > 0) {
      html += '<div><div class="section-label">Code Citations (' + cites.length + ')</div><div class="cite-list">'
        + cites.slice(0, 12).map(function (c) {
            return '<button type="button" class="cite-row" data-open-file="' + esc(c.file) + '" title="Open ' + esc(c.file) + '"><span class="cite-sym">' + esc(c.symbol) + '</span><span class="cite-loc">' + esc(c.file + ':' + c.line) + '</span></button>';
          }).join("")
        + '</div></div>';
    }

    if (gotchas.length > 0) {
      html += '<div><div class="section-label">Related Z-Brain Gotchas</div><div class="cite-list">'
        + gotchas.map(function (g) {
            return '<div class="gotcha-card"><strong>[#' + g.id + ']</strong> ' + esc(g.question) + '<div style="color:var(--muted);margin-top:2px">' + esc(g.fix) + '</div></div>';
          }).join("")
        + '</div></div>';
    }

    el.innerHTML = html;
    el.querySelectorAll("[data-jump]").forEach(function (btn) {
      btn.addEventListener("click", function () { selectModule(btn.getAttribute("data-jump")); });
    });
    el.querySelectorAll("[data-open-file]").forEach(function (btn) {
      btn.addEventListener("click", function () { openCitationInSidePane(btn.getAttribute("data-open-file")); });
    });
  }

  function toFileUri(ws, relFile) {
    var base = String(ws || "").replace(/\\\\/g, "/").replace(/\\/+$/, "");
    var rel = String(relFile || "").replace(/\\\\/g, "/").replace(/^\\/+/, "");
    if (!base || !rel) return "";
    var joined = base + "/" + rel;
    return joined.startsWith("/") ? "file://" + joined : "file:///" + joined;
  }

  function openCitationInSidePane(relFile) {
    if (!inIframe || !data.workspace) return;
    var uri = toFileUri(data.workspace, relFile);
    if (!uri) return;
    rpcCall("com.google.antigravity/toggle-aux-pane", { tabType: "fileView", uri: uri }).catch(function () {});
  }

  function applyHostContext(ctx) {
    if (!ctx || typeof ctx !== "object") return;
    if (ctx.theme === "light" || ctx.theme === "dark") {
      document.documentElement.setAttribute("data-theme", ctx.theme);
    }
    var vars = ctx.styles && ctx.styles.variables;
    if (vars && typeof vars === "object") {
      var st = document.documentElement.style;
      Object.keys(vars).forEach(function (k) {
        if (k.indexOf("--") === 0 && typeof vars[k] === "string") st.setProperty(k, vars[k]);
      });
      if (vars["--color-background-primary"]) st.setProperty("--bg", vars["--color-background-primary"]);
      if (vars["--color-background-secondary"]) st.setProperty("--surface", vars["--color-background-secondary"]);
      if (vars["--color-background-tertiary"]) st.setProperty("--surface-2", vars["--color-background-tertiary"]);
      if (vars["--color-text-primary"]) st.setProperty("--fg", vars["--color-text-primary"]);
      if (vars["--color-text-secondary"]) st.setProperty("--muted", vars["--color-text-secondary"]);
      if (vars["--color-border-primary"]) st.setProperty("--border", vars["--color-border-primary"]);
    }
  }

  function renderMermaidPanel() {
    var mod = selectedSlug ? (data.modules || []).find(function (m) { return m.slug === selectedSlug; }) : null;
    var src = (mermaidScope === "module" && mod && mod.mermaid) ? mod.mermaid : (data.mermaid || "");
    document.getElementById("mermaidSource").textContent = src;
    document.getElementById("mermaidScopeFull").classList.toggle("active", mermaidScope === "full");
    document.getElementById("mermaidScopeMod").classList.toggle("active", mermaidScope === "module");
  }

  function updateStats() {
    var mods = data.modules || [];
    var stale = mods.filter(function (m) { return m.stale; }).length;
    var fresh = mods.length - stale;
    document.getElementById("projectTitle").textContent = (data.project || "repo") + " Repo Wiki";
    document.getElementById("statModules").textContent = mods.length;
    document.getElementById("statEdges").textContent = (data.edges || []).length;
    document.getElementById("statFresh").textContent = fresh;
    document.getElementById("statStale").textContent = stale;
    var bp = document.getElementById("statBranchPill");
    if (bp) {
      var meta = data.meta || {};
      var br = meta.branch || (data.stats && data.stats.branch) || "";
      var sha = (meta.baselineCommit || (data.stats && data.stats.baselineCommit) || "").slice(0, 7);
      if (br || sha) {
        bp.textContent = (br || "HEAD") + (sha ? " @ " + sha : "");
        bp.classList.remove("hidden");
      } else {
        bp.classList.add("hidden");
      }
    }
  }

  function selectCard(slug) {
    selectedCardSlug = slug || null;
    if (selectedCardSlug) selectedSlug = null;
    renderSidebar();
    renderDiagram();
    renderInspector();
    renderMermaidPanel();
  }

  function selectModule(slug) {
    selectedCardSlug = null;
    selectedSlug = slug || null;
    renderSidebar();
    renderDiagram();
    renderInspector();
    renderMermaidPanel();
  }

  function renderAll(refit) {
    updateStats();
    renderSidebar();
    renderDiagram();
    renderInspector();
    renderMermaidPanel();
    if (refit) fitDiagram();
  }

  function setLoading(on) {
    document.getElementById("loadingOverlay").classList.toggle("hidden", !on);
  }
  function showError(msg) {
    document.getElementById("errorText").textContent = msg || "Error loading wiki";
    document.getElementById("errorBanner").classList.add("visible");
  }
  function hideError() {
    document.getElementById("errorBanner").classList.remove("visible");
  }

  function rpcCall(method, params) {
    return new Promise(function (resolve, reject) {
      var id = rpcId++;
      pendingRpc[id] = { resolve: resolve, reject: reject };
      window.parent.postMessage({ jsonrpc: "2.0", id: id, method: method, params: params || {} }, "*");
      setTimeout(function () { if (pendingRpc[id]) { delete pendingRpc[id]; reject(new Error("RPC timeout")); } }, 8000);
    });
  }

  if (inIframe) {
    window.addEventListener("message", function (e) {
      var msg = e.data;
      if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;
      if (msg.method === "ping" && msg.id !== undefined) {
        window.parent.postMessage({ jsonrpc: "2.0", id: msg.id, result: {} }, "*");
        return;
      }
      if (msg.method === "ui/notifications/tool-result") {
        var sc = msg.params && (msg.params.structuredContent || msg.params.structured_content);
        if (sc && Array.isArray(sc.modules)) {
          data = sc;
          loadLayoutState();
          renderAll(true);
        }
        return;
      }
      if (msg.method === "ui/notifications/host-context-changed") {
        applyHostContext(msg.params);
        return;
      }
      if (msg.id !== undefined && pendingRpc[msg.id]) {
        var p = pendingRpc[msg.id]; delete pendingRpc[msg.id];
        if (msg.error) p.reject(new Error(msg.error.message || "RPC error"));
        else p.resolve(msg.result);
      }
    });
  }

  function refreshData(actionName) {
    hideError();
    if (window.location.protocol.indexOf("http") === 0) {
      setLoading(true);
      var url = actionName === "init" ? "/api/wiki?init=1" : "/api/wiki?refresh=1";
      return fetch(url)
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(function (next) { data = next; loadLayoutState(); renderAll(true); })
        .catch(function (err) { showError("Refresh failed: " + err.message); })
        .finally(function () { setLoading(false); });
    }
    if (inIframe) {
      setLoading(true);
      var callArgs = { action: actionName || "view" };
      if (data && data.workspace) callArgs.workspace = data.workspace;
      return rpcCall("tools/call", { name: "zbrain_wiki", arguments: callArgs })
        .then(function (res) {
          var next = res && (res.structuredContent || res.structured_content);
          if (next && next.modules) { data = next; loadLayoutState(); renderAll(true); }
        })
        .catch(function (err) { showError("MCP refresh failed: " + err.message); })
        .finally(function () { setLoading(false); });
    }
    renderAll(false);
    return Promise.resolve();
  }

  // Controls wiring
  document.getElementById("moduleSearch").addEventListener("input", function (e) {
    filterText = e.target.value || "";
    renderSidebar();
  });
  document.getElementById("btnOverview").addEventListener("click", function () { selectModule(null); });
  document.getElementById("btnReload").addEventListener("click", function () { refreshData("view"); });
  document.getElementById("btnRetry").addEventListener("click", function () { refreshData("view"); });
  document.getElementById("btnInitEmpty").addEventListener("click", function () { refreshData("init"); });
  document.getElementById("btnTheme").addEventListener("click", function () {
    var root = document.documentElement;
    var cur = root.getAttribute("data-theme");
    var isDark = cur === "dark" || (!cur && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    root.setAttribute("data-theme", isDark ? "light" : "dark");
  });

  document.getElementById("tabDiagram").addEventListener("click", function () {
    activeTab = "diagram";
    document.getElementById("tabDiagram").classList.add("active");
    document.getElementById("tabMermaid").classList.remove("active");
    document.getElementById("diagramView").classList.remove("hidden");
    document.getElementById("mermaidView").classList.add("hidden");
    document.getElementById("zoomControls").classList.remove("hidden");
  });
  document.getElementById("tabMermaid").addEventListener("click", function () {
    activeTab = "mermaid";
    document.getElementById("tabMermaid").classList.add("active");
    document.getElementById("tabDiagram").classList.remove("active");
    document.getElementById("diagramView").classList.add("hidden");
    document.getElementById("mermaidView").classList.remove("hidden");
    document.getElementById("zoomControls").classList.add("hidden");
    renderMermaidPanel();
  });

  document.getElementById("mermaidScopeFull").addEventListener("click", function () { mermaidScope = "full"; renderMermaidPanel(); });
  document.getElementById("mermaidScopeMod").addEventListener("click", function () { mermaidScope = "module"; renderMermaidPanel(); });
  document.getElementById("btnCopyMermaid").addEventListener("click", function () {
    var txt = document.getElementById("mermaidSource").textContent || "";
    var btn = document.getElementById("btnCopyMermaid");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () {
        btn.textContent = "Copied";
        setTimeout(function () { btn.textContent = "Copy Mermaid"; }, 1400);
      }).catch(function () {});
    }
  });

  // Pan, Drag-Node & Zoom on SVG canvas
  var wrap = document.getElementById("diagramView");
  wrap.addEventListener("pointerdown", function (ev) {
    if (dragNode) return;
    dragging = true;
    dragMoved = false;
    dragStart = { x: ev.clientX - cam.x, y: ev.clientY - cam.y };
    wrap.classList.add("dragging");
  });
  window.addEventListener("pointermove", function (ev) {
    if (dragNode) {
      var dxScreen = ev.clientX - dragNode.startX;
      var dyScreen = ev.clientY - dragNode.startY;
      if (!dragNode.moved && (Math.abs(dxScreen) > 3 || Math.abs(dyScreen) > 3)) {
        dragNode.moved = true;
        dragNode.el.classList.add("node-dragging");
        document.getElementById("nodeTooltip").style.display = "none";
      }
      if (dragNode.moved) {
        var nx = Math.round(dragNode.origX + dxScreen / cam.scale);
        var ny = Math.round(dragNode.origY + dyScreen / cam.scale);
        dragNode.item.x = nx;
        dragNode.item.y = ny;
        dragNode.el.setAttribute("transform", "translate(" + nx + "," + ny + ")");
        var posMap = data._layout && data._layout.pos;
        if (posMap) {
          document.querySelectorAll("#edgesLayer .edge-path").forEach(function (pathEl) {
            var from = pathEl.getAttribute("data-from");
            var to = pathEl.getAttribute("data-to");
            if (from === dragNode.slug || to === dragNode.slug) {
              var a = posMap.get(from), b = posMap.get(to);
              if (a && b) pathEl.setAttribute("d", buildEdgePath(a, b));
            }
          });
        }
      }
      return;
    }
    if (!dragging) return;
    var nx = ev.clientX - dragStart.x;
    var ny = ev.clientY - dragStart.y;
    if (Math.abs(nx - cam.x) > 3 || Math.abs(ny - cam.y) > 3) dragMoved = true;
    cam.x = nx; cam.y = ny;
    applyTransform();
  });
  window.addEventListener("pointerup", function () {
    if (dragNode) {
      dragNode.el.classList.remove("node-dragging");
      if (dragNode.moved) {
        manualPos[dragNode.slug] = { x: dragNode.item.x, y: dragNode.item.y };
        saveManualPos();
        recomputeLayoutBounds(data._layout);
        suppressNodeClick = true;
        setTimeout(function () { suppressNodeClick = false; }, 30);
      }
      dragNode = null;
    }
    dragging = false;
    wrap.classList.remove("dragging");
    setTimeout(function () { dragMoved = false; }, 10);
  });
  wrap.addEventListener("wheel", function (ev) {
    ev.preventDefault();
    var factor = ev.deltaY < 0 ? 1.12 : 0.89;
    cam.scale = Math.max(0.25, Math.min(2.4, cam.scale * factor));
    applyTransform();
  }, { passive: false });
  document.getElementById("layoutMode").addEventListener("change", function (ev) {
    layoutMode = ev.target.value || "grouped";
    saveLayoutMode();
    loadManualPos();
    syncLayoutControls();
    renderDiagram();
    fitDiagram();
  });
  document.getElementById("btnRelayout").addEventListener("click", function () {
    clearManualPos();
    renderDiagram();
    fitDiagram();
  });
  document.getElementById("btnEdgeMode").addEventListener("click", function () {
    edgeModeManual = true;
    edgeMode = edgeMode === "top" ? "all" : (edgeMode === "all" ? "focus" : "top");
    syncLayoutControls();
    renderDiagram();
  });
  document.getElementById("btnZoomIn").addEventListener("click", function () { cam.scale = Math.min(2.4, cam.scale * 1.15); applyTransform(); });
  document.getElementById("btnZoomOut").addEventListener("click", function () { cam.scale = Math.max(0.25, cam.scale * 0.85); applyTransform(); });
  document.getElementById("btnZoomFit").addEventListener("click", fitDiagram);
  document.getElementById("diagramSvg").addEventListener("click", function () { if (!dragMoved && !suppressNodeClick) selectModule(null); });

  loadLayoutState();
  renderAll(true);

  if (inIframe) {
    rpcCall("ui/initialize", {
      appInfo: { name: "z-brain-wiki", version: "1.0.0" },
      appCapabilities: {},
      protocolVersion: "2025-11-21"
    }).then(function (initRes) {
      if (initRes && initRes.hostContext) applyHostContext(initRes.hostContext);
      window.parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} }, "*");
    }).catch(function () {});
  }
})();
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
