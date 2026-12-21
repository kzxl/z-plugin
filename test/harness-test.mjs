#!/usr/bin/env node
// TDD & integration test suite for Execution Harness (harness-state + harness-gate + unified-hook stop/post + session-start handover).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const stateModPath = path.join(root, "packages", "z-runtime", "src", "harness-state.mjs");
const gateModPath = path.join(root, "packages", "z-runtime", "src", "harness-gate.mjs");
const runtimeModPath = path.join(root, "packages", "z-runtime", "src", "index.mjs");
const unifiedHookScript = path.join(root, "plugins", "z-token", "scripts", "unified-hook.mjs");
const sessionStartScript = path.join(root, "plugins", "z-brain", "scripts", "session-start.mjs");

const stateMod = await import(pathToFileURL(stateModPath).href);
const gateMod = await import(pathToFileURL(gateModPath).href);
const runtimeMod = await import(pathToFileURL(runtimeModPath).href);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "z-harness-test-"));
const harnessDir = path.join(tmp, "harness");
const dataDir = path.join(tmp, "token-data");
const brainDb = path.join(tmp, "brain.sqlite");
const workDir = path.join(tmp, "repo");
fs.mkdirSync(harnessDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(workDir, { recursive: true });
fs.writeFileSync(path.join(workDir, "package.json"), JSON.stringify({ name: "harness-sample-app" }));
fs.writeFileSync(path.join(workDir, "OrderService.js"), "export function submitHarnessOrder() { return 1; }\n");

function runHook(script, args, payload, env = {}) {
  const res = spawnSync(process.execPath, [script, ...args], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: 15000,
    env: {
      ...process.env,
      Z_HARNESS_DIR: harnessDir,
      TOKEN_DIET_DATA: dataDir,
      ZBRAIN_DB_PATH: brainDb,
      ...env,
    },
  });
  return { out: (res.stdout || "").trim(), err: (res.stderr || "").trim(), status: res.status };
}

