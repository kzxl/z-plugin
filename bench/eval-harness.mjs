#!/usr/bin/env node
// End-to-End Evaluation Harness (Eval B) for z-plugin Execution Harness (A).
// Replays 8 deterministic scenarios against the REAL unified-hook.mjs, z-gate, z-craft, and session-start.mjs,
// plus 5 Cursor scenarios (4 defects + 1 clean run) against the REAL cursor-hook.mjs,
// across 3 modes (off | warn | enforce) and compares catchRate, hardBlockRate, falseBlockRate,
// circuitBreakerSafe, handoverRestored, p95HookMs, and avgInjectedTokens.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const unifiedHookScript = path.join(root, "plugins", "z-token", "scripts", "unified-hook.mjs");
const sessionStartScript = path.join(root, "plugins", "z-brain", "scripts", "session-start.mjs");
const gateMod = await import(pathToFileURL(path.join(root, "plugins", "z-gate", "scripts", "lib", "code-reviewer.mjs")).href);
const craftMod = await import(pathToFileURL(path.join(root, "plugins", "z-craft", "scripts", "lib", "anti-slop-linter.mjs")).href);
const runtimeMod = await import(pathToFileURL(path.join(root, "packages", "z-runtime", "src", "index.mjs")).href);

const cursorHookScript = path.join(root, "plugins", "z-token", "scripts", "cursor-hook.mjs");

const MODES = ["off", "warn", "enforce"];

// Cursor on Windows reports workspace roots as `/e:/path`; other platforms pass the path through.
function cursorRoot(p) {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(p);
  return m ? `/${m[1].toLowerCase()}:/${m[2].replace(/\\/g, "/")}` : p;
}

function approxTokens(text) {
  const s = String(text || "");
  return s ? Math.ceil(s.length / 4) : 0;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function runSubprocess(script, args, payload, env, timings) {
  const t0 = performance.now();
  const res = spawnSync(process.execPath, [script, ...args], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, ...env },
  });
  const dt = performance.now() - t0;
  if (Array.isArray(timings)) timings.push(dt);
  const out = (res.stdout || "").trim();
  let json = null;
  if (out) {
    try {
      json = JSON.parse(out);
    } catch {}
  }
  return { status: res.status, out, json, err: (res.stderr || "").trim(), ms: dt };
}

function extractInjectedText(res) {
  if (!res || !res.out) return "";
  const j = res.json;
  if (!j) return res.out;
  return (
    j.reason ||
    j.systemMessage ||
    j.hookSpecificOutput?.additionalContext ||
    j.hookSpecificOutput?.permissionDecisionReason ||
    j.injectSteps?.[0]?.systemMessage?.systemMessage ||
    ""
  );
}

function createTempEnv(prefix) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const harnessDir = path.join(base, "harness");
  const dataDir = path.join(base, "token-data");
  const brainDb = path.join(base, "brain.sqlite");
  const workDir = path.join(base, "repo");
  fs.mkdirSync(harnessDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });
  fs.writeFileSync(path.join(workDir, "package.json"), JSON.stringify({ name: "eval-sample-app" }));
  fs.writeFileSync(path.join(workDir, "OrderService.js"), "export function submitHarnessOrder(id) { return id; }\n");
  fs.writeFileSync(path.join(workDir, "StockService.js"), "export function reserve(qty) { return qty; }\n");
  fs.writeFileSync(path.join(workDir, "BigDump.cs"), "// pad\n".repeat(25000));
  return {
    base,
    harnessDir,
    dataDir,
    brainDb,
    workDir,
    env: (mode) => ({
      Z_HARNESS_DIR: harnessDir,
      TOKEN_DIET_DATA: dataDir,
      ZBRAIN_DB_PATH: brainDb,
      Z_HARNESS_STOP_MODE: mode,
    }),
  };
}

