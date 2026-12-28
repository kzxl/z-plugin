#!/usr/bin/env node
/**
 * Cursor hook adapter. Translates Cursor lifecycle events into the z-runtime
 * harness contract and writes only Cursor's response JSON.
 *
 * Wired events: afterFileEdit, afterShellExecution, afterMCPExecution, stop, sessionStart,
 * beforeShellExecution, beforeReadFile.
 *
 * Parity with unified-hook: git/token guards, loop-breaker, brain observer, harvest nudge,
 * optional vibe-guard on UI edits, optional runGateDiff on stop, full z-brain continuity brief.
 */

import fs from "node:fs";
import path from "node:path";
import cp from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./lib/config.mjs";
import { appendLedger } from "./lib/ledger.mjs";
import { evaluateTokenGuard, checkLoopAntigravity, checkLoopPost } from "./lib/guard-core.mjs";
import { buildSymbolContextForShell } from "./lib/test-runner.mjs";
import { loadCapability, loadRuntimeModule } from "./lib/capability-loader.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PERMISSION_EVENTS = /^before(ShellExecution|ReadFile|MCPExecution)$/;
const UI_EXT = /\.(tsx|jsx|html|vue|svelte|xaml|cs)$/i;
let permissionEvent = false;

function readStdin() {
  return new Promise((resolve) => {
    let raw = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (raw += chunk));
    process.stdin.on("end", () => resolve(raw));
    process.stdin.on("error", () => resolve(raw));
  });
}

function emit(payload) {
  const out = permissionEvent && !payload?.permission ? { permission: "allow", ...payload } : payload;
  process.stdout.write(JSON.stringify(out));
}

async function loadHarness() {
  const [stateMod, gateMod, lifeMod, proposalMod, runnerMod] = await Promise.all([
    loadRuntimeModule("harness-state.mjs", { from: import.meta.url }),
    loadRuntimeModule("harness-gate.mjs", { from: import.meta.url }),
    loadRuntimeModule("harness-lifecycle.mjs", { from: import.meta.url }),
    loadRuntimeModule("harness-proposals.mjs", { from: import.meta.url }).catch(() => null),
    loadRuntimeModule("harness-hook-runner.mjs", { from: import.meta.url }).catch(() => null),
  ]);
  if (!stateMod || !gateMod || !lifeMod) return null;
  return { ...stateMod, ...gateMod, ...lifeMod, ...(proposalMod || {}), ...(runnerMod || {}) };
}

async function loadBrainObserver() {
  const [dbMod, obsMod] = await Promise.all([
    loadCapability("capability:file-observer", { from: import.meta.url, module: "scripts/lib/db.mjs" }),
    loadCapability("capability:file-observer", { from: import.meta.url }),
  ]);
  return dbMod && obsMod ? { ...dbMod, ...obsMod } : null;
}

async function loadContinuityBrief(cwd) {
  try {
    const mod = await loadCapability("capability:file-observer", {
      from: import.meta.url,
      module: "scripts/lib/continuity-brief.mjs",
    });
    if (typeof mod?.buildContinuityBrief === "function") {
      return (await mod.buildContinuityBrief(cwd, { reconcileBudgetMs: 400, maxFiles: 200, sessionId: "cursor-session-start" })) || "";
    }
  } catch {}
  return "";
}

async function lintUiEdit(filePath, cwd, cfg) {
  if (!filePath || !UI_EXT.test(filePath)) return null;
  if (!cfgVibeOn(cfg)) return null;
  try {
    const craft = await loadCapability("capability:ui-craftsmanship", { from: import.meta.url });
    if (typeof craft?.lintUiContent !== "function") return null;
    const abs = path.isAbsolute(filePath) ? filePath : path.resolve(cwd, filePath);
    if (!fs.existsSync(abs)) return null;
    const content = fs.readFileSync(abs, "utf8");
    const report = craft.lintUiContent(content, path.basename(abs), cwd);
    if (!report?.errorCount) return null;
    const details = (report.violations || [])
      .filter((v) => v.severity === "error")
      .slice(0, 3)
      .map((v) => `• [${v.ruleId}] Line ${v.line}: ${v.message}`)
      .join("\n");
    return `[z-craft] Anti-Slop Alert on ${path.basename(abs)} (${report.errorCount} error(s)):\n${details}`;
  } catch {
    return null;
  }
}

