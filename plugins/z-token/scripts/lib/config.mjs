// Shared configuration: plugin defaults, overridden by a user-level file that
// survives plugin updates.
//
// Precedence (later wins):
//   1. DEFAULT_CONFIG below
//   2. <plugin>/scripts/config.json       (shipped defaults)
//   3. ~/.zcode/zero-token.config.json    (or $ZERO_TOKEN_CONFIG)
//   4. <workspace>/.zero-token.json       (per-repository overrides)
//
// Hooks must never print to stdout while loading config, so every failure is
// silent and falls back to the previous layer.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_CONFIG = {
  guard: {
    enabled: true,
    mode: "warn",
    read: {
      maxBytes: 131072,
      suggestLines: 200,
      maxLimitLines: 400,
    },
    bash: {
      enabled: true,
      catMaxBytes: 131072,
      denyRecursiveGrep: true,
      denyPatchLog: true,
      denyVerboseBuild: false,
    },
  },
  loopBreaker: {
    enabled: true,
    threshold: 3,
  },
  harness: {
    enabled: true,
    stopGate: {
      mode: "warn",
      maxBlocks: 2,
      runGateDiff: false,
    },
    thrash: {
      enabled: true,
      maxEditFailCycles: 3,
    },
    trace: {
      enabled: true,
    },
  },
  build: {
    toolchain: "auto",
    msbuildPath: "",
    configuration: "Debug",
    platform: "Any CPU",
  },
  search: {
    extensions: [],
    respectGitignore: true,
    cacheTtlMs: 30000,
    cacheMaxBytes: 33554432,
    contextSparse: 1,
    sparseThreshold: 10,
    legacyEncodings: ["windows-1258"],
    enrichSymbols: false,
    groupBySymbol: false,
  },
  failureContext: { enabled: false, includeSnippets: false, maxSnippets: 3, maxLinesPerSnippet: 12, maxTotalBytes: 4096 },
  hooks: { postToolSymbolContext: false, maxLocations: 8, maxContextBytes: 2048, maxLatencyMs: 10 },
  run: {
    timeoutMs: 600000,
  },
};

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function mergeConfig(base, extra) {
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) return base;
  const out = { ...base };
  for (const [key, value] of Object.entries(extra)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      out[key] = mergeConfig(base?.[key] && typeof base[key] === "object" ? base[key] : {}, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function userConfigPath() {
  if (process.env.ZERO_TOKEN_CONFIG) return process.env.ZERO_TOKEN_CONFIG;
  if (process.env.TOKEN_DIET_CONFIG) return process.env.TOKEN_DIET_CONFIG;
  const sharedCfg = path.join(os.homedir(), ".zero-token", "config.json");
  if (fs.existsSync(sharedCfg)) return sharedCfg;
  const zcodeCfg = path.join(os.homedir(), ".zcode", "zero-token.config.json");
  if (fs.existsSync(zcodeCfg)) return zcodeCfg;
  const oldZcodeCfg = path.join(os.homedir(), ".zcode", "token-diet.config.json");
  if (fs.existsSync(oldZcodeCfg)) return oldZcodeCfg;
  const agCfg = path.join(os.homedir(), ".gemini", "zero-token.config.json");
  if (fs.existsSync(agCfg)) return agCfg;
  return zcodeCfg;
}

export function loadConfig(scriptDir, cwd) {
  let cfg = mergeConfig(structuredClone(DEFAULT_CONFIG), readJson(path.join(scriptDir, "config.json")) || {});
  const user = readJson(userConfigPath());
  if (user) cfg = mergeConfig(cfg, user);
  if (cwd) {
    const workspace = readJson(path.join(cwd, ".zero-token.json")) || readJson(path.join(cwd, ".token-diet.json"));
    if (workspace) cfg = mergeConfig(cfg, workspace);
  }
  return cfg;
}
