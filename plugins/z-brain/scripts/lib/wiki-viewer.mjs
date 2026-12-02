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
  const edges = Array.isArray(data.edges) ? data.edges : [];
  return {
    project: data.project || "repository",
    workspace: data.workspace || "",
    generatedAt: data.generatedAt || new Date().toISOString(),
    stats: data.stats || {
      total: modules.length + (data.overview ? 1 : 0),
      stale: modules.filter((m) => m.stale).length,
      fresh: modules.filter((m) => !m.stale).length,
      modules: modules.length,
    },
    overview: data.overview || null,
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
button,input{font:inherit;color:inherit}
button:focus-visible,input:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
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
.mod-meta{font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.canvas-pane{display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--bg);position:relative}
.canvas-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-bottom:1px solid var(--border);background:var(--surface)}
.tabs{display:inline-flex;border:1px solid var(--border);border-radius:5px;padding:2px;background:var(--surface-2);gap:2px}
.tab{padding:3px 9px;border:0;border-radius:4px;background:transparent;cursor:pointer;font-size:11.5px;font-weight:500;color:var(--muted)}
.tab.active{background:var(--surface);color:var(--fg)}
.zoom-group{display:flex;align-items:center;gap:4px}
.svg-wrap{flex:1;position:relative;overflow:hidden;cursor:grab;user-select:none}
.svg-wrap.dragging{cursor:grabbing}
svg#diagramSvg{width:100%;height:100%;display:block}
.node-group{cursor:pointer}
.node-group rect.node-box{fill:var(--surface);stroke:var(--border);stroke-width:1.25}
.node-group.hub rect.node-box{stroke:var(--accent);stroke-width:1.6}
.node-group.stale rect.node-box{stroke:var(--warn);stroke-dasharray:4 2}
.node-group.selected rect.node-box{fill:var(--accent-soft);stroke:var(--accent);stroke-width:2}
.node-group.dimmed{opacity:.24}
.edge-path{fill:none;stroke:var(--border);stroke-width:1.3;opacity:.85}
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
        <div class="zoom-group" id="zoomControls">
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
  var filterText = "";
  var activeTab = "diagram";
  var mermaidScope = "full";
  var cam = { x: 24, y: 24, scale: 1 };
  var dragging = false;
  var dragStart = { x: 0, y: 0 };
  var dragMoved = false;
  var pendingRpc = {}, rpcId = 1, inIframe = window.parent && window.parent !== window;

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

  function layoutGraph(modules, edges) {
    var map = new Map();
    modules.forEach(function (m) { map.set(m.slug, m); });
    var adj = new Map(), inDeg = new Map(), layer = new Map();
    modules.forEach(function (m) { adj.set(m.slug, []); inDeg.set(m.slug, 0); layer.set(m.slug, 0); });
    edges.forEach(function (e) {
      if (map.has(e.from) && map.has(e.to) && e.from !== e.to) {
        adj.get(e.from).push(e.to);
        inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
      }
    });
    // Bounded Bellman-Ford-like depth relaxation handles cycles safely
    for (var pass = 0; pass < Math.min(8, modules.length); pass++) {
      var changed = false;
      edges.forEach(function (e) {
        if (!map.has(e.from) || !map.has(e.to) || e.from === e.to) return;
        var next = Math.min(6, (layer.get(e.from) || 0) + 1);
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
    var nodeW = 192, nodeH = 58, colGap = 76, rowGap = 22;
    var placed = [];
    var pos = new Map();
    var maxW = 600, maxH = 400;
    colKeys.forEach(function (ck, ci) {
      var list = cols.get(ck).sort(function (a, b) { return a.slug.localeCompare(b.slug); });
      list.forEach(function (m, ri) {
        var x = ci * (nodeW + colGap);
        var y = ri * (nodeH + rowGap);
        var item = { mod: m, x: x, y: y, w: nodeW, h: nodeH };
        placed.push(item);
        pos.set(m.slug, item);
        if (x + nodeW > maxW) maxW = x + nodeW;
        if (y + nodeH > maxH) maxH = y + nodeH;
      });
    });
    return { placed: placed, pos: pos, width: maxW + 40, height: maxH + 40 };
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
    var sx = (w - 40) / Math.max(240, data._layout.width);
    var sy = (h - 40) / Math.max(180, data._layout.height);
    cam.scale = Math.max(0.35, Math.min(1.25, Math.min(sx, sy)));
    cam.x = Math.max(16, (w - data._layout.width * cam.scale) / 2);
    cam.y = Math.max(16, (h - data._layout.height * cam.scale) / 2);
    applyTransform();
  }

  function renderDiagram() {
    var modules = data.modules || [];
    var edges = data.edges || [];
    var emptyEl = document.getElementById("emptyOverlay");
    if (modules.length === 0) {
      emptyEl.classList.remove("hidden");
      document.getElementById("nodesLayer").innerHTML = "";
      document.getElementById("edgesLayer").innerHTML = "";
      return;
    }
    emptyEl.classList.add("hidden");

    var layout = layoutGraph(modules, edges);
    data._layout = layout;

    var neighbors = new Set();
    if (selectedSlug) {
      neighbors.add(selectedSlug);
      edges.forEach(function (e) {
        if (e.from === selectedSlug) neighbors.add(e.to);
        if (e.to === selectedSlug) neighbors.add(e.from);
      });
    }

    var edgesSvg = edges.map(function (e) {
      var a = layout.pos.get(e.from), b = layout.pos.get(e.to);
      if (!a || !b) return "";
      var x1 = a.x + a.w, y1 = a.y + a.h / 2;
      var x2 = b.x, y2 = b.y + b.h / 2;
      var dx = Math.max(32, Math.abs(x2 - x1) * 0.45);
      var d = "M" + x1 + " " + y1 + " C" + (x1 + dx) + " " + y1 + " " + (x2 - dx) + " " + y2 + " " + x2 + " " + y2;
      var cls = "edge-path";
      var marker = "url(#arrowDefault)";
      if (selectedSlug) {
        if (e.from === selectedSlug) { cls += " out"; marker = "url(#arrowOut)"; }
        else if (e.to === selectedSlug) { cls += " in"; marker = "url(#arrowIn)"; }
        else { cls += " dimmed"; }
      }
      return '<path class="' + cls + '" d="' + d + '" marker-end="' + marker + '"><title>' + esc(e.from + " -> " + e.to + " (" + e.weight + ")") + '</title></path>';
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
      g.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (dragMoved) return;
        selectModule(g.getAttribute("data-slug"));
      });
      g.addEventListener("mouseenter", function (ev) {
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

  function renderSidebar() {
    var list = document.getElementById("moduleList");
    var q = filterText.toLowerCase();
    var mods = (data.modules || []).filter(function (m) {
      if (!q) return true;
      if (m.slug.toLowerCase().includes(q) || (m.summary_l0 || "").toLowerCase().includes(q)) return true;
      return (m.source_files || []).some(function (f) { return f.toLowerCase().includes(q); });
    });
    if (mods.length === 0) {
      list.innerHTML = '<div style="padding:12px;color:var(--muted);font-size:12px">No matching modules.</div>';
      return;
    }
    list.innerHTML = mods.map(function (m) {
      var sel = m.slug === selectedSlug ? " selected" : "";
      var badge = m.stale ? '<span class="badge stale">stale</span>' : '<span class="badge fresh">fresh</span>';
      return '<button type="button" class="mod-item' + sel + '" data-slug="' + esc(m.slug) + '">'
        + '<div class="mod-row"><span class="mod-name">' + esc(m.slug) + '</span>' + badge + '</div>'
        + '<div class="mod-meta">' + (m.source_files ? m.source_files.length : 0) + ' files · ' + esc(m.updated_by || "skeleton") + '</div>'
        + '</button>';
    }).join("");
    list.querySelectorAll(".mod-item").forEach(function (btn) {
      btn.addEventListener("click", function () { selectModule(btn.getAttribute("data-slug")); });
    });
  }

  function renderInspector() {
    var el = document.getElementById("inspector");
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
  }

  function selectModule(slug) {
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
        .then(function (next) { data = next; renderAll(true); })
        .catch(function (err) { showError("Refresh failed: " + err.message); })
        .finally(function () { setLoading(false); });
    }
    if (inIframe) {
      setLoading(true);
      return rpcCall("tools/call", { name: "zbrain_wiki", arguments: { action: actionName || "view" } })
        .then(function (res) {
          var next = res && (res.structuredContent || res.structured_content);
          if (next && next.modules) { data = next; renderAll(true); }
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

  // Pan & Zoom on SVG canvas
  var wrap = document.getElementById("diagramView");
  wrap.addEventListener("pointerdown", function (ev) {
    dragging = true;
    dragMoved = false;
    dragStart = { x: ev.clientX - cam.x, y: ev.clientY - cam.y };
    wrap.classList.add("dragging");
  });
  window.addEventListener("pointermove", function (ev) {
    if (!dragging) return;
    var nx = ev.clientX - dragStart.x;
    var ny = ev.clientY - dragStart.y;
    if (Math.abs(nx - cam.x) > 3 || Math.abs(ny - cam.y) > 3) dragMoved = true;
    cam.x = nx; cam.y = ny;
    applyTransform();
  });
  window.addEventListener("pointerup", function () {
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
  document.getElementById("btnZoomIn").addEventListener("click", function () { cam.scale = Math.min(2.4, cam.scale * 1.15); applyTransform(); });
  document.getElementById("btnZoomOut").addEventListener("click", function () { cam.scale = Math.max(0.25, cam.scale * 0.85); applyTransform(); });
  document.getElementById("btnZoomFit").addEventListener("click", fitDiagram);
  document.getElementById("diagramSvg").addEventListener("click", function () { if (!dragMoved) selectModule(null); });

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
