#!/usr/bin/env node
// Minimal MCP stdio server exposing four compact-context tools.

import readline from "node:readline";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  outline,
  search,
  readSymbol,
  indexWorkspace,
  getCacheStats,
  clearCache,
  tracePath,
  getCallers,
  getBlastRadius,
  traceDataFlow,
} from "./lib/scan.mjs";
import { buildRepoMap, formatRepoMapL0 } from "./lib/repo-map.mjs";
import { runBuild } from "./lib/build.mjs";
import { dietReport, smartDiff } from "./lib/diet.mjs";
import { generateDashboardSnapshot } from "./lib/dashboard.mjs";
import { runAction } from "./lib/run.mjs";
import { runTests } from "./lib/test-runner.mjs";
import { loadConfig } from "./lib/config.mjs";
import { appendLedger, readLedger, savingsReport } from "./lib/ledger.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const config = loadConfig(here, process.cwd());
const PANEL_URI = "ui://z-token/panel.html";
let version = "0.1.0";
try {
  version = JSON.parse(fs.readFileSync(path.join(here, "..", ".zcode-plugin", "plugin.json"), "utf8")).version;
} catch {}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmtTokens(chars) {
  const t = chars / 3.6;
  return t >= 1000 ? `${(t / 1000).toFixed(1)}k` : String(Math.round(t));
}

// The panel is an MCP App: the host reads this resource and renders the HTML in
// a sandboxed iframe. Content is rebuilt on every read, so reopening it is a
// refresh. No conversation tokens are involved.
function panelMetrics() {
  const entries = readLedger(1);
  const denies = entries.filter((e) => e.t === "deny");
  const tools = entries.filter((e) => e.t === "tool");
  const blocked = denies.reduce((n, e) => n + (e.bytes || 0), 0);
  const outChars = tools.reduce((n, e) => n + (e.outChars || 0), 0);
  const sized = denies.filter((d) => (d.bytes || 0) > 0);
  const avg = sized.length ? blocked / sized.length : 0;
  const files = new Set(denies.map((d) => d.file).filter(Boolean)).size;
  const EVENT_LABEL = {
    grep: "recursive grep",
    "git-log": "git log -p",
    build: "verbose build",
    read: "Read",
    cat: "cat",
    readall: "ReadAllText",
  };
  const recent = [...denies].reverse().slice(0, 3).map((d) => ({
    label: d.file || EVENT_LABEL[d.event] || d.event || "block",
    bytes: d.bytes || 0,
  }));
  return {
    blockedCalls: denies.length,
    blockedBytes: blocked,
    avgBytes: avg,
    files,
    toolCalls: tools.length,
    outChars,
    recent,
    updatedAt: Date.now(),
  };
}

