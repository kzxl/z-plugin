#!/usr/bin/env node
// PostToolUse loop breaker: warns once when the exact same tool call repeats.
// Contract: stdin = hook payload JSON, stdout = hook output JSON (or nothing).

import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./lib/config.mjs";
import { checkLoopPost } from "./lib/guard-core.mjs";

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

async function main() {
  const raw = await readStdin();
  let ev;
  try {
    ev = JSON.parse(raw || "{}");
  } catch {
    return;
  }
  const isAntigravity = Boolean(ev.toolCall || ev.hookEventName || ev.workspacePaths);
  if (isAntigravity) {
    process.stdout.write("{}");
    return;
  }

  const cwd = ev.cwd || ev.workspacePaths?.[0] || process.cwd();
  const cfg = loadConfig(here, cwd);
  const tool = ev.toolCall?.name || ev.tool_name || "";
  const input = ev.toolCall?.args || ev.tool_input || {};
  const msg = checkLoopPost(cfg, ev, tool, input, cwd);
  if (msg) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
          additionalContext: msg,
        },
      })
    );
  }
}

main().catch(() => process.exit(0));
