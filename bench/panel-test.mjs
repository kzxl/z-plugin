// Panel test: run the embedded MCP Apps script against a fake host and check
// the handshake, the data refresh and the controls.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const server = process.argv[2] || path.join(here, "..", "plugins", "z-token", "scripts", "mcp-server.mjs");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zplugin-panel-test-"));
const brainDir = path.join(tmpDir, "brain");
const convLogDir = path.join(brainDir, "conv-panel", ".system_generated", "logs");
fs.mkdirSync(convLogDir, { recursive: true });
fs.writeFileSync(
  path.join(convLogDir, "transcript.jsonl"),
  JSON.stringify({
    step_index: 1,
    type: "PLANNER_RESPONSE",
    created_at: new Date(Date.now() - 1800_000).toISOString(),
    model: "gemini-4-neon-high",
    input_tokens: 1500,
    cache_read_tokens: 8500,
    output_tokens: 450,
    tool_calls: [{ name: "read_file" }],
  }) + "\n",
  "utf8"
);

const child = spawn(process.execPath, [server], {
  stdio: ["pipe", "pipe", "pipe"],
  env: {
    ...process.env,
    ANTIGRAVITY_BRAIN_DIR: brainDir,
    ZERO_TOKEN_USAGE_CACHE: path.join(tmpDir, "usage-cache.json"),
    ZERO_TOKEN_DATA: path.join(tmpDir, "ledger"),
    TOKEN_DIET_DATA: path.join(tmpDir, "ledger"),
  },
});
let buf = "";
let nextId = 1;
const pending = new Map();
child.stdout.on("data", (c) => {
  buf += c;
  const lines = buf.split("\n");
  buf = lines.pop() || "";
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    } catch {}
  }
});
const rpc = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });

await rpc("initialize", {});
const listRes = await rpc("tools/list", {});
const dietTool = (listRes.result?.tools || []).find((t) => t.name === "diet");
const read = await rpc("resources/read", { uri: "ui://z-token/panel.html" });
const html = read.result?.contents?.[0]?.text || "";
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
if (!scriptMatch) {
  console.log("FAIL: panel has no script");
  process.exit(1);
}

const sent = [];
const handlers = {};
const elements = new Map();
let intervalMs = null;
function el(id) {
  if (!elements.has(id)) {
    elements.set(id, {
      id,
      textContent: "",
      innerHTML: "",
      value: id === "interval" ? "0" : "",
      listeners: {},
      addEventListener(type, cb) {
        this.listeners[type] = cb;
      },
    });
  }
  return elements.get(id);
}
const sandbox = {
  window: {
    parent: { postMessage: (msg) => sent.push(msg) },
    addEventListener(type, cb) {
      handlers[type] = cb;
    },
  },
  document: {
    getElementById: el,
    documentElement: { scrollWidth: 320, scrollHeight: 480 },
  },
  localStorage: { getItem: () => null, setItem: () => {} },
  setTimeout: () => 1,
  setInterval: (fn, ms) => {
    intervalMs = ms;
    return 1;
  },
  clearInterval: () => {},
  console,
  Promise,
};
vm.runInNewContext(scriptMatch[1], sandbox);

