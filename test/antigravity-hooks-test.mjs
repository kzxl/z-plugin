#!/usr/bin/env node
// Antigravity native hook contract, single-process hook consolidation, installer, and workspace guard tests.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { detectDestructiveGitCommand } from "../plugins/z-gate/scripts/git-guard.mjs";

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

  // read_file on .env -> deny; .env.example -> allow
  const envReadDeny = parseJson(runHook(unifiedHookScript, ["pre"], {
    hookEventName: "PreToolUse",
    conversationId: "conv-env-read-1",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: { id: "toolu_env_r1", name: "read_file", args: { Path: path.join(tmp, ".env") } },
  }).out, "read_file .env deny");
  assert.equal(envReadDeny.decision, "deny");
  assert.ok(envReadDeny.reason.includes("R_SEC"));

  const envExampleRead = parseJson(runHook(unifiedHookScript, ["pre"], {
    hookEventName: "PreToolUse",
    conversationId: "conv-env-read-2",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: { id: "toolu_env_r2", name: "read_file", args: { Path: path.join(tmp, ".env.example") } },
  }).out, "read_file .env.example allow");
  assert.equal(envExampleRead.decision, "allow");

  // Destructive irreversible git commands (direct + PowerShell/Bash/cmd wrappers)
  const destructiveDenyCmds = [
    ["git reset --hard", "git reset --hard"],
    ["git -C subdir reset --hard HEAD~1", "git -C subdir reset --hard HEAD~1"],
    ["git clean -fd", "git clean -fd"],
    ["git clean -fdx", "git clean -fdx"],
    ["git clean --force", "git clean --force"],
    ["git push --force origin main", "git push --force origin main"],
    ["git push -f origin feat/x", "git push -f origin feat/x"],
    ["git push --force-with-lease origin main", "git push --force-with-lease origin main"],
    ["git push origin +HEAD:main", "git push origin +HEAD:main"],
    ["git checkout -- .", "git checkout -- ."],
    ["git checkout .", "git checkout ."],
    ["git restore .", "git restore ."],
    ["git restore --worktree .", "git restore --worktree ."],
    ["git restore -SW .", "git restore -SW ."],
    ["pwsh wrapped reset --hard", 'pwsh -NoProfile -Command "git reset --hard HEAD"'],
    ["powershell wrapped clean -fd", "powershell -Command 'git clean -fd'"],
    ["bash wrapped force push", "bash -lc 'git push -f origin main'"],
    ["sh wrapped checkout -- .", 'sh -c "git status && git checkout -- ."'],
    ["cmd wrapped restore .", 'cmd /c "git restore ."'],
    ["inline env override cannot bypass", "Z_GATE_ALLOW_DESTRUCTIVE=1 git reset --hard"],
  ];
  for (const [idx, [label, cmdLine]] of destructiveDenyCmds.entries()) {
    assert.ok(detectDestructiveGitCommand(cmdLine)?.includes("R_GIT"), `unit deny missing R_GIT: ${label}`);
    const hookRes = parseJson(runHook(unifiedHookScript, ["pre"], {
      hookEventName: "PreToolUse",
      conversationId: `conv-destr-deny-${idx}`,
      workspacePaths: [tmp],
      cwd: tmp,
      toolCall: { id: `toolu_destr_d_${idx}`, name: "run_command", args: { CommandLine: cmdLine } },
    }).out, label);
    assert.equal(hookRes.decision, "deny", `${label} must return decision: deny`);
    assert.ok(hookRes.reason?.includes("R_GIT"), `${label} deny reason must cite R_GIT`);
  }

  const destructiveSafeCmds = [
    ["git clean -nd", "git clean -nd"],
    ["git clean --dry-run -fd", "git clean --dry-run -fd"],
    ["git push --force-with-lease origin feat/safe-branch", "git push --force-with-lease origin feat/safe-branch"],
    ["git restore --staged .", "git restore --staged ."],
    ["git restore src/index.js", "git restore src/index.js"],
    ["git checkout -- src/index.js", "git checkout -- src/index.js"],
    ["git checkout -b feat/new", "git checkout -b feat/new"],
    ["git commit mentioning reset/clean", 'git commit -m "docs: guard git reset --hard and git clean -fd"'],
    ["echo mentioning reset --hard", 'echo "never run git reset --hard"'],
  ];
  for (const [idx, [label, cmdLine]] of destructiveSafeCmds.entries()) {
    assert.equal(detectDestructiveGitCommand(cmdLine), null, `unit allow false positive: ${label}`);
    const hookRes = parseJson(runHook(gitGuardScript, [], {
      hookEventName: "PreToolUse",
      conversationId: `conv-destr-allow-${idx}`,
      workspacePaths: [tmp],
      cwd: tmp,
      toolCall: { id: `toolu_destr_a_${idx}`, name: "run_command", args: { CommandLine: cmdLine } },
    }).out, label);
    assert.equal(hookRes.decision, "allow", `${label} must return decision: allow`);
  }

  const envOverrideRes = parseJson(runHook(unifiedHookScript, ["pre"], {
    hookEventName: "PreToolUse",
    conversationId: "conv-destr-override",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: { id: "toolu_destr_ov", name: "run_command", args: { CommandLine: "git reset --hard" } },
  }, { Z_GATE_ALLOW_DESTRUCTIVE: "1" }).out, "Z_GATE_ALLOW_DESTRUCTIVE=1 env override");
  assert.equal(envOverrideRes.decision, "allow", "explicit process env Z_GATE_ALLOW_DESTRUCTIVE=1 must allow");

  // Windows Get-ChildItem -Hidden -> deny
  const hiddenDeny = parseJson(runHook(unifiedHookScript, ["pre"], {
    hookEventName: "PreToolUse",
    conversationId: "conv-hidden-1",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: { id: "toolu_hidden_1", name: "run_command", args: { CommandLine: "Get-ChildItem -Hidden" } },
  }).out, "Get-ChildItem -Hidden deny");
  assert.equal(hiddenDeny.decision, "deny");

  // write_file Overwrite:true on settings.json -> ask; artifact path in \brain\ -> allow
  const overwriteAsk = parseJson(runHook(unifiedHookScript, ["pre"], {
    hookEventName: "PreToolUse",
    conversationId: "conv-ow-1",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: {
      id: "toolu_ow_1",
      name: "write_file",
      args: { TargetFile: path.join(tmp, "settings.json"), Overwrite: true },
    },
  }).out, "write_file Overwrite settings.json ask");
  assert.equal(overwriteAsk.decision, "ask");

  const overwriteArtifact = parseJson(runHook(unifiedHookScript, ["pre"], {
    hookEventName: "PreToolUse",
    conversationId: "conv-ow-2",
    workspacePaths: [tmp],
    cwd: tmp,
    toolCall: {
      id: "toolu_ow_2",
      name: "write_file",
      args: { TargetFile: path.join(tmp, "brain", "conv-1", "plan.md"), Overwrite: true },
    },
  }).out, "write_file Overwrite brain artifact allow");
  assert.equal(overwriteArtifact.decision, "allow");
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
    tokenHooks["z-token-guard"]?.Stop?.[0]?.command?.includes("unified-hook.mjs stop"),
    "z-token/hooks.json must invoke unified-hook.mjs stop in flat Antigravity Stop array"
  );
  assert.equal(
    tokenHooks["z-token-guard"]?.Stop?.[0]?.hooks,
    undefined,
    "z-token/hooks.json Stop must use flat handler objects without nested hooks wrapper"
  );
  const gateHooks = JSON.parse(fs.readFileSync(path.join(root, "plugins", "z-gate", "hooks.json"), "utf8"));
  assert.equal(gateHooks["z-gate-guard"]?.enabled, false, "z-gate/hooks.json must be disabled after consolidation");
  assert.equal(gateHooks["z-gate-guard"]?.PreToolUse?.length || 0, 0, "z-gate/hooks.json must not spawn a 2nd PreToolUse process");
  const brainHooks = JSON.parse(fs.readFileSync(path.join(root, "plugins", "z-brain", "hooks.json"), "utf8"));
  assert.ok(Array.isArray(brainHooks["z-brain-guard"]?.SessionStart) && brainHooks["z-brain-guard"].SessionStart.length > 0, "z-brain/hooks.json must keep SessionStart");
  assert.equal(brainHooks["z-brain-guard"]?.PostToolUse, undefined, "z-brain/hooks.json must omit duplicate PostToolUse handled by unified-hook");
  assert.equal(brainHooks["z-brain-guard"]?.Stop, undefined, "z-brain/hooks.json must omit duplicate Stop handled by unified-hook");

  // z-craft vibe-guard on Antigravity
  const craftHooks = JSON.parse(fs.readFileSync(path.join(root, "plugins", "z-craft", "hooks.json"), "utf8"));
  assert.equal(craftHooks["z-craft-guard"]?.enabled, true, "z-craft/hooks.json must be enabled");
  const vibeGuardScript = path.join(root, "plugins", "z-craft", "scripts", "vibe-guard.mjs");
  const sloppyTsx = path.join(tmp, "Sloppy.tsx");
  const cleanTsx = path.join(tmp, "Clean.tsx");
  fs.writeFileSync(sloppyTsx, 'export function Sloppy() {\n  return <div className="bg-[#ff00aa] shadow-2xl animate-bounce">Hi</div>;\n}\n');
  fs.writeFileSync(cleanTsx, 'export function Clean() {\n  return <div className="p-2 border border-border bg-card text-foreground">Ok</div>;\n}\n');

  const sloppyVibe = parseJson(runHook(vibeGuardScript, [], {
    hookEventName: "PostToolUse",
    workspacePaths: [tmp],
    toolCall: { id: "toolu_vg_1", name: "write_file", args: { TargetFile: sloppyTsx } },
  }).out, "vibe-guard sloppy .tsx");
  assert.ok(sloppyVibe.overwriteResult?.includes("Anti-Slop Alert"), "sloppy .tsx must return overwriteResult with Anti-Slop Alert");

  const errorVibe = parseJson(runHook(vibeGuardScript, [], {
    hookEventName: "PostToolUse",
    workspacePaths: [tmp],
    error: "edit failed",
    toolCall: { id: "toolu_vg_2", name: "write_file", args: { TargetFile: sloppyTsx } },
  }).out, "vibe-guard error passthrough");
  assert.deepEqual(errorVibe, {}, "vibe-guard must not overwrite tool errors");

  const cleanVibe = parseJson(runHook(vibeGuardScript, [], {
    hookEventName: "PostToolUse",
    workspacePaths: [tmp],
    toolCall: { id: "toolu_vg_3", name: "write_file", args: { TargetFile: cleanTsx } },
  }).out, "vibe-guard clean .tsx");
  assert.deepEqual(cleanVibe, {}, "clean .tsx must return {}");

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
