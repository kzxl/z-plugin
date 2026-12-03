#!/usr/bin/env node
// Antigravity native hook contract, single-process hook consolidation, installer, and workspace guard tests.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

const unifiedHookScript = path.join(root, "plugins", "z-token", "scripts", "unified-hook.mjs");
const guardScript = path.join(root, "plugins", "z-token", "scripts", "guard.mjs");
const gitGuardScript = path.join(root, "plugins", "z-gate", "scripts", "git-guard.mjs");
const sessionStartScript = path.join(root, "plugins", "z-brain", "scripts", "session-start.mjs");
const observeScript = path.join(root, "plugins", "z-brain", "scripts", "observe.mjs");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agy-hooks-test-"));
const dataDir = path.join(tmp, "data");
const bigFile = path.join(tmp, "Big.cs");
const smallFile = path.join(tmp, "Small.cs");
fs.writeFileSync(bigFile, "// pad\n".repeat(25000));
fs.writeFileSync(smallFile, "class A { void B() {} }\n");

function runHook(script, args, payload, env = {}) {
  const res = spawnSync(process.execPath, [script, ...args], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, TOKEN_DIET_DATA: dataDir, ...env },
  });
  return { out: (res.stdout || "").trim(), err: (res.stderr || "").trim(), status: res.status };
}

function parseJson(raw, label) {
  assert.ok(raw.length > 0, `${label}: expected JSON stdout, got empty string`);
  try {
    return JSON.parse(raw);
  } catch {
    assert.fail(`${label}: invalid JSON stdout: ${raw}`);
  }
}

console.log("1. Antigravity PreToolUse: unified-hook.mjs (default warn + opt-in deny + z-gate security)");
{
  const bigRead = {
    hookEventName: "PreToolUse",
    conversationId: "conv-guard-1",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: { id: "toolu_01", name: "read_file", args: { Path: bigFile } },
  };
  const rWarn = parseJson(runHook(unifiedHookScript, ["pre"], bigRead).out, "big read_file default warn");
  assert.equal(rWarn.decision, "allow", "default mode must allow big read_file with warning");
  assert.ok(rWarn.reason?.includes("zero-token warning"), "default mode must include warning reason");
  assert.equal(rWarn.hookSpecificOutput, undefined, "Antigravity output must not use Claude hookSpecificOutput");

  const rDeny = parseJson(
    runHook(unifiedHookScript, ["pre"], bigRead, { ZERO_TOKEN_GUARD_MODE: "deny" }).out,
    "big read_file opt-in deny"
  );
  assert.equal(rDeny.decision, "deny", "opt-in ZERO_TOKEN_GUARD_MODE=deny must deny big read_file");

  const smallRead = {
    hookEventName: "PreToolUse",
    conversationId: "conv-guard-2",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: { id: "toolu_02", name: "read_file", args: { Path: smallFile } },
  };
  const r2 = parseJson(runHook(unifiedHookScript, ["pre"], smallRead).out, "small read_file");
  assert.equal(r2.decision, "allow", "small read_file must return decision: allow");

  const badGrep = {
    hookEventName: "PreToolUse",
    conversationId: "conv-guard-3",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: { id: "toolu_03", name: "run_command", args: { CommandLine: "grep -rn OrderStatus ." } },
  };
  const r3Warn = parseJson(runHook(unifiedHookScript, ["pre"], badGrep).out, "unbounded grep warn");
  assert.equal(r3Warn.decision, "allow", "default mode must allow grep -rn with warning");
  assert.ok(r3Warn.reason?.includes("zero-token warning"), "grep -rn warning must explain why");

  const r3Deny = parseJson(
    runHook(unifiedHookScript, ["pre"], badGrep, { ZERO_TOKEN_GUARD_MODE: "deny" }).out,
    "unbounded grep deny"
  );
  assert.equal(r3Deny.decision, "deny", "opt-in deny must block unbounded grep -rn");

  const bareDiff = {
    hookEventName: "PreToolUse",
    conversationId: "conv-guard-diff",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: { id: "toolu_diff", name: "run_command", args: { CommandLine: "git diff" } },
  };
  const rDiffWarn = parseJson(runHook(unifiedHookScript, ["pre"], bareDiff).out, "bare git diff warn");
  assert.equal(rDiffWarn.decision, "allow", "default mode must allow bare git diff with warning");
  assert.ok(rDiffWarn.reason?.includes("zero-token warning"), "bare git diff warning must include reason");

  const okGrep = {
    hookEventName: "PreToolUse",
    conversationId: `conv-loop-${Date.now()}`,
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: { id: "toolu_04", name: "run_command", args: { CommandLine: "grep -rn -m 5 OrderStatus ." } },
  };
  assert.equal(parseJson(runHook(unifiedHookScript, ["pre"], okGrep).out, "loop 1").decision, "allow");
  assert.equal(parseJson(runHook(unifiedHookScript, ["pre"], okGrep).out, "loop 2").decision, "allow");
  const loop3 = parseJson(
    runHook(unifiedHookScript, ["pre"], okGrep, { ZERO_TOKEN_GUARD_MODE: "deny" }).out,
    "loop 3 deny"
  );
  assert.equal(loop3.decision, "deny", "3rd identical Antigravity call must be denied when mode=deny");
  assert.ok(loop3.reason.toLowerCase().includes("3 times"), `expected loop reason, got: ${loop3.reason}`);

  // Direct guard.mjs parity check
  const gDirect = parseJson(runHook(guardScript, [], bigRead).out, "guard.mjs default warn");
  assert.equal(gDirect.decision, "allow", "guard.mjs default mode must allow with warning");
}

