#!/usr/bin/env node
/**
 * Cursor hook adapter. Translates Cursor lifecycle events into the z-runtime
 * harness contract and writes only Cursor's response JSON.
 *
 * Wired events: afterFileEdit, afterShellExecution, afterMCPExecution, stop, sessionStart,
 * beforeShellExecution, beforeReadFile.
 *
 * Cursor blocks the action when a permission hook (before*) prints JSON without a valid
 * `permission`, so every exit path of those events must carry one.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./lib/config.mjs";
import { appendLedger } from "./lib/ledger.mjs";
import { evaluateTokenGuard, checkLoopPost } from "./lib/guard-core.mjs";
import { loadCapability, loadRuntimeModule } from "./lib/capability-loader.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PERMISSION_EVENTS = /^before(ShellExecution|ReadFile|MCPExecution)$/;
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

async function loadBrainSessionBrief(cwd) {
  try {
    const [dbMod, searchMod, obsMod, wsMod] = await Promise.all([
      loadCapability("capability:file-observer", { from: import.meta.url, module: "scripts/lib/db.mjs" }),
      loadCapability("capability:knowledge-engine", { from: import.meta.url }),
      loadCapability("capability:file-observer", { from: import.meta.url }),
      loadCapability("capability:file-observer", { from: import.meta.url, module: "scripts/lib/workspace.mjs" }),
    ]);
    if (!dbMod?.getDb || !searchMod?.detectCurrentProject) return "";
    const project = searchMod.detectCurrentProject(cwd);
    if (!project || project === "global") return "";
    const db = dbMod.getDb();
    const workspace = wsMod?.resolveWorkspace ? wsMod.resolveWorkspace(cwd) : cwd;
    try {
      if (typeof obsMod?.reconcile === "function") {
        obsMod.reconcile(db, { cwd: workspace, budgetMs: 400, maxFiles: 200, sessionId: "cursor-session-start" });
      }
    } catch {}
    const recentObs = typeof dbMod.getRecentObservations === "function" ? dbMod.getRecentObservations(db, { project, limit: 2 }) : [];
    const recentAtoms = typeof dbMod.getRecentAtoms === "function" ? dbMod.getRecentAtoms(db, { project, limit: 2 }) : [];
    const recentChanges =
      typeof dbMod.getRecentFileEvents === "function" ? dbMod.getRecentFileEvents(db, { workspace, limit: 3 }) : [];
    let wikiStats = { total: 0, modules: 0, stale: 0 };
    try {
      if (typeof dbMod.getWikiStats === "function") wikiStats = dbMod.getWikiStats(db, workspace);
    } catch {}
    if (!recentObs.length && !recentAtoms.length && !recentChanges.length && !wikiStats.total) return "";
    const parts = [];
    if (recentObs[0]) parts.push(`Recent decision/milestone: [${recentObs[0].type}] ${recentObs[0].title}`);
    if (recentAtoms.length) {
      parts.push(`Key gotchas: ${recentAtoms.map((a) => `[#${a.id}] ${a.gotcha_fix || a.question}`).join("; ")}`);
    }
    if (recentChanges.length) {
      parts.push(`Recent edits: ${recentChanges.map((e) => `${e.path} (${e.op})`).join(", ")}`);
    }
    if (wikiStats.total > 0) {
      parts.push(`Wiki: ${wikiStats.modules} modules${wikiStats.stale > 0 ? ` (${wikiStats.stale} stale)` : ""}`);
    }
    return `[z-brain continuity: project "${project}"] ${parts.join(" | ")}.`;
  } catch {
    return "";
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

  // Shell: full token guard. Reads: size-based full-file budget (Cursor has no offset/limit in the payload).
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
    const handover = h.readWorkspaceHandover(cwd);
    const open = typeof h.openProposals === "function" ? h.openProposals(cwd) : [];
    const brainBrief = await loadBrainSessionBrief(cwd);
    const parts = [];
    if (handover?.summary) parts.push(`[z-harness] Handover: ${handover.summary}`);
    if (open.length) parts.push(`[z-harness] ${h.describeProposalReminder(open)}`);
    if (brainBrief) parts.push(brainBrief);
    emit(h.renderHostDecision("cursor", "session_start", { reason: parts.join(" ") }));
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

    if (output.trim() && typeof h.updateHarnessPost === "function") {
      h.updateHarnessPost(h, cfg, {
        sessionId,
        cwd,
        tool: "shell",
        input: { command },
        toolResult: output,
        contexts,
      });
    } else if (output.trim()) {
      // Fallback if runner module is absent (older installs)
      const state = h.loadHarnessState(sessionId, cwd);
      h.mergeAcceptance(state, cfg?.harness?.acceptance);
      const acceptanceId = h.matchAcceptance(command, state.contract?.acceptance || []);
      const outcome = h.parseTestOutcome(output);
      const proposalVerify =
        typeof h.openProposals === "function" &&
        h.openProposals(cwd).some((p) => p.verify && h.matchAcceptance(command, [{ id: p.id, cmd: p.verify }]));
      const knownTest = h.isTestCommand(command) || Boolean(acceptanceId) || proposalVerify;
      if (knownTest || outcome.conclusive) {
        h.recordTestEvent(state, {
          command,
          passed: Boolean(outcome.passed),
          exitCode: outcome.exitCode,
          conclusive: outcome.conclusive !== false,
          source: "observed_shell",
        });
        const thrash = h.detectThrashLoop(state, cfg);
        if (thrash) state.pendingHint = thrash.message;
        h.saveHarnessState(state);
      }
    }

    if (typeof h.checkHarvestAdvice === "function") {
      const harvestMsg = h.checkHarvestAdvice(
        { session_id: event.sessionId, tool_result: { exit_code: 0, output } },
        { command }
      );
      if (harvestMsg) contexts.push(harvestMsg);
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

    const gate =
      typeof h.runHarnessStop === "function"
        ? h.runHarnessStop(h, cfg, {
            sessionId,
            cwd,
            cursorWarnOnce: true,
          })
        : (() => {
            const state = h.loadHarnessState(sessionId, cwd);
            const proposals =
              typeof h.evaluateProposals === "function" ? h.evaluateProposals(state, h.openProposals(cwd), { sessionId }) : null;
            const g = h.evaluateStopGate(state, cfg, { proposals });
            if (proposals?.delivered?.length) h.markDelivered(cwd, proposals.delivered.map((p) => p.id));
            h.saveHarnessState(state);
            return g;
          })();

    emit(h.renderHostDecision("cursor", "stop", gate));
    return;
  }

  emit({});
}

main().catch(() => {
  emit({});
});
