#!/usr/bin/env node
// Guard/loop-breaker regression test (default warn mode + opt-in deny mode).

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const guard = path.join(root, "plugins", "z-token", "scripts", "guard.mjs");
const unifiedHook = path.join(root, "plugins", "z-token", "scripts", "unified-hook.mjs");
const loopBreaker = path.join(root, "plugins", "z-token", "scripts", "loop-breaker.mjs");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zero-token-test-"));
const dataDir = path.join(tmp, "data");
process.env.TOKEN_DIET_DATA = dataDir;
const big = path.join(tmp, "Big.cs");
const big2 = path.join(tmp, "Big2.cs");
const small = path.join(tmp, "Small.cs");
const minified = path.join(tmp, "bundle.min.js");
fs.writeFileSync(big, "// pad\n".repeat(20000)); // ~120 KB
fs.writeFileSync(big2, "// pad\n".repeat(20000)); // ~120 KB
fs.writeFileSync(small, "class A { void B() {} }\n");
fs.writeFileSync(minified, "var a=1;".repeat(7000)); // ~49 KB, one line

let failures = 0;
function check(name, cond, detail = "") {
  if (cond) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function run(script, payload, env = {}, args = []) {
  const res = spawnSync(process.execPath, [script, ...args], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, TOKEN_DIET_DATA: dataDir, ...env },
  });
  return { out: (res.stdout || "").trim(), err: (res.stderr || "").trim(), status: res.status };
}

const read = (file, extra = {}) => ({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: file, ...extra }, cwd: root, session_id: "test" });
const readFile = (file, extra = {}) => ({ hook_event_name: "PreToolUse", tool_name: "read_file", tool_input: { Path: file, ...extra }, cwd: root, session_id: "test" });
const bash = (command) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: root, session_id: "test" });
const runCommand = (command) => ({ hook_event_name: "PreToolUse", tool_name: "run_command", tool_input: { CommandLine: command }, cwd: root, session_id: "test" });

const denyEnv = { ZERO_TOKEN_GUARD_MODE: "deny" };

console.log("guard: default warn mode (non-blocking)");
{
  const wRead = JSON.parse(run(guard, read(big)).out || "{}");
  check("default large Read -> allow + additionalContext warning", wRead.hookSpecificOutput?.permissionDecision === "allow" && wRead.hookSpecificOutput?.additionalContext?.includes("zero-token warning"));

  const wGrep = JSON.parse(run(guard, bash("grep -rn OrderStatus .")).out || "{}");
  check("default grep -rn -> allow + additionalContext warning", wGrep.hookSpecificOutput?.permissionDecision === "allow" && wGrep.hookSpecificOutput?.additionalContext?.includes("zero-token warning"));

  const wDiff = JSON.parse(run(guard, bash("git diff")).out || "{}");
  check("default git diff bare -> allow + additionalContext warning", wDiff.hookSpecificOutput?.permissionDecision === "allow" && wDiff.hookSpecificOutput?.additionalContext?.includes("zero-token warning"));

  const wLog = JSON.parse(run(guard, bash("git log -p")).out || "{}");
  check("default git log -p -> allow + additionalContext warning", wLog.hookSpecificOutput?.permissionDecision === "allow" && wLog.hookSpecificOutput?.additionalContext?.includes("zero-token warning"));

  const wDir = JSON.parse(run(guard, runCommand("Get-ChildItem -Recurse")).out || "{}");
  check("default Get-ChildItem -Recurse -> allow + additionalContext warning", wDir.hookSpecificOutput?.permissionDecision === "allow" && wDir.hookSpecificOutput?.additionalContext?.includes("zero-token warning"));

  const wCat = JSON.parse(run(guard, bash(`cat "${big}"`)).out || "{}");
  check("default cat large file -> allow + additionalContext warning", wCat.hookSpecificOutput?.permissionDecision === "allow" && wCat.hookSpecificOutput?.additionalContext?.includes("zero-token warning"));

  const wUnified = JSON.parse(run(unifiedHook, bash("git diff"), {}, ["pre"]).out || "{}");
  check("unified-hook pre default git diff -> allow + warning", wUnified.hookSpecificOutput?.permissionDecision === "allow" && wUnified.hookSpecificOutput?.additionalContext?.includes("zero-token warning"));
}

console.log("guard: opt-in deny mode (Read & Bash)");
check("large file, no limit -> deny", run(guard, read(big), denyEnv).out.includes("deny"));
check("large file, limit=99999 -> deny", run(guard, read(big, { limit: 99999 }), denyEnv).out.includes("deny"));
check("large file, limit=200 -> allow", run(guard, read(big, { limit: 200 }), denyEnv).out === "");
check("small file, limit=99999 -> allow", run(guard, read(small, { limit: 99999 }), denyEnv).out === "");
check("antigravity read_file: large file, no range -> deny", run(guard, readFile(big), denyEnv).out.includes("deny"));
check("antigravity read_file: large file, range=1000 -> deny", run(guard, readFile(big, { StartLine: 1, EndLine: 1000 }), denyEnv).out.includes("deny"));
check("antigravity read_file: large file, range=200 -> allow", run(guard, readFile(big, { StartLine: 1, EndLine: 200 }), denyEnv).out === "");