console.log("2. Antigravity PreToolUse: z-gate security rules inside unified-hook.mjs + git-guard.mjs");
{
  const lazyStage = {
    hookEventName: "PreToolUse",
    conversationId: "conv-gate-1",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: { id: "toolu_10", name: "run_command", args: { CommandLine: "git add -A" } },
  };
  const g1 = parseJson(runHook(unifiedHookScript, ["pre"], lazyStage).out, "unified git add -A");
  assert.equal(g1.decision, "deny", "git add -A must STILL be denied in single-process unified-hook");
  assert.ok(g1.reason.includes("R_GIT"), "deny reason must cite R_GIT");

  const safeCmd = {
    hookEventName: "PreToolUse",
    conversationId: "conv-gate-2",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: { id: "toolu_11", name: "run_command", args: { CommandLine: "git status" } },
  };
  const g2 = parseJson(runHook(unifiedHookScript, ["pre"], safeCmd).out, "git status");
  assert.equal(g2.decision, "allow", "git status must return decision: allow");

  const secretLeakCmds = [
    ["cat ~/.env", "cat ~/.env"],
    ["Get-Content .env.local", "Get-Content .env.local"],
    ["echo $OPENAI_API_KEY", "echo $OPENAI_API_KEY"],
    ["printenv", "printenv"],
  ];
  for (const [idx, [label, cmdLine]] of secretLeakCmds.entries()) {
    const res = parseJson(runHook(unifiedHookScript, ["pre"], {
      hookEventName: "PreToolUse",
      conversationId: `conv-sec-deny-${idx}`,
      workspacePaths: [tmp],
      cwd: tmp,
      toolCall: { id: `toolu_sec_d_${idx}`, name: "run_command", args: { CommandLine: cmdLine } },
    }).out, label);
    assert.equal(res.decision, "deny", `${label} must return decision: deny in unified-hook`);
    assert.ok(res.reason.includes("R_SEC"), `${label} deny reason must cite R_SEC`);
  }

  const secretSafeCmds = [
    ["quiet grep .env", 'grep -sq "^OPENAI_API_KEY=" ~/.env'],
    ["Select-String -Quiet .env", 'Select-String -Path .env -Pattern "^API_KEY=" -Quiet'],
    ["cat .env.example", "cat .env.example"],
  ];
  for (const [idx, [label, cmdLine]] of secretSafeCmds.entries()) {
    const res = parseJson(runHook(gitGuardScript, [], {
      hookEventName: "PreToolUse",
      conversationId: `conv-sec-allow-${idx}`,
      workspacePaths: [tmp],
      cwd: tmp,
      toolCall: { id: `toolu_sec_a_${idx}`, name: "run_command", args: { CommandLine: cmdLine } },
    }).out, label);
    assert.equal(res.decision, "allow", `${label} must return decision: allow`);
  }
}

console.log("3. Antigravity SessionStart & PostToolUse: z-brain");
{
  const sessionPayload = {
    hookEventName: "SessionStart",
    conversationId: "conv-session-1",
    workspacePaths: [root],
  };
  const sOut = parseJson(runHook(sessionStartScript, [], sessionPayload).out, "session-start");
  assert.equal(sOut.hookSpecificOutput, undefined, "SessionStart must not return Claude hookSpecificOutput on Antigravity");
  if (sOut.injectSteps) {
    assert.ok(Array.isArray(sOut.injectSteps), "injectSteps must be array");
    assert.equal(typeof sOut.injectSteps[0]?.systemMessage?.systemMessage, "string", "injectSteps[0].systemMessage.systemMessage must be string");
  }

  const editPayload = {
    hookEventName: "PostToolUse",
    conversationId: "conv-obs-1",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: {
      id: "toolu_20",
      name: "edit_file",
      args: { Path: smallFile, Target: "void B()", Replacement: "void C()" },
    },
  };
  const oRes = runHook(observeScript, ["record"], editPayload);
  assert.equal(oRes.status, 0);
  const oJson = parseJson(oRes.out, "observe record");
  assert.deepEqual(oJson, {}, "Antigravity PostToolUse must output {}");
}

