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
import { evaluateTokenGuard } from "./lib/guard-core.mjs";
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

async function runPreTool(h, event, rawEvent, cwd, cfg) {
  const isShell = event.tool?.name === "shell";
  const tool = isShell ? "Bash" : "Read";
  const input = isShell ? { command: event.tool.command || "" } : { file_path: event.tool?.paths?.[0] || "" };

  // 1. z-gate: secrets, lazy staging, commit review. Never fails the action when the gate is absent.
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

  // 2. z-token: unbounded grep, patch logs, giant dumps. Reads are skipped because Cursor's
  //    beforeReadFile payload carries no offset/limit, so a ranged read cannot be told apart from a full one.
  if (isShell) {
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

async function loadHarness() {
  const [stateMod, gateMod, lifeMod, proposalMod] = await Promise.all([
    loadRuntimeModule("harness-state.mjs", { from: import.meta.url }),
    loadRuntimeModule("harness-gate.mjs", { from: import.meta.url }),
    loadRuntimeModule("harness-lifecycle.mjs", { from: import.meta.url }),
    loadRuntimeModule("harness-proposals.mjs", { from: import.meta.url }).catch(() => null),
  ]);
  if (!stateMod || !gateMod || !lifeMod) return null;
  return { ...stateMod, ...gateMod, ...lifeMod, ...(proposalMod || {}) };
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

  if (cfg?.harness?.enabled === false) {
    emit({});
    return;
  }

  if (event.phase === "session_start") {
    const handover = h.readWorkspaceHandover(cwd);
    const open = typeof h.openProposals === "function" ? h.openProposals(cwd) : [];
    const parts = [];
    if (handover?.summary) parts.push(`[z-harness] Handover: ${handover.summary}`);
    if (open.length) parts.push(`[z-harness] ${h.describeProposalReminder(open)}`);
    const reason = parts.join(" ");
    emit(h.renderHostDecision("cursor", "session_start", { reason }));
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
    if (target) {
      const state = h.loadHarnessState(sessionId, cwd);
      h.recordEditEvent(state, target, cwd);
      h.saveHarnessState(state);
      if (cfg?.harness?.trace?.enabled !== false) {
        h.appendHarnessTrace(sessionId, { phase: "post", event: "edit", file: h.normalizeTargetPath(target, cwd), host: "cursor" });
      }
    }
    emit({});
    return;
  }

  if (event.phase === "post_tool" && event.tool?.name === "mcp") {
    // z-probe accept calls claim the proposal for this chat, so the stop gate can ask for it to be started.
    const id = typeof h.parseRecordCall === "function" ? h.parseRecordCall(event.tool.toolName, event.tool.input) : null;
    if (id) h.claimProposal(cwd, id, sessionId);
    emit({});
    return;
  }

  if (event.phase === "post_tool" && event.tool?.name === "shell") {
    const command = event.tool.command || "";
    const output = event.result?.output || "";
    if (!output.trim()) {
      emit({});
      return;
    }
    const state = h.loadHarnessState(sessionId, cwd);
    h.mergeAcceptance(state, cfg?.harness?.acceptance);
    const acceptanceId = h.matchAcceptance(command, state.contract?.acceptance || []);
    const outcome = h.parseTestOutcome(output);
    const proposalVerify =
      typeof h.openProposals === "function" &&
      h.openProposals(cwd).some((p) => p.verify && h.matchAcceptance(command, [{ id: p.id, cmd: p.verify }]));
    const knownTest = h.isTestCommand(command) || Boolean(acceptanceId) || proposalVerify;
    if (!knownTest && !outcome.conclusive) {
      emit({});
      return;
    }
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
    if (cfg?.harness?.trace?.enabled !== false) {
      h.appendHarnessTrace(sessionId, {
        phase: "post",
        event: "test",
        host: "cursor",
        passed: outcome.passed,
        exitCode: outcome.exitCode,
        acceptanceId,
        thrash: Boolean(thrash),
      });
    }
    emit({});
    return;
  }

  if (event.phase === "stop") {
    if (event.status && event.status !== "completed") {
      emit({});
      return;
    }
    const state = h.loadHarnessState(sessionId, cwd);
    const proposals = typeof h.evaluateProposals === "function" ? h.evaluateProposals(state, h.openProposals(cwd), { sessionId }) : null;
    const gate = h.evaluateStopGate(state, cfg, { proposals });
    if (proposals?.delivered?.length) h.markDelivered(cwd, proposals.delivered.map((p) => p.id));
    if (gate.mode === "warn" && gate.warn && gate.reason && (state.stopGate?.warns || 0) < 1) {
      state.stopGate.warns = (state.stopGate?.warns || 0) + 1;
      gate.decision = "block";
      gate.reason = `${gate.reason} Next stop is allowed.`;
    }
    if (state.pendingHint) {
      if (gate.reason) gate.reason = `${state.pendingHint} ${gate.reason}`;
      state.pendingHint = "";
    }
    h.saveHarnessState(state);
    if (cfg?.harness?.trace?.enabled !== false) {
      h.appendHarnessTrace(sessionId, {
        phase: "stop",
        host: "cursor",
        mode: gate.mode,
        decision: gate.decision,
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
    emit(h.renderHostDecision("cursor", "stop", gate));
    return;
  }

  emit({});
}

main().catch(() => {
  emit({});
});
