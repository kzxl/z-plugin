// Shared zero-token PreToolUse/PostToolUse guard and loop-breaker logic.
// Zero heavy dependencies so hook startup remains minimal.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export function fileSize(p) {
  try {
    const st = fs.statSync(p);
    return st.isFile() ? st.size : -1;
  } catch {
    return -1;
  }
}

// Resolve a possibly relative path from a hook payload. Accepts Git-Bash style
// "/c/Users/..." in addition to native Windows paths.
export function resolveExisting(p, cwd) {
  const candidates = [];
  const msys = String(p).match(/^\/([a-zA-Z])\/(.*)$/);
  if (msys) candidates.push(`${msys[1].toUpperCase()}:/${msys[2]}`);
  candidates.push(path.resolve(cwd || process.cwd(), p));
  candidates.push(path.resolve(p));
  for (const c of candidates) {
    if (fileSize(c) >= 0) return c;
  }
  return candidates[0];
}

function approxLines(bytes) {
  return Math.round(bytes / 38);
}

export function resolveGuardMode(cfg, sectionMode) {
  const raw = String(
    process.env.ZERO_TOKEN_GUARD_MODE ||
      process.env.Z_TOKEN_GUARD_MODE ||
      sectionMode ||
      cfg?.guard?.mode ||
      "warn"
  ).toLowerCase();
  return raw === "deny" ? "deny" : "warn";
}

function stripHeredocs(command) {
  return command.replace(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\s*(?:\n|$))/g, " ");
}

function stripQuoted(s) {
  return s.replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""');
}

function pathArgs(command) {
  const tokens = command.match(/"[^"]+"|'[^']+'|\S+/g) || [];
  const out = [];
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i].replace(/^["']|["']$/g, "");
    if (!t) continue;
    if (/^[|&>]/.test(t)) break;
    if (t.startsWith("-")) continue;
    if (/^\d+$/.test(t)) continue;
    out.push(t);
  }
  return out;
}

function isMinified(file, size) {
  if (/\.min\.(js|css)$/i.test(file)) return true;
  if (size < 20000) return false;
  try {
    const fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(4096);
    const n = fs.readSync(fd, buf, 0, 4096, 0);
    fs.closeSync(fd);
    if (n < 500) return false;
    let nl = 0;
    for (let i = 0; i < n; i++) if (buf[i] === 10) nl++;
    return nl <= 3;
  } catch {
    return false;
  }
}

function effectiveMax(file, size, maxBytes) {
  return isMinified(file, size) ? Math.floor(maxBytes / 4) : maxBytes;
}

function prefixVerb(mode) {
  return mode === "deny" ? "zero-token blocked" : "zero-token warning:";
}