console.log("4. Workspace guard & edit-observer Antigravity keys");
{
  const { resolveWorkspace, isNonProjectSystemDir } = await import("../plugins/z-brain/scripts/lib/workspace.mjs");
  const { normalizeHookEvent } = await import("../plugins/z-brain/scripts/lib/edit-observer.mjs");

  const prevEnv = process.env.ZBRAIN_WORKSPACE;
  process.env.ZBRAIN_WORKSPACE = ".";
  try {
    const resolved = resolveWorkspace(tmp);
    assert.equal(path.resolve(resolved), path.resolve(tmp), 'ZBRAIN_WORKSPACE="." must not override explicit cwd');
  } finally {
    if (prevEnv === undefined) delete process.env.ZBRAIN_WORKSPACE;
    else process.env.ZBRAIN_WORKSPACE = prevEnv;
  }

  assert.equal(isNonProjectSystemDir("C:\\Users\\phong.vo\\AppData\\Local\\Programs\\antigravity"), true, "IDE install dir must be rejected");
  assert.equal(isNonProjectSystemDir(root), false, "real git repo must be allowed");

  const norm = normalizeHookEvent({
    hookEventName: "PostToolUse",
    workspacePaths: [tmp],
    toolCall: { name: "edit_file", args: { Path: smallFile, Target: "oldVal", Replacement: "newVal" } },
  });
  assert.equal(norm.host, "antigravity");
  assert.equal(norm.oldString, "oldVal", "Target must map to oldString");
  assert.equal(norm.content, "newVal", "Replacement must map to content");
}

console.log("5. Single-process hooks consolidation, MCP config, & installer hygiene");
{
  for (const pName of ["z-brain", "z-mind", "z-token"]) {
    const mcp = JSON.parse(fs.readFileSync(path.join(root, "plugins", pName, "mcp_config.json"), "utf8"));
    const env = mcp.mcpServers?.[pName]?.env || {};
    for (const [k, v] of Object.entries(env)) {
      assert.notEqual(v, ".", `${pName}/mcp_config.json must not hardcode ${k}="."`);
    }
  }

  const tokenHooks = JSON.parse(fs.readFileSync(path.join(root, "plugins", "z-token", "hooks.json"), "utf8"));
  assert.ok(
    tokenHooks["z-token-guard"]?.PreToolUse?.[0]?.hooks?.[0]?.command?.includes("unified-hook.mjs pre"),
    "z-token/hooks.json must invoke unified-hook.mjs pre"
  );
  assert.ok(
    tokenHooks["z-token-guard"]?.PostToolUse?.[0]?.hooks?.[0]?.command?.includes("unified-hook.mjs post"),
    "z-token/hooks.json must invoke unified-hook.mjs post"
  );
  assert.ok(
    tokenHooks["z-token-guard"]?.Stop?.[0]?.hooks?.[0]?.command?.includes("unified-hook.mjs stop"),
    "z-token/hooks.json must invoke unified-hook.mjs stop"
  );
  const gateHooks = JSON.parse(fs.readFileSync(path.join(root, "plugins", "z-gate", "hooks.json"), "utf8"));
  assert.equal(gateHooks["z-gate-guard"]?.enabled, false, "z-gate/hooks.json must be disabled after consolidation");
  assert.equal(gateHooks["z-gate-guard"]?.PreToolUse?.length || 0, 0, "z-gate/hooks.json must not spawn a 2nd PreToolUse process");
  const brainHooks = JSON.parse(fs.readFileSync(path.join(root, "plugins", "z-brain", "hooks.json"), "utf8"));
  const brainPostMatchers = (brainHooks["z-brain-guard"]?.PostToolUse || []).map((g) => g.matcher).join("|");
  assert.ok(!brainPostMatchers.includes("run_command"), "z-brain/hooks.json must not hook run_command");

  const installPs1 = fs.readFileSync(path.join(root, "install.ps1"), "utf8");
  assert.ok(
    !installPs1.includes("$mcp.mcpServers | Add-Member -MemberType NoteProperty -Name $p"),
    "install.ps1 must not duplicate plugin MCP servers into global mcp_config.json"
  );
  assert.ok(installPs1.includes("$LASTEXITCODE"), "install.ps1 must check $LASTEXITCODE for robocopy and npm link");
  assert.ok(installPs1.includes("Write-Utf8NoBom"), "install.ps1 must write JSON configs without BOM");
  assert.ok(installPs1.includes('[string]$Target = "antigravity"'), "install.ps1 must default to Antigravity only");
  assert.ok(installPs1.includes("[switch]$IncludeExtensions"), "install.ps1 must make extensions opt-in");
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log("\nall Antigravity hook & plugin contract tests passed!");
