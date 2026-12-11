#!/usr/bin/env node
// Advisor -> harness link: an accepted z-probe proposal becomes a tracked deliverable.
//  1. unit: register / evaluate / deliver / gate issue
//  2. z-probe MCP server: zprobe_record registers the proposal in the harness
//  3. cursor hook end to end: edit anchor -> stop blocked until the verify command passes
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rt = (name) => import(pathToFileURL(path.join(root, "packages", "z-runtime", "src", name)).href);
const P = await rt("harness-proposals.mjs");
const S = await rt("harness-state.mjs");
const G = await rt("harness-gate.mjs");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "z-proposals-"));
const harnessDir = path.join(tmp, "harness");
const work = path.join(tmp, "repo");
fs.mkdirSync(work, { recursive: true });
fs.writeFileSync(path.join(work, "package.json"), '{"name":"t"}');
fs.writeFileSync(path.join(work, "server.mjs"), "export const a = 1;\n");
fs.writeFileSync(path.join(work, "index.html"), "<p>hi</p>\n");
fs.writeFileSync(path.join(work, ".zero-token.json"), JSON.stringify({ harness: { acceptance: [{ id: "tests", cmd: "npm test" }] } }));
const opts = { harnessDir };

let n = 0;
const ok = (cond, msg) => {
  assert.ok(cond, msg);
  n++;
  console.log(`  ok   ${msg}`);
};

