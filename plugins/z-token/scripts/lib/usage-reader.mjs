/**
 * Read-only local Antigravity transcript usage reader.
 *
 * Streams `~/.gemini/antigravity/brain/<convId>/.system_generated/logs/transcript.jsonl`
 * incrementally from the last committed byte offset using a reusable 256 KB buffer,
 * bounded line accumulator (OOM guard), persistent `(size, mtimeMs, byteOffset)` cache,
 * wall-clock scan budget, and optional short-lived snapshot coalescing.
 * Zero external dependencies, zero background daemons.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dataDir } from "./ledger.mjs";

const CHUNK_BYTES = 262_144;
const SHARED_READ_BUF = Buffer.allocUnsafe(CHUNK_BYTES);
const MAX_LINE_ACCUM_BYTES = 4 * 1024 * 1024;
const OVERSIZED_HEAD_BYTES = 16 * 1024;
const MAX_JSON_PARSE_LINE_LEN = 2 * 1024 * 1024;
const CACHE_VERSION = 5;
const DEFAULT_MAX_COLD_FILES = 150;
const DEFAULT_MAX_COLD_BYTES = 128 * 1024 * 1024;
const DEFAULT_MAX_WALL_MS = 120;
const DEFAULT_MAX_CACHE_ENTRIES = 2000;
const MAX_BUCKETS_PER_CONV = 200;
const MAX_MODELS_PER_BUCKET = 16;
const MAX_TOOLS_PER_BUCKET = 64;
const MAX_HOUR_CACHE_SIZE = 4096;

const memDiskCache = new Map();
const memSnapshotCache = new Map();
const HOUR_MS_CACHE = new Map();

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

export function estimateCacheSavingsUsd(modelName, cacheReadTokens = 0) {
  const m = String(modelName || "");
  const rule = PRICING_RULES.find((r) => r.match.test(m)) || DEFAULT_PRICING;
  return (Number(cacheReadTokens || 0) / 1_000_000) * Math.max(0, rule.input - rule.cacheRead);
}

export function startOfLocalTodayMs(nowMs = Date.now()) {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function inferContextLimit(modelName) {
  const m = String(modelName || "");
  if (/claude|opus|sonnet|haiku|fable/i.test(m)) return 200_000;
  if (/gpt-5|o3/i.test(m)) return 256_000;
  if (/gemini/i.test(m)) return 1_000_000;
  return m === "unknown" ? 200_000 : 1_000_000;
}

function getHourStartMs(hourKey) {
  let ms = HOUR_MS_CACHE.get(hourKey);
  if (ms !== undefined) return ms;
  ms = Date.parse(`${hourKey}:00:00.000Z`);
  if (HOUR_MS_CACHE.size >= MAX_HOUR_CACHE_SIZE) {
    HOUR_MS_CACHE.clear();
  }
  HOUR_MS_CACHE.set(hourKey, ms);
  return ms;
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
    compactions: 0,
    estCostUsd: 0,
    cacheSavedUsd: 0,
    avgTokensPerStep: 0,
    byModel: [],
    byTool: [],
    dailySeries,
    recentSessions: [],
    latestSession: null,
  };
}

function emptyUsageResult(brainDir, nowMs) {
  return {
    available: false,
    brainDir,
    sessionsTotal: 0,
    cachedFiles: 0,
    parsedFiles: 0,
    incrementalFiles: 0,
    bytesRead: 0,
    fromMemoryTtl: false,
    partial: false,
    windows: {
      today: emptyWindow(nowMs),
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
  const isCheckpoint = /"type"\s*:\s*"CHECKPOINT"/.test(line);
  const toolNames = [];
  const tcIdx = line.indexOf('"tool_calls"');
  if (tcIdx !== -1) {
    const slice = line.slice(tcIdx, tcIdx + 8192);
    for (const m of slice.matchAll(/"name"\s*:\s*"([^"]+)"/g)) {
      toolNames.push(m[1]);
    }
  }
  return { input, cacheRead, output, model, createdAt, toolNames, isCheckpoint };
}

function parseUsageLine(line, { forceLargeRegex = false } = {}) {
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
  let isCheckpoint = false;

  if (forceLargeRegex || line.length > MAX_JSON_PARSE_LINE_LEN) {
    ({ input, cacheRead, output, model, createdAt, toolNames, isCheckpoint } = extractLargeLineFields(line));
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
    isCheckpoint = obj.type === "CHECKPOINT" || (!model && (input > 0 || cacheRead > 0));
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
  return { input, cacheRead, output, model: model || "unknown", createdAt, toolNames, isCheckpoint };
}

function accumulateLine(buckets, parsed, fallbackMs, state) {
  let ts = parsed.createdAt ? Date.parse(parsed.createdAt) : NaN;
  if (!Number.isFinite(ts) || ts <= 0) ts = fallbackMs;

  if (state.firstAt === 0 || ts < state.firstAt) state.firstAt = ts;
  if (ts > state.lastAt) state.lastAt = ts;

  const modelName =
    parsed.model && parsed.model !== "unknown"
      ? parsed.model
      : state.lastModel || "unknown";
  if (parsed.model && parsed.model !== "unknown") {
    state.lastModel = parsed.model;
  }

  const promptTok = parsed.input + parsed.cacheRead;
  if (promptTok > 0) {
    state.lastPromptTokens = promptTok;
    if (promptTok > (state.maxPromptTokens || 0)) {
      state.maxPromptTokens = promptTok;
    }
  }

  const hourKey = new Date(ts).toISOString().slice(0, 13);
  let bucket = buckets[hourKey];
  if (!bucket) {
    const existingKeys = Object.keys(buckets);
    if (existingKeys.length >= MAX_BUCKETS_PER_CONV) {
      existingKeys.sort();
      delete buckets[existingKeys[0]];
    }
    bucket = {
      steps: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      outputTokens: 0,
      toolCalls: 0,
      compactions: 0,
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
  if (parsed.isCheckpoint) bucket.compactions = (bucket.compactions || 0) + 1;

  const targetModel =
    bucket.models[modelName] || Object.keys(bucket.models).length < MAX_MODELS_PER_BUCKET
      ? modelName
      : "other";
  let mEntry = bucket.models[targetModel];
  if (!mEntry) {
    mEntry = { steps: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0 };
    bucket.models[targetModel] = mEntry;
  }
  mEntry.steps += 1;
  mEntry.inputTokens += parsed.input;
  mEntry.cacheReadTokens += parsed.cacheRead;
  mEntry.outputTokens += parsed.output;

  for (const tName of parsed.toolNames) {
    const targetTool =
      bucket.tools[tName] !== undefined || Object.keys(bucket.tools).length < MAX_TOOLS_PER_BUCKET
        ? tName
        : "other";
    bucket.tools[targetTool] = (bucket.tools[targetTool] || 0) + 1;
  }
}

function cloneBuckets(src) {
  const out = {};
  for (const [hourKey, b] of Object.entries(src || {})) {
    const models = {};
    for (const [m, stats] of Object.entries(b.models || {})) {
      models[m] = { ...stats };
    }
    out[hourKey] = {
      steps: b.steps || 0,
      inputTokens: b.inputTokens || 0,
      cacheReadTokens: b.cacheReadTokens || 0,
      outputTokens: b.outputTokens || 0,
      toolCalls: b.toolCalls || 0,
      compactions: b.compactions || 0,
      models,
      tools: { ...(b.tools || {}) },
    };
  }
  return out;
}

function streamTranscriptLines(filePath, startOffset, onLine) {
  let filePos = startOffset;
  let consumedByteOffset = startOffset;
  let totalBytesRead = 0;
  let lineChunks = [];
  let lineBytes = 0;
  let skippingOversized = false;
  let fd = null;

  const appendSegment = (seg) => {
    if (seg.length === 0 || skippingOversized) return;
    if (lineBytes + seg.length <= MAX_LINE_ACCUM_BYTES) {
      lineChunks.push(Buffer.from(seg));
      lineBytes += seg.length;
      return;
    }
    if (lineBytes < OVERSIZED_HEAD_BYTES) {
      const take = Math.min(seg.length, OVERSIZED_HEAD_BYTES - lineBytes);
      if (take > 0) {
        lineChunks.push(Buffer.from(seg.subarray(0, take)));
        lineBytes += take;
      }
    }
    skippingOversized = true;
  };

  try {
    fd = fs.openSync(filePath, "r");
    while (true) {
      const bytesRead = fs.readSync(fd, SHARED_READ_BUF, 0, CHUNK_BYTES, filePos);
      if (bytesRead <= 0) break;
      totalBytesRead += bytesRead;
      const slice = SHARED_READ_BUF.subarray(0, bytesRead);

      let pos = 0;
      while (pos < bytesRead) {
        const nl = slice.indexOf(0x0a, pos);
        if (nl === -1) {
          appendSegment(slice.subarray(pos));
          break;
        }

        let lineStr = "";
        const wasOversized = skippingOversized;
        if (lineChunks.length === 0 && !wasOversized) {
          const end = nl > pos && slice[nl - 1] === 0x0d ? nl - 1 : nl;
          if (end > pos) {
            lineStr = slice.toString("utf8", pos, end);
          }
        } else {
          appendSegment(slice.subarray(pos, nl));
          if (lineChunks.length > 0) {
            const fullBuf = lineChunks.length === 1 ? lineChunks[0] : Buffer.concat(lineChunks);
            lineStr = fullBuf.toString("utf8").replace(/\r$/, "");
          }
          lineChunks = [];
          lineBytes = 0;
          skippingOversized = false;
        }

        if (lineStr.length > 0) {
          const parsed = parseUsageLine(lineStr, { forceLargeRegex: wasOversized });
          if (parsed) onLine(parsed);
        }

        consumedByteOffset = filePos + nl + 1;
        pos = nl + 1;
      }
      filePos += bytesRead;
    }

    if (lineChunks.length > 0 && !skippingOversized) {
      const tailBuf = lineChunks.length === 1 ? lineChunks[0] : Buffer.concat(lineChunks);
      const trimmed = tailBuf.toString("utf8").trim();
      if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
        try {
          JSON.parse(trimmed);
          const parsed = parseUsageLine(trimmed);
          if (parsed) onLine(parsed);
          consumedByteOffset = filePos;
        } catch {}
      }
    }
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }

  return { consumedByteOffset, totalBytesRead };
}

function parseTranscriptIncremental(filePath, fallbackMs, existingEntry = null) {
  const startOffset =
    existingEntry && Number.isFinite(existingEntry.byteOffset) && existingEntry.byteOffset > 0
      ? existingEntry.byteOffset
      : 0;
  const buckets = existingEntry ? cloneBuckets(existingEntry.buckets) : {};
  const state = existingEntry
    ? {
        firstAt: existingEntry.firstAt || 0,
        lastAt: existingEntry.lastAt || 0,
        lastModel: existingEntry.lastModel || "",
        lastPromptTokens: existingEntry.lastPromptTokens || 0,
        maxPromptTokens: existingEntry.maxPromptTokens || 0,
      }
    : { firstAt: 0, lastAt: 0, lastModel: "", lastPromptTokens: 0, maxPromptTokens: 0 };

  const { consumedByteOffset, totalBytesRead } = streamTranscriptLines(
    filePath,
    startOffset,
    (parsed) => accumulateLine(buckets, parsed, fallbackMs, state)
  );

  return {
    firstAt: state.firstAt || fallbackMs,
    lastAt: state.lastAt || fallbackMs,
    lastModel: state.lastModel || "",
    lastPromptTokens: state.lastPromptTokens || 0,
    maxPromptTokens: state.maxPromptTokens || 0,
    buckets,
    byteOffset: consumedByteOffset,
    bytesRead: totalBytesRead,
  };
}

function cloneCacheRecord(parsed) {
  return {
    version: CACHE_VERSION,
    entries: { ...parsed.entries },
  };
}

function loadUsageCache(cacheFile) {
  try {
    if (!fs.existsSync(cacheFile)) return { version: CACHE_VERSION, entries: {} };
    const stat = fs.statSync(cacheFile);
    const mem = memDiskCache.get(cacheFile);
    if (mem && mem.size === stat.size && Math.abs(mem.mtimeMs - stat.mtimeMs) < 1) {
      return cloneCacheRecord(mem.data);
    }
    const parsed = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    if (parsed && parsed.version === CACHE_VERSION && parsed.entries && typeof parsed.entries === "object") {
      memDiskCache.set(cacheFile, { mtimeMs: stat.mtimeMs, size: stat.size, data: parsed });
      return cloneCacheRecord(parsed);
    }
  } catch {}
  return { version: CACHE_VERSION, entries: {} };
}

function enforceCacheRetention(cache, maxCacheEntries) {
  const keys = Object.keys(cache.entries);
  if (keys.length <= maxCacheEntries) return;
  keys.sort((a, b) => (cache.entries[b]?.mtimeMs || 0) - (cache.entries[a]?.mtimeMs || 0));
  for (let i = maxCacheEntries; i < keys.length; i++) {
    delete cache.entries[keys[i]];
  }
}

function saveUsageCacheAtomic(cacheFile, cache, maxCacheEntries = DEFAULT_MAX_CACHE_ENTRIES) {
  enforceCacheRetention(cache, maxCacheEntries);
  const tmp = `${cacheFile}.tmp.${process.pid}`;
  try {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(cache), "utf8");
    fs.renameSync(tmp, cacheFile);
    try {
      const stat = fs.statSync(cacheFile);
      memDiskCache.set(cacheFile, { mtimeMs: stat.mtimeMs, size: stat.size, data: cloneCacheRecord(cache) });
    } catch {}
  } catch {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function aggregateWindow(entries, sinceMs, nowMs) {
  const win = emptyWindow(nowMs);
  const modelMap = new Map();
  const toolMap = new Map();
  const dayMap = new Map(win.dailySeries.map((d) => [d.date, d]));
  const sinceHourFloorMs = sinceMs > 0 ? Math.floor(sinceMs / 3_600_000) * 3_600_000 : 0;
  const sessionsList = [];

  for (const entry of entries) {
    if (sinceHourFloorMs > 0 && entry.lastAt > 0 && entry.lastAt < sinceHourFloorMs) {
      continue;
    }

    let sessionActive = false;
    let sessSteps = 0;
    let sessInput = 0;
    let sessCache = 0;
    let sessOutput = 0;
    let sessToolCalls = 0;
    let sessCompactions = 0;
    const sessModels = new Map();
    const buckets = entry.buckets || {};
    for (const [hourKey, b] of Object.entries(buckets)) {
      const hourStartMs = getHourStartMs(hourKey);
      if (!Number.isFinite(hourStartMs)) continue;
      if (sinceHourFloorMs > 0 && hourStartMs < sinceHourFloorMs) continue;

      sessionActive = true;
      const bSteps = b.steps || 0;
      const bIn = b.inputTokens || 0;
      const bCache = b.cacheReadTokens || 0;
      const bOut = b.outputTokens || 0;
      const bTools = b.toolCalls || 0;
      const bCompactions = b.compactions || 0;

      win.steps += bSteps;
      win.inputTokens += bIn;
      win.cacheReadTokens += bCache;
      win.outputTokens += bOut;
      win.toolCalls += bTools;
      win.compactions += bCompactions;

      sessSteps += bSteps;
      sessInput += bIn;
      sessCache += bCache;
      sessOutput += bOut;
      sessToolCalls += bTools;
      sessCompactions += bCompactions;

      const dayKey = hourKey.slice(0, 10);
      const dayBucket = dayMap.get(dayKey);
      if (dayBucket) {
        dayBucket.steps += bSteps;
        dayBucket.inputTokens += bIn;
        dayBucket.cacheReadTokens += bCache;
        dayBucket.outputTokens += bOut;
        dayBucket.totalTokens += bIn + bCache + bOut;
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

        let sCur = sessModels.get(model);
        if (!sCur) {
          sCur = { model, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0 };
          sessModels.set(model, sCur);
        }
        sCur.inputTokens += mStats.inputTokens || 0;
        sCur.cacheReadTokens += mStats.cacheReadTokens || 0;
        sCur.outputTokens += mStats.outputTokens || 0;
      }

      for (const [tool, count] of Object.entries(b.tools || {})) {
        toolMap.set(tool, (toolMap.get(tool) || 0) + (count || 0));
      }
    }
    if (sessionActive) {
      win.sessions += 1;
      let primaryModel = entry.lastModel || "unknown";
      let maxModelTok = -1;
      let sessCost = 0;
      for (const sm of sessModels.values()) {
        const smTok = sm.inputTokens + sm.cacheReadTokens + sm.outputTokens;
        if (smTok > maxModelTok) {
          maxModelTok = smTok;
          primaryModel = sm.model;
        }
        sessCost += estimateModelCostUsd(sm.model, sm.inputTokens, sm.cacheReadTokens, sm.outputTokens);
      }
      const sessPrompt = sessInput + sessCache;
      sessionsList.push({
        id: String(entry.convId || "").slice(0, 8),
        fullId: String(entry.convId || ""),
        model: primaryModel,
        steps: sessSteps,
        inputTokens: sessInput,
        cacheReadTokens: sessCache,
        outputTokens: sessOutput,
        totalTokens: sessInput + sessCache + sessOutput,
        cacheHitRate: sessPrompt > 0 ? sessCache / sessPrompt : 0,
        toolCalls: sessToolCalls,
        compactions: sessCompactions,
        contextLimit: inferContextLimit(primaryModel),
        estCostUsd: Number(sessCost.toFixed(4)),
        lastPromptTokens: entry.lastPromptTokens || 0,
        maxPromptTokens: entry.maxPromptTokens || 0,
        firstAt: entry.firstAt || 0,
        lastAt: entry.lastAt || 0,
      });
    }
  }

  win.totalTokens = win.inputTokens + win.cacheReadTokens + win.outputTokens;
  const promptTokens = win.inputTokens + win.cacheReadTokens;
  win.cacheHitRate = promptTokens > 0 ? win.cacheReadTokens / promptTokens : 0;
  win.avgTokensPerStep = win.steps > 0 ? Math.round(win.totalTokens / win.steps) : 0;

  let totalUsd = 0;
  let totalCacheSavedUsd = 0;
  win.byModel = [...modelMap.values()]
    .map((m) => {
      const total = m.inputTokens + m.cacheReadTokens + m.outputTokens;
      const prompt = m.inputTokens + m.cacheReadTokens;
      const cost = estimateModelCostUsd(m.model, m.inputTokens, m.cacheReadTokens, m.outputTokens);
      const cacheSaved = estimateCacheSavingsUsd(m.model, m.cacheReadTokens);
      totalUsd += cost;
      totalCacheSavedUsd += cacheSaved;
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
  win.cacheSavedUsd = Number(totalCacheSavedUsd.toFixed(4));
  win.byTool = [...toolMap.entries()]
    .map(([tool, calls]) => ({ tool, calls }))
    .sort((a, b) => b.calls - a.calls)
    .slice(0, 12);

  sessionsList.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
  win.recentSessions = sessionsList.slice(0, 10);
  win.latestSession = win.recentSessions[0] || null;

  return win;
}

export function collectUsageMetrics(opts = {}) {
  const nowMs = opts.nowMs || Date.now();
  const brainDir = resolveBrainDir(opts);
  if (!brainDir || !fs.existsSync(brainDir)) {
    return emptyUsageResult(brainDir, nowMs);
  }

  const cacheFile = resolveUsageCachePath(opts);
  const ttlMs = Number(opts.ttlMs || 0);
  const snapKey = `${brainDir}::${cacheFile}`;
  if (ttlMs > 0 && !opts.force) {
    const snap = memSnapshotCache.get(snapKey);
    if (snap && nowMs - snap.at < ttlMs) {
      return {
        ...snap.result,
        fromMemoryTtl: true,
        parsedFiles: 0,
        incrementalFiles: 0,
        bytesRead: 0,
      };
    }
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

  const cache = loadUsageCache(cacheFile);
  const maxColdFiles = opts.maxColdFiles ?? DEFAULT_MAX_COLD_FILES;
  const maxColdBytes = opts.maxColdBytes ?? DEFAULT_MAX_COLD_BYTES;
  const maxWallMs = opts.maxWallMs ?? DEFAULT_MAX_WALL_MS;
  const maxCacheEntries = opts.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES;

  const activeSet = new Set(discovered.map((d) => d.convId));
  let cacheDirty = false;
  for (const existingKey of Object.keys(cache.entries)) {
    if (!activeSet.has(existingKey)) {
      delete cache.entries[existingKey];
      cacheDirty = true;
    }
  }

  const startedAt = performance.now();
  let cachedFiles = 0;
  let parsedFiles = 0;
  let incrementalFiles = 0;
  let parsedBytes = 0;
  let bytesRead = 0;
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
      activeEntries.push({ convId: item.convId, ...cached });
      continue;
    }

    const canIncremental = Boolean(
      cached &&
      Number.isFinite(cached.byteOffset) &&
      cached.byteOffset > 0 &&
      item.stat.size >= (cached.size || 0) &&
      item.stat.size > cached.byteOffset
    );

    const deltaBytes = canIncremental ? item.stat.size - cached.byteOffset : item.stat.size;
    if (
      parsedFiles > 0 &&
      (parsedFiles >= maxColdFiles ||
        parsedBytes + deltaBytes > maxColdBytes ||
        performance.now() - startedAt >= maxWallMs)
    ) {
      partial = true;
      if (cached) activeEntries.push({ convId: item.convId, ...cached });
      continue;
    }

    try {
      const parsed = parseTranscriptIncremental(
        item.filePath,
        item.stat.mtimeMs,
        canIncremental ? cached : null
      );
      const record = {
        mtimeMs: item.stat.mtimeMs,
        size: item.stat.size,
        byteOffset: parsed.byteOffset,
        firstAt: parsed.firstAt,
        lastAt: parsed.lastAt,
        lastModel: parsed.lastModel,
        lastPromptTokens: parsed.lastPromptTokens,
        maxPromptTokens: parsed.maxPromptTokens,
        buckets: parsed.buckets,
      };
      cache.entries[item.convId] = record;
      activeEntries.push({ convId: item.convId, ...record });
      parsedFiles += 1;
      if (canIncremental) incrementalFiles += 1;
      parsedBytes += deltaBytes;
      bytesRead += parsed.bytesRead;
      cacheDirty = true;
    } catch {
      if (cached) activeEntries.push({ convId: item.convId, ...cached });
    }
  }

  if (cacheDirty) {
    saveUsageCacheAtomic(cacheFile, cache, maxCacheEntries);
  }

  const result = {
    available: true,
    brainDir,
    sessionsTotal: discovered.length,
    cachedFiles,
    parsedFiles,
    incrementalFiles,
    bytesRead,
    fromMemoryTtl: false,
    partial,
    windows: {
      today: aggregateWindow(activeEntries, startOfLocalTodayMs(nowMs), nowMs),
      d1: aggregateWindow(activeEntries, nowMs - 86_400_000, nowMs),
      d7: aggregateWindow(activeEntries, nowMs - 7 * 86_400_000, nowMs),
      d30: aggregateWindow(activeEntries, nowMs - 30 * 86_400_000, nowMs),
      all: aggregateWindow(activeEntries, 0, nowMs),
    },
  };

  if (memSnapshotCache.size > 32) memSnapshotCache.clear();
  memSnapshotCache.set(snapKey, { at: nowMs, result });
  return result;
}

export function readSessionSteps(convId, opts = {}) {
  const empty = {
    available: false,
    convId: "",
    primaryModel: "unknown",
    contextLimit: 1_000_000,
    totalSteps: 0,
    truncated: false,
    compactions: 0,
    cacheMissSteps: 0,
    maxPromptTokens: 0,
    lastPromptTokens: 0,
    totalTokens: 0,
    estCostUsd: 0,
    cacheSavedUsd: 0,
    steps: [],
  };

  if (!convId || typeof convId !== "string" || /[\\/]|\.\./.test(convId)) {
    return empty;
  }

  const brainDir = resolveBrainDir(opts);
  if (!brainDir) return empty;
  const transcriptPath = path.join(brainDir, convId, ".system_generated", "logs", "transcript.jsonl");
  let stat;
  try {
    stat = fs.statSync(transcriptPath);
    if (!stat.isFile() || stat.size <= 0) return empty;
  } catch {
    return empty;
  }

  const maxSteps = Math.max(1, Number(opts.maxSteps ?? 300));
  const steps = [];
  const modelTotals = new Map();
  let lastModel = "";
  let totalSteps = 0;
  let compactions = 0;
  let cacheMissSteps = 0;
  let maxPromptTokens = 0;
  let lastPromptTokens = 0;
  let totalTokens = 0;
  let estCostUsd = 0;
  let cacheSavedUsd = 0;

  streamTranscriptLines(transcriptPath, 0, (parsed) => {
    totalSteps += 1;
    const model =
      parsed.model && parsed.model !== "unknown" ? parsed.model : lastModel || "unknown";
    if (parsed.model && parsed.model !== "unknown") {
      lastModel = parsed.model;
    }

    const promptTokens = parsed.input + parsed.cacheRead;
    const cacheHitRate = promptTokens > 0 ? parsed.cacheRead / promptTokens : 0;
    const isCacheMiss = promptTokens >= 4000 && cacheHitRate < 0.5;
    if (parsed.isCheckpoint) compactions += 1;
    if (isCacheMiss) cacheMissSteps += 1;
    if (promptTokens > 0) {
      lastPromptTokens = promptTokens;
      if (promptTokens > maxPromptTokens) maxPromptTokens = promptTokens;
    }

    const stepCost = estimateModelCostUsd(model, parsed.input, parsed.cacheRead, parsed.output);
    const stepSaved = estimateCacheSavingsUsd(model, parsed.cacheRead);
    const stepTotal = parsed.input + parsed.cacheRead + parsed.output;
    totalTokens += stepTotal;
    estCostUsd += stepCost;
    cacheSavedUsd += stepSaved;
    modelTotals.set(model, (modelTotals.get(model) || 0) + stepTotal);

    let ts = parsed.createdAt ? Date.parse(parsed.createdAt) : NaN;
    if (!Number.isFinite(ts) || ts <= 0) ts = stat.mtimeMs;

    steps.push({
      idx: totalSteps,
      ts,
      model,
      isCheckpoint: Boolean(parsed.isCheckpoint),
      inputTokens: parsed.input,
      cacheReadTokens: parsed.cacheRead,
      outputTokens: parsed.output,
      promptTokens,
      cacheHitRate: Number(cacheHitRate.toFixed(4)),
      isCacheMiss,
      tools: parsed.toolNames.slice(0, 6),
      estCostUsd: Number(stepCost.toFixed(4)),
    });
    if (steps.length > maxSteps) {
      steps.shift();
    }
  });

  let primaryModel = lastModel || "unknown";
  let topTok = -1;
  for (const [m, tok] of modelTotals.entries()) {
    if (tok > topTok) {
      topTok = tok;
      primaryModel = m;
    }
  }

  return {
    available: true,
    convId,
    primaryModel,
    contextLimit: inferContextLimit(primaryModel),
    totalSteps,
    truncated: totalSteps > maxSteps,
    compactions,
    cacheMissSteps,
    maxPromptTokens,
    lastPromptTokens,
    totalTokens,
    estCostUsd: Number(estCostUsd.toFixed(4)),
    cacheSavedUsd: Number(cacheSavedUsd.toFixed(4)),
    steps,
  };
}

export function fmtTok(n) {
  const raw = Number(n || 0);
  if (!Number.isFinite(raw)) return "0";
  const sign = raw < 0 ? "-" : "";
  const v = Math.abs(raw);
  if (v >= 999_950_000_000) {
    const t = v / 1e12;
    return `${sign}${t >= 100 ? t.toFixed(0) : t >= 10 ? t.toFixed(1) : t.toFixed(2)}T`;
  }
  if (v >= 999_950_000) {
    const b = v / 1e9;
    return `${sign}${b >= 100 ? b.toFixed(0) : b >= 10 ? b.toFixed(1) : b.toFixed(2)}B`;
  }
  if (v >= 999_950) {
    const m = v / 1e6;
    return `${sign}${m >= 100 ? m.toFixed(1) : m.toFixed(2)}M`;
  }
  if (v >= 1_000) return `${sign}${(v / 1_000).toFixed(1)}k`;
  return `${sign}${Math.round(v)}`;
}

export function fmtInt(n) {
  const raw = Math.round(Number(n || 0));
  if (!Number.isFinite(raw)) return "0";
  return String(raw).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function fmtPct(ratio) {
  return `${(Number(ratio || 0) * 100).toFixed(1)}%`;
}

export function fmtUsd(usd) {
  const v = Number(usd || 0);
  if (!Number.isFinite(v)) return "$0.00";
  const sign = v < 0 ? "-" : "";
  const abs = Math.abs(v);
  if (abs > 0 && abs < 0.01) return `${sign}<$0.01`;
  const fixed = abs.toFixed(2);
  const dot = fixed.indexOf(".");
  return `${sign}$${fixed.slice(0, dot).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${fixed.slice(dot)}`;
}

export function formatUsageTerminalSummary(dashboardMetrics, opts = {}) {
  const winKey = ["today", "d1", "d7", "d30", "all"].includes(opts.window) ? opts.window : "d7";
  const winLabel = { today: "Today (since 00:00)", d1: "24h", d7: "7d", d30: "30d", all: "All" }[winKey];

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
      `Actual Usage : ${fmtTok(uw.totalTokens)} tok (${fmtInt(uw.sessions)} sessions, ${fmtInt(uw.steps)} steps, ${fmtInt(uw.toolCalls)} tools)`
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
      `Z-Token Guard: ${fmtTok(saved)} tok saved (${fmtInt(lw.blockedCalls)} blocks, ${fmtInt(lw.toolCalls)} compact tools)${roiPct}`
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
      .map((t) => `${t.tool}(${fmtInt(t.calls)})`)
      .join(", ");
    lines.push(`Top Tools    : ${topTools}`);
  }

  if (diet || brain) {
    const parts = [];
    if (diet) parts.push(`Session Tax: ${fmtTok(diet.estTokens)} tok/turn (${fmtInt(diet.skills)} skills)`);
    if (brain?.available) parts.push(`Z-Brain: ${fmtInt(brain.totalAtoms)} atoms (${fmtInt(brain.verifiedFacts)} verified)`);
    if (parts.length) lines.push(parts.join(" | "));
  }

  return lines.join("\n");
}
