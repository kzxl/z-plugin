/**
 * Asynchronous In-Memory Write Queue with Exponential Backoff & Retry
 * Protects SQLite WAL from SQLITE_BUSY lock contention under concurrent multi-agent workloads.
 */

import fs from 'node:fs';
import path from 'node:path';
import { harvestKnowledge } from './harvest.mjs';

export class AsyncHarvestQueue {
  constructor(options = {}) {
    this.queue = [];
    this.processing = false;
    this._generation = 0;
    this.maxRetries = options.maxRetries || 5;
    this.baseDelayMs = options.baseDelayMs || 15;
    this.fallbackLogPath = options.fallbackLogPath || null;
    this.harvestFn = typeof options.harvestFn === 'function' ? options.harvestFn : harvestKnowledge;
    this.onSuccess = options.onSuccess || null;
    this.onError = options.onError || null;
    this.stats = {
      enqueued: 0,
      processed: 0,
      retries: 0,
      failed: 0
    };
  }

  /**
   * Enqueue a harvest task.
   * Returns a Promise that resolves when the atom is successfully written.
   */
  enqueue(task) {
    this.stats.enqueued++;
    return new Promise((resolve, reject) => {
      this.queue.push({
        task,
        resolve,
        reject,
        attempts: 0,
        enqueuedAt: Date.now()
      });
      this.processNext();
    });
  }

  async processNext() {
    if (this.processing || this.queue.length === 0) return;
    this.processing = true;
    const gen = this._generation;

    try {
      while (this.queue.length > 0 && this._generation === gen) {
        const item = this.queue.shift();
        let success = false;
        let result = null;
        let lastError = null;

        while (item.attempts < this.maxRetries && this._generation === gen) {
          try {
            item.attempts++;
            result = this.harvestFn(item.task);
            this.stats.processed++;
            success = true;
            break;
          } catch (err) {
            lastError = err;
            const isLockError = err?.message && (
              err.message.includes('locked') ||
              err.message.includes('busy') ||
              err.message.includes('SQLITE_BUSY')
            );

            if (isLockError && item.attempts < this.maxRetries) {
              this.stats.retries++;
              // Exponential backoff with jitter: baseDelay * 2^attempts + random(0, 15)ms
              const delay = (this.baseDelayMs * Math.pow(2, item.attempts)) + Math.floor(Math.random() * 15);
              await new Promise((r) => setTimeout(r, delay));
              if (this._generation !== gen) {
                item.reject(new Error('Harvest queue cleared'));
                return;
              }
            } else {
              // Non-lock error or exhausted retries
              break;
            }
          }
        }

        if (this._generation !== gen) {
          if (!success) item.reject(new Error('Harvest queue cleared'));
          return;
        }

        if (success) {
          if (this.onSuccess) {
            try { this.onSuccess(result, item.task); } catch {}
          }
          item.resolve(result);
        } else {
          this.stats.failed++;
          const detail = lastError?.message ? ` (${lastError.message})` : '';
          const failureErr = new Error(
            `Harvest failed after ${item.attempts} attempts: lock contention or database error.${detail}`
          );
          if (this.fallbackLogPath) {
            try {
              fs.mkdirSync(path.dirname(this.fallbackLogPath), { recursive: true });
              fs.appendFileSync(
                this.fallbackLogPath,
                JSON.stringify({ task: item.task, error: failureErr.message, at: new Date().toISOString() }) + '\n'
              );
            } catch {}
          }
          if (this.onError) {
            try { this.onError(failureErr, item.task); } catch {}
          }
          item.reject(failureErr);
        }
      }
    } finally {
      if (this._generation === gen) {
        this.processing = false;
      }
    }
  }

  getQueueLength() {
    return this.queue.length;
  }

  isIdle() {
    return !this.processing && this.queue.length === 0;
  }

  getStats() {
    return { ...this.stats, currentQueueLength: this.queue.length };
  }

  clear() {
    this._generation += 1;
    const pending = this.queue;
    this.queue = [];
    this.processing = false;
    const clearErr = new Error('Harvest queue cleared');
    for (const item of pending) {
      try { item.reject(clearErr); } catch {}
    }
  }
}

export const defaultHarvestQueue = new AsyncHarvestQueue();

export function enqueueHarvest(task) {
  return defaultHarvestQueue.enqueue(task);
}
