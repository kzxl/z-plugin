#!/usr/bin/env node
/**
 * Unified Single-Process Hook Runner (`pre` | `post`)
 * Consolidates z-gate + z-token PreToolUse checks and z-token + z-brain PostToolUse hooks
 * into a single Node process to eliminate multi-process spawn latency (~95ms x 4 -> ~95ms x 1).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import cp from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./lib/config.mjs";
import { appendLedger } from "./lib/ledger.mjs";
import { evaluateTokenGuard, checkLoopAntigravity, checkLoopPost } from "./lib/guard-core.mjs";
import { loadCapability, loadRuntimeModule } from "./lib/capability-loader.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let _harnessCache = null;

async function loadHarnessModules() {
  if (_harnessCache) return _harnessCache;
  const [stateMod, gateMod, proposalMod] = await Promise.all([
    loadRuntimeModule("harness-state.mjs", { from: import.meta.url }),
    loadRuntimeModule("harness-gate.mjs", { from: import.meta.url }),
    loadRuntimeModule("harness-proposals.mjs", { from: import.meta.url }).catch(() => null),
  ]);
  if (!stateMod || !gateMod) return null;
  _harnessCache = { ...stateMod, ...gateMod, ...(proposalMod || {}) };
  return _harnessCache;
}

async function loadBrainObserver() {
  const [dbMod, obsMod] = await Promise.all([
    loadCapability("capability:file-observer", { from: import.meta.url, module: "scripts/lib/db.mjs" }),
    loadCapability("capability:file-observer", { from: import.meta.url }),
  ]);
  return dbMod && obsMod ? { ...dbMod, ...obsMod } : null;
}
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
const READ_TOOLS = new Set(["Read", "read_file", "view_file"]);
const WRITE_TOOLS = new Set(["write_file", "Write", "write_to_file"]);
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

async function recordPreTrace(cfg, ev, cwd, eventName, meta = {}) {
  if (cfg?.harness?.enabled === false || cfg?.harness?.trace?.enabled === false) return;
  try {
    const h = await loadHarnessModules();
    if (!h) return;
    const sessionId = h.resolveSessionKey(ev, cwd);
    if (!sessionId) return;
    h.appendHarnessTrace(sessionId, { phase: "pre", event: eventName, ...meta });
  } catch {}
}

async function runPre(ev, isAntigravity, cwd, tool, input) {
  const cfg = loadConfig(here, cwd);

  // 1. z-gate fast security/git checks (ALWAYS deny on R_SEC / R_GIT / P0 commit blockers)
  if (SHELL_TOOLS.has(tool) || READ_TOOLS.has(tool) || WRITE_TOOLS.has(tool)) {
    const mod = await loadCapability("capability:quality-gate", { from: import.meta.url, module: "scripts/git-guard.mjs" });
    if (mod) {
      try {
        if (typeof mod.evaluateGitGuard === "function") {
          const gateResult = await mod.evaluateGitGuard(ev, tool, input);
          if (gateResult) {
            await recordPreTrace(cfg, ev, cwd, "git-guard", { decision: gateResult.decision });
            respondPre(isAntigravity, gateResult.decision, gateResult.reason);
          }
        }
      } catch {}
    }
  }

  // 2. z-token budget & loop checks (warn by default, deny if mode === "deny")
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
    await recordPreTrace(cfg, ev, cwd, tokenFinding.meta?.event || "token-guard", {
      decision: t,
      bytes: tokenFinding.meta?.bytes || 0,
      file: tokenFinding.meta?.file || "",
    });
    respondPre(isAntigravity, tokenFinding.mode === "deny" ? "deny" : "allow", tokenFinding.reason);
  }

  if (isAntigravity) {
    const loopFinding = checkLoopAntigravity(cfg, ev, tool, input, cwd);
    if (loopFinding) {
      const t = loopFinding.mode === "deny" ? "deny" : "warn";
      appendLedger({ t, event: "loop", bytes: 0, file: "", reason: loopFinding.reason });
      await recordPreTrace(cfg, ev, cwd, "loop", { decision: t });
      respondPre(true, loopFinding.mode === "deny" ? "deny" : "allow", loopFinding.reason);
    }
    respondPre(true, "allow");
  }
}

async function updateHarnessPost(cfg, ev, cwd, tool, input, contexts) {
  if (cfg?.harness?.enabled === false) return;
  const h = await loadHarnessModules();
  if (!h) return;

  const sessionId = h.resolveSessionKey(ev, cwd);
  if (!sessionId) return;
  const traceOn = cfg?.harness?.trace?.enabled !== false;

  if (typeof h.parseRecordCall === "function") {
    const id = h.parseRecordCall(tool, ev.tool_input ?? input);
    if (id) {
      h.claimProposal(cwd, id, sessionId);
      return;
    }
  }

  if (EDIT_TOOLS.has(tool)) {
    const targetFile = input.file_path || input.Path || input.path || input.TargetFile || input.target_file;
    if (targetFile) {
      const state = h.loadHarnessState(sessionId, cwd);
      h.recordEditEvent(state, targetFile, cwd);
      h.saveHarnessState(state);
      if (traceOn) h.appendHarnessTrace(sessionId, { phase: "post", event: "edit", file: h.normalizeTargetPath(targetFile, cwd) });
    }
    return;
  }

  if (SHELL_TOOLS.has(tool)) {
    const command = String(input.command || input.CommandLine || input.cmd || "");
    const state = h.loadHarnessState(sessionId, cwd);
    h.mergeAcceptance(state, cfg?.harness?.acceptance);
    const acceptanceId = h.matchAcceptance(command, state.contract?.acceptance || []);
    const proposalVerify =
      typeof h.openProposals === "function" &&
      h.openProposals(cwd).some((p) => p.verify && h.matchAcceptance(command, [{ id: p.id, cmd: p.verify }]));
    if (!h.isTestCommand(command) && !acceptanceId && !proposalVerify) return;
    let outcome;
    if (ev.tool_result !== undefined || ev.toolResult !== undefined) {
      outcome = h.parseTestOutcome(ev.tool_result ?? ev.toolResult);
    } else if (typeof ev.error === "string" && ev.error.trim().length > 0) {
      const m = ev.error.match(/\b(\d+)\b/);
      outcome = { passed: false, exitCode: m ? Number(m[1]) || 1 : 1 };
    } else {
      outcome = { passed: true, exitCode: 0 };
    }
    h.recordTestEvent(state, {
      command,
      passed: outcome.passed,
      exitCode: outcome.exitCode,
      source: "observed_shell",
    });
    const thrash = h.detectThrashLoop(state, cfg);
    if (thrash) state.pendingHint = thrash.message;
    h.saveHarnessState(state);
    if (traceOn) {
      h.appendHarnessTrace(sessionId, {
        phase: "post",
        event: "test",
        passed: outcome.passed,
        exitCode: outcome.exitCode,
        thrash: Boolean(thrash),
      });
    }
    if (thrash && Array.isArray(contexts)) {
      contexts.push(thrash.message);
    }
  }
}

async function runPost(ev, isAntigravity, cwd, tool, input) {
  const cfg = loadConfig(here, cwd);

  if (isAntigravity) {
    if (EDIT_TOOLS.has(tool)) {
      const brain = await loadBrainObserver();
      if (brain) {
        try {
          brain.recordHookInput(brain.getDb(), ev);
        } catch {}
      }
    }
    try {
      await updateHarnessPost(cfg, ev, cwd, tool, input, null);
    } catch {}
    process.stdout.write("{}");
    return;
  }

  const contexts = [];

  if (EDIT_TOOLS.has(tool)) {
    const brain = await loadBrainObserver();
    if (brain) {
      try {
        brain.recordHookInput(brain.getDb(), ev);
      } catch {}
    }
  }

  if (tool === "Bash" || tool === "Read" || tool === "run_command" || tool === "read_file") {
    const loopMsg = checkLoopPost(cfg, ev, tool, input, cwd);
    if (loopMsg) contexts.push(loopMsg);
  }

  try {
    await updateHarnessPost(cfg, ev, cwd, tool, input, contexts);
  } catch {}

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

async function collectOptionalGateFindings(cfg, state, cwd) {
  if (cfg?.harness?.stopGate?.runGateDiff !== true) return [];
  if (Object.keys(state?.dirtyFiles || {}).length === 0) return [];
  try {
    const diffRes = cp.spawnSync("git", ["diff", "HEAD"], { cwd, encoding: "utf8", timeout: 1200 });
    const diffText = (diffRes.stdout || "").trim();
    if (!diffText) return [];
    const mod = await loadCapability("capability:quality-gate", { from: import.meta.url });
    if (typeof mod?.reviewCode !== "function") return [];
    const res = await Promise.race([
      mod.reviewCode({ diff: diffText, cwd, focus: "security" }),
      new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);
    return Array.isArray(res?.findings) ? res.findings : [];
  } catch {
    return [];
  }
}

async function flushBrainObserverSafe() {
  try {
    const brain = await loadBrainObserver();
    if (brain && typeof brain.flushSpool === "function") brain.flushSpool(brain.getDb());
  } catch {}
}

async function runStop(ev, isAntigravity, cwd) {
  await flushBrainObserverSafe();

  const cfg = loadConfig(here, cwd);
  if (cfg?.harness?.enabled === false) {
    if (isAntigravity) process.stdout.write(JSON.stringify({ decision: "allow" }));
    return;
  }

  const h = await loadHarnessModules();
  if (!h) {
    if (isAntigravity) process.stdout.write(JSON.stringify({ decision: "allow" }));
    return;
  }

  if (isAntigravity && ev.continuationActive === true) {
    const sessionId = h.resolveSessionKey(ev, cwd);
    if (sessionId && cfg?.harness?.trace?.enabled !== false) {
      h.appendHarnessTrace(sessionId, { phase: "stop", mode: "continuation_allow", decision: "allow" });
    }
    process.stdout.write(JSON.stringify({ decision: "allow" }));
    return;
  }

  const sessionId = h.resolveSessionKey(ev, cwd);
  if (!sessionId) {
    if (isAntigravity) process.stdout.write(JSON.stringify({ decision: "allow" }));
    return;
  }
  const state = h.loadHarnessState(sessionId, cwd);
  const diffFindings = await collectOptionalGateFindings(cfg, state, cwd);
  const proposals = typeof h.evaluateProposals === "function" ? h.evaluateProposals(state, h.openProposals(cwd), { sessionId }) : null;
  const gate = h.evaluateStopGate(state, cfg, { diffFindings, proposals });
  if (proposals?.delivered?.length) h.markDelivered(cwd, proposals.delivered.map((p) => p.id));
  h.saveHarnessState(state);

  if (cfg?.harness?.trace?.enabled !== false) {
    h.appendHarnessTrace(sessionId, {
      phase: "stop",
      mode: gate.mode,
      decision: gate.decision,
      warn: gate.warn,
      circuitBroken: gate.circuitBroken,
      issues: gate.issues,
    });
  }

  if (gate.issues.length > 0 && gate.mode !== "off") {
    h.writeWorkspaceHandover(cwd, {
      summary: gate.handover,
      pendingFiles: gate.untestedFiles,
      issues: gate.issues,
    });
  } else if (gate.issues.length === 0) {
    h.clearWorkspaceHandover(cwd);
  }

  if (isAntigravity) {
    if (gate.decision === "block") {
      process.stdout.write(JSON.stringify({ decision: "continue", reason: gate.reason }));
    } else if (gate.warn && gate.reason) {
      process.stdout.write(JSON.stringify({ decision: "allow", reason: gate.reason }));
    } else {
      process.stdout.write(JSON.stringify({ decision: "allow" }));
    }
    return;
  }

  if (gate.decision === "block") {
    process.stdout.write(JSON.stringify({ decision: "block", reason: gate.reason }));
  } else if (gate.warn && gate.reason) {
    process.stdout.write(JSON.stringify({ systemMessage: gate.reason }));
  }
}

async function main() {
  const arg = process.argv[2];
  const mode = arg === "post" ? "post" : arg === "stop" ? "stop" : "pre";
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

  if (mode === "stop") {
    await runStop(ev, isAntigravity, cwd);
  } else if (mode === "post") {
    await runPost(ev, isAntigravity, cwd, tool, input);
  } else {
    await runPre(ev, isAntigravity, cwd, tool, input);
  }
}

main().catch(() => process.exit(0));
