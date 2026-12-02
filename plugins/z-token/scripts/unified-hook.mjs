#!/usr/bin/env node
/**
 * Unified Single-Process Hook Runner (`pre` | `post`)
 * Consolidates z-gate + z-token PreToolUse checks and z-token + z-brain PostToolUse hooks
 * into a single Node process to eliminate multi-process spawn latency (~95ms x 4 -> ~95ms x 1).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadConfig } from "./lib/config.mjs";
import { appendLedger } from "./lib/ledger.mjs";
import { evaluateTokenGuard, checkLoopAntigravity, checkLoopPost } from "./lib/guard-core.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const EDIT_TOOLS = new Set([
  "Edit",
  "Write",
  "MultiEdit",
  "edit_file",
  "write_file",
  "write_to_file",
  "create_file",
  "search_replace",
  "apply_patch",
  "replace_file_content",
  "multi_replace_file_content",
  "multi_edit",
]);
const SHELL_TOOLS = new Set(["Bash", "run_command", "Terminal", "execute_command"]);
const TEST_COMMAND_REGEX = /\b(dotnet\s+test|npm\s+(test|run\s+test)|pytest|cargo\s+test|go\s+test|mvn\s+test)\b/i;

function readStdin() {
  return new Promise((resolve) => {
    let raw = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (raw += c));
    process.stdin.on("end", () => resolve(raw));
    process.stdin.on("error", () => resolve(raw));
  });
}

function respondPre(isAntigravity, decision, reason = "") {
  if (isAntigravity) {
    const out = reason ? { decision, reason } : { decision };
    process.stdout.write(JSON.stringify(out));
    process.exit(0);
  }
  if (decision === "deny") {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: reason,
        },
      })
    );
  } else if (decision === "ask") {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "ask",
          additionalContext: reason,
        },
      })
    );
  } else if (reason) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "allow",
          additionalContext: reason,
        },
      })
    );
  }
  process.exit(0);
}

function checkHarvestAdvice(ev, input) {
  const command = input.command || input.CommandLine || "";
  if (!TEST_COMMAND_REGEX.test(command)) return null;

  const result = ev.tool_result || {};
  const exitCode = typeof result.exit_code === "number" ? result.exit_code : (result.exitCode ?? 0);
  const output = typeof result === "string" ? result : (result.output || result.stdout || "");

  const hasFailures =
    exitCode !== 0 ||
    /\b(build failed|test run failed)\b/i.test(output) ||
    /\b(?:failed|failures?)\s*[:=]\s*[1-9]\d*/i.test(output);
  if (hasFailures) return null;

  const session = String(ev.session_id || "default").replace(/[^\w.-]/g, "_");
  const dir = path.join(os.tmpdir(), "z-brain");
  const cacheFile = path.join(dir, `harvest-advised-${session}.json`);
  let state = { lastAdvised: 0 };
  try {
    state = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  } catch {}

  const now = Date.now();
  if (now - state.lastAdvised < 10 * 60 * 1000) return null;
  state.lastAdvised = now;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(state));
  } catch {}

  return (
    '[z-brain] Test suite passed with exit code 0! If you just resolved a bug or completed a refactoring, remember to satisfy R_TDD and R_PROOF by harvesting your lesson via zbrain_harvest(lesson: "<problem> | <cause> | <fix>", project: "<project>", tags: ["<domain>", "<tech>"]).'
  );
}

async function runPre(ev, isAntigravity, cwd, tool, input) {
  // 1. z-gate fast security/git checks (ALWAYS deny on R_SEC / R_GIT / P0 commit blockers)
  if (SHELL_TOOLS.has(tool)) {
    const zgatePath = path.resolve(here, "..", "..", "z-gate", "scripts", "git-guard.mjs");
    if (fs.existsSync(zgatePath)) {
      try {
        const mod = await import(pathToFileURL(zgatePath).href);
        if (typeof mod.evaluateGitGuard === "function") {
          const gateResult = await mod.evaluateGitGuard(ev, tool, input);
          if (gateResult) {
            respondPre(isAntigravity, gateResult.decision, gateResult.reason);
          }
        }
      } catch {}
    }
  }

  // 2. z-token budget & loop checks (warn by default, deny if mode === "deny")
  const cfg = loadConfig(here, cwd);
  const tokenFinding = evaluateTokenGuard(cfg, ev, tool, input, cwd);
  if (tokenFinding) {
    const t = tokenFinding.mode === "deny" ? "deny" : "warn";
    appendLedger({
      t,
      event: tokenFinding.meta?.event || "unknown",
      bytes: tokenFinding.meta?.bytes || 0,
      file: tokenFinding.meta?.file || "",
      reason: tokenFinding.reason,
    });
    respondPre(isAntigravity, tokenFinding.mode === "deny" ? "deny" : "allow", tokenFinding.reason);
  }

  if (isAntigravity) {
    const loopFinding = checkLoopAntigravity(cfg, ev, tool, input, cwd);
    if (loopFinding) {
      const t = loopFinding.mode === "deny" ? "deny" : "warn";
      appendLedger({ t, event: "loop", bytes: 0, file: "", reason: loopFinding.reason });
      respondPre(true, loopFinding.mode === "deny" ? "deny" : "allow", loopFinding.reason);
    }
    respondPre(true, "allow");
  }
}

async function runPost(ev, isAntigravity, cwd, tool, input) {
  if (isAntigravity) {
    process.stdout.write("{}");
    return;
  }

  const contexts = [];

  if (EDIT_TOOLS.has(tool)) {
    const dbPath = path.resolve(here, "..", "..", "z-brain", "scripts", "lib", "db.mjs");
    const obsPath = path.resolve(here, "..", "..", "z-brain", "scripts", "lib", "edit-observer.mjs");
    if (fs.existsSync(dbPath) && fs.existsSync(obsPath)) {
      try {
        const [{ getDb }, { recordHookInput }] = await Promise.all([
          import(pathToFileURL(dbPath).href),
          import(pathToFileURL(obsPath).href),
        ]);
        recordHookInput(getDb(), ev);
      } catch {}
    }
  }

  if (tool === "Bash" || tool === "Read" || tool === "run_command" || tool === "read_file") {
    const cfg = loadConfig(here, cwd);
    const loopMsg = checkLoopPost(cfg, ev, tool, input, cwd);
    if (loopMsg) contexts.push(loopMsg);
  }

  if (SHELL_TOOLS.has(tool)) {
    const harvestMsg = checkHarvestAdvice(ev, input);
    if (harvestMsg) contexts.push(harvestMsg);
  }

  if (contexts.length > 0) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
          additionalContext: contexts.join("\n"),
        },
      })
    );
  }
}

async function main() {
  const mode = process.argv[2] === "post" ? "post" : "pre";
  const raw = await readStdin();
  let ev;
  try {
    ev = JSON.parse(raw || "{}");
  } catch {
    return;
  }

  const isAntigravity = Boolean(ev.toolCall || ev.hookEventName || ev.workspacePaths);
  const cwd = ev.cwd || ev.workspacePaths?.[0] || process.cwd();
  const tool = ev.toolCall?.name || ev.tool_name || ev.toolName || "";
  const input = ev.toolCall?.args || ev.tool_input || {};

  if (mode === "post") {
    await runPost(ev, isAntigravity, cwd, tool, input);
  } else {
    await runPre(ev, isAntigravity, cwd, tool, input);
  }
}

main().catch(() => process.exit(0));
