#!/usr/bin/env node
// Delivery proof for the accepted advisor proposals that touch the API and the sync job.
import assert from "node:assert/strict";
import { createApp } from "./server.mjs";
import { syncOnce, startSync } from "./jobs.mjs";

const order = { customer: "ACME", sku: "SKU-1", qty: 2, price: 10 };
let n = 0;
const check = (name, fn) => fn().then(() => console.log(`PASS  ${name}`), (e) => { console.log(`FAIL  ${name}: ${e.message}`); process.exitCode = 1; });

await check("idempotency: the same key creates one order", async () => {
  const app = createApp();
  const headers = { "idempotency-key": "k1" };
  const a = await app.handle("POST", "/api/orders", { body: order, headers });
  const b = await app.handle("POST", "/api/orders", { body: order, headers });
  assert.equal(a.status, 201);
  assert.equal(b.status, 200);
  assert.deepEqual(b.body, a.body);
  const list = await app.handle("GET", "/api/orders");
  assert.equal(list.body.items.length, 1);
});

await check("idempotency: a missing key is rejected with a stable code", async () => {
  const res = await createApp().handle("POST", "/api/orders", { body: order });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, "IDEMPOTENCY_KEY_REQUIRED");
});

await check("pagination: limit and cursor walk the whole list once", async () => {
  const app = createApp();
  for (let i = 0; i < 5; i++) await app.handle("POST", "/api/orders", { body: order, headers: { "idempotency-key": `k${i}` } });
  const first = await app.handle("GET", "/api/orders", { query: { limit: 2 } });
  assert.equal(first.body.items.length, 2);
  assert.ok(first.body.nextCursor);
  const second = await app.handle("GET", "/api/orders", { query: { limit: 2, cursor: first.body.nextCursor } });
  assert.deepEqual(second.body.items.map((o) => o.id), [3, 4]);
  const last = await app.handle("GET", "/api/orders", { query: { limit: 2, cursor: second.body.nextCursor } });
  assert.equal(last.body.items.length, 1);
  assert.equal(last.body.nextCursor, null);
});

await check("errors: internal failures never leak the exception message", async () => {
  const db = { rows: [], insert() { throw new Error("SECRET connection string"); } };
  const app = createApp({ db, log: () => {} });
  const res = await app.handle("POST", "/api/orders", { body: order, headers: { "idempotency-key": "x" } });
  assert.equal(res.status, 500);
  assert.equal(res.body.error.code, "INTERNAL");
  assert.ok(!JSON.stringify(res.body).includes("SECRET"));
});

await check("job: a transient failure is retried with backoff", async () => {
  let calls = 0;
  const push = async () => { if (++calls < 3) throw new Error("down"); };
  const result = await syncOnce(push, () => [{ id: 1 }], { maxAttempts: 3, baseDelayMs: 1 });
  assert.equal(calls, 3);
  assert.deepEqual(result.failed, []);
});

await check("job: stop() cancels the timer", async () => {
  let calls = 0;
  const job = startSync(async () => { calls++; }, () => [{ id: 1 }], { intervalMs: 5 });
  job.stop();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls, 0);
});

if (!process.exitCode) console.log("PASS: order-api checks");
