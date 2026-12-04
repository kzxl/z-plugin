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
import { collectUsageMetrics, readSessionSteps, formatUsageTerminalSummary } from "./lib/usage-reader.mjs";
import { renderPanelHtml } from "./lib/panel-ui.mjs";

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
const DIET_CACHE_TTL_MS = 30_000;
let cachedDiet = { ts: 0, cwd: "", stats: { estTokens: 0, skills: 0, skillTokens: 0, schemaTokens: 0, rulesTokens: 0, groups: [] } };

function getCachedDietSummary(cwd) {
  const safeCwd = cwd || process.cwd();
  const now = Date.now();
  if (cachedDiet.ts > 0 && cachedDiet.cwd === safeCwd && now - cachedDiet.ts < DIET_CACHE_TTL_MS) {
    return cachedDiet.stats;
  }
  try {
    const rep = dietReport(safeCwd);
    const stats = rep?.stats || cachedDiet.stats;
    cachedDiet = { ts: now, cwd: safeCwd, stats };
    return stats;
  } catch {
    return cachedDiet.stats;
  }
}

function windowKeyForDays(days) {
  if (days === 0 || days === "today") return "today";
  const d = Number(days || 1);
  if (d >= 30) return "d30";
  if (d >= 7) return "d7";
  return "d1";
}

function computeHealthAlerts({ usage, diet, searchCalls, symbolCalls, searchToSymbolRatio }) {
  const alerts = [];
  if (usage?.available && usage.latestSession) {
    const latest = usage.latestSession;
    const lim = Math.max(1, Number(latest.contextLimit || 1_000_000));
    const pct = (Number(latest.lastPromptTokens || 0) / lim) * 100;
    if (pct >= 85) {
      alerts.push({ level: "danger", message: `Context critical (${pct.toFixed(0)}%) — compact or start fresh` });
    } else if (pct >= 70) {
      alerts.push({ level: "warn", message: `Context high (${pct.toFixed(0)}%) — approaching compaction` });
    }
  }
  if (usage?.available && (usage.steps || 0) >= 3) {
    if ((usage.cacheHitRate || 0) < 0.6) {
      alerts.push({ level: "warn", message: `Low cache hit (${(usage.cacheHitRate * 100).toFixed(0)}%) — stabilize prefix` });
    } else if ((usage.cacheHitRate || 0) >= 0.85) {
      alerts.push({ level: "ok", message: `Cache optimal (${(usage.cacheHitRate * 100).toFixed(0)}%)` });
    }
  }
  if ((usage?.compactions || 0) >= 2) {
    alerts.push({ level: "warn", message: `${usage.compactions} compactions in window` });
  }
  if (searchCalls >= 6 && searchToSymbolRatio > 3) {
    alerts.push({ level: "info", message: `High search/symbol (${searchCalls}:${symbolCalls}) — prefer outline` });
  }
  if ((diet?.estTokens || 0) >= 8000) {
    alerts.push({ level: "warn", message: `High session tax (${Math.round(diet.estTokens / 1000)}k/turn)` });
  }
  if (!alerts.length) {
    alerts.push({ level: "ok", message: "Healthy · Cache & Context nominal" });
  }
  return alerts;
}

