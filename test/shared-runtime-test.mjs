// Shared runtime contract: (1) per-plugin copies of packages/z-runtime shared modules match the source,
// (2) the shared MCP stdio handler follows JSON-RPC 2.0 / MCP basics used by every z-plugin server.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { createMcpHandler, startMcpServer } from "../packages/z-runtime/src/mcp-stdio.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function ok(cond, msg) {
  if (!cond) {
    console.error("FAIL:", msg);
    process.exit(1);
  }
  console.log("  ok  ", msg);
}

try {
  execFileSync(process.execPath, [path.join(root, "tools", "sync-shared.mjs"), "--check"], { stdio: "pipe" });
  ok(true, "plugin copies of shared modules are in sync with packages/z-runtime");
} catch (err) {
  ok(false, `shared copies are stale:\n${err.stderr?.toString() || err.message}`);
}

const emittedNotifications = [];
const subscribed = new Set();
let seenClient = null;
const handle = createMcpHandler({
  name: "z-test",
  version: "9.9.9",
  tools: [{ name: "echo", inputSchema: { type: "object" } }],
  callTool: async (name, args, ctx) => {
    if (name === "echo") {
      ctx?.sendProgress?.(1, 2, "halfway");
      return { echoed: args.value };
    }
    if (name === "raw") return { content: [{ type: "text", text: "raw" }] };
    throw new Error(`Unknown tool: ${name}`);
  },
  errorPrefix: "z-test error: ",
  experimental: (clientInfo) => (clientInfo?.name === "claude-code" ? { "claude/channel": {} } : null),
  onInitialize: (_params, info) => {
    seenClient = info.clientInfo?.name || null;
  },
  sendNotification: (method, params) => emittedNotifications.push({ method, params }),
  resources: {
    list: () => [{ uri: "z://a" }],
    read: async (uri) => ({ contents: [{ uri, text: "A" }] }),
    subscribe: (uri) => subscribed.add(uri),
    unsubscribe: (uri) => subscribed.delete(uri),
  },
  methods: { "custom/hello": async () => ({ hello: true }) },
});

const call = async (obj) => handle(JSON.stringify(obj));

const init = await call({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-03-26", clientInfo: { name: "claude-code" } },
});
ok(init.result.protocolVersion === "2025-03-26", "initialize echoes the client protocol version");
ok(init.result.serverInfo.version === "9.9.9" && init.result.capabilities.resources?.subscribe === true, "initialize reports serverInfo and resources.subscribe capability");
ok(init.result.capabilities.experimental?.["claude/channel"] !== undefined && seenClient === "claude-code", "experimental capability builder receives clientInfo");

ok((await call({ jsonrpc: "2.0", method: "notifications/initialized" })) === null, "notifications get no reply");
ok((await call({ jsonrpc: "2.0", id: 2, method: "ping" })).result !== undefined, "ping returns a result");
ok((await call({ jsonrpc: "2.0", id: 3, method: "tools/list" })).result.tools[0].name === "echo", "tools/list returns tools");

const echoed = await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "echo", arguments: { value: 7 }, _meta: { progressToken: "tok-1" } } });
ok(JSON.parse(echoed.result.content[0].text).echoed === 7, "plain tool values are formatted as JSON text");
ok(
  emittedNotifications.length === 1 &&
    emittedNotifications[0].method === "notifications/progress" &&
    emittedNotifications[0].params.progressToken === "tok-1" &&
    emittedNotifications[0].params.progress === 1 &&
    emittedNotifications[0].params.total === 2,
  "ctx.sendProgress emits notifications/progress when _meta.progressToken is set"
);

const raw = await call({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "raw" } });
ok(raw.result.content[0].text === "raw" && !raw.result.isError, "MCP-shaped results pass through unchanged");

const failed = await call({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "nope" } });
ok(failed.result.isError && failed.result.content[0].text === "z-test error: Unknown tool: nope", "tool errors become isError results with prefix");

const read = await call({ jsonrpc: "2.0", id: 7, method: "resources/read", params: { uri: "z://a" } });
ok(read.result.contents[0].text === "A", "resources/read delegates to the plugin");

await call({ jsonrpc: "2.0", id: 10, method: "resources/subscribe", params: { uri: "z://a" } });
ok(subscribed.has("z://a"), "resources/subscribe delegates to the plugin");
await call({ jsonrpc: "2.0", id: 11, method: "resources/unsubscribe", params: { uri: "z://a" } });
ok(!subscribed.has("z://a"), "resources/unsubscribe delegates to the plugin");

ok((await call({ jsonrpc: "2.0", id: 8, method: "custom/hello" })).result.hello, "extra methods are routed");
ok((await call({ jsonrpc: "2.0", id: 9, method: "missing/method" })).error.code === -32601, "unknown methods return -32601");
ok((await handle("{not json")).error.code === -32700, "malformed JSON returns -32700");

const fakeIn = new PassThrough();
const fakeOut = new PassThrough();
let capturedLine = "";
fakeOut.on("data", (d) => (capturedLine += d.toString("utf8")));
const srv = startMcpServer({ name: "z-srv", version: "1.0.0", input: fakeIn, output: fakeOut });
srv.sendNotification("notifications/claude/channel", { content: "hi" });
srv.close();
fakeIn.end();
const parsedNotif = JSON.parse(capturedLine.trim());
ok(parsedNotif.jsonrpc === "2.0" && parsedNotif.method === "notifications/claude/channel" && parsedNotif.id === undefined, "startMcpServer returns sendNotification helper");

const loaderUrl = new URL("../plugins/z-gate/scripts/lib/capability-loader.mjs", import.meta.url).href;
const { locateCapability, locateRuntimeModule, loadCapability } = await import(loaderUrl);
const fromGate = new URL("../plugins/z-gate/scripts/lib/code-reviewer.mjs", import.meta.url).href;
const outlinePath = locateCapability("capability:code-outline", { from: fromGate });
ok(outlinePath && outlinePath.endsWith(path.join("z-token", "scripts", "lib", "symbol-cache.mjs")), "capability resolves to the provider's contract module");
ok(locateCapability("capability:file-observer", { from: fromGate, module: "scripts/lib/db.mjs" })?.endsWith(path.join("z-brain", "scripts", "lib", "db.mjs")), "module override resolves inside the provider");
ok(locateCapability("capability:does-not-exist", { from: fromGate }) === null, "unknown capability resolves to null");
ok(locateRuntimeModule("harness-state.mjs", { from: fromGate })?.endsWith(path.join("packages", "z-runtime", "src", "harness-state.mjs")), "runtime module resolves to packages/z-runtime");
ok(typeof (await loadCapability("capability:repo-map", { from: fromGate }))?.buildRepoMap === "function", "loadCapability imports the provider module");

console.log("PASS: shared runtime contract");