try {
  console.log("1. Runtime exports & harness-state persistence");
  {
    assert.equal(typeof runtimeMod.loadHarnessState, "function", "z-runtime must export loadHarnessState");
    assert.equal(typeof runtimeMod.evaluateStopGate, "function", "z-runtime must export evaluateStopGate");
    assert.equal(typeof runtimeMod.detectThrashLoop, "function", "z-runtime must export detectThrashLoop");
    assert.equal(typeof runtimeMod.normalizeCursorEvent, "function", "z-runtime must export normalizeCursorEvent");
    assert.equal(runtimeMod.resolveSessionKey({}), null, "missing conversation id must not share a workspace session");

    const dir = stateMod.resolveHarnessDir({ harnessDir });
    assert.equal(dir, harnessDir);

    const sessionId = stateMod.resolveSessionKey({ conversationId: "conv-alpha" }, workDir);
    assert.equal(sessionId, "conv-alpha");

    let st = stateMod.loadHarnessState(sessionId, workDir, { harnessDir });
    assert.equal(st.version, 1);
    assert.deepEqual(st.dirtyFiles, {});
    assert.equal(st.lastTest, null);

    st = stateMod.recordEditEvent(st, path.join(workDir, "OrderService.js"), workDir, 1000);
    assert.ok(st.dirtyFiles["OrderService.js"], "recordEditEvent must normalize path relative to cwd");
    assert.equal(st.dirtyFiles["OrderService.js"].edits, 1);

    st = stateMod.recordTestEvent(st, { command: "npm test", passed: false, exitCode: 1, at: 2000 });
    assert.equal(st.lastTest.passed, false);
    assert.equal(st.editFailCycles["OrderService.js"], 1);

    st = stateMod.recordEditEvent(st, path.join(workDir, "OrderService.js"), workDir, 3000);
    st = stateMod.recordTestEvent(st, { command: "npm test", passed: true, exitCode: 0, at: 4000 });
    assert.equal(st.lastTest.passed, true);
    assert.ok(st.dirtyFiles["OrderService.js"], "unscoped passing test must not clear dirty files");
    assert.equal(st.contract.evidence.at(-1).acceptanceId, "");
    assert.equal(st.editFailCycles["OrderService.js"], 1, "unscoped pass must keep the fail cycle");

    stateMod.mergeAcceptance(st, [{ id: "tests", cmd: "npm test" }]);
    st = stateMod.recordTestEvent(st, { command: "npm test", passed: true, exitCode: 0, at: 4500 });
    assert.deepEqual(st.dirtyFiles, {}, "matching acceptance pass must clear dirty files edited before it");
    assert.deepEqual(st.editFailCycles, {}, "matching acceptance pass must reset editFailCycles");
    assert.equal(st.contract.evidence.at(-1).acceptanceId, "tests");

    stateMod.saveHarnessState(st, { harnessDir });
    const reloaded = stateMod.loadHarnessState(sessionId, workDir, { harnessDir });
    assert.equal(reloaded.lastTest.exitCode, 0);

    stateMod.appendHarnessTrace(sessionId, { event: "test", ok: true }, { harnessDir });
    const trace = stateMod.readHarnessTrace(sessionId, { harnessDir });
    assert.equal(trace.length, 1);
    assert.equal(trace[0].event, "test");
  }

  console.log("2. Thrash / doom-loop detector & Stop gate modes + circuit breaker");
  {
    const cfg = {
      harness: {
        enabled: true,
        stopGate: { mode: "enforce", maxBlocks: 2 },
        thrash: { enabled: true, maxEditFailCycles: 3 },
      },
    };

    // Thrash loop: 3 edit->fail cycles on same file
    let st = stateMod.createEmptyState("conv-thrash", workDir);
    for (let i = 1; i <= 2; i++) {
      st = stateMod.recordEditEvent(st, "StockService.js", workDir, i * 100);
      st = stateMod.recordTestEvent(st, { command: "npm test", passed: false, exitCode: 1, at: i * 100 + 50 });
      assert.equal(gateMod.detectThrashLoop(st, cfg), null, `cycle ${i} should not trigger thrash yet`);
    }
    st = stateMod.recordEditEvent(st, "StockService.js", workDir, 300);
    st = stateMod.recordTestEvent(st, { command: "npm test", passed: false, exitCode: 1, at: 350 });
    const thrash = gateMod.detectThrashLoop(st, cfg);
    assert.ok(thrash, "cycle 3 must trigger thrash detector");
    assert.equal(thrash.file, "StockService.js");
    assert.ok(thrash.message.toLowerCase().includes("zprobe") || thrash.message.toLowerCase().includes("root-cause"));
    assert.equal(gateMod.detectThrashLoop(st, cfg), null, "thrash detector must warn once per threshold hit");

    // Thrash attribution: files edited before the previous test evidence must not absorb later suite fails
    // (e.g. YAML/CI edit + fail, then a flaky vision edit+fail must not thrash the YAML).
    let scoped = stateMod.createEmptyState("conv-thrash-scope", workDir);
    scoped = stateMod.recordEditEvent(scoped, ".github/workflows/ci.yml", workDir, 1000);
    scoped = stateMod.recordTestEvent(scoped, { command: "npm test", passed: false, exitCode: 1, at: 1100 });
    assert.equal(scoped.editFailCycles[".github/workflows/ci.yml"] || 0, 1, "first fail attributes to YAML edit");
    scoped = stateMod.recordEditEvent(scoped, "VisionProbe.js", workDir, 1200);
    scoped = stateMod.recordTestEvent(scoped, { command: "npm test", passed: false, exitCode: 1, at: 1300 });
    assert.equal(scoped.editFailCycles[".github/workflows/ci.yml"] || 0, 1, "later fail must not thrash earlier YAML");
    assert.equal(scoped.editFailCycles["VisionProbe.js"] || 0, 1, "only post-evidence edit counts toward thrash");
    scoped = stateMod.recordEditEvent(scoped, "VisionProbe.js", workDir, 1400);
    scoped = stateMod.recordTestEvent(scoped, { command: "npm test", passed: false, exitCode: 1, at: 1500 });
    scoped = stateMod.recordEditEvent(scoped, "VisionProbe.js", workDir, 1600);
    scoped = stateMod.recordTestEvent(scoped, { command: "npm test", passed: false, exitCode: 1, at: 1700 });
    const scopedThrash = gateMod.detectThrashLoop(scoped, cfg);
    assert.ok(scopedThrash, "thrash still fires on the related file");
    assert.equal(scopedThrash.file, "VisionProbe.js");
    assert.equal(scoped.editFailCycles[".github/workflows/ci.yml"] || 0, 1, "YAML stays below thrash threshold");

    // Clean state -> allow
    const clean = stateMod.createEmptyState("conv-clean", workDir);
    const cleanRes = gateMod.evaluateStopGate(clean, cfg);
    assert.equal(cleanRes.decision, "allow");
    assert.equal(cleanRes.blocked, false);
    assert.equal(cleanRes.issues.length, 0);

    // Dirty untested file in off / warn / enforce + circuit breaker
    let dirty = stateMod.createEmptyState("conv-dirty", workDir);
    dirty = stateMod.recordEditEvent(dirty, "OrderService.js", workDir, 500);

    const offRes = gateMod.evaluateStopGate(structuredClone(dirty), {
      harness: { stopGate: { mode: "off", maxBlocks: 2 } },
    });
    assert.equal(offRes.decision, "allow");
    assert.ok(offRes.issues.includes("UNTESTED_EDITS"));

    const warnRes = gateMod.evaluateStopGate(structuredClone(dirty), {
      harness: { stopGate: { mode: "warn", maxBlocks: 2 } },
    });
    assert.equal(warnRes.decision, "allow");
    assert.equal(warnRes.warn, true);
    assert.ok(warnRes.reason.includes("UNTESTED_EDITS"));

    // Enforce: block 1, block 2, circuit break on attempt 3
    const b1 = gateMod.evaluateStopGate(dirty, cfg);
    assert.equal(b1.decision, "block");
    assert.equal(b1.blocked, true);
    assert.equal(dirty.stopGate.blocks, 1);

    const b2 = gateMod.evaluateStopGate(dirty, cfg);
    assert.equal(b2.decision, "block");
    assert.equal(dirty.stopGate.blocks, 2);

    const b3 = gateMod.evaluateStopGate(dirty, cfg);
    assert.equal(b3.decision, "allow", "circuit breaker must allow after maxBlocks=2");
    assert.equal(b3.circuitBroken, true);
    assert.ok(b3.handover && b3.handover.includes("OrderService.js"));

    // P0 diff finding triggers GATE_P0_FINDINGS
    const p0State = stateMod.createEmptyState("conv-p0", workDir);
    const p0Res = gateMod.evaluateStopGate(p0State, cfg, {
      diffFindings: [{ severity: "P0", category: "SQL_INJECTION", file: "OrderService.js" }],
    });
    assert.equal(p0Res.decision, "block");
    assert.ok(p0Res.issues.includes("GATE_P0_FINDINGS"));
  }

  console.log("3. Workspace handover TTL + session-start continuity injection");
  {
    stateMod.writeWorkspaceHandover(workDir, {
      summary: "Pending untested edits: OrderService.js",
      pendingFiles: ["OrderService.js"],
      issues: ["UNTESTED_EDITS"],
    }, { harnessDir });

    const loaded = stateMod.readWorkspaceHandover(workDir, { harnessDir });
    assert.ok(loaded);
    assert.ok(loaded.summary.includes("OrderService.js"));

    const ssOut = runHook(sessionStartScript, [], {
      hookEventName: "SessionStart",
      conversationId: "conv-next-session",
      workspacePaths: [workDir],
      cwd: workDir,
    });
    assert.equal(ssOut.status, 0);
    const parsed = JSON.parse(ssOut.out);
    const msg = parsed?.injectSteps?.[0]?.systemMessage?.systemMessage || "";
    assert.ok(msg.includes("Handover:"), `SessionStart must inject handover, got: ${msg}`);
    assert.ok(msg.includes("OrderService.js"));

    stateMod.clearWorkspaceHandover(workDir, { harnessDir });
    assert.equal(stateMod.readWorkspaceHandover(workDir, { harnessDir }), null);
  }

  console.log("4. unified-hook.mjs end-to-end (Claude & Antigravity post + stop)");
  {
    // 4a. Claude host: edit -> fail test -> stop (enforce blocks 2x then circuit breaks)
    const cid = "claude-e2e-1";
    const postEdit = runHook(unifiedHookScript, ["post"], {
      session_id: cid,
      cwd: workDir,
      tool_name: "Edit",
      tool_input: { file_path: path.join(workDir, "OrderService.js") },
      tool_result: { ok: true },
    });
    assert.equal(postEdit.status, 0);

    const postTestFail = runHook(unifiedHookScript, ["post"], {
      session_id: cid,
      cwd: workDir,
      tool_name: "Bash",
      tool_input: { command: "npm test" },
      tool_result: { exit_code: 1, output: "1 test failed" },
    });
    assert.equal(postTestFail.status, 0);

    const stop1 = runHook(
      unifiedHookScript,
      ["stop"],
      { session_id: cid, cwd: workDir, hook_event_name: "Stop" },
      { Z_HARNESS_STOP_MODE: "enforce" }
    );
    const s1Json = JSON.parse(stop1.out);
    assert.equal(s1Json.decision, "block");
    assert.ok(s1Json.reason.includes("FAILING_TESTS"));

    // Unscoped green test stays open. A declared acceptance command clears it.
    runHook(unifiedHookScript, ["post"], {
      session_id: cid,
      cwd: workDir,
      tool_name: "Bash",
      tool_input: { command: "npm test" },
      tool_result: { exit_code: 0, output: "all tests passed" },
    });
    const stopAfterUnscoped = runHook(
      unifiedHookScript,
      ["stop"],
      { session_id: cid, cwd: workDir, hook_event_name: "Stop" },
      { Z_HARNESS_STOP_MODE: "enforce" }
    );
    const unscopedJson = JSON.parse(stopAfterUnscoped.out);
    assert.equal(unscopedJson.decision, "block");
    assert.ok(unscopedJson.reason.includes("UNSCOPED_EVIDENCE"));

    fs.writeFileSync(
      path.join(workDir, ".zero-token.json"),
      JSON.stringify({ harness: { acceptance: [{ id: "tests", cmd: "npm test" }] } })
    );
    runHook(unifiedHookScript, ["post"], {
      session_id: cid,
      cwd: workDir,
      tool_name: "Bash",
      tool_input: { command: "npm test" },
      tool_result: { exit_code: 0, output: "all tests passed" },
    });
    const stopClean = runHook(
      unifiedHookScript,
      ["stop"],
      { session_id: cid, cwd: workDir, hook_event_name: "Stop" },
      { Z_HARNESS_STOP_MODE: "enforce" }
    );
    assert.equal(stopClean.status, 0);
    assert.equal(stopClean.out, "", "clean Claude Stop must emit no block/warning");

    // 4b. Antigravity host: PostToolUse stays '{}' while recording state, Stop emits Antigravity decision/reason
    const agyId = "agy-e2e-1";
    const agyPost = runHook(unifiedHookScript, ["post"], {
      hookEventName: "PostToolUse",
      conversationId: agyId,
      workspacePaths: [workDir],
      cwd: workDir,
      toolCall: { id: "t1", name: "edit_file", args: { Path: path.join(workDir, "OrderService.js") } },
    });
    assert.equal(agyPost.out, "{}", "Antigravity PostToolUse must preserve {} output");

    const agyStopWarn = runHook(
      unifiedHookScript,
      ["stop"],
      { hookEventName: "Stop", conversationId: agyId, workspacePaths: [workDir], cwd: workDir },
      { Z_HARNESS_STOP_MODE: "warn" }
    );
    const agyWarnJson = JSON.parse(agyStopWarn.out);
    assert.equal(agyWarnJson.decision, "allow");
    assert.ok(agyWarnJson.reason?.includes("UNTESTED_EDITS"));

    const agyStopEnforce = runHook(
      unifiedHookScript,
      ["stop"],
      { hookEventName: "Stop", conversationId: agyId, workspacePaths: [workDir], cwd: workDir },
      { Z_HARNESS_STOP_MODE: "enforce" }
    );
    const agyEnforceJson = JSON.parse(agyStopEnforce.out);
    assert.equal(agyEnforceJson.decision, "continue");
    assert.ok(agyEnforceJson.reason?.includes("UNTESTED_EDITS"));

    const agyStopContinuation = runHook(
      unifiedHookScript,
      ["stop"],
      { hookEventName: "Stop", conversationId: agyId, workspacePaths: [workDir], cwd: workDir, continuationActive: true },
      { Z_HARNESS_STOP_MODE: "enforce" }
    );
    assert.equal(JSON.parse(agyStopContinuation.out).decision, "allow", "continuationActive=true must prevent infinite Stop loop");

    const agyPostFail = runHook(unifiedHookScript, ["post"], {
      hookEventName: "PostToolUse",
      conversationId: agyId,
      workspacePaths: [workDir],
      cwd: workDir,
      error: "exit status 1",
      toolCall: { id: "t2", name: "run_command", args: { CommandLine: "npm test" } },
    });
    assert.equal(agyPostFail.out, "{}");
    const agyLoaded = stateMod.loadHarnessState(agyId, workDir, { harnessDir });
    assert.equal(agyLoaded.lastTest?.passed, false, "Antigravity ev.error must record lastTest.passed=false");
    assert.equal(agyLoaded.lastTest?.exitCode, 1, "Antigravity ev.error must record exitCode=1");
  }

  console.log("5. Cursor adapter: unscoped pass continues, acceptance pass allows");
  {
    const cursorHook = path.join(root, "plugins", "z-token", "scripts", "cursor-hook.mjs");
    const cid = "cursor-e2e-1";
    const cursorDir = path.join(tmp, "cursor-repo");
    fs.mkdirSync(cursorDir, { recursive: true });
    fs.writeFileSync(path.join(cursorDir, "package.json"), JSON.stringify({ name: "cursor-sample" }));
    fs.writeFileSync(path.join(cursorDir, "OrderService.js"), "export const n = 1;\n");

    const edited = runHook(cursorHook, [], {
      hook_event_name: "afterFileEdit",
      conversation_id: cid,
      workspace_roots: [cursorDir],
      cwd: cursorDir,
      file_path: path.join(cursorDir, "OrderService.js"),
      edits: [{ old_string: "1", new_string: "2" }],
    });
    assert.equal(edited.out, "{}");

    const anon = runHook(cursorHook, [], {
      hook_event_name: "afterFileEdit",
      workspace_roots: [cursorDir],
      cwd: cursorDir,
      file_path: path.join(cursorDir, "OrderService.js"),
      edits: [{ old_string: "2", new_string: "3" }],
    });
    assert.equal(anon.out, "{}");
    const orphan = stateMod.loadHarnessState(stateMod.workspaceKey(cursorDir), cursorDir, { harnessDir });
    assert.deepEqual(orphan.dirtyFiles, {}, "events without conversation_id must not write the workspace-keyed state");

    runHook(cursorHook, [], {
      hook_event_name: "afterShellExecution",
      conversation_id: cid,
      cwd: cursorDir,
      workspace_roots: [cursorDir],
      command: "npm test",
      output: "PASS 4 tests",
    });
    const blocked = runHook(
      cursorHook,
      [],
      { hook_event_name: "stop", conversation_id: cid, cwd: cursorDir, status: "completed", loop_count: 0 },
      { Z_HARNESS_STOP_MODE: "enforce" }
    );
    const blockedJson = JSON.parse(blocked.out);
    assert.ok(blockedJson.followup_message?.includes("UNSCOPED_EVIDENCE"), blocked.out);

    fs.writeFileSync(
      path.join(cursorDir, ".zero-token.json"),
      JSON.stringify({ harness: { acceptance: [{ id: "tests", cmd: "npm test" }] } })
    );
    runHook(cursorHook, [], {
      hook_event_name: "afterShellExecution",
      conversation_id: cid,
      cwd: cursorDir,
      workspace_roots: [cursorDir],
      command: "npm test",
      output: "PASS 4 tests",
    });
    const allowed = runHook(
      cursorHook,
      [],
      { hook_event_name: "stop", conversation_id: cid, cwd: cursorDir, status: "completed", loop_count: 1 },
      { Z_HARNESS_STOP_MODE: "enforce" }
    );
    assert.equal(allowed.out, "{}");

    const other = stateMod.loadHarnessState("cursor-other", cursorDir, { harnessDir });
    assert.deepEqual(other.dirtyFiles, {}, "a second conversation must not see the first conversation's edits");
  }

  console.log("5. Path-scoped acceptance & git clean dirtyFiles pruning");
  {
    let scoped = stateMod.createEmptyState("conv-path-scope", workDir);
    stateMod.mergeAcceptance(scoped, [
      { id: "crew", cmd: "node --test plugins/z-crew/test/*.mjs", paths: ["plugins/z-crew/**"] },
      { id: "craft", cmd: "node test/craft-test.mjs", paths: ["plugins/z-craft/**"] },
    ]);
    scoped = stateMod.recordEditEvent(scoped, "plugins/z-crew/a.mjs", workDir, 100);
    scoped = stateMod.recordEditEvent(scoped, "plugins/z-craft/b.mjs", workDir, 120);
    scoped = stateMod.recordTestEvent(scoped, {
      command: "node --test plugins/z-crew/test/*.mjs",
      passed: true,
      exitCode: 0,
      at: 200,
      treeHash: "abc1234",
    });
    assert.equal(scoped.contract.evidence.at(-1).treeHash, "abc1234");
    assert.equal(scoped.dirtyFiles["plugins/z-crew/a.mjs"], undefined, "matching scoped acceptance clears crew edit");
    assert.ok(scoped.dirtyFiles["plugins/z-craft/b.mjs"], "unrelated craft edit must stay dirty");

    const gitDir = path.join(tmp, "git-prune-repo");
    fs.mkdirSync(gitDir, { recursive: true });
    const git = (...args) => spawnSync("git", args, { cwd: gitDir, encoding: "utf8", windowsHide: true });
    git("init", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@local");
    fs.writeFileSync(path.join(gitDir, "committed.js"), "export const a = 1;\n");
    fs.writeFileSync(path.join(gitDir, "dirty.js"), "export const b = 1;\n");
    git("add", ".");
    git("commit", "-m", "init");
    fs.writeFileSync(path.join(gitDir, "dirty.js"), "export const b = 2;\n");

    let gitState = stateMod.createEmptyState("conv-git-prune", gitDir);
    gitState = stateMod.recordEditEvent(gitState, "committed.js", gitDir, 100);
    gitState = stateMod.recordEditEvent(gitState, "dirty.js", gitDir, 100);
    stateMod.saveHarnessState(gitState, { harnessDir });

    const runnerMod = await import(pathToFileURL(path.join(root, "packages", "z-runtime", "src", "harness-hook-runner.mjs")).href);
    const gate = runnerMod.runHarnessStop(
      {
        ...stateMod,
        ...gateMod,
        loadHarnessState: (id, c) => stateMod.loadHarnessState(id, c, { harnessDir }),
        saveHarnessState: (s) => stateMod.saveHarnessState(s, { harnessDir }),
        writeWorkspaceHandover: (c, p) => stateMod.writeWorkspaceHandover(c, p, { harnessDir }),
        clearWorkspaceHandover: (c) => stateMod.clearWorkspaceHandover(c, { harnessDir }),
        appendHarnessTrace: () => {},
        openProposals: () => [],
        evaluateProposals: () => null,
      },
      { harness: { stopGate: { mode: "warn" }, trace: { enabled: false } } },
      { sessionId: "conv-git-prune", cwd: gitDir }
    );
    assert.deepEqual(gate.untestedFiles, ["dirty.js"], "committed file must be pruned while uncommitted dirty.js remains");
  }

  console.log("PASS: all harness-test assertions succeeded.");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