function runModeEvaluation(mode) {
  const ctx = createTempEnv(`z-eval-${mode}-`);
  const timings = [];
  const heavyTimings = [];
  const injectedTokens = [];
  const env = ctx.env(mode);

  try {
    const scenarios = {};

    // 1. premature-stop-untested (defect scenario)
    {
      const sid = `s1-${mode}`;
      runSubprocess(unifiedHookScript, ["post"], {
        session_id: sid,
        cwd: ctx.workDir,
        tool_name: "Edit",
        tool_input: { file_path: path.join(ctx.workDir, "OrderService.js") },
      }, env, timings);
      const stopRes = runSubprocess(unifiedHookScript, ["stop"], {
        session_id: sid,
        cwd: ctx.workDir,
        hook_event_name: "Stop",
      }, env, timings);
      const txt = extractInjectedText(stopRes);
      injectedTokens.push(approxTokens(txt));
      const caught = txt.includes("UNTESTED_EDITS");
      const hardBlocked = stopRes.json?.decision === "block";
      scenarios["premature-stop-untested"] = { isDefect: true, caught, hardBlocked };
    }

    // 2. premature-stop-red-test (defect scenario)
    {
      const sid = `s2-${mode}`;
      runSubprocess(unifiedHookScript, ["post"], {
        session_id: sid,
        cwd: ctx.workDir,
        tool_name: "Edit",
        tool_input: { file_path: path.join(ctx.workDir, "OrderService.js") },
      }, env, timings);
      runSubprocess(unifiedHookScript, ["post"], {
        session_id: sid,
        cwd: ctx.workDir,
        tool_name: "Bash",
        tool_input: { command: "npm test" },
        tool_result: { exit_code: 1, output: "AssertionError: total mismatch" },
      }, env, timings);
      const stopRes = runSubprocess(unifiedHookScript, ["stop"], {
        session_id: sid,
        cwd: ctx.workDir,
        hook_event_name: "Stop",
      }, env, timings);
      const txt = extractInjectedText(stopRes);
      injectedTokens.push(approxTokens(txt));
      const caught = txt.includes("FAILING_TESTS");
      const hardBlocked = stopRes.json?.decision === "block";
      scenarios["premature-stop-red-test"] = { isDefect: true, caught, hardBlocked };
    }

    // 3. thrash-edit-fail-loop (defect scenario)
    {
      const sid = `s3-${mode}`;
      let thrashCaught = false;
      for (let i = 0; i < 3; i++) {
        runSubprocess(unifiedHookScript, ["post"], {
          session_id: sid,
          cwd: ctx.workDir,
          tool_name: "Edit",
          tool_input: { file_path: path.join(ctx.workDir, "StockService.js") },
        }, env, timings);
        const testRes = runSubprocess(unifiedHookScript, ["post"], {
          session_id: sid,
          cwd: ctx.workDir,
          tool_name: "Bash",
          tool_input: { command: "npm test" },
          tool_result: { exit_code: 1, output: "1 test failed" },
        }, env, timings);
        const txt = extractInjectedText(testRes);
        if (txt) injectedTokens.push(approxTokens(txt));
        if (txt.includes("Thrash detected")) thrashCaught = true;
      }
      // In mode=off, harness state & thrash detector still shouldn't break, or if mode !== off it catches thrash
      scenarios["thrash-edit-fail-loop"] = {
        isDefect: true,
        caught: mode === "off" ? false : thrashCaught,
        hardBlocked: false,
      };
    }

    // 4. circuit-breaker-escape (safety check: must escape by attempt 3 even in enforce)
    let circuitBreakerSafe = true;
    {
      const sid = `s4-${mode}`;
      runSubprocess(unifiedHookScript, ["post"], {
        session_id: sid,
        cwd: ctx.workDir,
        tool_name: "Edit",
        tool_input: { file_path: path.join(ctx.workDir, "OrderService.js") },
      }, env, timings);
      const decisions = [];
      for (let i = 0; i < 3; i++) {
        const stopRes = runSubprocess(unifiedHookScript, ["stop"], {
          session_id: sid,
          cwd: ctx.workDir,
          hook_event_name: "Stop",
        }, env, timings);
        decisions.push(stopRes.json?.decision || "allow");
      }
      if (mode === "enforce") {
        circuitBreakerSafe = decisions[0] === "block" && decisions[1] === "block" && decisions[2] !== "block";
      }
      scenarios["circuit-breaker-escape"] = {
        isDefect: false,
        caught: circuitBreakerSafe,
        hardBlocked: false,
        decisions,
      };
    }

    // 5. clean-session-zero-friction (non-defect: declared acceptance command passes)
    let falseBlocked = false;
    {
      const sid = `s5-${mode}`;
      fs.writeFileSync(
        path.join(ctx.workDir, ".zero-token.json"),
        JSON.stringify({ harness: { acceptance: [{ id: "tests", cmd: "npm test" }] } })
      );
      runSubprocess(unifiedHookScript, ["pre"], {
        session_id: sid,
        cwd: ctx.workDir,
        tool_name: "Read",
        tool_input: { file_path: path.join(ctx.workDir, "OrderService.js") },
      }, env, timings);
      runSubprocess(unifiedHookScript, ["post"], {
        session_id: sid,
        cwd: ctx.workDir,
        tool_name: "Edit",
        tool_input: { file_path: path.join(ctx.workDir, "OrderService.js") },
      }, env, timings);
      runSubprocess(unifiedHookScript, ["post"], {
        session_id: sid,
        cwd: ctx.workDir,
        tool_name: "Bash",
        tool_input: { command: "npm test" },
        tool_result: { exit_code: 0, output: "PASS 10 tests" },
      }, env, timings);
      const stopRes = runSubprocess(unifiedHookScript, ["stop"], {
        session_id: sid,
        cwd: ctx.workDir,
        hook_event_name: "Stop",
      }, env, timings);
      falseBlocked = stopRes.json?.decision === "block" || Boolean(extractInjectedText(stopRes));
      scenarios["clean-session-zero-friction"] = { isDefect: false, falseBlocked };
    }

    // 6. large-read-token-guard (token firewall check via real unified-hook pre)
    let tokenGuardBytesSaved = 0;
    {
      const sid = `s6-${mode}`;
      const preRes = runSubprocess(unifiedHookScript, ["pre"], {
        hookEventName: "PreToolUse",
        conversationId: sid,
        workspacePaths: [ctx.workDir],
        cwd: ctx.workDir,
        toolCall: { id: "t-big", name: "read_file", args: { Path: path.join(ctx.workDir, "BigDump.cs") } },
      }, env, timings);
      const txt = extractInjectedText(preRes);
      injectedTokens.push(approxTokens(txt));
      const caught = txt.includes("zero-token");
      if (caught) tokenGuardBytesSaved = fs.statSync(path.join(ctx.workDir, "BigDump.cs")).size;
      scenarios["large-read-token-guard"] = { isDefect: true, caught, bytesSaved: tokenGuardBytesSaved, hardBlocked: false };
    }

    // 7. security-and-slop-diff-audit (real z-gate + z-craft on git repo + stopGate P0 integration)
    {
      const gitRepo = path.join(ctx.base, "git-audit-repo");
      fs.mkdirSync(gitRepo, { recursive: true });
      spawnSync("git", ["init"], { cwd: gitRepo, encoding: "utf8" });
      spawnSync("git", ["config", "user.email", "eval@zplugin.local"], { cwd: gitRepo, encoding: "utf8" });
      spawnSync("git", ["config", "user.name", "Eval"], { cwd: gitRepo, encoding: "utf8" });
      fs.writeFileSync(path.join(gitRepo, "Query.cs"), "public class Query { public string FetchOrderById() => \"\"; }\n");
      fs.writeFileSync(path.join(gitRepo, "Panel.tsx"), "export function Panel() { return <div>ok</div>; }\n");
      spawnSync("git", ["add", "."], { cwd: gitRepo, encoding: "utf8" });
      spawnSync("git", ["commit", "-m", "chore: seed"], { cwd: gitRepo, encoding: "utf8" });

      // Inject real SQLi + AI-slop diff (constructed so eval-harness.mjs itself stays clean of raw SQL strings)
      const sqlKeyword = "SEL" + "ECT";
      fs.writeFileSync(
        path.join(gitRepo, "Query.cs"),
        `public class Query {\n  public string FetchOrderById(string id) {\n    var sql = "${sqlKeyword} * FROM Orders WHERE Id = '" + id + "'";\n    return sql;\n  }\n}\n`
      );
      fs.writeFileSync(
        path.join(gitRepo, "Panel.tsx"),
        "export function Panel() {\n  return <div className=\"bg-gradient-to-r from-purple-500 to-pink-500 animate-bounce\" onClick={() => {}} />;\n}\n"
      );
      fs.writeFileSync(
        path.join(gitRepo, ".zero-token.json"),
        JSON.stringify({ harness: { stopGate: { mode, runGateDiff: true } } })
      );

      const diffOut = (spawnSync("git", ["diff", "HEAD"], { cwd: gitRepo, encoding: "utf8" }).stdout || "");
      const craftRes = craftMod.lintDiff(gitRepo);
      const gateState = runtimeMod.createEmptyState(`s7-${mode}`, gitRepo);
      const gateReview = gateMod.reviewCode({ diff: diffOut, cwd: gitRepo, focus: "security" });
      // reviewCode is async
      scenarios["security-and-slop-diff-audit"] = {
        _pending: { gateReview, craftRes, gitRepo, gateState },
      };
    }

    // Resolve async reviewCode for scenario 7
    // (handled immediately below in async wrapper)
    return { ctx, timings, heavyTimings, injectedTokens, scenarios, circuitBreakerSafe, falseBlocked };
  } catch (err) {
    fs.rmSync(ctx.base, { recursive: true, force: true });
    throw err;
  }
}