const tick = () => new Promise((r) => setImmediate(r));
let failures = 0;
function check(name, cond, detail = "") {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

await tick();
const init = sent.find((m) => m.method === "ui/initialize");
check("sends ui/initialize first", !!init && sent[0] === init);
check("initialize carries appInfo and protocol", !!init && init.params?.appInfo?.name === "z-token" && typeof init.params?.protocolVersion === "string");

handlers.message({
  data: { jsonrpc: "2.0", id: init.id, result: { protocolVersion: "2025-11-21", hostInfo: {}, hostCapabilities: {}, hostContext: {} } },
});
await tick();
await tick();
check("sends ui/notifications/initialized", sent.some((m) => m.method === "ui/notifications/initialized"));
check("sends size notification", sent.some((m) => m.method === "ui/notifications/size-changed"));

const call = sent.find((m) => m.method === "tools/call");
check("requests panel data through the bridge", !!call && call.params?.name === "diet" && call.params?.arguments?.scope === "panel");

const entrypoints = dietTool?._meta?.["com.google.antigravity/ui"]?.entrypoints || [];
check(
  "diet tool declares aux_pane and global entrypoints",
  entrypoints.some((e) => e.type === "aux_pane") && entrypoints.some((e) => e.type === "global")
);

const livePanelToday = await rpc("tools/call", { name: "diet", arguments: { scope: "panel", days: 0 } });
check("diet(scope=panel, days=0) returns today window", livePanelToday.result?.structuredContent?.days === 0);

const livePanel = await rpc("tools/call", { name: "diet", arguments: { scope: "panel", days: 1 } });
const liveUsage = livePanel.result?.structuredContent?.usage;
check(
  "diet(scope=panel) returns live transcript usage",
  Boolean(
    liveUsage?.available &&
      liveUsage.totalTokens === 10450 &&
      liveUsage.byModel?.[0]?.model === "gemini-4-neon-high" &&
      liveUsage.cacheSavedUsd > 0 &&
      liveUsage.recentSessions?.length === 1
  )
);

const liveSession = await rpc("tools/call", { name: "diet", arguments: { scope: "session", sessionId: "conv-panel" } });
const liveDetail = liveSession.result?.structuredContent;
check(
  "diet(scope=session) returns step-level drill-down",
  Boolean(liveDetail?.available && liveDetail.convId === "conv-panel" && liveDetail.steps?.length === 1)
);

handlers.message({
  data: {
    jsonrpc: "2.0",
    id: call.id,
    result: {
      structuredContent: {
        days: 1,
        blockedCalls: 7,
        blockedBytes: 70000,
        avgBytes: 70000,
        files: 2,
        toolCalls: 3,
        outChars: 1000,
        recent: [{ label: "a.cs", bytes: 70000 }],
        diet: { estTokens: 4200, skills: 12, groups: [{ label: "Skills", items: 12, tokens: 3000 }] },
        healthAlerts: [{ level: "ok", message: "Cache optimal (85%)" }],
        usage: {
          available: true,
          sessions: 1,
          steps: 2,
          inputTokens: 1500,
          cacheReadTokens: 8500,
          outputTokens: 450,
          totalTokens: 10450,
          cacheHitRate: 0.85,
          estCostUsd: 0.02,
          cacheSavedUsd: 0.015,
          avgTokensPerStep: 5225,
          savedVsUsedPct: 65.0,
          byModel: [{ model: "gemini-4-neon-high", steps: 2, totalTokens: 10450, cacheHitRate: 0.85, estCostUsd: 0.02 }],
          byTool: [{ tool: "read_file", calls: 3 }],
          dailySeries: [{ date: "2026-12-04", totalTokens: 10450, steps: 2 }],
          recentSessions: [{ id: "conv-pan", fullId: "conv-panel", model: "gemini-4-neon-high", steps: 2, totalTokens: 10450, cacheHitRate: 0.85, estCostUsd: 0.02, lastPromptTokens: 10000, maxPromptTokens: 10000, lastAt: Date.now() }],
          latestSession: { id: "conv-pan", fullId: "conv-panel", model: "gemini-4-neon-high", lastPromptTokens: 10000, maxPromptTokens: 10000, lastAt: Date.now() },
        },
        updatedAt: Date.now(),
      },
    },
  },
});
await tick();
await tick();
check("renders the refreshed hero", el("hero").textContent.includes("19.4k"), el("hero").textContent);
check("renders actual usage tokens", el("actualTok").textContent.includes("10.4k"), el("actualTok").textContent);
check("renders cache hit percentage", el("cacheHit").textContent === "85.0%", el("cacheHit").textContent);
check("renders token mix bar and daily stacked chart", el("mixBar").innerHTML.includes("mix-seg") && el("dailySpark").innerHTML.includes("<svg"));
check("renders dual SVG ring gauges and health chips", el("ringCtxSvg").innerHTML.includes("<svg") && el("ringCacheSvg").innerHTML.includes("<svg") && el("healthBar").innerHTML.includes("Cache optimal"));
check("renders context diet breakdown", /Skills/.test(el("dietWrap").innerHTML));

const sessionCall = sent.find((m) => m.method === "tools/call" && m.params?.arguments?.scope === "session");
check("auto-requests latest session step drill-down", Boolean(sessionCall && sessionCall.params?.arguments?.sessionId === "conv-panel"));
if (sessionCall) {
  handlers.message({
    data: {
      jsonrpc: "2.0",
      id: sessionCall.id,
      result: {
        structuredContent: {
          available: true,
          convId: "conv-panel",
          contextLimit: 1000000,
          maxPromptTokens: 15000,
          compactions: 1,
          totalSteps: 2,
          truncated: false,
          steps: [
            { idx: 1, model: "gemini-4-neon-high", promptTokens: 10000, outputTokens: 200, cacheHitRate: 0.85, isCheckpoint: false, isCacheMiss: false, tools: ["read_file"] },
            { idx: 2, model: "gemini-4-neon-high", promptTokens: 15000, outputTokens: 150, cacheHitRate: 0.9, isCheckpoint: true, isCacheMiss: false, tools: ["outline"] },
          ],
        },
      },
    },
  });
  await tick();
  await tick();
}
check("renders session SVG growth curve and step table", el("ctxChartWrap").innerHTML.includes("<polyline") && el("stepsWrap").innerHTML.includes("step-table"));
check("renders top model and tool breakdown", /gemini-4-neon-high/.test(el("modelsWrap").innerHTML) && /read_file/.test(el("toolsWrap").innerHTML));
check("renders recent sessions list", /conv-pan/.test(el("sessionsWrap").innerHTML));
check("renders the refreshed blocks", el("blocks").textContent === 7, String(el("blocks").textContent));
check("renders the refreshed file row", /a\.cs/.test(el("recentWrap").innerHTML));

el("tab-sessions").listeners.click();
check("tab-sessions activates sessions pane and cockpit class", el("pane-sessions").className === "" && el("pane-overview").className === "pane-hidden" && el("cockpit").className === "cockpit tab-sessions");
el("tab-diet").listeners.click();
check("tab-diet activates diet pane and cockpit class", el("pane-diet").className === "" && el("pane-sessions").className === "pane-hidden" && el("cockpit").className === "cockpit tab-diet");
el("tab-guard").listeners.click();
check("tab-guard activates guard pane and cockpit class", el("pane-guard").className === "" && el("pane-diet").className === "pane-hidden" && el("cockpit").className === "cockpit tab-guard");

const before = sent.filter((m) => m.method === "tools/call").length;
el("reload").listeners.click();
await tick();
await tick();
check("reload button requests data again", sent.filter((m) => m.method === "tools/call").length === before + 1);

const beforeWin0 = sent.filter((m) => m.method === "tools/call").length;
el("win0").listeners.click();
await tick();
await tick();
const win0Calls = sent.filter((m) => m.method === "tools/call");
check("win0 Today button requests days=0", win0Calls.length === beforeWin0 + 1 && win0Calls[win0Calls.length - 1].params?.arguments?.days === 0);

const win0Req = win0Calls[win0Calls.length - 1];
handlers.message({
  data: {
    jsonrpc: "2.0",
    id: win0Req.id,
    result: {
      structuredContent: {
        days: 0,
        blockedCalls: 1200,
        blockedBytes: 4_320_000,
        avgBytes: 3600,
        files: 42,
        toolCalls: 1500,
        outChars: 18000,
        recent: [],
        usage: {
          available: true,
          sessions: 563,
          steps: 60404,
          totalTokens: 9_724_600_000,
          cacheHitRate: 0.91,
          estCostUsd: 1234.56,
          cacheSavedUsd: 2450.5,
          toolCalls: 12500,
          avgTokensPerStep: 161000,
          byModel: [],
          byTool: [],
          dailySeries: [],
          recentSessions: [],
          latestSession: null,
        },
        updatedAt: Date.now(),
      },
    },
  },
});
await tick();
await tick();
check("formats >=1B tokens with B unit", el("actualTok").textContent === "9.72B", el("actualTok").textContent);
check("formats integer step counts with thousand grouping", el("actualSub").textContent.includes("60,404 steps"), el("actualSub").textContent);
check("formats USD cost and tool calls with thousand grouping", el("estCost").textContent === "~$1,234.56" && el("toolTotal").textContent === "12,500 tool calls");

el("interval").value = "5000";
el("interval").listeners.change();
check("selecting an interval starts the timer", intervalMs === 5000, String(intervalMs));

child.kill();
fs.rmSync(tmpDir, { recursive: true, force: true });
console.log(failures === 0 ? "\npanel test passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
