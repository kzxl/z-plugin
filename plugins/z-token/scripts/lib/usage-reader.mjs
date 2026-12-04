/**
 * Read-only local Antigravity transcript usage reader.
 *
 * Streams `~/.gemini/antigravity/brain/<convId>/.system_generated/logs/transcript.jsonl`
 * in 256 KB chunks with fast line pre-filtering and persistent `(size, mtimeMs)`
 * hourly-bucket caching. Zero external dependencies, zero background daemons.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { dataDir } from "./ledger.mjs";

const CHUNK_BYTES = 262_144;
const MAX_JSON_PARSE_LINE_LEN = 2 * 1024 * 1024;
const CACHE_VERSION = 2;
const DEFAULT_MAX_COLD_FILES = 150;
const DEFAULT_MAX_COLD_BYTES = 128 * 1024 * 1024;

const PRICING_RULES = [
  { match: /flash/i, input: 0.75, cacheRead: 0.075, output: 3.75 },
  { match: /neon/i, input: 2.0, cacheRead: 0.2, output: 10.0 },
  { match: /carbon/i, input: 2.0, cacheRead: 0.2, output: 10.0 },
  { match: /argon/i, input: 2.0, cacheRead: 0.2, output: 10.0 },
  { match: /opus|fable/i, input: 8.0, cacheRead: 0.2, output: 40.0 },
  { match: /sonnet/i, input: 3.0, cacheRead: 0.3, output: 15.0 },
  { match: /haiku/i, input: 0.8, cacheRead: 0.08, output: 4.0 },
  { match: /gpt-5|o3/i, input: 2.0, cacheRead: 0.2, output: 10.0 },
];
const DEFAULT_PRICING = { input: 2.0, cacheRead: 0.2, output: 10.0 };

export function resolveBrainDir(opts = {}) {
  if (Object.prototype.hasOwnProperty.call(opts, "brainDir")) {
    return opts.brainDir || null;
  }
  if (process.env.ANTIGRAVITY_BRAIN_DIR) {
    return process.env.ANTIGRAVITY_BRAIN_DIR;
  }
  return path.join(os.homedir(), ".gemini", "antigravity", "brain");
}

export function resolveUsageCachePath(opts = {}) {
  if (opts.cacheFile) return opts.cacheFile;
  if (process.env.ZERO_TOKEN_USAGE_CACHE) return process.env.ZERO_TOKEN_USAGE_CACHE;
  return path.join(dataDir(), "usage-cache.json");
}

export function estimateModelCostUsd(modelName, inputTokens = 0, cacheReadTokens = 0, outputTokens = 0) {
  const m = String(modelName || "");
  const rule = PRICING_RULES.find((r) => r.match.test(m)) || DEFAULT_PRICING;
  return (
    (Number(inputTokens || 0) / 1_000_000) * rule.input +
    (Number(cacheReadTokens || 0) / 1_000_000) * rule.cacheRead +
    (Number(outputTokens || 0) / 1_000_000) * rule.output
  );
}

function emptyWindow(nowMs) {
  const dailySeries = [];
  for (let i = 13; i >= 0; i--) {
    const date = new Date(nowMs - i * 86_400_000).toISOString().slice(0, 10);
    dailySeries.push({
      date,
      inputTokens: 0,
      cacheReadTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      steps: 0,
    });
  }
  return {
    sessions: 0,
    steps: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheHitRate: 0,
    toolCalls: 0,
    estCostUsd: 0,
    byModel: [],
    byTool: [],
    dailySeries,
  };
}

function emptyUsageResult(brainDir, nowMs) {
  return {
    available: false,
    brainDir,
    sessionsTotal: 0,
    cachedFiles: 0,
    parsedFiles: 0,
    partial: false,
    windows: {
      d1: emptyWindow(nowMs),
      d7: emptyWindow(nowMs),
      d30: emptyWindow(nowMs),
      all: emptyWindow(nowMs),
    },
  };
}

function extractLargeLineFields(line) {
  const numField = (key) => {
    const m = line.match(new RegExp(`"${key}"\\s*:\\s*(\\d+)`));
    return m ? Number(m[1]) : 0;
  };
  const strField = (key) => {
    const m = line.match(new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`));
    return m ? m[1] : "";
  };
  const input = numField("input_tokens");
  const cacheRead = numField("cache_read_tokens");
  const output = numField("output_tokens");
  const model = strField("model");
  const createdAt = strField("created_at");
  const toolNames = [];
  const tcIdx = line.indexOf('"tool_calls"');
  if (tcIdx !== -1) {
    const slice = line.slice(tcIdx, tcIdx + 8192);
    for (const m of slice.matchAll(/"name"\s*:\s*"([^"]+)"/g)) {
      toolNames.push(m[1]);
    }
  }
  return { input, cacheRead, output, model, createdAt, toolNames };
}

function parseUsageLine(line) {
  if (
    !line.includes('"input_tokens"') &&
    !line.includes('"output_tokens"') &&
    !line.includes('"tool_calls"')
  ) {
    return null;
  }

  let input = 0;
  let cacheRead = 0;
  let output = 0;
  let model = "";
  let createdAt = "";
  let toolNames = [];

  if (line.length > MAX_JSON_PARSE_LINE_LEN) {
    ({ input, cacheRead, output, model, createdAt, toolNames } = extractLargeLineFields(line));
  } else {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      return null;
    }
    if (!obj || typeof obj !== "object") return null;
    input = Number(obj.input_tokens || 0);
    cacheRead = Number(obj.cache_read_tokens || 0);
    output = Number(obj.output_tokens || 0);
    model = typeof obj.model === "string" ? obj.model : "";
    createdAt = typeof obj.created_at === "string" ? obj.created_at : "";
    if (Array.isArray(obj.tool_calls)) {
      for (const tc of obj.tool_calls) {
        if (tc && typeof tc.name === "string" && tc.name) {
          toolNames.push(tc.name);
        }
      }
    }
  }

  if (input === 0 && cacheRead === 0 && output === 0 && toolNames.length === 0) {
    return null;
  }
  return { input, cacheRead, output, model: model || "unknown", createdAt, toolNames };
}

function accumulateLine(buckets, parsed, fallbackMs, state) {
  let ts = parsed.createdAt ? Date.parse(parsed.createdAt) : NaN;
  if (!Number.isFinite(ts) || ts <= 0) ts = fallbackMs;

  if (state.firstAt === 0 || ts < state.firstAt) state.firstAt = ts;
  if (ts > state.lastAt) state.lastAt = ts;

  const modelName = parsed.model && parsed.model !== "unknown"
    ? parsed.model
    : (state.lastModel || "unknown");
  if (parsed.model && parsed.model !== "unknown") {
    state.lastModel = parsed.model;
  }

  const hourKey = new Date(ts).toISOString().slice(0, 13);
  let bucket = buckets[hourKey];
  if (!bucket) {
    bucket = {
      steps: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      outputTokens: 0,
      toolCalls: 0,
      models: {},
      tools: {},
    };
    buckets[hourKey] = bucket;
  }

  bucket.steps += 1;
  bucket.inputTokens += parsed.input;
  bucket.cacheReadTokens += parsed.cacheRead;
  bucket.outputTokens += parsed.output;
  bucket.toolCalls += parsed.toolNames.length;

  let mEntry = bucket.models[modelName];
  if (!mEntry) {
    mEntry = { steps: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0 };
    bucket.models[modelName] = mEntry;
  }
  mEntry.steps += 1;
  mEntry.inputTokens += parsed.input;
  mEntry.cacheReadTokens += parsed.cacheRead;
  mEntry.outputTokens += parsed.output;

  for (const tName of parsed.toolNames) {
    bucket.tools[tName] = (bucket.tools[tName] || 0) + 1;
  }
}

function parseTranscriptFile(filePath, fallbackMs) {
  const buckets = {};
  const state = { firstAt: 0, lastAt: 0, lastModel: "" };
  const buf = Buffer.allocUnsafe(CHUNK_BYTES);
  const decoder = new StringDecoder("utf8");
  let leftover = "";
  let fd = null;

  try {
    fd = fs.openSync(filePath, "r");
    while (true) {
      const bytesRead = fs.readSync(fd, buf, 0, CHUNK_BYTES, null);
      if (bytesRead <= 0) break;
      const chunk = leftover + decoder.write(buf.subarray(0, bytesRead));
      let start = 0;
      while (true) {
        const nl = chunk.indexOf("\n", start);
        if (nl === -1) break;
        const line = chunk.slice(start, nl);
        if (line.length > 0) {
          const parsed = parseUsageLine(line);
          if (parsed) accumulateLine(buckets, parsed, fallbackMs, state);
        }
        start = nl + 1;
      }
      leftover = chunk.slice(start);
    }
    const tail = leftover + decoder.end();
    if (tail.trim().length > 0) {
      const parsed = parseUsageLine(tail);
      if (parsed) accumulateLine(buckets, parsed, fallbackMs, state);
    }
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }

  return {
    firstAt: state.firstAt || fallbackMs,
    lastAt: state.lastAt || fallbackMs,
    buckets,
  };
}

function loadUsageCache(cacheFile) {
  try {
    if (!fs.existsSync(cacheFile)) return { version: CACHE_VERSION, entries: {} };
    const parsed = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    if (parsed && parsed.version === CACHE_VERSION && parsed.entries && typeof parsed.entries === "object") {
      return parsed;
    }
  } catch {}
  return { version: CACHE_VERSION, entries: {} };
}

function saveUsageCacheAtomic(cacheFile, cache) {
  try {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    const tmp = `${cacheFile}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(cache), "utf8");
    fs.renameSync(tmp, cacheFile);
  } catch {}
}

function aggregateWindow(entries, sinceMs, nowMs) {
  const win = emptyWindow(nowMs);
  const modelMap = new Map();
  const toolMap = new Map();
  const dayMap = new Map(win.dailySeries.map((d) => [d.date, d]));
  const sinceHourFloorMs = sinceMs > 0 ? Math.floor(sinceMs / 3_600_000) * 3_600_000 : 0;

  for (const entry of entries) {
    let sessionActive = false;
    const buckets = entry.buckets || {};
    for (const [hourKey, b] of Object.entries(buckets)) {
      const hourStartMs = Date.parse(`${hourKey}:00:00.000Z`);
      if (!Number.isFinite(hourStartMs)) continue;
      if (sinceHourFloorMs > 0 && hourStartMs < sinceHourFloorMs) continue;

      sessionActive = true;
      win.steps += b.steps || 0;
      win.inputTokens += b.inputTokens || 0;
      win.cacheReadTokens += b.cacheReadTokens || 0;
      win.outputTokens += b.outputTokens || 0;
      win.toolCalls += b.toolCalls || 0;

      const dayKey = hourKey.slice(0, 10);
      const dayBucket = dayMap.get(dayKey);
      if (dayBucket) {
        dayBucket.steps += b.steps || 0;
        dayBucket.inputTokens += b.inputTokens || 0;
        dayBucket.cacheReadTokens += b.cacheReadTokens || 0;
        dayBucket.outputTokens += b.outputTokens || 0;
        dayBucket.totalTokens += (b.inputTokens || 0) + (b.cacheReadTokens || 0) + (b.outputTokens || 0);
      }

      for (const [model, mStats] of Object.entries(b.models || {})) {
        let cur = modelMap.get(model);
        if (!cur) {
          cur = { model, steps: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0 };
          modelMap.set(model, cur);
        }
        cur.steps += mStats.steps || 0;
        cur.inputTokens += mStats.inputTokens || 0;
        cur.cacheReadTokens += mStats.cacheReadTokens || 0;
        cur.outputTokens += mStats.outputTokens || 0;
      }

      for (const [tool, count] of Object.entries(b.tools || {})) {
        toolMap.set(tool, (toolMap.get(tool) || 0) + (count || 0));
      }
    }
    if (sessionActive) {
      win.sessions += 1;
    }
  }

  win.totalTokens = win.inputTokens + win.cacheReadTokens + win.outputTokens;
  const promptTokens = win.inputTokens + win.cacheReadTokens;
  win.cacheHitRate = promptTokens > 0 ? win.cacheReadTokens / promptTokens : 0;

  let totalUsd = 0;
  win.byModel = [...modelMap.values()]
    .map((m) => {
      const total = m.inputTokens + m.cacheReadTokens + m.outputTokens;
      const prompt = m.inputTokens + m.cacheReadTokens;
      const cost = estimateModelCostUsd(m.model, m.inputTokens, m.cacheReadTokens, m.outputTokens);
      totalUsd += cost;
      return {
        ...m,
        totalTokens: total,
        cacheHitRate: prompt > 0 ? m.cacheReadTokens / prompt : 0,
        estCostUsd: Number(cost.toFixed(4)),
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens)
    .slice(0, 10);

  win.estCostUsd = Number(totalUsd.toFixed(4));
  win.byTool = [...toolMap.entries()]
    .map(([tool, calls]) => ({ tool, calls }))
    .sort((a, b) => b.calls - a.calls)
    .slice(0, 12);

  return win;
}

export function collectUsageMetrics(opts = {}) {
  const nowMs = opts.nowMs || Date.now();
  const brainDir = resolveBrainDir(opts);
  if (!brainDir || !fs.existsSync(brainDir)) {
    return emptyUsageResult(brainDir, nowMs);
  }

  let dirEntries;
  try {
    dirEntries = fs.readdirSync(brainDir, { withFileTypes: true });
  } catch {
    return emptyUsageResult(brainDir, nowMs);
  }

  const discovered = [];
  for (const dirent of dirEntries) {
    if (!dirent.isDirectory()) continue;
    const transcriptPath = path.join(brainDir, dirent.name, ".system_generated", "logs", "transcript.jsonl");
    try {
      const stat = fs.statSync(transcriptPath);
      if (stat.isFile() && stat.size > 0) {
        discovered.push({ convId: dirent.name, filePath: transcriptPath, stat });
      }
    } catch {}
  }

  discovered.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);

  const cacheFile = resolveUsageCachePath(opts);
  const cache = loadUsageCache(cacheFile);
  const maxColdFiles = opts.maxColdFiles ?? DEFAULT_MAX_COLD_FILES;
  const maxColdBytes = opts.maxColdBytes ?? DEFAULT_MAX_COLD_BYTES;

  const activeSet = new Set(discovered.map((d) => d.convId));
  let cacheDirty = false;
  for (const existingKey of Object.keys(cache.entries)) {
    if (!activeSet.has(existingKey)) {
      delete cache.entries[existingKey];
      cacheDirty = true;
    }
  }

  let cachedFiles = 0;
  let parsedFiles = 0;
  let parsedBytes = 0;
  let partial = false;
  const activeEntries = [];

  for (const item of discovered) {
    const cached = cache.entries[item.convId];
    if (
      cached &&
      cached.size === item.stat.size &&
      Math.abs((cached.mtimeMs || 0) - item.stat.mtimeMs) < 1
    ) {
      cachedFiles += 1;
      activeEntries.push(cached);
      continue;
    }

    if (parsedFiles >= maxColdFiles || (parsedFiles > 0 && parsedBytes + item.stat.size > maxColdBytes)) {
      partial = true;
      if (cached) activeEntries.push(cached);
      continue;
    }

    try {
      const parsed = parseTranscriptFile(item.filePath, item.stat.mtimeMs);
      const record = {
        mtimeMs: item.stat.mtimeMs,
        size: item.stat.size,
        firstAt: parsed.firstAt,
        lastAt: parsed.lastAt,
        buckets: parsed.buckets,
      };
      cache.entries[item.convId] = record;
      activeEntries.push(record);
      parsedFiles += 1;
      parsedBytes += item.stat.size;
      cacheDirty = true;
    } catch {
      if (cached) activeEntries.push(cached);
    }
  }

  if (cacheDirty) {
    saveUsageCacheAtomic(cacheFile, cache);
  }

  return {
    available: true,
    brainDir,
    sessionsTotal: discovered.length,
    cachedFiles,
    parsedFiles,
    partial,
    windows: {
      d1: aggregateWindow(activeEntries, nowMs - 86_400_000, nowMs),
      d7: aggregateWindow(activeEntries, nowMs - 7 * 86_400_000, nowMs),
      d30: aggregateWindow(activeEntries, nowMs - 30 * 86_400_000, nowMs),
      all: aggregateWindow(activeEntries, 0, nowMs),
    },
  };
}

function fmtTok(n) {
  const val = Number(n || 0);
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
  return String(Math.round(val));
}

function fmtPct(ratio) {
  return `${(Number(ratio || 0) * 100).toFixed(1)}%`;
}

function fmtUsd(usd) {
  const val = Number(usd || 0);
  if (val > 0 && val < 0.01) return "<$0.01";
  return `$${val.toFixed(2)}`;
}

export function formatUsageTerminalSummary(dashboardMetrics, opts = {}) {
  const winKey = ["d1", "d7", "d30", "all"].includes(opts.window) ? opts.window : "d7";
  const winLabel = { d1: "24h", d7: "7d", d30: "30d", all: "All" }[winKey];

  const isRawUsage =
    dashboardMetrics &&
    Object.prototype.hasOwnProperty.call(dashboardMetrics, "sessionsTotal") &&
    !dashboardMetrics.usage;
  const usage = isRawUsage ? dashboardMetrics : dashboardMetrics?.usage || null;
  const uw = usage?.windows?.[winKey] || null;
  const lw = !isRawUsage ? dashboardMetrics?.windows?.[winKey] : null;
  const diet = !isRawUsage ? dashboardMetrics?.diet : null;
  const brain = !isRawUsage ? dashboardMetrics?.brain : null;

  const lines = [];
  lines.push(`Z-Token Usage & Savings Summary (${winLabel})`);
  lines.push("─".repeat(52));

  if (usage?.available && uw) {
    lines.push(
      `Actual Usage : ${fmtTok(uw.totalTokens)} tok (${uw.sessions} sessions, ${uw.steps} steps, ${uw.toolCalls} tools)`
    );
    lines.push(
      `  Breakdown  : in ${fmtTok(uw.inputTokens)} | cache ${fmtTok(uw.cacheReadTokens)} (${fmtPct(uw.cacheHitRate)}) | out ${fmtTok(uw.outputTokens)}`
    );
    lines.push(
      `  Est. Cost  : ${fmtUsd(uw.estCostUsd)}${usage.partial ? " (partial cold scan)" : ""}`
    );
  } else {
    lines.push("Actual Usage : unavailable (no local transcript.jsonl found)");
  }

  if (lw) {
    const saved = lw.savedTokens || 0;
    const totalConsumed = uw?.totalTokens || 0;
    const roiDenom = saved + totalConsumed;
    const roiPct = roiDenom > 0 ? ` (${((saved / roiDenom) * 100).toFixed(1)}% avoided)` : "";
    lines.push(
      `Z-Token Guard: ${fmtTok(saved)} tok saved (${lw.blockedCalls} blocks, ${lw.toolCalls} compact tools)${roiPct}`
    );
  }

  if (uw?.byModel?.length) {
    lines.push("");
    lines.push("Top Models:");
    for (const m of uw.byModel.slice(0, 5)) {
      lines.push(
        `  - ${m.model.padEnd(24)} ${fmtTok(m.totalTokens).padStart(7)} tok | ${fmtPct(m.cacheHitRate).padStart(5)} cache | ${fmtUsd(m.estCostUsd)}`
      );
    }
  }

  if (uw?.byTool?.length) {
    const topTools = uw.byTool
      .slice(0, 5)
      .map((t) => `${t.tool}(${t.calls})`)
      .join(", ");
    lines.push(`Top Tools    : ${topTools}`);
  }

  if (diet || brain) {
    const parts = [];
    if (diet) parts.push(`Session Tax: ${fmtTok(diet.estTokens)} tok/turn (${diet.skills} skills)`);
    if (brain?.available) parts.push(`Z-Brain: ${brain.totalAtoms} atoms (${brain.verifiedFacts} verified)`);
    if (parts.length) lines.push(parts.join(" | "));
  }

  return lines.join("\n");
}