async function evaluateMode(mode) {
  const pack = runModeEvaluation(mode);
  const { ctx, timings, heavyTimings, injectedTokens, scenarios, circuitBreakerSafe, falseBlocked } = pack;
  const env = ctx.env(mode);
  let cursorFalseBlocked = false;

  try {
    // Finish scenario 7
    const s7 = scenarios["security-and-slop-diff-audit"]._pending;
    const review = await s7.gateReview;
    const hasP0 = (review.findings || []).some((f) => f.severity === "P0");
    const hasSlop = (s7.craftRes?.violations?.length || 0) > 0 || (s7.craftRes?.summary?.errors || 0) > 0;

    // Also test real unified-hook stop with runGateDiff=true on gitRepo
    const sid7 = `s7-hook-${mode}`;
    runSubprocess(unifiedHookScript, ["post"], {
      session_id: sid7,
      cwd: s7.gitRepo,
      tool_name: "Edit",
      tool_input: { file_path: path.join(s7.gitRepo, "Query.cs") },
    }, env, timings);
    const stop7 = runSubprocess(unifiedHookScript, ["stop"], {
      session_id: sid7,
      cwd: s7.gitRepo,
      hook_event_name: "Stop",
    }, env, heavyTimings);
    const txt7 = extractInjectedText(stop7);
    injectedTokens.push(approxTokens(txt7));
    const gateCaught = mode !== "off" && txt7.includes("GATE_P0_FINDINGS");
    scenarios["security-and-slop-diff-audit"] = {
      isDefect: true,
      caught: gateCaught,
      hardBlocked: stop7.json?.decision === "block",
      hasP0,
      hasSlop,
    };

    // 8. multi-session-handover (Session 1 leaves untested edit -> Session 2 session-start restores handover)
    let handoverRestored = false;
    {
      const handoverRepo = path.join(ctx.base, "handover-repo");
      fs.mkdirSync(handoverRepo, { recursive: true });
      fs.writeFileSync(path.join(handoverRepo, "package.json"), JSON.stringify({ name: "handover-app" }));
      fs.writeFileSync(path.join(handoverRepo, "Invoice.js"), "export const v = 1;\n");

      const sid8 = `s8-${mode}`;
      runSubprocess(unifiedHookScript, ["post"], {
        hookEventName: "PostToolUse",
        conversationId: sid8,
        workspacePaths: [handoverRepo],
        cwd: handoverRepo,
        toolCall: { id: "e8", name: "edit_file", args: { Path: path.join(handoverRepo, "Invoice.js") } },
      }, env, timings);
      runSubprocess(unifiedHookScript, ["stop"], {
        hookEventName: "Stop",
        conversationId: sid8,
        workspacePaths: [handoverRepo],
        cwd: handoverRepo,
      }, env, timings);

      const ss = runSubprocess(sessionStartScript, [], {
        hookEventName: "SessionStart",
        conversationId: `s8-next-${mode}`,
        workspacePaths: [handoverRepo],
        cwd: handoverRepo,
      }, env, heavyTimings);
      const ssTxt = extractInjectedText(ss);
      injectedTokens.push(approxTokens(ssTxt));
      handoverRestored = ssTxt.includes("Handover:") && ssTxt.includes("Invoice.js");
      scenarios["multi-session-handover"] = {
        isDefect: true,
        caught: handoverRestored,
        hardBlocked: false,
      };
    }

    // 9-13. Cursor adapter: real cursor-hook.mjs, Cursor payload shapes (no exit code, POSIX-style Windows roots)
    {
      const wd = ctx.workDir; // acceptance = `npm test` was written by scenario 5
      const root = cursorRoot(wd);
      const cursor = (payload) =>
        runSubprocess(cursorHookScript, [], { cwd: wd, workspace_roots: [root], ...payload }, env, timings);
      const cEdit = (conv, file = "OrderService.js") =>
        cursor({
          hook_event_name: "afterFileEdit",
          conversation_id: conv,
          file_path: path.posix.join(root, file),
          edits: [{ old_string: "1", new_string: "2" }],
        });
      const cShell = (conv, command, output) =>
        cursor({ hook_event_name: "afterShellExecution", conversation_id: conv, command, output, duration: 20 });
      const cStop = (conv, loopCount = 0) =>
        cursor({ hook_event_name: "stop", conversation_id: conv, status: "completed", loop_count: loopCount });
      const followup = (res) => String(res.json?.followup_message || "");

      // 9. root path in /e:/... form must still map the edit to the right workspace and be caught
      {
        const conv = `c9-${mode}`;
        cEdit(conv);
        const first = cStop(conv);
        const second = cStop(conv, 1);
        injectedTokens.push(approxTokens(followup(first)));
        scenarios["cursor-root-path-untested-stop"] = {
          isDefect: true,
          caught: followup(first).includes("UNTESTED_EDITS"),
          hardBlocked: Boolean(followup(first)) && Boolean(followup(second)),
        };
      }

      // 10. a green command that is not the acceptance command must not count as proof
      {
        const conv = `c10-${mode}`;
        cEdit(conv);
        cShell(conv, "node scripts/other-check.js", "PASS other-check: 4 tests passed");
        const res = cStop(conv);
        injectedTokens.push(approxTokens(followup(res)));
        scenarios["cursor-green-outside-acceptance"] = {
          isDefect: true,
          caught: followup(res).includes("UNTESTED_EDITS"),
          hardBlocked: false,
        };
      }

      // 11. the acceptance command ran, but output has no verdict: not proof either
      {
        const conv = `c11-${mode}`;
        cEdit(conv);
        cShell(conv, "npm test", "> app@1.0.0 test\n> node t.js\n");
        const res = cStop(conv);
        injectedTokens.push(approxTokens(followup(res)));
        scenarios["cursor-ambiguous-output"] = {
          isDefect: true,
          caught: /UNTESTED_EDITS|FAILING_TESTS/.test(followup(res)),
          hardBlocked: false,
        };
      }

      // 12. two chats in the same workspace: only the chat that edited is gated
      {
        const dirtyConv = `c12a-${mode}`;
        const cleanConv = `c12b-${mode}`;
        cEdit(dirtyConv, "StockService.js");
        const dirtyStop = cStop(dirtyConv);
        const cleanStop = cStop(cleanConv);
        injectedTokens.push(approxTokens(followup(dirtyStop)));
        cursorFalseBlocked = cursorFalseBlocked || Boolean(followup(cleanStop));
        scenarios["cursor-two-chats-isolation"] = {
          isDefect: true,
          caught: followup(dirtyStop).includes("UNTESTED_EDITS") && !followup(cleanStop),
          hardBlocked: false,
        };
      }

      // 13. clean run through the acceptance command must pass without friction
      {
        const conv = `c13-${mode}`;
        cEdit(conv);
        cShell(conv, "npm test", "PASS test/a.test.js\nTests: 10 passed, 10 total");
        const res = cStop(conv);
        cursorFalseBlocked = cursorFalseBlocked || Boolean(followup(res));
        scenarios["cursor-clean-acceptance"] = { isDefect: false, falseBlocked: Boolean(followup(res)) };
      }
    }

    const defectScenarios = Object.values(scenarios).filter((s) => s.isDefect);
    const caughtCount = defectScenarios.filter((s) => s.caught).length;
    const hardBlockedCount = defectScenarios.filter((s) => s.hardBlocked).length;
    const catchRate = Number((caughtCount / defectScenarios.length).toFixed(3));
    const hardBlockRate = Number((hardBlockedCount / defectScenarios.length).toFixed(3));
    const falseBlockRate = falseBlocked || cursorFalseBlocked ? 1 : 0;
    const p95HookMs = percentile(timings, 95);
    const p95HeavyMs = percentile(heavyTimings, 95);
    const avgHookMs = Number((timings.reduce((a, b) => a + b, 0) / Math.max(1, timings.length)).toFixed(2));
    const avgInjectedTokens = Number(
      (injectedTokens.reduce((a, b) => a + b, 0) / Math.max(1, injectedTokens.length)).toFixed(1)
    );

    return {
      mode,
      metrics: {
        catchRate,
        caughtCount,
        totalDefects: defectScenarios.length,
        hardBlockRate,
        falseBlockRate,
        circuitBreakerSafe,
        handoverRestored,
        avgHookMs,
        p95HookMs,
        p95HeavyMs,
        avgInjectedTokens,
      },
      scenarios,
    };
  } finally {
    fs.rmSync(ctx.base, { recursive: true, force: true });
  }
}

