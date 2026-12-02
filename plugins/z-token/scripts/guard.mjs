#!/usr/bin/env node
// PreToolUse guard: warns (default) or blocks (mode: "deny") on context-flooding calls.
// Contract: stdin = hook payload JSON, stdout = hook output JSON (or nothing), exit 0.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./lib/config.mjs";
import { appendLedger } from "./lib/ledger.mjs";
import { evaluateTokenGuard, checkLoopAntigravity } from "./lib/guard-core.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

function readStdin() {
  return new Promise((resolve) => {
    let raw = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (raw += c));
    process.stdin.on("end", () => resolve(raw));
    process.stdin.on("error", () => resolve(raw));
  });
}

function respond(isAntigravity, decision, reason = "") {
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

function handleFinding(finding, isAntigravity) {
  const t = finding.mode === "deny" ? "deny" : "warn";
  appendLedger({
    t,
    event: finding.meta?.event || "unknown",
    bytes: finding.meta?.bytes || 0,
    file: finding.meta?.file || "",
    reason: finding.reason,
  });
  respond(isAntigravity, finding.mode === "deny" ? "deny" : "allow", finding.reason);
}

async function main() {
  const raw = await readStdin();
  let ev;
  try {
    ev = JSON.parse(raw || "{}");
  } catch {
    return;
  }

  const isAntigravity = Boolean(ev.toolCall || ev.hookEventName || ev.workspacePaths);
  const cwd = ev.cwd || ev.workspacePaths?.[0] || process.cwd();
  const cfg = loadConfig(here, cwd);
  if (cfg.guard?.enabled === false) {
    if (isAntigravity) respond(true, "allow");
    return;
  }

  const tool = ev.toolCall?.name || ev.tool_name || ev.toolName || "";
  const input = ev.toolCall?.args || ev.tool_input || {};

  const finding = evaluateTokenGuard(cfg, ev, tool, input, cwd);
  if (finding) {
    handleFinding(finding, isAntigravity);
  }

  if (isAntigravity) {
    const loopFinding = checkLoopAntigravity(cfg, ev, tool, input, cwd);
    if (loopFinding) {
      handleFinding(loopFinding, true);
    }
    respond(true, "allow");
  }
}

main().catch(() => process.exit(0));