function panelMetrics(days = 0, preloadedUsage = null) {
  const isToday = days === 0 || days === "today";
  const safeDays = isToday ? 0 : ([1, 7, 30].includes(Number(days)) ? Number(days) : Math.max(1, Number(days) || 1));
  const entries = readLedger(safeDays);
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

  let usageSummary = {
    available: false,
    sessions: 0,
    steps: 0,
    compactions: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheHitRate: 0,
    toolCalls: 0,
    estCostUsd: 0,
    cacheSavedUsd: 0,
    avgTokensPerStep: 0,
    byModel: [],
    byTool: [],
    dailySeries: [],
    recentSessions: [],
    latestSession: null,
    savedVsUsedPct: 0,
  };
  try {
    const rawUsage = preloadedUsage || collectUsageMetrics({ maxWallMs: 80, ttlMs: 2000 });
    const winKey = windowKeyForDays(safeDays);
    const uw = rawUsage.windows?.[winKey];
    if (rawUsage.available && uw) {
      const savedTok = Math.round(blocked / 3.6);
      const denom = savedTok + (uw.totalTokens || 0);
      const dailyLimit = safeDays >= 30 ? 14 : 7;
      usageSummary = {
        available: true,
        sessions: uw.sessions || 0,
        steps: uw.steps || 0,
        compactions: uw.compactions || 0,
        inputTokens: uw.inputTokens || 0,
        cacheReadTokens: uw.cacheReadTokens || 0,
        outputTokens: uw.outputTokens || 0,
        totalTokens: uw.totalTokens || 0,
        cacheHitRate: uw.cacheHitRate || 0,
        toolCalls: uw.toolCalls || 0,
        estCostUsd: uw.estCostUsd || 0,
        cacheSavedUsd: uw.cacheSavedUsd || 0,
        avgTokensPerStep: uw.avgTokensPerStep || 0,
        byModel: (uw.byModel || []).slice(0, 6),
        byTool: (uw.byTool || []).slice(0, 8),
        dailySeries: (uw.dailySeries || []).slice(-dailyLimit),
        recentSessions: (uw.recentSessions || []).slice(0, 8),
        latestSession: uw.latestSession || null,
        savedVsUsedPct: denom > 0 ? Number(((savedTok / denom) * 100).toFixed(1)) : 0,
      };
    }
  } catch {}

  let searchCalls = 0;
  let symbolCalls = 0;
  for (const t of usageSummary.byTool || []) {
    const tn = String(t.tool || "").toLowerCase();
    if (tn === "search" || tn === "grep_search" || tn === "find_by_name" || tn === "rg") {
      searchCalls += t.calls || 0;
    } else if (
      tn === "outline" ||
      tn === "read_symbol" ||
      tn === "trace_path" ||
      tn === "blast_radius" ||
      tn === "trace_data_flow" ||
      tn === "repo_map"
    ) {
      symbolCalls += t.calls || 0;
    }
  }
  const searchToSymbolRatio =
    symbolCalls > 0 ? Number((searchCalls / symbolCalls).toFixed(2)) : searchCalls > 0 ? searchCalls : 0;

  const diet = getCachedDietSummary(process.env.ZCODE_WORKSPACE_ROOT || process.cwd());
  const healthAlerts = computeHealthAlerts({
    usage: usageSummary,
    diet,
    searchCalls,
    symbolCalls,
    searchToSymbolRatio,
  });

  return {
    days: safeDays,
    blockedCalls: denies.length,
    blockedBytes: blocked,
    avgBytes: avg,
    files,
    toolCalls: tools.length,
    outChars,
    recent,
    searchCalls,
    symbolCalls,
    searchToSymbolRatio,
    diet,
    healthAlerts,
    usage: usageSummary,
    updatedAt: Date.now(),
  };
}

function panelHtml() {
  return renderPanelHtml(panelMetrics(0), { version });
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
      "Report which installed skills and plugins consume context tokens every session, and what to disable. scope=savings reports what the guard blocked; scope=usage summarizes actual local token/model usage; scope=dashboard generates and opens the visual HTML telemetry dashboard from any workspace.",
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string", description: "context (default), savings, usage, panel, session, or dashboard" },
        days: { type: "number", description: "savings/usage window: 0 for today (since 00:00 local), 1 (24h), 7, 30 (panel defaults 0, usage defaults 7)" },
        sessionId: { type: "string", description: "For scope=session: conversation UUID to inspect step-level context growth" },
        open: { type: "boolean", description: "For scope=dashboard: open HTML in default browser (default true)" },
        out: { type: "string", description: "For scope=dashboard: optional output HTML file path (default ~/.zero-token/z-dashboard.html)" },
      },
    },
    _meta: {
      ui: { resourceUri: PANEL_URI },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "Z-Token Usage" },
          { type: "global", title: "Z-Token Usage" },
        ],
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
      if (a.scope === "usage") {
        const days = a.days === 0 || a.days === "today" ? 0 : (Number(a.days) || 7);
        const winKey = windowKeyForDays(days);
        const rawUsage = collectUsageMetrics({ maxWallMs: 120, ttlMs: 2000 });
        const m = panelMetrics(days, rawUsage);
        const text = formatUsageTerminalSummary(
          {
            usage: rawUsage,
            windows: {
              [winKey]: {
                savedTokens: Math.round(m.blockedBytes / 3.6),
                blockedCalls: m.blockedCalls,
                toolCalls: m.toolCalls,
              },
            },
          },
          { window: winKey }
        );
        return { text, structuredContent: m };
      }
      if (a.scope === "session") {
        const sid = a.sessionId || panelMetrics(0)?.usage?.latestSession?.fullId || "";
        const detail = sid ? readSessionSteps(sid, { maxSteps: 300 }) : { available: false, error: "no_session" };
        return {
          text: detail.available
            ? `session ${detail.convId.slice(0, 8)}: ${detail.steps.length}/${detail.totalSteps} steps, peak ${detail.maxPromptTokens} tok, ${detail.compactions} compactions`
            : `session unavailable (${detail.error || "missing"})`,
          structuredContent: detail,
        };
      }
      if (a.scope === "panel") {
        const panelDays = a.days === 0 || a.days === "today" ? 0 : (a.days !== undefined ? Number(a.days) : 0);
        const m = panelMetrics(panelDays);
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
      const isPanelRefresh = name === "diet" && (params?.arguments?.scope === "panel" || params?.arguments?.scope === "session");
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
      // `diet scope=savings` and `diet scope=usage` trigger the mini-dashboard panel.
      if (name === "diet" && (params?.arguments?.scope === "savings" || params?.arguments?.scope === "usage")) {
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