check("grep -rn -> deny", run(guard, bash("grep -rn OrderStatus ."), denyEnv).out.includes("deny"));
check("grep -rn -m 5 -> allow", run(guard, bash("grep -rn -m 5 OrderStatus ."), denyEnv).out === "");
check("antigravity run_command: grep -rn -> deny", run(guard, runCommand("grep -rn OrderStatus ."), denyEnv).out.includes("deny"));
check("antigravity run_command: grep -rn -m 5 -> allow", run(guard, runCommand("grep -rn -m 5 OrderStatus ."), denyEnv).out === "");
check("grep -rn -l -> allow", run(guard, bash("grep -rn -l OrderStatus ."), denyEnv).out === "");
check("rg -> deny", run(guard, bash('rg "OrderStatus" .'), denyEnv).out.includes("deny"));
check("rg -m 5 -> allow", run(guard, bash('rg -m 5 "OrderStatus" .'), denyEnv).out === "");
check("git log -p -> deny", run(guard, bash("git log -p"), denyEnv).out.includes("deny"));
check("git log -p -n 20 -> allow", run(guard, bash("git log -p -n 20"), denyEnv).out === "");
check("git diff bare -> deny", run(guard, bash("git diff"), denyEnv).out.includes("deny"));
check("git diff --stat -> allow", run(guard, bash("git diff --stat"), denyEnv).out === "");
check("Get-ChildItem -Recurse -> deny", run(guard, runCommand("Get-ChildItem -Recurse"), denyEnv).out.includes("deny"));
check("Get-ChildItem -Recurse -Depth 2 -> allow", run(guard, runCommand("Get-ChildItem -Recurse -Depth 2"), denyEnv).out === "");
check("cat large file -> deny", run(guard, bash(`cat "${big}"`), denyEnv).out.includes("deny"));
check("cat small+large (first small) -> deny", run(guard, bash(`cat "${small}" "${big2}"`), denyEnv).out.includes("deny"));
check("cat small only -> allow", run(guard, bash(`cat "${small}"`), denyEnv).out === "");
check("minified 49 KB under byte cap -> deny", run(guard, read(minified), denyEnv).out.includes("deny"));
check("minified with explicit limit=99999 -> deny", run(guard, read(minified, { limit: 99999 }), denyEnv).out.includes("deny"));
check("ReadAllText large file -> deny", run(guard, bash(`[IO.File]::ReadAllText("${big}")`), denyEnv).out.includes("deny"));
check("quoted mention of git log -p -> allow", run(guard, bash('git commit -m "docs: mention git log -p"'), denyEnv).out === "");
check("heredoc mentioning grep -rn -> allow", run(guard, bash("node - <<'EOF'\nconst s = 'grep -rn x';\nEOF"), denyEnv).out === "");

console.log("guard: robustness");
check("invalid JSON -> silent allow", run(guard, "not json", denyEnv).out === "");
check("empty stdin -> silent allow", run(guard, "", denyEnv).out === "");

console.log("guard: config override");
const override = path.join(tmp, "override.json");
fs.writeFileSync(override, JSON.stringify({ guard: { mode: "deny", read: { maxBytes: 10, maxLimitLines: 5 } } }));
check(
  "home config raises strictness + mode:deny -> small file denied",
  run(guard, read(small, { limit: 50 }), { TOKEN_DIET_CONFIG: override }).out.includes("deny")
);
fs.writeFileSync(override, JSON.stringify({ guard: { enabled: false } }));
check(
  "home config disables guard -> large file allowed",
  run(guard, read(big), { TOKEN_DIET_CONFIG: override }).out === ""
);

const workspace = path.join(tmp, "workspace");
fs.mkdirSync(workspace, { recursive: true });
fs.writeFileSync(path.join(workspace, ".zero-token.json"), JSON.stringify({ guard: { mode: "deny", read: { maxBytes: 10 } } }));
const wsPayload = { hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: path.join(workspace, "file.cs") }, cwd: workspace, session_id: "test" };
fs.writeFileSync(path.join(workspace, "file.cs"), "class A {}\n");
check("workspace config mode:deny applies -> small file denied", run(guard, wsPayload).out.includes("deny"));

console.log("ledger");
const ledgerFile = path.join(dataDir, "ledger.jsonl");
const ledgerRaw = fs.existsSync(ledgerFile) ? fs.readFileSync(ledgerFile, "utf8") : "";
check("warn and deny are recorded", ledgerRaw.includes('"t":"warn"') && ledgerRaw.includes('"t":"deny"'));
const { savingsReport } = await import("../plugins/z-token/scripts/lib/ledger.mjs");
const report = savingsReport(1);
check("savings report counts blocked calls", /Blocked calls: [1-9]/.test(report.text), report.text.split("\n")[2]);
check("savings report counts warned calls", /Warned calls: [1-9]/.test(report.text) && report.stats.warns > 0);
check("savings report mentions blocked bytes", /bytes kept out of context/.test(report.text));

console.log("loop breaker");
const loopPayload = { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "grep -rn x ." }, session_id: `test-${Date.now()}` };
run(loopBreaker, loopPayload);
run(loopBreaker, loopPayload);
const third = run(loopBreaker, loopPayload);
check("third identical call -> warning", third.out.includes("additionalContext"));
check("same call remains silent afterwards", run(loopBreaker, loopPayload).out === "");

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures === 0 ? "\nall guard tests passed" : `\n${failures} test(s) failed`);
process.exit(failures === 0 ? 0 : 1);