try {
  console.log("1. unit");
  const VERIFY = "node examples/order-form/order-api.test.mjs";
  ok(!P.registerProposal(work, { nodeId: "n0", sessionId: "s", outcome: "REJECTED_BLOAT" }, opts).registered, "a rejection without an open proposal is not tracked");
  ok(!P.registerProposal(work, { nodeId: "n0", sessionId: "s", outcome: "CAUGHT_BUG" }, opts).registered, "non-advisor outcomes are ignored");
  const reg = P.registerProposal(work, { nodeId: "n1", sessionId: "s", title: "Idempotency key", sourceRef: "server.mjs:39", outcome: "ACCEPTED", verify: VERIFY, patternKey: "idempotency_key_on_write" }, opts);
  ok(reg.registered && reg.status === "open" && reg.proposal.anchor === "server.mjs", "ACCEPTED opens a proposal anchored to the file (line stripped)");
  ok(P.registerProposal(work, { nodeId: "n2", sessionId: "s", title: "Later", sourceRef: "index.html:3", outcome: "DEFERRED" }, opts).status === "deferred", "DEFERRED is kept but never open");
  ok(P.openProposals(work, opts).length === 1, "only the accepted proposal is open");
  ok(P.describeProposalReminder(P.openProposals(work, opts)).includes("Idempotency key"), "reminder text names the proposal");

  const state = S.createEmptyState("chat-a", work);
  let ev = P.evaluateProposals(state, P.openProposals(work, opts));
  ok(ev.reminders.length === 1 && ev.mine.length === 0, "a chat that did not touch the anchor only gets a reminder");

  S.recordEditEvent(state, "server.mjs", work, Date.now() + 5);
  ev = P.evaluateProposals(state, P.openProposals(work, opts));
  ok(ev.mine.length === 1 && ev.unverified.length === 1, "editing the anchor makes the chat responsible; verify not yet run");
  const gate = G.evaluateStopGate(state, { harness: { stopGate: { mode: "enforce" } } }, { proposals: ev });
  ok(gate.issues.includes("PROPOSAL_UNVERIFIED") && gate.blocked, "gate blocks with PROPOSAL_UNVERIFIED in enforce mode");
  ok(gate.reason.includes(VERIFY), "gate reason names the verify command");

  S.mergeAcceptance(state, [{ id: "tests", cmd: "npm test" }]);
  S.recordTestEvent(state, { command: "npm test", passed: true, conclusive: true, at: Date.now() + 50 });
  ev = P.evaluateProposals(state, P.openProposals(work, opts));
  ok(ev.unverified.length === 1, "the general acceptance passing does not prove a proposal that has its own verify");
  S.recordTestEvent(state, { command: VERIFY, passed: true, conclusive: true, at: Date.now() + 50 });
  ev = P.evaluateProposals(state, P.openProposals(work, opts));
  ok(ev.delivered.length === 1 && ev.unverified.length === 0, "the verify command passing delivers the proposal");
  ok(!G.evaluateStopGate(state, { harness: { stopGate: { mode: "enforce" } } }, { proposals: ev }).issues.includes("PROPOSAL_UNVERIFIED"), "gate is quiet once delivered");
  ok(P.markDelivered(work, ev.delivered.map((p) => p.id), opts) === 1 && P.openProposals(work, opts).length === 0, "delivered proposals leave the open list");

  console.log("2. z-probe MCP: zprobe_record registers the proposal");
  const mcpWork = path.join(tmp, "mcp-repo");
  fs.mkdirSync(mcpWork, { recursive: true });
  fs.copyFileSync(path.join(root, "bench", "fixtures", "advisor", "order-form-before", "server.mjs"), path.join(mcpWork, "server.mjs"));
  const server = spawn(process.execPath, [path.join(root, "plugins", "z-probe", "scripts", "mcp-server.mjs")], {
    cwd: mcpWork,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, Z_PLUGIN_WORKSPACE: mcpWork, ZPROBE_DB_PATH: path.join(tmp, "probe.sqlite"), ZPROBE_DNA_PATH: path.join(tmp, "dna.sqlite"), Z_HARNESS_DIR: harnessDir },
  });
  let buf = "";
  const pending = new Map();
  let id = 1;
  server.stdout.on("data", (c) => {
    buf += c.toString("utf8");
    const lines = buf.split("\n");
    buf = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
    }
  });
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const myId = id++;
      const timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 15000);
      pending.set(myId, (m) => {
        clearTimeout(timer);
        resolve(m);
      });
      server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: myId, method, params })}\n`);
    });
  const call = async (name, args) => JSON.parse((await rpc("tools/call", { name, arguments: args })).result.content[0].text);
  try {
    await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    const surface = await call("zprobe_surface", { mode: "advisor", files: ["server.mjs"], cwd: mcpWork, skip_craft_lint: true });
    ok((surface.backend_signals || []).some((s) => s.signal_id === "WRITE_ENDPOINT_WITHOUT_IDEMPOTENCY"), "advisor surface reports backend_signals");
    const { signalsToHypotheses } = await import(pathToFileURL(path.join(root, "plugins", "z-probe", "scripts", "lib", "advisor-engine.mjs")).href);
    const hyps = signalsToHypotheses(surface.backend_signals);
    const branch = await call("zprobe_branch", { session_id: surface.session_id, hypotheses: hyps });
    const target = branch.accepted.find((a) => /Idempotency/.test(a.title));
    const rec = await call("zprobe_record", { session_id: surface.session_id, node_id: target.node_id, outcome: "ACCEPTED", verify: "node check.mjs" });
    ok(rec.harness?.registered === true && rec.harness.anchor === "server.mjs" && rec.harness.verify === "node check.mjs", "zprobe_record returns harness.registered with anchor and verify");
    const tracked = P.openProposals(mcpWork, opts);
    ok(tracked.length === 1 && tracked[0].patternKey === "idempotency_key_on_write", "the proposal is readable from the harness store");
    const rej = await call("zprobe_record", { session_id: surface.session_id, node_id: target.node_id, outcome: "REJECTED_BLOAT" });
    ok(rej.harness?.status === "dropped" && P.openProposals(mcpWork, opts).length === 0, "a later rejection closes it");
    await call("zprobe_record", { session_id: surface.session_id, node_id: target.node_id, outcome: "ACCEPTED", verify: "node check.mjs" });
  } finally {
    server.kill();
  }

  console.log("3. cursor hook end to end (enforce)");
  const hookScript = path.join(root, "plugins", "z-token", "scripts", "cursor-hook.mjs");
  const hook = (payload) => {
    const res = spawnSync(process.execPath, [hookScript], {
      input: JSON.stringify({ cwd: mcpWork, workspace_roots: [mcpWork], ...payload }),
      encoding: "utf8",
      timeout: 15000,
      env: { ...process.env, Z_HARNESS_DIR: harnessDir, Z_HARNESS_STOP_MODE: "enforce" },
    });
    try {
      return JSON.parse((res.stdout || "").trim() || "{}");
    } catch {
      return { _raw: res.stdout };
    }
  };
  fs.writeFileSync(path.join(mcpWork, "package.json"), '{"name":"m"}');
  fs.writeFileSync(path.join(mcpWork, ".zero-token.json"), JSON.stringify({ harness: { acceptance: [{ id: "tests", cmd: "npm test" }] } }));
  const start = hook({ hook_event_name: "sessionStart", conversation_id: "chat-new", session_id: "chat-new" });
  ok(String(start.additional_context || "").includes("accepted design proposal"), "sessionStart reminds a new chat about the open proposal");

  const other = hook({ hook_event_name: "stop", conversation_id: "chat-other", status: "completed", loop_count: 0 });
  ok(!other.followup_message, "a chat that never touched the anchor is not blocked");

  hook({ hook_event_name: "afterFileEdit", conversation_id: "chat-b", file_path: path.join(mcpWork, "server.mjs"), edits: [{ old_string: "a", new_string: "b" }] });
  hook({ hook_event_name: "afterShellExecution", conversation_id: "chat-b", command: "npm test", output: "PASS a.test.js\nTests: 3 passed, 3 total", duration: 5 });
  const blocked = hook({ hook_event_name: "stop", conversation_id: "chat-b", status: "completed", loop_count: 0 });
  ok(/PROPOSAL_UNVERIFIED/.test(blocked.followup_message || "") && !/UNTESTED_EDITS/.test(blocked.followup_message || ""), "acceptance passed, but the accepted proposal still blocks until its verify command passes");

  hook({ hook_event_name: "afterShellExecution", conversation_id: "chat-b", command: "node check.mjs", output: "PASS check ok: 2 passed", duration: 5 });
  const allowed = hook({ hook_event_name: "stop", conversation_id: "chat-b", status: "completed", loop_count: 1 });
  ok(!allowed.followup_message, "verify command passed: stop is allowed");
  ok(P.readProposals(mcpWork, opts).find((p) => p.patternKey === "idempotency_key_on_write")?.status === "delivered", "the proposal is marked delivered");

  console.log("4. claim: a chat that accepted a proposal is held until it starts it");
  ok(P.parseRecordCall("zprobe_record", { session_id: "s9", node_id: "n9", outcome: "ACCEPTED" }) === "s9:n9", "parseRecordCall reads Cursor-style tool names");
  ok(P.parseRecordCall("mcp__plugin_z-probe_z-probe__zprobe_record", JSON.stringify({ session_id: "s9", node_id: "n9", outcome: "ACCEPTED_MODIFIED" })) === "s9:n9", "parseRecordCall reads Claude-style names and JSON-string input");
  ok(P.parseRecordCall("zprobe_record", { session_id: "s9", node_id: "n9", outcome: "REJECTED_BLOAT" }) === null, "a rejection is not a claim");
  ok(P.parseRecordCall("zprobe_branch", { session_id: "s9", node_id: "n9", outcome: "ACCEPTED" }) === null, "other tools are not a claim");

  P.registerProposal(mcpWork, { nodeId: "c1", sessionId: "sc", title: "Claimed idea", sourceRef: "server.mjs:1", outcome: "ACCEPTED" }, opts);
  hook({ hook_event_name: "afterMCPExecution", conversation_id: "chat-c", tool_name: "zprobe_record", mcp_server_name: "z-probe", tool_input: JSON.stringify({ session_id: "sc", node_id: "c1", outcome: "ACCEPTED" }), result_json: "{}", duration: 5 });
  ok(P.readProposals(mcpWork, opts).find((p) => p.id === "sc:c1")?.claimedBy === "chat-c", "afterMCPExecution on zprobe_record claims the proposal for that chat");

  const stranger = hook({ hook_event_name: "stop", conversation_id: "chat-d", status: "completed", loop_count: 0 });
  ok(!stranger.followup_message, "a different chat is not held for someone else's claim");
  const held = hook({ hook_event_name: "stop", conversation_id: "chat-c", status: "completed", loop_count: 0 });
  ok(/PROPOSAL_NOT_STARTED/.test(held.followup_message || "") && /Claimed idea/.test(held.followup_message || ""), "the claiming chat is held: accepted but not started");

  const offWork = path.join(tmp, "off-repo");
  fs.mkdirSync(offWork, { recursive: true });
  fs.writeFileSync(path.join(offWork, "package.json"), '{"name":"o"}');
  const stateOff = S.createEmptyState("chat-off", offWork);
  P.registerProposal(offWork, { nodeId: "o1", sessionId: "so", title: "Off idea", sourceRef: "x.mjs:1", outcome: "ACCEPTED" }, opts);
  P.claimProposal(offWork, "so:o1", "chat-off", opts);
  const evOff = P.evaluateProposals(stateOff, P.openProposals(offWork, opts), { sessionId: "chat-off" });
  ok(evOff.pending.length === 1, "pending lists claimed-but-untouched proposals");
  ok(G.evaluateStopGate(stateOff, { harness: { stopGate: { mode: "enforce" }, proposals: { claimGate: "off" } } }, { proposals: evOff }).issues.length === 0, "harness.proposals.claimGate=off disables it");
  S.recordEditEvent(stateOff, "x.mjs", offWork, Date.now() + 5);
  const evOn = P.evaluateProposals(stateOff, P.openProposals(offWork, opts), { sessionId: "chat-off" });
  ok(evOn.pending.length === 0 && evOn.mine.length === 1, "once the chat edits the anchor the claim becomes normal ownership");

  console.log("5. claude hook: PostToolUse on the MCP tool claims it");
  const unified = path.join(root, "plugins", "z-token", "scripts", "unified-hook.mjs");
  P.registerProposal(mcpWork, { nodeId: "c2", sessionId: "sc", title: "Claude idea", sourceRef: "index.html:1", outcome: "ACCEPTED" }, opts);
  const claude = spawnSync(process.execPath, [unified, "post"], {
    input: JSON.stringify({ hook_event_name: "PostToolUse", session_id: "claude-chat", cwd: mcpWork, tool_name: "mcp__plugin_z-probe_z-probe__zprobe_record", tool_input: { session_id: "sc", node_id: "c2", outcome: "ACCEPTED" }, tool_response: {} }),
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, Z_HARNESS_DIR: harnessDir },
  });
  const claimed = P.readProposals(mcpWork, opts).find((p) => p.id === "sc:c2");
  ok(claimed?.claimedBy && claimed.claimedBy !== "chat-c", `unified hook claimed it for the Claude chat (exit ${claude.status})`);

  console.log(`PASS: ${n} advisor-to-harness checks`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
