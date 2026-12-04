import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

console.log("z-plugin: usage-reader telemetry test suite (TDD)");

const tempDir = path.join(os.tmpdir(), `zplugin-usage-test-${Date.now()}`);
const brainDir = path.join(tempDir, "brain");
const cacheFile = path.join(tempDir, "usage-cache.json");

function writeTranscript(convId, lines) {
  const dir = path.join(brainDir, convId, ".system_generated", "logs");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "transcript.jsonl");
  fs.writeFileSync(file, lines.join("\n") + "\n", "utf8");
  return file;
}

try {
  const now = Date.now();
  const tsA1 = new Date(now - 2 * 3600_000).toISOString();
  const tsA2 = new Date(now - 1 * 3600_000).toISOString();
  const tsB1 = new Date(now - 3 * 86400_000).toISOString();
  const tsC1 = new Date(now - 15 * 86400_000).toISOString();

  // Large GENERIC line (~300 KB) with multi-byte UTF-8 Vietnamese text crossing 256 KB chunk boundary
  const vnChunk = "Kiểm tra đọc phân đoạn UTF-8 tiếng Việt có dấu để đảm bảo không vỡ ký tự. ";
  const bigGenericContent = vnChunk.repeat(4000); // > 300 KB

  const fileA = writeTranscript("conv-a", [
    JSON.stringify({
      step_index: 0,
      type: "USER_INPUT",
      created_at: tsA1,
      content: "hello",
    }),
    JSON.stringify({
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: tsA1,
      model: "gemini-4-neon-high",
      input_tokens: 1000,
      cache_read_tokens: 9000,
      output_tokens: 500,
      tool_calls: [{ name: "run_command" }, { name: "read_file" }],
    }),
    JSON.stringify({
      step_index: 2,
      type: "GENERIC",
      created_at: tsA1,
      content: bigGenericContent,
    }),
    "{malformed json line without closing brace",
    JSON.stringify({
      step_index: 3,
      type: "PLANNER_RESPONSE",
      created_at: tsA2,
      model: "gemini-4-neon-high",
      input_tokens: 2000,
      cache_read_tokens: 8000,
      output_tokens: 1000,
      tool_calls: [{ name: "run_command" }],
    }),
    JSON.stringify({
      step_index: 4,
      type: "CHECKPOINT",
      created_at: tsA2,
      input_tokens: 100,
      cache_read_tokens: 400,
      output_tokens: 50,
    }),
  ]);

  writeTranscript("conv-b", [
    JSON.stringify({
      step_index: 0,
      type: "PLANNER_RESPONSE",
      created_at: tsB1,
      model: "gemini-4-argon-medium",
      input_tokens: 4000,
      cache_read_tokens: 16000,
      output_tokens: 2000,
      tool_calls: [{ name: "search" }],
    }),
  ]);

  writeTranscript("conv-c", [
    JSON.stringify({
      step_index: 0,
      type: "PLANNER_RESPONSE",
      created_at: tsC1,
      model: "claude-sonnet-4-5",
      input_tokens: 5000,
      cache_read_tokens: 5000,
      output_tokens: 3000,
      tool_calls: [{ name: "edit_file" }],
    }),
  ]);

  const {
    collectUsageMetrics,
    formatUsageTerminalSummary,
    readSessionSteps,
    fmtTok,
    fmtInt,
    fmtUsd,
  } = await import("../plugins/z-token/scripts/lib/usage-reader.mjs");

  // 1. Cold parse across 3 conversations
  const m1 = collectUsageMetrics({ brainDir, cacheFile });
  assert.strictEqual(m1.available, true, "usage metrics should be available");
  assert.strictEqual(m1.sessionsTotal, 3, "should detect 3 conversation transcripts");
  assert.strictEqual(m1.parsedFiles, 3, "cold pass should parse all 3 files");
  assert.strictEqual(m1.cachedFiles, 0, "cold pass should have 0 cache hits");

  // d1 = Conv A only (input 3100, cache 17400, output 1550; CHECKPOINT inherits gemini-4-neon-high)
  assert.strictEqual(m1.windows.d1.sessions, 1, "d1 should include only conv-a");
  assert.strictEqual(m1.windows.d1.steps, 3, "d1 should count 2 planner + 1 checkpoint steps");
  assert.strictEqual(m1.windows.d1.inputTokens, 3100);
  assert.strictEqual(m1.windows.d1.cacheReadTokens, 17400);
  assert.strictEqual(m1.windows.d1.outputTokens, 1550);
  assert.strictEqual(m1.windows.d1.totalTokens, 22050);
  assert.strictEqual(m1.windows.d1.byModel.length, 1, "checkpoint should inherit prior model instead of creating unknown");
  assert.strictEqual(m1.windows.d1.toolCalls, 3);
  assert.ok(Math.abs(m1.windows.d1.cacheHitRate - 17400 / 20500) < 1e-6, "cacheHitRate = cache / (input + cache)");
  assert.ok(m1.windows.d1.estCostUsd > 0, "d1 estCostUsd must be > 0");
  assert.ok(m1.windows.d1.cacheSavedUsd > 0, "d1 cacheSavedUsd must be > 0");
  assert.ok(m1.windows.d1.avgTokensPerStep > 0, "d1 avgTokensPerStep must be > 0");
  assert.ok(Array.isArray(m1.windows.d1.recentSessions) && m1.windows.d1.recentSessions.length === 1);
  assert.strictEqual(m1.windows.d1.recentSessions[0].fullId, "conv-a");
  assert.strictEqual(m1.windows.d1.recentSessions[0].model, "gemini-4-neon-high");
  assert.strictEqual(m1.windows.d1.recentSessions[0].maxPromptTokens, 10000);
  assert.strictEqual(m1.windows.d1.recentSessions[0].lastPromptTokens, 500);
  assert.strictEqual(m1.windows.d1.compactions, 1);
  assert.strictEqual(m1.windows.d1.recentSessions[0].compactions, 1);
  assert.strictEqual(m1.windows.d1.recentSessions[0].contextLimit, 1_000_000);
  assert.strictEqual(m1.windows.d1.latestSession.fullId, "conv-a");

  // d7 = Conv A + B
  assert.strictEqual(m1.windows.d7.sessions, 2, "d7 should include conv-a and conv-b");
  assert.strictEqual(m1.windows.d7.steps, 4);
  assert.strictEqual(m1.windows.d7.inputTokens, 7100);
  assert.strictEqual(m1.windows.d7.cacheReadTokens, 33400);
  assert.strictEqual(m1.windows.d7.outputTokens, 3550);

  // d30 & all = Conv A + B + C
  assert.strictEqual(m1.windows.d30.sessions, 3);
  assert.strictEqual(m1.windows.all.sessions, 3);
  assert.strictEqual(m1.windows.all.steps, 5);
  assert.strictEqual(m1.windows.all.inputTokens, 12100);
  assert.strictEqual(m1.windows.all.cacheReadTokens, 38400);
  assert.strictEqual(m1.windows.all.outputTokens, 6550);
  assert.strictEqual(m1.windows.all.totalTokens, 57050);

  // byModel and byTool sorted descending + 14-day dailySeries
  assert.strictEqual(m1.windows.all.byModel[0].model, "gemini-4-neon-high", "highest total tokens model first");
  assert.strictEqual(m1.windows.all.byTool[0].tool, "run_command", "most called tool first");
  assert.strictEqual(m1.windows.all.byTool[0].calls, 2);
  assert.strictEqual(m1.windows.d30.dailySeries.length, 14, "dailySeries must cover 14 days");
  assert.strictEqual(m1.windows.all.recentSessions.length, 3);
  assert.strictEqual(m1.windows.all.recentSessions[0].fullId, "conv-a", "recentSessions sorted by lastAt desc");

  // 2. Warm cache hit
  assert.ok(fs.existsSync(cacheFile), "persistent usage cache file must be created");
  const m2 = collectUsageMetrics({ brainDir, cacheFile });
  assert.strictEqual(m2.parsedFiles, 0, "warm pass should parse 0 files");
  assert.strictEqual(m2.cachedFiles, 3, "warm pass should hit cache for all 3 files");
  assert.strictEqual(m2.windows.all.totalTokens, m1.windows.all.totalTokens);

  // 3. Incremental append-only byte-offset reading + mid-write partial line safety
  const tsA3 = new Date(now - 600_000).toISOString();
  const fullSizeBeforeAppend = fs.statSync(fileA).size;
  const completeAppendLine = JSON.stringify({
    step_index: 5,
    type: "PLANNER_RESPONSE",
    created_at: tsA3,
    model: "gemini-4-neon-high",
    input_tokens: 500,
    cache_read_tokens: 1500,
    output_tokens: 250,
    tool_calls: [{ name: "read_file" }],
  }) + "\n";
  // Mid-write partial JSON fragment (no trailing newline)
  const partialLineFull = JSON.stringify({
    step_index: 6,
    type: "CHECKPOINT",
    created_at: tsA3,
    input_tokens: 200,
    cache_read_tokens: 800,
    output_tokens: 100,
  }) + "\n";
  const splitIdx = Math.floor(partialLineFull.length / 2);
  fs.appendFileSync(fileA, completeAppendLine + partialLineFull.slice(0, splitIdx), "utf8");

  const m3 = collectUsageMetrics({ brainDir, cacheFile });
  assert.strictEqual(m3.parsedFiles, 1, "only modified conv-a should re-parse");
  assert.strictEqual(m3.incrementalFiles, 1, "append-only change should use incremental byte offset");
  assert.strictEqual(m3.cachedFiles, 2, "unchanged conv-b and conv-c stay cached");
  assert.ok(m3.bytesRead < fullSizeBeforeAppend, `incremental bytesRead (${m3.bytesRead}) must be < full file size (${fullSizeBeforeAppend})`);
  assert.strictEqual(m3.windows.d1.steps, 4, "partial incomplete line must be ignored");
  assert.strictEqual(m3.windows.d1.totalTokens, 22050 + 2250);

  // Finish writing the partial CHECKPOINT line -> must count once and inherit lastModel from cache
  fs.appendFileSync(fileA, partialLineFull.slice(splitIdx), "utf8");
  const m3b = collectUsageMetrics({ brainDir, cacheFile });
  assert.strictEqual(m3b.incrementalFiles, 1, "second append should still be incremental");
  assert.strictEqual(m3b.windows.d1.steps, 5, "completed CHECKPOINT line must be counted once");
  assert.strictEqual(m3b.windows.d1.totalTokens, 22050 + 2250 + 1100);
  assert.strictEqual(m3b.windows.d1.byModel.length, 1, "appended CHECKPOINT must inherit lastModel across incremental cache");

  // Truncation / overwrite fallback on conv-b
  const fileB = path.join(brainDir, "conv-b", ".system_generated", "logs", "transcript.jsonl");
  fs.writeFileSync(
    fileB,
    JSON.stringify({
      step_index: 0,
      type: "PLANNER_RESPONSE",
      created_at: tsB1,
      model: "gemini-4-argon-medium",
      input_tokens: 100,
      cache_read_tokens: 200,
      output_tokens: 50,
    }) + "\n",
    "utf8"
  );
  const mTrunc = collectUsageMetrics({ brainDir, cacheFile });
  assert.strictEqual(mTrunc.parsedFiles, 1, "truncated conv-b must trigger full re-parse");
  assert.strictEqual(mTrunc.incrementalFiles, 0, "truncation must not use incremental mode");
  assert.strictEqual(mTrunc.windows.d7.inputTokens, 3100 + 500 + 200 + 100);

  // 4. Oversized single-line OOM guard (> 4 MB line without newline)
  const hugeContent = "A".repeat(4_300_000);
  writeTranscript("conv-huge", [
    JSON.stringify({ step_index: 0, type: "GENERIC", created_at: tsA3, content: hugeContent }),
    JSON.stringify({
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: tsA3,
      model: "gemini-4-neon-high",
      input_tokens: 300,
      cache_read_tokens: 700,
      output_tokens: 100,
    }),
  ]);
  const mHuge = collectUsageMetrics({ brainDir, cacheFile });
  assert.strictEqual(mHuge.windows.d1.totalTokens, 22050 + 2250 + 1100 + 1100, "huge line must be skipped safely without dropping subsequent step");

  // 5. Hard wall-clock budget guard (maxWallMs: 0 -> parses 1 file, defers rest)
  const freshCache = path.join(tempDir, "budget-cache.json");
  const mBudget1 = collectUsageMetrics({ brainDir, cacheFile: freshCache, maxWallMs: 0 });
  assert.strictEqual(mBudget1.parsedFiles, 1, "maxWallMs=0 must still make forward progress on 1 file");
  assert.strictEqual(mBudget1.partial, true, "remaining uncached files must be deferred with partial=true");
  const mBudget2 = collectUsageMetrics({ brainDir, cacheFile: freshCache, maxWallMs: 5000 });
  assert.strictEqual(mBudget2.partial, false, "unbounded follow-up pass completes all deferred files");
  assert.strictEqual(mBudget2.sessionsTotal, 4);

  // 6. Retention cap (maxCacheEntries) & snapshot coalescing (ttlMs / force)
  const cappedCache = path.join(tempDir, "capped-cache.json");
  collectUsageMetrics({ brainDir, cacheFile: cappedCache, maxCacheEntries: 2 });
  const savedCap = JSON.parse(fs.readFileSync(cappedCache, "utf8"));
  assert.ok(Object.keys(savedCap.entries).length <= 2, "persisted cache entries must respect maxCacheEntries");

  const ttlCache = path.join(tempDir, "ttl-cache.json");
  const mTtl1 = collectUsageMetrics({ brainDir, cacheFile: ttlCache, ttlMs: 5000 });
  assert.strictEqual(mTtl1.fromMemoryTtl, false);
  const mTtl2 = collectUsageMetrics({ brainDir, cacheFile: ttlCache, ttlMs: 5000 });
  assert.strictEqual(mTtl2.fromMemoryTtl, true, "second call within ttlMs must return coalesced snapshot");
  assert.strictEqual(mTtl2.parsedFiles, 0);
  const mTtlForce = collectUsageMetrics({ brainDir, cacheFile: ttlCache, ttlMs: 5000, force: true });
  assert.strictEqual(mTtlForce.fromMemoryTtl, false, "force=true must bypass ttlMs coalescing");

  // 7. Missing brainDir resilience
  const missing = collectUsageMetrics({ brainDir: path.join(tempDir, "does-not-exist"), cacheFile });
  assert.strictEqual(missing.available, false);
  assert.strictEqual(missing.windows.all.totalTokens, 0);

  // 8. Terminal summary formatting
  const summary = formatUsageTerminalSummary(m3b, { window: "d7" });
  assert.ok(typeof summary === "string" && summary.length > 40);
  assert.ok(summary.includes("gemini-4-neon-high") || summary.includes("gemini-4-argon-medium"), "summary must include top model name");
  assert.ok(summary.includes("%"), "summary must include cache hit %");

  // 9. Per-session step drill-down, cache-miss detection, maxSteps cap & path-traversal safety
  const sessA = readSessionSteps("conv-a", { brainDir });
  assert.strictEqual(sessA.available, true);
  assert.strictEqual(sessA.convId, "conv-a");
  assert.ok(sessA.steps.length >= 3, "conv-a must have >= 3 steps");
  assert.ok(sessA.compactions >= 1, "conv-a must count CHECKPOINT compactions");
  assert.strictEqual(sessA.contextLimit, 1_000_000);
  const cpStep = sessA.steps.find((s) => s.isCheckpoint);
  assert.ok(cpStep && cpStep.model === "gemini-4-neon-high", "CHECKPOINT step must inherit prior model");
  assert.ok(sessA.steps.every((s) => s.promptTokens === s.inputTokens + s.cacheReadTokens));

  writeTranscript("conv-miss", [
    JSON.stringify({
      step_index: 0,
      type: "PLANNER_RESPONSE",
      created_at: tsA3,
      model: "claude-sonnet-4-5",
      input_tokens: 5000,
      cache_read_tokens: 500,
      output_tokens: 200,
    }),
  ]);
  const sessMiss = readSessionSteps("conv-miss", { brainDir });
  assert.strictEqual(sessMiss.available, true);
  assert.strictEqual(sessMiss.contextLimit, 200_000);
  assert.strictEqual(sessMiss.cacheMissSteps, 1);
  assert.strictEqual(sessMiss.steps[0].isCacheMiss, true);

  const sessCapped = readSessionSteps("conv-a", { brainDir, maxSteps: 2 });
  assert.strictEqual(sessCapped.steps.length, 2, "maxSteps must cap returned steps");
  assert.ok(sessCapped.totalSteps >= 3 && sessCapped.truncated === true);

  assert.strictEqual(readSessionSteps("../etc", { brainDir }).available, false);
  assert.strictEqual(readSessionSteps("a/b", { brainDir }).available, false);

  // 10. Local-midnight "today" window vs rolling 24h "d1" (clock-independent via explicit nowMs)
  const todayBrainDir = path.join(tempDir, "brain-today");
  const todayCache = path.join(tempDir, "usage-today-cache.json");
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  const noonMs = noon.getTime();
  const todayStepTs = new Date(noonMs - 2 * 3600_000).toISOString();      // 10:00 local today -> in today & d1
  const yesterdayStepTs = new Date(noonMs - 14 * 3600_000).toISOString(); // 22:00 local yesterday -> in d1 ONLY
  const logDirToday = path.join(todayBrainDir, "conv-today", ".system_generated", "logs");
  fs.mkdirSync(logDirToday, { recursive: true });
  fs.writeFileSync(
    path.join(logDirToday, "transcript.jsonl"),
    [
      JSON.stringify({ step_index: 0, type: "PLANNER_RESPONSE", created_at: yesterdayStepTs, model: "gemini-4-neon-high", input_tokens: 400, cache_read_tokens: 600, output_tokens: 100 }),
      JSON.stringify({ step_index: 1, type: "PLANNER_RESPONSE", created_at: todayStepTs, model: "gemini-4-neon-high", input_tokens: 200, cache_read_tokens: 1800, output_tokens: 50 }),
    ].join("\n") + "\n",
    "utf8"
  );
  const mToday = collectUsageMetrics({ brainDir: todayBrainDir, cacheFile: todayCache, nowMs: noonMs });
  assert.strictEqual(mToday.windows.d1.steps, 2, "rolling 24h must include yesterday 22:00 + today 10:00");
  assert.strictEqual(mToday.windows.today.steps, 1, "today window must include only steps since local 00:00");
  assert.strictEqual(mToday.windows.today.totalTokens, 2050);

  // 11. Compact token unit scaling (k/M/B/T) and thousand-digit grouping
  assert.strictEqual(fmtTok(0), "0");
  assert.strictEqual(fmtTok(999), "999");
  assert.strictEqual(fmtTok(10_450), "10.4k");
  assert.strictEqual(fmtTok(999_949), "999.9k");
  assert.strictEqual(fmtTok(999_950), "1.00M");
  assert.strictEqual(fmtTok(369_130_000), "369.1M");
  assert.strictEqual(fmtTok(9_724_600_000), "9.72B");
  assert.strictEqual(fmtTok(12_742_370_000), "12.7B");
  assert.strictEqual(fmtTok(1_250_000_000_000), "1.25T");
  assert.strictEqual(fmtInt(563), "563");
  assert.strictEqual(fmtInt(60404), "60,404");
  assert.strictEqual(fmtInt(1234567), "1,234,567");
  assert.strictEqual(fmtUsd(0), "$0.00");
  assert.strictEqual(fmtUsd(0.002), "<$0.01");
  assert.strictEqual(fmtUsd(3.42), "$3.42");
  assert.strictEqual(fmtUsd(1234.56), "$1,234.56");

  console.log("  ok   incremental byte-offset, partial-line safety, truncation fallback, >4MB OOM guard, maxWallMs budget, cache cap, ttlMs coalescing, and today window verified");
  console.log("\nusage-reader test passed");
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
