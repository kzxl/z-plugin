// Pushes pending orders to the warehouse system: retries with backoff, stops cleanly on shutdown.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function syncOnce(pushOrder, listPending, { maxAttempts = 3, baseDelayMs = 500, signal } = {}) {
  const failed = [];
  for (const order of listPending()) {
    let pushed = false;
    for (let attempt = 1; attempt <= maxAttempts && !pushed; attempt++) {
      if (signal?.aborted) return { failed, aborted: true };
      try {
        await pushOrder(order);
        pushed = true;
      } catch {
        if (attempt < maxAttempts) await sleep(baseDelayMs * 2 ** (attempt - 1));
      }
    }
    if (!pushed) failed.push(order);
  }
  return { failed, aborted: false };
}

export function startSync(pushOrder, listPending, { intervalMs = 60000, ...options } = {}) {
  const controller = new AbortController();
  const timer = setInterval(() => {
    syncOnce(pushOrder, listPending, { ...options, signal: controller.signal });
  }, intervalMs);
  return {
    stop() {
      controller.abort();
      clearInterval(timer);
    },
  };
}