function writeJsonAtomic(filePath, obj) {
  const tmp = `${filePath}.${process.pid}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(obj));
    fs.renameSync(tmp, filePath);
  } catch {
    try { fs.rmSync(tmp, { force: true }); } catch {}
  }
}

/**
 * Evaluates Read/read_file and Bash/run_command token-budget guards.
 * @returns {{ mode: 'warn'|'deny', reason: string, meta: object } | null}
 */
export function evaluateTokenGuard(cfg, ev, tool, input, cwd) {
  const g = cfg?.guard || {};
  if (g.enabled === false) return null;

  // --- Read without a usable limit on a large file --------------------------
  const isRead = tool === "Read" || tool === "read_file";
  if (isRead) {
    const r = g.read || {};
    const mode = resolveGuardMode(cfg, r.mode);
    const maxBytes = r.maxBytes ?? 131072;
    const maxLimitLines = r.maxLimitLines ?? 400;
    const p = input.file_path || input.Path || input.path;
    let limit = typeof input.limit === "number" ? input.limit : null;
    if (limit === null && typeof input.StartLine === "number" && typeof input.EndLine === "number") {
      limit = Math.max(1, input.EndLine - input.StartLine + 1);
    }
    const hasLimit = limit !== null && limit > 0;
    const tooBig = hasLimit && limit > maxLimitLines;
    if (p && (!hasLimit || tooBig)) {
      const full = resolveExisting(p, cwd);
      const size = fileSize(full);
      const budget = effectiveMax(full, size, maxBytes);
      if (size > budget) {
        const name = path.basename(p);
        const kb = Math.round(size / 1024);
        const lines = approxLines(size);
        const approxK = Math.round(size / 3.6 / 1000);
        const compact = budget < maxBytes ? ` It looks minified, so the read budget is ${Math.round(budget / 1024)} KB.` : "";
        const reason = tooBig
          ? `${prefixVerb(mode)} ${tool} with limit=${limit} on ${name} (${kb} KB) is effectively a full read (~${approxK}k tokens).${compact} ` +
            `Use limit<=${maxLimitLines} with an offset, or the zero-token "outline" tool.`
          : `${prefixVerb(mode)} a full read of ${name} (${kb} KB, ~${lines} lines): roughly ${approxK}k tokens.${compact} ` +
            `Use limit<=${maxLimitLines} with an offset, or the zero-token "outline" tool; ` +
            `if you have no MCP tools, locate what you need with grep -n -m 20 "<symbol>" ${name}.`;
        return { mode, reason, meta: { event: "read", bytes: size, file: name } };
      }
    }
  }

  // --- Bash / Terminal commands that dump unbounded output ------------------
  const isCommand = tool === "Bash" || tool === "run_command" || tool === "Terminal" || tool === "execute_command";
  if (isCommand) {
    const b = g.bash || {};
    if (b.enabled !== false) {
      const mode = resolveGuardMode(cfg, b.mode);
      const cmd = String(input.command || input.CommandLine || input.cmd || "").trim();
      if (cmd) {
        const noHeredoc = stripHeredocs(cmd);
        const execLike = stripQuoted(noHeredoc);

        if (b.denyRecursiveGrep !== false) {
          const recursiveGrep = /\bgrep\s+(-\S*r\S*|--recursive)\b/.test(execLike);
          const recursiveFindstr = /\bfindstr\s+\/s\b/i.test(execLike) && !/\/m\b/i.test(execLike);
          const rg = /\brg\b/.test(execLike);
          const bounded =
            /\bgrep\s+-\S*l/.test(execLike) ||
            /(?:^|\s)-[a-zA-Z]*l[a-zA-Z]*(?=\s|$)/.test(execLike) ||
            /--files-with-matches/.test(execLike) ||
            /\s-m\s*\d/.test(execLike) ||
            /--max-count/.test(execLike) ||
            /\|\s*head\b/.test(execLike);
          const rgBounded =
            /\s-l\b/.test(execLike) ||
            /--files-with-matches/.test(execLike) ||
            /\s-m\s*\d/.test(execLike) ||
            /--max-count/.test(execLike) ||
            /\|\s*head\b/.test(execLike);
          if (recursiveGrep && !bounded) {
            return {
              mode,
              reason: `${prefixVerb(mode)} unbounded recursive grep. Add -m 5 or -l, pipe through head, or use the zero-token "search" tool (returns file:line with 2 context lines, capped at 8 KB).`,
              meta: { event: "grep" }
            };
          }
          if (recursiveFindstr) {
            return {
              mode,
              reason: `${prefixVerb(mode)} "findstr /s" without /m. Add /m, or use the zero-token "search" tool.`,
              meta: { event: "grep" }
            };
          }
          if (rg && !rgBounded) {
            return {
              mode,
              reason: `${prefixVerb(mode)} rg without a cap. Add -l, -m 5, or pipe through head; or use the zero-token "search" tool.`,
              meta: { event: "grep" }
            };
          }
        }

        if (b.denyPatchLog !== false) {
          if (/\bgit\s+log\b/.test(execLike) && /(\s-p\b|--patch)/.test(execLike) && !/(-n\s*\d|--max-count)/.test(execLike)) {
            return {
              mode,
              reason: `${prefixVerb(mode)} "git log --patch" without a limit. Add -n 20, or use --stat for a summary.`,
              meta: { event: "git-log" }
            };
          }
          if (/^\s*git\s+diff\s*$/i.test(execLike.trim())) {
            return {
              mode,
              reason: `${prefixVerb(mode)} bare "git diff" without target or limit. Use "git diff --stat" for a summary, or specify a target file: "git diff <file>".`,
              meta: { event: "git-diff" }
            };
          }
        }

        const isRecursiveDir = /\b(Get-ChildItem|gci|dir)\b/i.test(execLike) && /(?:^|\s)(?:-r\b|-recurse\b|\/s\b)/i.test(execLike);
        const isDirBounded = /(?:-depth\s+[1-3]\b|-name\b|-filter\b|-include\b|\|\s*(?:select|sls|head)\b)/i.test(execLike);
        if (isRecursiveDir && !isDirBounded) {
          return {
            mode,
            reason: `${prefixVerb(mode)} unbounded recursive directory walk ("Get-ChildItem -Recurse" / "dir /s"). Add -Depth 2, or use the zero-token "fsindex" / "search" tool.`,
            meta: { event: "dir-walk" }
          };
        }

        if (b.denyVerboseBuild === true) {
          if (/\b(dotnet\s+build|msbuild)\b/.test(execLike) && !/(-v:\s*[qm]\b|--verbosity\s+(quiet|minimal))/.test(execLike)) {
            return {
              mode,
              reason: `${prefixVerb(mode)} verbose build logs are huge. Use the zero-token "build" tool (returns only errors and grouped warnings), or add -v:q.`,
              meta: { event: "build" }
            };
          }
        }

        if (/\b(cat|type|more|Get-Content|gc)\b/i.test(noHeredoc)) {
          const maxBytes = b.catMaxBytes ?? 131072;
          for (const p of pathArgs(noHeredoc)) {
            const full = resolveExisting(p, cwd);
            const size = fileSize(full);
            const budget = effectiveMax(full, size, maxBytes);
            if (size > budget) {
              const isCode = /\.(cs|ts|tsx|js|mjs|cjs|java|kt|py|go|rb|php|cpp|h|hpp|c|xaml)$/i.test(p);
              return {
                mode,
                reason: `${prefixVerb(mode)} dumping ${path.basename(p)} (${Math.round(size / 1024)} KB) to the terminal. ` +
                  (isCode
                    ? `Use the zero-token "outline" tool first, or head -n 100.`
                    : `Read a slice instead: head -n 100, sed -n '1,100p', or the zero-token "search" tool.`),
                meta: { event: "cat", bytes: size, file: path.basename(p) }
              };
            }
          }
        }

        const readAll = noHeredoc.match(/\bReadAllText\(\s*['"]([^'"]+)['"]/i);
        if (readAll) {
          const full = resolveExisting(readAll[1], cwd);
          const size = fileSize(full);
          const budget = effectiveMax(full, size, b.catMaxBytes ?? 131072);
          if (size > budget) {
            return {
              mode,
              reason: `${prefixVerb(mode)} ReadAllText on ${path.basename(readAll[1])} (${Math.round(size / 1024)} KB). Read a slice instead: Get-Content -TotalCount 100, or the zero-token "outline" tool.`,
              meta: { event: "readall", bytes: size, file: path.basename(readAll[1]) }
            };
          }
        }
      }
    }
  }

  return null;
}

function updateLoopState(cfg, ev, tool, input, cwd) {
  const lb = cfg?.loopBreaker || {};
  if (lb.enabled === false || !tool) return null;
  const threshold = lb.threshold ?? 3;
  const rawSession = ev.conversationId || ev.session_id || ev.sessionId || ev.conversation_id || (cwd ? path.basename(cwd) : "default");
  const session = String(rawSession).replace(/[^\w.-]/g, "_");
  const fingerprint = crypto
    .createHash("sha1")
    .update(tool + "\u0000" + JSON.stringify(input ?? {}))
    .digest("hex")
    .slice(0, 16);

  const dir = path.join(os.tmpdir(), "zero-token");
  const file = path.join(dir, `loops-${session}.json`);
  let state = {};
  try {
    state = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {}

  const entry = state[fingerprint] || { tool, count: 0, warned: false };
  entry.count += 1;
  entry.tool = tool;
  state[fingerprint] = entry;

  const keys = Object.keys(state);
  if (keys.length > 200) {
    for (const k of keys.slice(0, keys.length - 200)) delete state[k];
  }

  const hitThreshold = entry.count >= threshold && !entry.warned;
  if (hitThreshold) entry.warned = true;
  try {
    fs.mkdirSync(dir, { recursive: true });
    writeJsonAtomic(file, state);
  } catch {}

  if (!hitThreshold) return null;
  return (
    `zero-token: this exact ${tool} call has now run ${threshold} times with identical input. ` +
    `Repeating it will not produce a different result. Change the input, narrow the target, or report what is missing instead of retrying.`
  );
}

/**
 * Antigravity PreToolUse loop breaker (respects guard mode, warn by default or deny if opted in).
 */
export function checkLoopAntigravity(cfg, ev, tool, input, cwd) {
  const msg = updateLoopState(cfg, ev, tool, input, cwd);
  if (!msg) return null;
  return {
    mode: resolveGuardMode(cfg, cfg?.loopBreaker?.mode),
    reason: msg,
    meta: { event: "loop" }
  };
}

/**
 * PostToolUse loop breaker for ZCode/Claude hosts.
 */
export function checkLoopPost(cfg, ev, tool, input, cwd) {
  return updateLoopState(cfg, ev, tool, input, cwd);
}