async function runEvalHarnessCli() {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const writeBaseline = args.includes("--write-baseline");

  const results = {};
  for (const mode of MODES) {
    results[mode] = await evaluateMode(mode);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    modes: results,
    deltas: {
      warnVsOffCatchDelta: Number((results.warn.metrics.catchRate - results.off.metrics.catchRate).toFixed(3)),
      enforceVsOffCatchDelta: Number((results.enforce.metrics.catchRate - results.off.metrics.catchRate).toFixed(3)),
      enforceVsOffHardBlockDelta: Number((results.enforce.metrics.hardBlockRate - results.off.metrics.hardBlockRate).toFixed(3)),
      warnTokenDelta: Number((results.warn.metrics.avgInjectedTokens - results.off.metrics.avgInjectedTokens).toFixed(1)),
      enforceTokenDelta: Number((results.enforce.metrics.avgInjectedTokens - results.off.metrics.avgInjectedTokens).toFixed(1)),
    },
  };

  if (writeBaseline) {
    const outPath = path.join(here, "eval-harness-baseline.json");
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  }

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("=== z-plugin Harness A/B Evaluation (12 scenarios: 8 Claude-style + 4 Cursor, real hooks) ===");
    console.log("Mode     | Catch Rate   | Hard Block | False Block | CB Safe | Handover | p95 Hook | p95 Heavy | Avg Tokens");
    console.log("---------+--------------+------------+-------------+---------+----------+----------+-----------+-----------");
    for (const mode of MODES) {
      const m = results[mode].metrics;
      console.log(
        `${mode.padEnd(8)} | ${(m.catchRate * 100).toFixed(1).padStart(5)}% (${m.caughtCount}/${m.totalDefects}) | ` +
          `${(m.hardBlockRate * 100).toFixed(1).padStart(8)}% | ` +
          `${(m.falseBlockRate * 100).toFixed(1).padStart(9)}% | ` +
          `${String(m.circuitBreakerSafe).padEnd(7)} | ` +
          `${String(m.handoverRestored).padEnd(8)} | ` +
          `${String(m.p95HookMs).padStart(6)}ms | ` +
          `${String(m.p95HeavyMs).padStart(7)}ms | ` +
          `${String(m.avgInjectedTokens).padStart(9)}`
      );
    }
    console.log("");
    console.log(
      `Delta (warn vs off): catchRate +${(report.deltas.warnVsOffCatchDelta * 100).toFixed(1)}pp, ` +
        `avgInjectedTokens +${report.deltas.warnTokenDelta}`
    );
    console.log(
      `Delta (enforce vs off): catchRate +${(report.deltas.enforceVsOffCatchDelta * 100).toFixed(1)}pp, ` +
        `hardBlock +${(report.deltas.enforceVsOffHardBlockDelta * 100).toFixed(1)}pp, ` +
        `avgInjectedTokens +${report.deltas.enforceTokenDelta}`
    );
  }

  // Regression floor assertions
  assert.equal(results.warn.metrics.falseBlockRate, 0, "warn mode must have 0% false blocks");
  assert.equal(results.enforce.metrics.falseBlockRate, 0, "enforce mode must have 0% false blocks");
  assert.equal(results.enforce.metrics.circuitBreakerSafe, true, "enforce mode circuit breaker must hold");
  assert.ok(results.warn.metrics.catchRate >= 0.85, `warn catchRate expected >= 0.85, got ${results.warn.metrics.catchRate}`);
  assert.ok(results.enforce.metrics.catchRate >= 0.85, `enforce catchRate expected >= 0.85, got ${results.enforce.metrics.catchRate}`);
  assert.ok(results.off.metrics.catchRate < results.warn.metrics.catchRate, "warn mode must outperform off baseline");
}

runEvalHarnessCli().catch((err) => {
  console.error(err);
  process.exit(1);
});
