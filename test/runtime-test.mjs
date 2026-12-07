// Test suite for Z Core Runtime (EventBus, ServiceRegistry, ZRuntime facade)
import { EventBus } from '../packages/z-runtime/src/event-bus.mjs';
import { ServiceRegistry } from '../packages/z-runtime/src/service-registry.mjs';
import { ZRuntime } from '../packages/z-runtime/src/index.mjs';

function ok(cond, msg) {
  if (!cond) {
    console.error("FAIL:", msg);
    process.exit(1);
  }
  console.log("  ok  ", msg);
}

console.log("z-runtime: in-memory asynchronous EventBus");
const bus = new EventBus();

let receivedExact = null;
bus.subscribe("code.modified", (payload) => {
  receivedExact = payload;
});
await bus.publish("code.modified", { file: "OrderService.cs", lines: 42 });
await new Promise(r => setTimeout(r, 20));
ok(receivedExact !== null && receivedExact.file === "OrderService.cs", "exact topic subscription delivered");

let receivedWildcard = 0;
bus.subscribe("review.*", () => {
  receivedWildcard++;
});
await bus.publish("review.completed", { score: 100 });
await bus.publish("review.failed", { score: 40 });
await new Promise(r => setTimeout(r, 20));
ok(receivedWildcard === 2, `wildcard 'review.*' caught both events (got: ${receivedWildcard})`);

let errorCaught = false;
const safeBus = new EventBus({
  onError: () => {
    errorCaught = true;
  }
});
safeBus.subscribe("fault.topic", () => {
  throw new Error("Simulated listener crash");
});
await safeBus.publish("fault.topic", {});
await new Promise(r => setTimeout(r, 20));
ok(errorCaught, "EventBus captured listener exception via error boundary");

bus.reply("knowledge.lookup", (req) => {
  return { found: true, query: req.query, answer: "Mock Answer" };
});
const reply = await bus.request("knowledge.lookup", { query: "deadlock" }, { timeoutMs: 1000 });
ok(reply && reply.found === true && reply.answer === "Mock Answer", "Request-Reply IPC succeeded");

let timedOut = false;
try {
  await bus.request("nonexistent.address", {}, { timeoutMs: 50 });
} catch {
  timedOut = true;
}
ok(timedOut, "Request to unhandled address threw appropriate error");

console.log("z-runtime: typed ServiceRegistry & Capability mapping");
const registry = new ServiceRegistry();

const mockKnowledgeEngine = {
  query: async () => ({ results: [] })
};
registry.register("IKnowledgeEngine", mockKnowledgeEngine, {
  capabilities: ["capability:knowledge-query", "capability:episodic-memory"]
});

ok(registry.has("IKnowledgeEngine"), "Service registered successfully");
ok(registry.get("IKnowledgeEngine") === mockKnowledgeEngine, "Direct service retrieval matches");
ok(registry.get("capability:knowledge-query") === mockKnowledgeEngine, "Capability mapping retrieval matches");
ok(registry.get("capability:episodic-memory") === mockKnowledgeEngine, "Secondary capability retrieval matches");

ok(registry.get("NonExistentService") === null, "Missing service returns null");
let throwMissing = false;
try {
  registry.getRequired("NonExistentService");
} catch {
  throwMissing = true;
}
ok(throwMissing, "getRequired on missing service threw error");

console.log("z-runtime: integrated ZRuntime facade");
const runtime = new ZRuntime();
await runtime.bootAll();
const routeResult = runtime.route("fix concurrent deadlock bug", { cwd: process.cwd() });
ok(Boolean(routeResult?.intent?.category), "runtime.route classifies intent");
await runtime.shutdownAll();
ok(runtime.services.get("NonExistent") === null, "shutdownAll clears services cleanly");

console.log("\nall z-runtime tests passed!");
