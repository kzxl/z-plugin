#!/usr/bin/env node
/**
 * Asynchronous Harvest Queue Automated Test Suite
 * Validates sequential write serialization, exponential backoff, lock retry,
 * fallback logging, callback fault isolation, and clear() race safety.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function ok(cond, msg) {
  assert.ok(cond, msg);
  console.log('  ok  ', msg);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zbrain-queue-'));
const tempDbPath = path.join(tempDir, 'data', 'zbrain.sqlite');
const fallbackLogPath = path.join(tempDir, 'fallback.jsonl');

process.env.ZBRAIN_DB_PATH = tempDbPath;

const { getDb, countAtoms, closeDb } = await import('../plugins/z-brain/scripts/lib/db.mjs');
const { AsyncHarvestQueue, defaultHarvestQueue, enqueueHarvest } = await import('../plugins/z-brain/scripts/lib/harvest-queue.mjs');

try {
  console.log('z-brain: asynchronous harvest queue - concurrent serialization');

  const queue = new AsyncHarvestQueue({
    baseDelayMs: 5,
    maxRetries: 3,
    fallbackLogPath
  });

  const tasks = [
    'Task 1 Concurrent Deadlock | Cause 1 | Fix 1',
    'Task 2 Memory Leak | Cause 2 | Fix 2',
    'Task 3 N+1 Query Hazard | Cause 3 | Fix 3',
    'Task 4 Sync-over-async .Result | Cause 4 | Fix 4',
    'Task 5 Async void crash | Cause 5 | Fix 5'
  ];

  const results = await Promise.all(
    tasks.map((t, idx) =>
      queue.enqueue({
        input: t,
        project: 'test_concurrency',
        tags: ['concurrent', `task_${idx}`],
        trust_level: 'verified_fact'
      })
    )
  );

  ok(results.length === 5, 'all 5 concurrent harvest promises resolved');
  ok(results.every((r) => r.success === true), 'all 5 atoms harvested successfully');

  const stats = queue.getStats();
  ok(stats.enqueued === 5, 'stats tracked 5 enqueued tasks');
  ok(stats.processed === 5, 'stats tracked 5 processed tasks');
  ok(stats.failed === 0, 'zero failed tasks in queue');
  ok(queue.isIdle() === true, 'queue is idle after processing');
  ok(queue.getQueueLength() === 0, 'getQueueLength() reports 0 when drained');
  await queue.processNext();
  ok(queue.isIdle() === true, 'processNext() on empty queue is a safe no-op');

  const db = getDb();
  const totalCount = countAtoms(db);
  ok(totalCount === 5, `total atoms in database matches 5 (got: ${totalCount})`);

  const viaDefault = await enqueueHarvest({
    input: 'Default Queue Task | Shared instance | Verified enqueueHarvest',
    project: 'test_default'
  });
  ok(viaDefault.success === true && defaultHarvestQueue.isIdle(), 'enqueueHarvest processes via defaultHarvestQueue');

  console.log('z-brain: asynchronous harvest queue - real falsification fault tests');

  // 1. SQLITE_BUSY retry recovery
  let busyAttempts = 0;
  const retryQueue = new AsyncHarvestQueue({
    baseDelayMs: 1,
    maxRetries: 4,
    harvestFn: (task) => {
      busyAttempts += 1;
      if (busyAttempts <= 2) {
        throw new Error('SQLITE_BUSY: database is locked');
      }
      return { success: true, id: 101, task };
    }
  });
  const retryRes = await retryQueue.enqueue({ input: 'retry test' });
  const retryStats = retryQueue.getStats();
  ok(retryRes.success === true && retryStats.retries === 2 && retryStats.processed === 1 && retryStats.failed === 0,
    'SQLITE_BUSY retries twice with exponential backoff and succeeds on attempt 3'
  );

  // 2. Exhausted retries + fallback JSONL persistence
  const exhaustedLog = path.join(tempDir, 'nested', 'exhausted-fallback.jsonl');
  const failQueue = new AsyncHarvestQueue({
    baseDelayMs: 1,
    maxRetries: 2,
    fallbackLogPath: exhaustedLog,
    harvestFn: () => {
      throw new Error('SQLITE_BUSY: database is locked');
    }
  });
  await assert.rejects(
    failQueue.enqueue({ input: 'doomed task' }),
    /SQLITE_BUSY: database is locked/
  );
  ok(failQueue.getStats().failed === 1 && fs.existsSync(exhaustedLog), 'exhausted retries reject and persist fallback JSONL');
  const fallbackRecord = JSON.parse(fs.readFileSync(exhaustedLog, 'utf8').trim());
  ok(fallbackRecord.task?.input === 'doomed task' && fallbackRecord.error.includes('SQLITE_BUSY'),
    'fallback JSONL captures exact failed task and root error'
  );

  // 3. Throwing onSuccess does not trigger false failure or corrupt stats
  const onSuccessQueue = new AsyncHarvestQueue({
    baseDelayMs: 1,
    maxRetries: 2,
    harvestFn: () => ({ success: true, id: 202 }),
    onSuccess: () => {
      throw new Error('callback boom');
    }
  });
  const cbOk = await onSuccessQueue.enqueue({ input: 'callback ok' });
  ok(cbOk.id === 202 && onSuccessQueue.getStats().processed === 1 && onSuccessQueue.getStats().failed === 0,
    'throwing onSuccess callback does not cause false failure or double-count'
  );

  // 4. Throwing onError does not wedge processing flag permanently
  let seq = 0;
  const noWedgeQueue = new AsyncHarvestQueue({
    baseDelayMs: 1,
    maxRetries: 1,
    harvestFn: () => {
      seq += 1;
      if (seq === 1) throw new Error('hard failure');
      return { success: true, id: 303 };
    },
    onError: () => {
      throw new Error('onError exploded');
    }
  });
  await assert.rejects(noWedgeQueue.enqueue({ input: 'first fails' }), /hard failure/);
  const secondOk = await noWedgeQueue.enqueue({ input: 'second must run' });
  ok(secondOk.id === 303 && noWedgeQueue.isIdle() === true, 'throwing onError never wedges queue processing');

  // 5. clear() during active backoff rejects pending waiters and prevents dual loops
  let clearCalls = 0;
  const clearQueue = new AsyncHarvestQueue({
    baseDelayMs: 25,
    maxRetries: 3,
    harvestFn: () => {
      clearCalls += 1;
      if (clearCalls === 1) throw new Error('SQLITE_BUSY: locked during clear');
      return { success: true, call: clearCalls };
    }
  });
  const p1 = clearQueue.enqueue({ input: 'inflight backoff' });
  const p2 = clearQueue.enqueue({ input: 'queued waiter' });
  const p1Check = assert.rejects(p1, /Harvest queue cleared/);
  const p2Check = assert.rejects(p2, /Harvest queue cleared/);
  await new Promise((r) => setTimeout(r, 5));
  clearQueue.clear();
  await Promise.all([p1Check, p2Check]);
  const p3 = await clearQueue.enqueue({ input: 'fresh after clear' });
  ok(p3.success === true && clearQueue.isIdle() === true, 'clear() rejects stale tasks cleanly without wedging or dual loops');

  console.log('\nall harvest queue tests passed!');
} finally {
  closeDb();
  fs.rmSync(tempDir, { recursive: true, force: true });
}