/** Opt-in: ZCRAFT_VIBE_GUARD=1|on or craft.vibeGuard / harness.vibeGuard in .zero-token.json */
function cfgVibeOn(cfg) {
  const env = process.env.ZCRAFT_VIBE_GUARD;
  if (env === "0" || env === "off") return false;
  if (env === "1" || env === "on") return true;
  return cfg?.craft?.vibeGuard === true || cfg?.harness?.vibeGuard === true;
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

async function runPreTool(h, event, rawEvent, cwd, cfg) {
  const isShell = event.tool?.name === "shell";
  const isRead = event.tool?.name === "read";
  const tool = isShell ? "Bash" : "Read";
  const input = isShell
    ? { command: event.tool.command || "" }
    : { file_path: event.tool?.paths?.[0] || "" };

  try {
    const gate = await loadCapability("capability:quality-gate", {
      from: import.meta.url,
      module: "scripts/git-guard.mjs",
    });
    if (typeof gate?.evaluateGitGuard === "function") {
      const finding = await gate.evaluateGitGuard(rawEvent, tool, input);
      if (finding?.decision === "deny" || finding?.decision === "ask") {
        appendLedger({ t: finding.decision, event: "git-guard", bytes: 0, file: "", reason: finding.reason });
        emit(h.renderHostDecision("cursor", "pre_tool", finding));
        return;
      }
    }
  } catch {}

  if (isShell || isRead) {
    const finding = evaluateTokenGuard(cfg, rawEvent, tool, input, cwd);
    if (finding) {
      const denied = finding.mode === "deny";
      appendLedger({
        t: denied ? "deny" : "warn",
        event: finding.meta?.event || "unknown",
        bytes: finding.meta?.bytes || 0,
        file: finding.meta?.file || "",
        reason: finding.reason,
      });
      emit(h.renderHostDecision("cursor", "pre_tool", { decision: denied ? "deny" : "allow", reason: finding.reason }));
      return;
    }
  }

  if (isShell) {
    const loopFinding = checkLoopAntigravity(cfg, rawEvent, tool, input, cwd);
    if (loopFinding) {
      const denied = loopFinding.mode === "deny";
      appendLedger({ t: denied ? "deny" : "warn", event: "loop", bytes: 0, file: "", reason: loopFinding.reason });
      emit(h.renderHostDecision("cursor", "pre_tool", { decision: denied ? "deny" : "allow", reason: loopFinding.reason }));
      return;
    }
  }

  emit({ permission: "allow" });
}

async function main() {
  let rawEvent = {};
  try {
    rawEvent = JSON.parse((await readStdin()) || "{}");
  } catch {
    emit({});
    return;
  }
  permissionEvent = PERMISSION_EVENTS.test(String(rawEvent?.hook_event_name || ""));

  const h = await loadHarness();
  if (!h) {
    emit({});
    return;
  }

  const event = h.normalizeCursorEvent(rawEvent);
  if (!event) {
    emit({});
    return;
  }

  const cwd = h.resolveEventCwd(rawEvent, process.cwd());
  const cfg = loadConfig(here, cwd);

  if (event.phase === "pre_tool") {
    await runPreTool(h, event, rawEvent, cwd, cfg);
    return;
  }

  if (cfg?.harness?.enabled === false && event.phase !== "session_start") {
    emit({});
    return;
  }

  if (event.phase === "session_start") {
    const brief = await loadContinuityBrief(cwd);
    emit(h.renderHostDecision("cursor", "session_start", { reason: brief || "" }));
    return;
  }

  if (!event.sessionId) {
    emit({});
    return;
  }

  const sessionId = h.resolveSessionKey({ conversation_id: event.sessionId }, cwd);
  if (!sessionId) {
    emit({});
    return;
  }

  if (event.phase === "post_tool" && event.tool?.name === "edit") {
    const target = event.tool.paths?.[0];
    const contexts = [];
    if (target) {
      try {
        const brain = await loadBrainObserver();
        if (brain?.recordHookInput) {
          brain.recordHookInput(brain.getDb(), {
            tool_name: "Edit",
            tool_input: {
              file_path: target,
              ...(Array.isArray(rawEvent.edits) && rawEvent.edits[0]
                ? {
                    old_string: rawEvent.edits[0].old_string || rawEvent.edits[0].oldString || "",
                    new_string: rawEvent.edits[0].new_string || rawEvent.edits[0].newString || "",
                  }
                : {}),
            },
            session_id: event.sessionId,
            cwd,
          });
        }
      } catch {}
      if (typeof h.updateHarnessPost === "function") {
        h.updateHarnessPost(h, cfg, {
          sessionId,
          cwd,
          tool: "edit",
          input: { file_path: target, paths: event.tool.paths },
          contexts,
        });
      } else {
        const state = h.loadHarnessState(sessionId, cwd);
        h.recordEditEvent(state, target, cwd);
        h.saveHarnessState(state);
      }
      const vibe = await lintUiEdit(target, cwd, cfg);
      if (vibe) contexts.push(vibe);
    }
    if (contexts.length) {
      emit({ additional_context: contexts.join("\n") });
      return;
    }
    emit({});
    return;
  }

  if (event.phase === "post_tool" && event.tool?.name === "mcp") {
    const id = typeof h.parseRecordCall === "function" ? h.parseRecordCall(event.tool.toolName, event.tool.input) : null;
    if (id) h.claimProposal(cwd, id, sessionId);
    emit({});
    return;
  }

  if (event.phase === "post_tool" && event.tool?.name === "shell") {
    const command = event.tool.command || "";
    const output = event.result?.output || "";
    const contexts = [];
    const loopMsg = checkLoopPost(cfg, { session_id: event.sessionId }, "Bash", { command }, cwd);
    if (loopMsg) contexts.push(loopMsg);

    const outcome = output.trim() ? h.parseTestOutcome(output) : { conclusive: false, passed: false, exitCode: null };
    if (output.trim() && typeof h.updateHarnessPost === "function") {
      h.updateHarnessPost(h, cfg, {
        sessionId,
        cwd,
        tool: "shell",
        input: { command },
        toolResult: output,
        contexts,
      });
    }

    if (typeof h.checkHarvestAdvice === "function" && outcome.conclusive && outcome.passed) {
      const harvestMsg = h.checkHarvestAdvice(
        { session_id: event.sessionId, tool_result: { exit_code: 0, output } },
        { command }
      );
      if (harvestMsg) contexts.push(harvestMsg);
    }

    if (cfg?.hooks?.postToolSymbolContext === true && output.trim()) {
      const symCtx = buildSymbolContextForShell({
        command,
        output,
        workspaceRoot: cwd,
        cfg,
        exitCode: outcome.conclusive ? (outcome.passed ? 0 : (outcome.exitCode ?? 1)) : null,
      });
      if (symCtx) contexts.push(symCtx);
    }

    if (contexts.length) {
      emit({ additional_context: contexts.join("\n") });
      return;
    }
    emit({});
    return;
  }

  if (event.phase === "stop") {
    if (event.status && event.status !== "completed") {
      emit({});
      return;
    }
    try {
      const brain = await loadBrainObserver();
      if (brain?.flushSpool) brain.flushSpool(brain.getDb());
    } catch {}

    const state = h.loadHarnessState(sessionId, cwd);
    const diffFindings = await collectOptionalGateFindings(cfg, state, cwd);
    const gate =
      typeof h.runHarnessStop === "function"
        ? h.runHarnessStop(h, cfg, {
            sessionId,
            cwd,
            diffFindings,
            cursorWarnOnce: true,
          })
        : h.evaluateStopGate(state, cfg, { diffFindings });

    emit(h.renderHostDecision("cursor", "stop", gate));
    return;
  }

  emit({});
}

main().catch(() => {
  emit({});
});