function panelHtml() {
  const m = panelMetrics();
  const updated = new Date(m.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const rows = m.recent
    .map((r) => `<li><span title="${esc(r.label)}">${esc(r.label)}</span><b>${r.bytes > 0 ? fmtTokens(r.bytes) : "-"}</b></li>`)
    .join("");

  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Zero Token</title>
<style>
:root{color-scheme:light dark;--fg:#1b1b1f;--mut:#6b6b76;--bg:#fff;--card:#f6f6f8;--line:#e6e6ea;--accent:#2f6f4f}
@media (prefers-color-scheme:dark){:root{--fg:#e8e8ee;--mut:#9a9aa8;--bg:#1b1b1f;--card:#24242b;--line:#33333d;--accent:#7fd3a6}}
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{background:var(--bg);color:var(--fg);font:13px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;padding:14px}
h1{font-size:15px;margin:0}
.sub{color:var(--mut);font-size:11px;margin:2px 0 10px}
.bar{display:flex;align-items:center;gap:8px;margin-bottom:12px;flex-wrap:wrap}
button,select{font:inherit;font-size:11.5px;color:var(--fg);background:var(--card);border:1px solid var(--line);border-radius:7px;padding:4px 8px}
button{cursor:pointer}
button:hover{border-color:var(--accent)}
.status{color:var(--mut);font-size:10.5px;margin-left:auto}
.hero{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:10px}
.hero .v{font-size:32px;font-weight:680;letter-spacing:-.02em;color:var(--accent);line-height:1.1}
.hero .k{font-size:12px;margin-top:2px}
.hero .u{color:var(--mut);font-size:11px;margin-top:4px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:9px 10px}
.card .k{color:var(--mut);font-size:10.5px;text-transform:uppercase;letter-spacing:.04em}
.card .v{font-size:18px;font-weight:640;margin-top:1px}
.card .u{font-size:10.5px;color:var(--mut)}
h2{font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);margin:0 0 6px}
ul{list-style:none;margin:0;padding:0}
li{display:flex;align-items:baseline;justify-content:space-between;gap:10px;padding:5px 0;border-bottom:1px solid var(--line);font-size:12px}
li:last-child{border-bottom:0}
li span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
li b{flex:none;color:var(--accent);font-weight:600;font-variant-numeric:tabular-nums}
.empty{color:var(--mut);font-size:12px;padding:4px 0}
.foot{margin-top:14px;padding-top:10px;border-top:1px solid var(--line);color:var(--mut);font-size:10.5px}
</style></head>
<body>
<h1>Z-Token</h1>
<div class="sub">Last 24 hours · updated ${updated}</div>
<div class="bar">
  <button id="reload" type="button">Reload</button>
  <select id="interval" aria-label="Auto refresh interval">
    <option value="0">Auto: off</option>
    <option value="3000">Auto: 3s</option>
    <option value="5000">Auto: 5s</option>
    <option value="10000">Auto: 10s</option>
    <option value="30000">Auto: 30s</option>
  </select>
  <span id="status" class="status"></span>
</div>
<div class="hero">
  <div class="v" id="hero">${fmtTokens(m.blockedBytes)}</div>
  <div class="k">tokens kept out of context</div>
  <div class="u" id="heroSub">${m.blockedCalls} blocked call${m.blockedCalls === 1 ? "" : "s"}${m.avgBytes > 0 ? ` · avg ${fmtTokens(m.avgBytes)} per file block` : ""} · upper bound</div>
</div>
<div class="grid">
  <div class="card"><div class="k">Blocks</div><div class="v" id="blocks">${m.blockedCalls}</div></div>
  <div class="card"><div class="k">Files</div><div class="v" id="files">${m.files}</div></div>
  <div class="card"><div class="k">Tool calls</div><div class="v" id="calls">${m.toolCalls}</div></div>
  <div class="card"><div class="k">Tool output</div><div class="v" id="output">${fmtTokens(m.outChars)}</div><div class="u">tokens</div></div>
</div>
<h2>Blocked recently</h2>
<div id="recentWrap">${rows ? `<ul>${rows}</ul>` : '<div class="empty">Nothing blocked in this period.</div>'}</div>
<div class="foot">Local estimate · provider usage is not included · reload or auto-refresh for new numbers</div>
<script>
(function () {
  var pending = {}, nextId = 1, target = window.parent, timer = null;
  function send(msg) { try { target.postMessage(msg, "*"); } catch (e) {} }
  window.addEventListener("message", function (e) {
    var msg = e.data;
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;
    if (msg.id !== undefined && pending[msg.id]) {
      var p = pending[msg.id]; delete pending[msg.id];
      if (msg.error) p.reject(new Error(msg.error.message || "error")); else p.resolve(msg.result);
    }
  });
  function request(method, params) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      pending[id] = { resolve: resolve, reject: reject };
      send({ jsonrpc: "2.0", id: id, method: method, params: params || {} });
      setTimeout(function () { if (pending[id]) { delete pending[id]; reject(new Error("timeout")); } }, 8000);
    });
  }
  function fmt(chars) { var t = chars / 3.6; return t >= 1000 ? (t / 1000).toFixed(1) + "k" : String(Math.round(t)); }
  function esc(v) {
    return String(v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function setText(id, value) { var el = document.getElementById(id); if (el) el.textContent = value; }
  function render(d) {
    setText("hero", fmt(d.blockedBytes));
    setText("heroSub", d.blockedCalls + " blocked call" + (d.blockedCalls === 1 ? "" : "s") +
      (d.avgBytes > 0 ? " · avg " + fmt(d.avgBytes) + " per file block" : "") + " · upper bound");
    setText("blocks", d.blockedCalls);
    setText("files", d.files);
    setText("calls", d.toolCalls);
    setText("output", fmt(d.outChars));
    var wrap = document.getElementById("recentWrap");
    if (wrap) {
      wrap.innerHTML = (!d.recent || !d.recent.length)
        ? '<div class="empty">Nothing blocked in this period.</div>'
        : "<ul>" + d.recent.map(function (r) {
            var size = r.bytes > 0 ? fmt(r.bytes) : "-";
            return '<li><span title="' + esc(r.label) + '">' + esc(r.label) + "</span><b>" + size + "</b></li>";
          }).join("") + "</ul>";
    }
    setText("status", "updated " + new Date(d.updatedAt || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
  }
  function refresh() {
    return request("tools/call", { name: "diet", arguments: { scope: "panel" } })
      .then(function (r) {
        var d = r && (r.structuredContent || r.structured_content);
        if (d) render(d); else setText("status", "no data");
      })
      .catch(function () { setText("status", "reload failed"); });
  }
  function applyInterval(ms) {
    if (timer) { clearInterval(timer); timer = null; }
    if (ms > 0) timer = setInterval(refresh, ms);
  }
  function sizeChanged() {
    send({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: {
      width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight
    }});
  }
  var reload = document.getElementById("reload");
  if (reload) reload.addEventListener("click", refresh);
  var sel = document.getElementById("interval");
  if (sel) {
    try { var saved = localStorage.getItem("tokenDietInterval"); if (saved) sel.value = saved; } catch (e) {}
    applyInterval(Number(sel.value) || 0);
    sel.addEventListener("change", function () {
      var ms = Number(sel.value) || 0;
      try { localStorage.setItem("tokenDietInterval", String(ms)); } catch (e) {}
      applyInterval(ms);
      if (ms > 0) refresh();
    });
  }
  request("ui/initialize", {
    appInfo: { name: "z-token", version: "${version}" },
    appCapabilities: {},
    protocolVersion: "2025-11-21"
  }).then(function () {
    send({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} });
    sizeChanged();
    window.addEventListener("resize", sizeChanged);
    refresh();
  }).catch(function () {
    setText("status", "host bridge unavailable");
  });
})();
</script>
</body></html>`;
}

const TOOLS = [
  {
    name: "outline",
    description:
      "List type and method signatures with line numbers for a source file or directory, or extract a complete method body with the 'symbol' parameter. Call before Read on files over 200 lines.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File or directory" },
        symbol: { type: "string", description: "Optional function, method, or class name to extract its complete body in 1 turn (One-Shot Reader)." },
        maxFiles: { type: "number", description: "Directory mode: files to show, default 10" },
        maxPerFile: { type: "number", description: "Symbols per file, default 60" },
      },
      required: ["path"],
    },
  },
  {
    name: "read_symbol",
    description:
      "One-Shot Method Inspection: Read the COMPLETE body of a function, method, or class (including signature, attributes, docstring, and body with safety padding) in 1 turn without two-step outline+read round-trips. Backed by persistent prefix-sharded cache (<1ms response).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Source file path or directory (default: workspace root)" },
        symbol: { type: "string", description: "Function, method, or class name to extract" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "symbol_cache",
    description:
      "Inspect or manage the persistent prefix-sharded symbol cache (.z-plugin/cache/symbols/): view stats, pre-index workspace, or clear cache.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["stats", "index", "clear"],
          description: "Action to perform: 'stats' (default), 'index' (pre-index workspace), or 'clear' (purge cache)",
        },
        path: { type: "string", description: "Target workspace directory (default: current workspace)" },
      },
    },
  },
  {
    name: "trace_path",
    description:
      "Graphify: Find the shortest call-graph path between two functions/methods across the workspace using BFS over persistent symbol cache.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Starting function/method name" },
        to: { type: "string", description: "Target function/method name" },
        path: { type: "string", description: "Workspace directory (default: current workspace)" },
        maxDepth: { type: "number", description: "Maximum search hops (default: 5)" },
      },
      required: ["from", "to"],
    },
  },
  {
    name: "blast_radius",
    description:
      "Graphify: Calculate the impact blast radius of modifying a function/method (upstream callers, downstream callees, affected files, and God Node detection).",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Function, method, or class name to analyze" },
        path: { type: "string", description: "Workspace directory (default: current workspace)" },
        maxDepth: { type: "number", description: "Transitive caller depth (default: 3)" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "trace_data_flow",
    description:
      "Graphify & Security: Trace inter-procedural data-flow and taint propagation from an entrypoint down to sensitive sinks (SQL, Command, File I/O).",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Entry function, method, or controller action name" },
        path: { type: "string", description: "Workspace directory (default: current workspace)" },
        sinks: {
          type: "array",
          items: { type: "string" },
          description: "Optional list of sinks to inspect: SQL_INJECTION, COMMAND_INJECTION, PATH_TRAVERSAL, WEAK_CRYPTO, or ALL",
        },
        maxDepth: { type: "number", description: "Maximum traversal hops (default: 5)" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "search",
    description:
      "Search text or /regex/ under a path. Returns file:line with 2 context lines, capped at 8 KB. Use instead of grep -r.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Literal text or /regex/flags" },
        path: { type: "string", description: "File or directory, default cwd" },
        maxMatches: { type: "number", description: "Default 30, max 200" },
        context: { type: "number", description: "Context lines each side, default 2" },
      },
      required: ["pattern"],
    },
  },
  {
    name: "build",
    description:
      "Build the .NET solution (MSBuild for legacy .NET Framework, dotnet for SDK-style) and return only errors plus grouped warnings. Use instead of dotnet build.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Solution or project path; auto-detected if omitted" },
        toolchain: { type: "string", description: "auto (default), msbuild, or dotnet" },
        configuration: { type: "string", description: "Default Debug" },
        platform: { type: "string", description: "e.g. \"Any CPU\"; empty for the project default" },
        tail: { type: "number", description: "Summary lines when clean, default 5" },
      },
    },
  },
  {
    name: "run",
    description:
      "Build, test or lint a non-.NET project (npm/pnpm/yarn, cargo, go, maven, gradle, make, pytest) and return only errors plus a summary. Use build for .NET.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Project directory, default cwd" },
        action: { type: "string", description: "build (default), test, or lint" },
        dryRun: { type: "boolean", description: "Show the command without running it" },
        timeoutMs: { type: "number", description: "Default 600000" },
      },
    },
  },
  {
    name: "diet",
    description:
      "Report which installed skills and plugins consume context tokens every session, and what to disable. scope=savings reports what the guard blocked; scope=dashboard generates and opens the visual HTML telemetry dashboard from any workspace.",
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string", description: "context (default), savings, panel, or dashboard" },
        days: { type: "number", description: "savings window in days, default 1" },
        open: { type: "boolean", description: "For scope=dashboard: open HTML in default browser (default true)" },
        out: { type: "string", description: "For scope=dashboard: optional output HTML file path (default ~/.zero-token/z-dashboard.html)" },
      },
    },
  },
  {
    name: "repo_map",
    description:
      "Generate a deterministic repository topology map: modules, entrypoints, key exports, cross-module dependencies, content fingerprints, and Mermaid diagram without burning LLM tokens.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Workspace directory (default: current workspace)" },
        maxModules: { type: "number", description: "Maximum modules to return (default: 40)" },
        includeMermaid: { type: "boolean", description: "Include Mermaid flowchart block in L0 output (default: false)" },
        format: { type: "string", enum: ["l0", "json", "mermaid"], description: "Output format: l0 (default compact brief), mermaid, or json" },
        budgetChars: { type: "number", description: "Max characters for l0 output (default: 2800)" },
      },
    },
  },
];

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function result(id, payload) {
  send({ jsonrpc: "2.0", id, result: payload });
}

function error(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

async function callTool(name, args) {
  const a = args || {};
  const searchOpts = {
    extensions: config.search?.extensions || [],
    respectGitignore: config.search?.respectGitignore,
    cacheTtlMs: config.search?.cacheTtlMs,
    cacheMaxBytes: config.search?.cacheMaxBytes,
  };
  switch (name) {
    case "outline":
      return outline(a.path || ".", { ...a, ...searchOpts });
    case "read_symbol":
      return readSymbol(a.path || ".", a.symbol, { ...a, ...searchOpts });
    case "symbol_cache": {
      const action = a.action || "stats";
      const targetDir = a.path || process.cwd();
      if (action === "index") {
        const res = indexWorkspace(targetDir, searchOpts);
        return {
          text: `Indexed ${res.indexedFiles} file(s), ${res.totalSymbols} symbols across ${res.bucketsCreated} prefix buckets in ${res.durationMs}ms.`,
          stats: res,
        };
      } else if (action === "clear") {
        clearCache(targetDir);
        return { text: `Symbol cache cleared for ${targetDir}.` };
      } else {
        const stats = getCacheStats(targetDir);
        return {
          text: `Symbol Cache: ${stats.bucketCount} prefix buckets, ${stats.totalSymbols} symbols (${Math.round(stats.totalBytes / 1024)} KB) in ${stats.cacheDir}`,
          stats,
        };
      }
    }
    case "trace_path": {
      const targetDir = a.path || process.cwd();
      const res = tracePath(targetDir, a.from, a.to, a);
      if (res.found) {
        return {
          text: `Trace Path Found (${res.depth} hops, ${res.durationMs}ms):\n${res.path.join(" -> ")}`,
          data: res,
        };
      }
      return {
        text: `No call path found between '${a.from}' and '${a.to}' within depth ${a.maxDepth || 5} (${res.visitedNodes || 0} nodes visited).`,
        data: res,
      };
    }
    case "blast_radius": {
      const targetDir = a.path || process.cwd();
      const res = getBlastRadius(targetDir, a.symbol, a);
      const godNodeNotice = res.isGodNode ? " ⚠️ [GOD NODE - HIGH ARCHITECTURAL COUPLING]" : "";
      const text = [
        `Blast Radius for '${res.symbol}'${godNodeNotice}:`,
        `• Degree Centrality: ${res.totalDegree} (In: ${res.inDegree}, Out: ${res.outDegree})`,
        `• Impacted Symbols (${res.impactedSymbols?.length || 0}): ${res.impactedSymbols?.slice(0, 8).join(", ") || "none"}`,
        `• Impacted Files (${res.impactedFiles?.length || 0}):`,
        ...(res.impactedFiles?.slice(0, 8).map((f) => `  - ${f}`) || []),
      ].filter(Boolean).join("\n");
      return { text, data: res };
    }
    case "trace_data_flow": {
      const targetDir = a.path || process.cwd();
      const res = traceDataFlow(targetDir, a.symbol, a);
      const taintWarning = res.taintedSinksCount > 0
        ? ` ⚠️ [SECURITY HAZARD: ${res.taintedSinksCount} TAINTED SINK(S) REACHED]`
        : " ✅ [CLEAN / SANITIZED DATA-FLOW]";
      const text = [
        `Data-Flow Taint Report for '${res.source}'${taintWarning}:`,
        `• Detected Parameters: [${(res.params || []).join(", ")}]`,
        `• Reachable Sensitive Sinks: ${res.reachableSinksCount} (Tainted: ${res.taintedSinksCount})`,
        ...(res.sinks?.map((s) => `  - [${s.sinkType}] ${s.path.join(" -> ")} ${s.isTainted ? "🚨 (UNSANITIZED)" : "🛡️ (Sanitized)"}`) || []),
      ].join("\n");
      return { text, data: res };
    }
    case "search":
      return search({ ...a, ...searchOpts });
    case "build":
      return runBuild(a, config);
    case "run":
      return runAction(a, config);
    case "diet":
      if (a.scope === "savings") return savingsReport(a.days || 1);
      if (a.scope === "diff") return smartDiff(a);
      if (a.scope === "dashboard") {
        return generateDashboardSnapshot({
          cwd: process.env.ZCODE_WORKSPACE_ROOT || process.cwd(),
          out: a.out,
          open: a.open !== false,
        });
      }
      if (a.scope === "panel") {
        const m = panelMetrics();
        return {
          text: `blocked ${m.blockedCalls} calls, kept out ~${Math.round(m.blockedBytes / 3.6)} tokens`,
          structuredContent: m,
        };
      }
      return dietReport(process.env.ZCODE_WORKSPACE_ROOT || process.cwd());
    case "repo_map": {
      const targetDir = a.path || process.env.Z_PLUGIN_WORKSPACE || process.cwd();
      const map = buildRepoMap(targetDir, {
        maxModules: a.maxModules,
        respectGitignore: searchOpts.respectGitignore,
      });
      const fmt = a.format || "l0";
      if (fmt === "json") {
        return { text: JSON.stringify(map, null, 2), structuredContent: map };
      }
      if (fmt === "mermaid") {
        return { text: map.mermaid, structuredContent: { mermaid: map.mermaid, stats: map.stats } };
      }
      const text = formatRepoMapL0(map, {
        includeMermaid: Boolean(a.includeMermaid),
        budgetChars: a.budgetChars,
      });
      return { text, structuredContent: { stats: map.stats, moduleCount: map.modules.length } };
    }
    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = msg;

  if (method === "initialize") {
    result(id, {
      protocolVersion: params?.protocolVersion || "2024-11-05",
      capabilities: { tools: {}, resources: {} },
      serverInfo: { name: "z-token", version },
    });
    return;
  }

  if (!method || method.startsWith("notifications/")) return;

  if (method === "ping") {
    result(id, {});
    return;
  }

  if (method === "resources/list") {
    result(id, {
      resources: [
        {
          uri: PANEL_URI,
          name: "Zero Token",
          description: "Blocked calls and tool output from the local ledger",
          mimeType: "text/html;profile=mcp-app",
        },
      ],
    });
    return;
  }

  if (method === "resources/templates/list") {
    result(id, { resourceTemplates: [] });
    return;
  }

  if (method === "resources/read") {
    if (params?.uri !== PANEL_URI) {
      error(id, -32602, `Unknown resource: ${params?.uri}`);
      return;
    }
    result(id, {
      contents: [
        {
          uri: PANEL_URI,
          mimeType: "text/html;profile=mcp-app",
          text: panelHtml(),
          _meta: {
            "ui/resourceUri": PANEL_URI,
            ui: { resourceUri: PANEL_URI, showInline: true, preferredDisplayMode: "inline", prefersBorder: true },
          },
        },
      ],
    });
    return;
  }

  if (method === "tools/list") {
    result(id, { tools: TOOLS });
    return;
  }

  if (method === "tools/call") {
    const name = params?.name;
    const started = Date.now();
    try {
      const out = await callTool(name, params?.arguments);
      const isPanelRefresh = name === "diet" && params?.arguments?.scope === "panel";
      if (!isPanelRefresh) {
        appendLedger({
          t: "tool",
          tool: name,
          outChars: out.text?.length || 0,
          inChars: JSON.stringify(params?.arguments || {}).length,
          ms: Date.now() - started,
        });
      }
      const payload = { content: [{ type: "text", text: out.text }], isError: false };
      if (out.structuredContent) payload.structuredContent = out.structuredContent;
      // MCP Apps: a tool result can point at a UI resource; the host renders it.
      // `diet scope=savings` is the natural trigger for the ledger panel.
      if (name === "diet" && params?.arguments?.scope === "savings") {
        payload._meta = {
          "ui/resourceUri": PANEL_URI,
          ui: { resourceUri: PANEL_URI, showInline: true, preferredDisplayMode: "inline", prefersBorder: true },
        };
      }
      result(id, payload);
    } catch (e) {
      result(id, {
        content: [{ type: "text", text: `z-token ${name} failed: ${e.message}` }],
        isError: true,
      });
    }
    return;
  }

  error(id ?? null, -32601, `Method not found: ${method}`);
});
