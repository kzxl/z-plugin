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

  // 2. Warm cache hit
  assert.ok(fs.existsSync(cacheFile), "persistent usage cache file must be created");
  const m2 = collectUsageMetrics({ brainDir, cacheFile });
  assert.strictEqual(m2.parsedFiles, 0, "warm pass should parse 0 files");
  assert.strictEqual(m2.cachedFiles, 3, "warm pass should hit cache for all 3 files");
  assert.strictEqual(m2.windows.all.totalTokens, m1.windows.all.totalTokens);

  // 3. Partial invalidation when conv-a changes
  const tsA3 = new Date(now - 600_000).toISOString();
  fs.appendFileSync(
    fileA,
    JSON.stringify({
      step_index: 4,
      type: "PLANNER_RESPONSE",
      created_at: tsA3,
      model: "gemini-4-neon-high",
      input_tokens: 500,
      cache_read_tokens: 1500,
      output_tokens: 250,
      tool_calls: [{ name: "read_file" }],
    }) + "\n",
    "utf8"
  );
  const m3 = collectUsageMetrics({ brainDir, cacheFile });
  assert.strictEqual(m3.parsedFiles, 1, "only modified conv-a should re-parse");
  assert.strictEqual(m3.cachedFiles, 2, "unchanged conv-b and conv-c stay cached");
  assert.strictEqual(m3.windows.d1.steps, 4);
  assert.strictEqual(m3.windows.d1.totalTokens, 22050 + 2250);

  // 4. Missing brainDir resilience
  const missing = collectUsageMetrics({ brainDir: path.join(tempDir, "does-not-exist"), cacheFile });
  assert.strictEqual(missing.available, false);
  assert.strictEqual(missing.windows.all.totalTokens, 0);

  // 5. Terminal summary formatting
  const summary = formatUsageTerminalSummary(m3, { window: "d7" });
  assert.ok(typeof summary === "string" && summary.length > 40);
  assert.ok(summary.includes("gemini-4-neon-high") || summary.includes("gemini-4-argon-medium"), "summary must include top model name");
  assert.ok(summary.includes("%"), "summary must include cache hit %");

  console.log("  ok   chunked streaming, malformed JSON resilience, multi-window aggregation, mtime+size caching, and terminal summary verified");
  console.log("\nusage-reader test passed");
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
