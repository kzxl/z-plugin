#!/usr/bin/env node
/**
 * Ledger-driven threshold calibration for z-token guard.read.maxBytes and search.sparseThreshold.
 *
 * Reads ~/.zero-token/ledger.jsonl (30d default), summarizes block/warn/miss distributions,
 * and prints recommended config patches (does not write unless --apply with a workspace path).
 *
 *   node plugins/z-token/scripts/calibrate-thresholds.mjs
 *   node plugins/z-token/scripts/calibrate-thresholds.mjs --days 30 --apply .
 *   npm run calibrate
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readLedger } from "./lib/ledger.mjs";
import { DEFAULT_CONFIG, loadConfig, mergeConfig } from "./lib/config.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function calibrate(entries, current = DEFAULT_CONFIG) {
  const readEvents = entries.filter((e) => e.event === "read" && (e.t === "deny" || e.t === "warn"));
  const sizes = readEvents.map((e) => Number(e.bytes) || 0).filter((n) => n > 0).sort((a, b) => a - b);
  const toolMiss = entries.filter((e) => e.t === "tool" && /miss|empty|0 matches/i.test(String(e.reason || e.event || "")));
  const searchTools = entries.filter((e) => e.t === "tool" && /search|outline/i.test(String(e.event || "")));

  const curMax = current?.guard?.read?.maxBytes ?? 131072;
  const curSparse = current?.search?.sparseThreshold ?? 10;

  let recommendedMax = curMax;
  if (sizes.length >= 8) {
    // Sit just under the p40 of blocked/warned oversized reads so routine mid-size files stay allowed.
    const p40 = percentile(sizes, 40);
    recommendedMax = Math.min(512 * 1024, Math.max(64 * 1024, Math.round(p40 / 1024) * 1024));
  }

  let recommendedSparse = curSparse;
  if (searchTools.length >= 10) {
    const missRate = toolMiss.length / Math.max(1, searchTools.length);
    if (missRate > 0.35) recommendedSparse = Math.min(25, curSparse + 5);
    else if (missRate < 0.1) recommendedSparse = Math.max(5, curSparse - 2);
  }

  return {
    sample: {
      daysEntries: entries.length,
      readBlocks: readEvents.length,
      searchTools: searchTools.length,
      searchMissLike: toolMiss.length,
      readSizeP40: sizes.length ? percentile(sizes, 40) : null,
      readSizeP80: sizes.length ? percentile(sizes, 80) : null,
    },
    current: { guardReadMaxBytes: curMax, searchSparseThreshold: curSparse },
    recommended: { guardReadMaxBytes: recommendedMax, searchSparseThreshold: recommendedSparse },
    changed: recommendedMax !== curMax || recommendedSparse !== curSparse,
  };
}

export function applyCalibration(report, applyDir) {
  if (!report?.changed || !applyDir) return null;
  const target = path.join(applyDir, ".zero-token.json");
  let existing = {};
  try {
    existing = JSON.parse(fs.readFileSync(target, "utf8"));
  } catch {}
  const next = mergeConfig(existing, {
    guard: { read: { maxBytes: report.recommended.guardReadMaxBytes } },
    search: { sparseThreshold: report.recommended.searchSparseThreshold },
  });
  fs.writeFileSync(target, `${JSON.stringify(next, null, 2)}\n`);
  return target;
}

function main() {
  const args = process.argv.slice(2);
  const daysIdx = args.indexOf("--days");
  const days = daysIdx >= 0 ? Number(args[daysIdx + 1]) || 30 : 30;
  const applyIdx = args.indexOf("--apply");
  const applyDir = applyIdx >= 0 ? path.resolve(args[applyIdx + 1] || ".") : null;

  const cwd = applyDir || process.cwd();
  const cfg = loadConfig(here, cwd);
  const entries = readLedger(days);
  const report = calibrate(entries, cfg);

  console.log(JSON.stringify({ days, ...report }, null, 2));

  if (!applyDir) {
    if (report.changed) {
      console.log("\nDry-run only. Re-run with --apply <workspace> to write .zero-token.json overrides.");
    }
    return;
  }

  if (!report.changed) {
    console.log("No threshold changes recommended; config left untouched.");
    return;
  }

  const target = applyCalibration(report, applyDir);
  console.log(`Wrote recommendations to ${target}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
