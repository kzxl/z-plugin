#!/usr/bin/env node
// Trial of the Cursor harness slice: installed hook command, Stop gate, acceptance evidence, session isolation.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hookScript = path.join(root, "plugins", "z-token", "scripts", "cursor-hook.mjs");
const hooksJson = JSON.parse(fs.readFileSync(path.join(root, ".cursor", "hooks.json"), "utf8"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "z-cursor-trial-"));
const harnessDir = path.join(tmp, "harness");
const workDir = path.join(tmp, "repo");
fs.mkdirSync(harnessDir, { recursive: true });
fs.mkdirSync(workDir, { recursive: true });
fs.writeFileSync(path.join(workDir, "package.json"), JSON.stringify({ name: "trial-app" }));
fs.writeFileSync(path.join(workDir, "OrderService.js"), "export const n = 1;\n");

const findings = [];
function note(ok, name, detail) {
  findings.push({ ok, name, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function runHook(payload, env = {}) {
  const res = spawnSync(process.execPath, [hookScript], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: 15000,
    cwd: workDir,
    env: { ...process.env, Z_HARNESS_DIR: harnessDir, ...env },
  });
  let json = null;
  const out = (res.stdout || "").trim();
  try {
    json = out ? JSON.parse(out) : {};
  } catch {
    json = { _raw: out };
  }
  return { status: res.status, out, json, err: (res.stderr || "").trim() };
}

function edit(conversationId, file = "OrderService.js") {
  return runHook({
    hook_event_name: "afterFileEdit",
    conversation_id: conversationId,
    cwd: workDir,
    workspace_roots: [workDir],
    file_path: path.join(workDir, file),
    edits: [{ old_string: "1", new_string: "2" }],
  });
}

function shell(conversationId, command, output) {
  return runHook({
    hook_event_name: "afterShellExecution",
    conversation_id: conversationId,
    cwd: workDir,
    workspace_roots: [workDir],
    command,
    output,
    duration: 20,
    sandbox: false,
  });
}

function stop(conversationId, loopCount = 0, env = {}) {
  return runHook(
    {
      hook_event_name: "stop",
      conversation_id: conversationId,
      cwd: workDir,
      workspace_roots: [workDir],
      status: "completed",
      loop_count: loopCount,
    },
    env
  );
}

try {
  console.log("Cursor harness trial");
  console.log(`workDir ${workDir}`);

  const installed = hooksJson.hooks?.stop?.[0]?.command || "";
  const boot = spawnSync(installed, {
    input: JSON.stringify({
      hook_event_name: "sessionStart",
      conversation_id: "boot",
      session_id: "boot",
      cwd: workDir,
      workspace_roots: [workDir],
      is_background_agent: false,
      composer_mode: "agent",
    }),
    encoding: "utf8",
    timeout: 15000,
    cwd: root, // Cursor runs project hooks from the project root
    shell: true,
    env: { ...process.env, Z_HARNESS_DIR: harnessDir },
  });
  const bootOut = (boot.stdout || "").trim();
  let bootJson = null;
  try {
    bootJson = JSON.parse(bootOut);
  } catch {}
  note(boot.status === 0 && bootJson && typeof bootJson === "object", "installed stop command starts", boot.status === 0 ? bootOut : boot.stderr || bootOut);

  const edited = edit("conv-a");
  note(edited.out === "{}", "afterFileEdit records quietly", edited.out);

  const untested = stop("conv-a", 0, { Z_HARNESS_STOP_MODE: "enforce" });
  note(
    Boolean(untested.json?.followup_message?.includes("UNTESTED_EDITS")),
    "stop after an edit asks the agent to verify",
    untested.json?.followup_message || untested.out
  );

  shell("conv-a", "node test/harness-test.mjs", "PASS 41 tests");
  const unscoped = stop("conv-a", 1, { Z_HARNESS_STOP_MODE: "enforce" });
  const unscopedMsg = unscoped.json?.followup_message || "";
  note(
    unscopedMsg.includes("UNSCOPED_EVIDENCE"),
    "a green command outside the acceptance regex is recorded and still blocks stop",
    unscopedMsg || unscoped.out
  );

  fs.writeFileSync(
    path.join(workDir, ".zero-token.json"),
    JSON.stringify({ harness: { acceptance: [{ id: "tests", cmd: "npm test" }] } })
  );
  shell("conv-a", "npm test", "PASS 41 tests");
  const cleared = stop("conv-a", 0, { Z_HARNESS_STOP_MODE: "enforce" });
  note(cleared.out === "{}", "npm test matching acceptance lets the agent stop", cleared.out);

  edit("conv-b");
  const other = stop("conv-b", 0, { Z_HARNESS_STOP_MODE: "enforce" });
  note(
    Boolean(other.json?.followup_message?.includes("UNTESTED_EDITS")),
    "a second chat does not inherit the first chat's proof",
    other.json?.followup_message || other.out
  );

  edit("conv-loop");
  const blocked = [];
  for (let i = 0; i < 3; i++) blocked.push(stop("conv-loop", i, { Z_HARNESS_STOP_MODE: "enforce" }));
  note(Boolean(blocked[0].json?.followup_message), "enforce block 1 returns a follow-up", blocked[0].out);
  note(Boolean(blocked[1].json?.followup_message), "enforce block 2 returns a follow-up", blocked[1].out);
  note(blocked[2].out === "{}", "the third stop releases instead of looping forever", blocked[2].out);

  const started = runHook({
    hook_event_name: "sessionStart",
    conversation_id: "conv-c",
    session_id: "conv-c",
    cwd: workDir,
    workspace_roots: [workDir],
    is_background_agent: false,
    composer_mode: "agent",
  });
  note(
    Boolean(started.json?.additional_context?.includes("Handover:")),
    "the next session sees the pending handover",
    started.json?.additional_context || started.out
  );

  edit("conv-d");
  shell("conv-d", "npm test", "");
  const emptyOut = stop("conv-d", 0, { Z_HARNESS_STOP_MODE: "enforce" });
  note(
    Boolean(emptyOut.json?.followup_message?.includes("UNTESTED_EDITS")),
    "npm test with empty shell output does not count as proof",
    emptyOut.json?.followup_message || emptyOut.out
  );

  shell("conv-d", "npm test", "Error: connection reset");
  const vagueFail = stop("conv-d", 1, { Z_HARNESS_STOP_MODE: "enforce" });
  note(
    Boolean(vagueFail.json?.followup_message?.includes("FAILING_TESTS")),
    "shell text with no pass or fail marker keeps the gate shut",
    vagueFail.json?.followup_message || vagueFail.out
  );

  edit("conv-e");
  const warned = stop("conv-e", 0, { Z_HARNESS_STOP_MODE: "warn" });
  note(
    Boolean(warned.json?.followup_message?.includes("UNTESTED_EDITS")),
    "warn mode tells the agent once",
    warned.json?.followup_message || warned.out
  );
  const warnedAgain = stop("conv-e", 1, { Z_HARNESS_STOP_MODE: "warn" });
  note(warnedAgain.out === "{}", "the second warn stop is allowed", warnedAgain.out);

  fs.writeFileSync(
    path.join(workDir, ".zero-token.json"),
    JSON.stringify({
      harness: {
        stopGate: { mode: "enforce", maxBlocks: 2 },
        acceptance: [{ id: "tests", cmd: "npm test" }],
      },
    })
  );
  const outside = path.join(tmp, "not-the-repo");
  fs.mkdirSync(outside, { recursive: true });
  const misplaced = spawnSync(process.execPath, [hookScript], {
    input: JSON.stringify({
      hook_event_name: "afterFileEdit",
      conversation_id: "conv-cwd",
      workspace_roots: [workDir],
      file_path: path.join(workDir, "OrderService.js"),
      edits: [{ old_string: "1", new_string: "2" }],
    }),
    encoding: "utf8",
    timeout: 15000,
    cwd: outside,
    env: { ...process.env, Z_HARNESS_DIR: harnessDir, Z_HARNESS_STOP_MODE: "" },
  });
  note(misplaced.status === 0 && (misplaced.stdout || "").trim() === "{}", "edit from a foreign hook cwd still records", misplaced.stdout || misplaced.stderr);
  const rooted = spawnSync(process.execPath, [hookScript], {
    input: JSON.stringify({
      hook_event_name: "stop",
      conversation_id: "conv-cwd",
      status: "completed",
      loop_count: 0,
      workspace_roots: [workDir],
    }),
    encoding: "utf8",
    timeout: 15000,
    cwd: outside,
    env: { ...process.env, Z_HARNESS_DIR: harnessDir, Z_HARNESS_STOP_MODE: "" },
  });
  const rootedMsg = (() => {
    try {
      return JSON.parse((rooted.stdout || "").trim()).followup_message || "";
    } catch {
      return rooted.stdout || "";
    }
  })();
  note(
    rootedMsg.includes("OrderService.js") && rootedMsg.includes("block 1/2") && !rootedMsg.includes("Next stop is allowed"),
    "workspace config applies when the hook cwd is not the repo",
    rootedMsg
  );

  if (process.platform === "win32") {
    const cursorStyle = (p) => "/" + p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d) => `${d.toLowerCase()}:`);
    const rootStyle = cursorStyle(workDir);
    const fileStyle = cursorStyle(path.join(workDir, "OrderService.js"));
    const sid = "conv-win-root";
    const winEdit = spawnSync(process.execPath, [hookScript], {
      input: JSON.stringify({
        hook_event_name: "afterFileEdit",
        conversation_id: sid,
        workspace_roots: [rootStyle],
        file_path: fileStyle,
        edits: [{ old_string: "1", new_string: "2" }],
      }),
      encoding: "utf8",
      timeout: 15000,
      cwd: outside,
      env: { ...process.env, Z_HARNESS_DIR: harnessDir, Z_HARNESS_STOP_MODE: "" },
    });
    const winStop = spawnSync(process.execPath, [hookScript], {
      input: JSON.stringify({
        hook_event_name: "stop",
        conversation_id: sid,
        status: "completed",
        loop_count: 0,
        workspace_roots: [rootStyle],
      }),
      encoding: "utf8",
      timeout: 15000,
      cwd: outside,
      env: { ...process.env, Z_HARNESS_DIR: harnessDir, Z_HARNESS_STOP_MODE: "" },
    });
    let winMsg = "";
    try {
      winMsg = JSON.parse((winStop.stdout || "").trim()).followup_message || "";
    } catch {}
    note(winEdit.status === 0, "Cursor-style `/e:/...` roots do not crash the hook", winEdit.stderr);
    note(
      winMsg.includes("untested edits: OrderService.js") &&
        !winMsg.includes(":/") &&
        winMsg.includes("block 1/2") &&
        !winMsg.includes("Next stop is allowed"),
      "Cursor-style `/e:/...` roots resolve to the repo with relative paths and its enforce config",
      winMsg
    );
  }

  // Permission hooks: Cursor blocks the action when the reply lacks a valid `permission`.
  const permission = (payload) => {
    const res = spawnSync(process.execPath, [hookScript], {
      input: JSON.stringify({ conversation_id: "conv-pre", cwd: workDir, workspace_roots: [workDir], ...payload }),
      encoding: "utf8",
      timeout: 15000,
      cwd: workDir,
      env: { ...process.env, Z_HARNESS_DIR: harnessDir },
    });
    let json = null;
    try {
      json = JSON.parse((res.stdout || "").trim());
    } catch {}
    return { json, raw: (res.stdout || "").trim(), status: res.status };
  };

  const stage = permission({ hook_event_name: "beforeShellExecution", command: "git add -A", sandbox: false });
  note(stage.json?.permission === "deny", "beforeShellExecution denies `git add -A`", stage.raw);

  const secretShell = permission({ hook_event_name: "beforeShellExecution", command: "cat .env", sandbox: false });
  note(secretShell.json?.permission === "deny", "beforeShellExecution denies `cat .env`", secretShell.raw);

  const plain = permission({ hook_event_name: "beforeShellExecution", command: "git status", sandbox: false });
  note(plain.json?.permission === "allow" && !plain.json?.agent_message, "beforeShellExecution allows `git status` silently", plain.raw);

  const grep = permission({ hook_event_name: "beforeShellExecution", command: "grep -rn needle .", sandbox: false });
  note(
    grep.json?.permission === "allow" && Boolean(grep.json?.agent_message),
    "unbounded recursive grep is allowed with a warning for the agent (default guard mode is warn)",
    grep.raw
  );

  const secretRead = permission({ hook_event_name: "beforeReadFile", file_path: path.join(workDir, ".env"), content: "KEY=1", attachments: [] });
  note(secretRead.json?.permission === "deny", "beforeReadFile denies a real .env file", secretRead.raw);

  const normalRead = permission({
    hook_event_name: "beforeReadFile",
    file_path: path.join(workDir, "OrderService.js"),
    content: "x",
    attachments: [],
  });
  note(normalRead.json?.permission === "allow", "beforeReadFile allows an ordinary source file", normalRead.raw);

  const templateRead = permission({
    hook_event_name: "beforeReadFile",
    file_path: path.join(workDir, ".env.example"),
    content: "KEY=",
    attachments: [],
  });
  note(templateRead.json?.permission === "allow", "beforeReadFile allows .env.example", templateRead.raw);

  const badCwd = permission({
    hook_event_name: "beforeShellExecution",
    command: "echo hi",
    cwd: path.join(tmp, "does", "not", "exist"),
    workspace_roots: [],
    sandbox: false,
  });
  note(badCwd.status === 0 && badCwd.json?.permission === "allow", "a missing workspace still yields a valid allow", badCwd.raw);

  const failed = findings.filter((item) => !item.ok);
  console.log("");
  console.log(`${findings.length - failed.length}/${findings.length} trial checks passed`);
  assert.equal(failed.length, 0, failed.map((item) => item.name).join("; "));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
