/**
 * Shared SQLite helpers for z-plugin stores (node:sqlite, Node >= 22).
 *
 * Source of truth: packages/z-runtime/src/sqlite-store.mjs. tools/sync-shared.mjs copies it into each
 * plugin that uses node:sqlite as scripts/lib/sqlite-store.mjs.
 *
 * openSqlite applies one concurrency profile to every writable store: WAL journal, NORMAL sync and a
 * busy timeout, because MCP servers, hooks and CLIs of several hosts open the same files concurrently.
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const DEFAULT_BUSY_TIMEOUT_MS = 5000;

/**
 * @param {string} dbPath
 * @param {{ readOnly?: boolean, busyTimeoutMs?: number, foreignKeys?: boolean, cacheSizeKb?: number }} [options]
 */
export function openSqlite(dbPath, options = {}) {
  const { readOnly = false, busyTimeoutMs = DEFAULT_BUSY_TIMEOUT_MS, foreignKeys = false, cacheSizeKb } = options;
  if (readOnly) return new DatabaseSync(dbPath, { readOnly: true });

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.trunc(busyTimeoutMs))};`);
  if (foreignKeys) db.exec("PRAGMA foreign_keys = ON;");
  if (cacheSizeKb) db.exec(`PRAGMA cache_size = -${Math.trunc(cacheSizeKb)};`);
  return db;
}

export function tableColumns(db, table) {
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
}

/** Idempotently adds missing columns: { columnName: "TEXT NOT NULL DEFAULT ''" }. Returns the added names. */
export function addMissingColumns(db, table, columns) {
  const existing = tableColumns(db, table);
  const added = [];
  for (const [name, definition] of Object.entries(columns)) {
    if (existing.has(name)) continue;
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition};`);
    added.push(name);
  }
  return added;
}

export function getUserVersion(db) {
  return Number(db.prepare("PRAGMA user_version").get()?.user_version || 0);
}

export function setUserVersion(db, version) {
  db.exec(`PRAGMA user_version = ${Math.trunc(version)}`);
}
