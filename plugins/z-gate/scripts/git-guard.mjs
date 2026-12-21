#!/usr/bin/env node
/**
 * PreToolUse Git & Credentials Guard for Z-Gate
 * Fast inline R_SEC / R_GIT checks; lazy-loads nev-auditor & code-reviewer only on `git commit`.
 */

import cp from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRuntimeModule } from './lib/capability-loader.mjs';

const SAFE_ENV_TEMPLATES = /^\.env\.(example|sample|template|dist)$/i;
const READ_TOOLS = new Set(['Read', 'read_file', 'view_file']);
const WRITE_TOOLS = new Set(['write_file', 'Write', 'write_to_file']);

export function detectConfigOverwrite(input) {
  if (!Boolean(input?.Overwrite ?? input?.overwrite)) return null;
  if (input?.ArtifactMetadata) return null;
  const targetPath = String(input?.Path || input?.path || input?.file_path || input?.TargetFile || '');
  if (!targetPath || /[\\/]brain[\\/]/i.test(targetPath)) return null;
  const base = path.basename(targetPath.trim());
  const ext = path.extname(base).toLowerCase();
  if (/^\.project-rule\.md$/i.test(base) || ext === '.json' || ext === '.md') {
    return `🛡️ [z-gate] Confirm before overwriting '${base}' with write_file(Overwrite: true). Inspect existing contents first or prefer targeted edit_file.`;
  }
  return null;
}

export function detectSecretFilePath(filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  const base = path.basename(filePath.trim());
  if (/^\.env(?:\.[a-z0-9_-]+)?$/i.test(base) && !SAFE_ENV_TEMPLATES.test(base)) {
    return `🔐 [z-gate] Blocked direct read of secret file '${base}' (R_SEC). Never load .env into agent context. Use a silent exit-code check instead: Select-String -Path ${base} -Pattern "^KEY=" -Quiet (PowerShell) or grep -sq "^KEY=" ${base} (Bash).`;
  }
  return null;
}

export function detectHiddenFlagCommand(cmd) {
  if (!cmd || typeof cmd !== 'string') return null;
  if (/\b(?:Get-ChildItem|gci|dir|ls)\b[^\n|;&]*?(?:^|\s)-Hidden\b/i.test(cmd)) {
    return `🛡️ [z-gate] Blocked 'Get-ChildItem -Hidden' on Windows. Dot-files (.project-rule.md, .gitignore, .env) do not have the Hidden attribute on Windows; use 'Get-ChildItem -Force' or 'Test-Path' instead.`;
  }
  return null;
}

export function detectSecretLeakCommand(cmd) {
  if (!cmd || typeof cmd !== 'string') return null;

  // 1. Direct file-content reads on real .env files (allow .env.example/.sample/.template/.dist)
  const readEnvRe = /\b(?:cat|type|head|tail|more|less|Get-Content|gc)\b[^\n|;&]*?(?:^|[\s"'/\\~])(\.env(?:\.[a-z0-9_-]+)?)(?=$|[\s"'|;&])/gi;
  for (const m of cmd.matchAll(readEnvRe)) {
    if (!SAFE_ENV_TEMPLATES.test(m[1])) {
      return `🔐 [z-gate] Blocked direct read of secret file '${m[1]}' (R_SEC). Never print .env contents into agent context. Use a silent exit-code check instead: Select-String -Path ${m[1]} -Pattern "^KEY=" -Quiet (PowerShell) or grep -sq "^KEY=" ${m[1]} (Bash).`;
    }
  }

  // 2. Non-quiet grep / Select-String printing matching secret lines from .env
  for (const seg of cmd.split(/[|;&\r\n]+/)) {
    const searchCmd = seg.match(/\b(grep|Select-String)\b/i);
    if (!searchCmd) continue;
    const envMatches = [...seg.matchAll(/(?:^|[\s"'/\\~])(\.env(?:\.[a-z0-9_-]+)?)(?=$|[\s"'|;&])/gi)];
    const realEnv = envMatches.find(m => !SAFE_ENV_TEMPLATES.test(m[1]));
    if (!realEnv) continue;
    const isQuiet = /^grep$/i.test(searchCmd[1])
      ? /(?:^|\s)-[a-zA-Z]*q\b/.test(seg)
      : /(?:^|\s)-Quiet\b/i.test(seg);
    if (!isQuiet) {
      return `🔐 [z-gate] Blocked non-quiet search on '${realEnv[1]}' (R_SEC). Pass -q/-sq (grep) or -Quiet (Select-String) so secret values never print to stdout.`;
    }
  }

  // 3. Full environment variable dumps
  if (/(?:^|[;&|]\s*)(?:printenv|env|set)\s*(?=$|[;&|])/i.test(cmd) || /\b(?:Get-ChildItem|gci|ls|dir)\s+env:/i.test(cmd)) {
    return `🔐 [z-gate] Blocked full environment dump (R_SEC). Avoid printenv/env/Get-ChildItem Env: which leak secrets into context.`;
  }

  // 4. Echoing sensitive environment variables
  if (/\b(?:echo|printf|Write-Output|Write-Host)\b[^\n]*(?:\$\{?(?:env:)?[A-Za-z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE)[A-Za-z0-9_]*\}?)/i.test(cmd)) {
    return `🔐 [z-gate] Blocked printing sensitive environment variable (R_SEC). Verify key presence via silent exit-code check instead.`;
  }

  return null;
}

const MASS_DISCARD_TARGETS = new Set(['.', './', '.\\', ':/', '*']);
const GIT_GLOBAL_VALUE_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--exec-path', '--config-env']);
const GIT_GLOBAL_FLAG_OPTS = new Set(['-p', '--paginate', '--no-pager', '--bare', '--no-replace-objects', '--literal-pathspecs', '--glob-pathspecs', '--noglob-pathspecs', '--icase-pathspecs']);
const GIT_PUSH_VALUE_OPTS = new Set(['--repo', '--push-option', '-o', '--receive-pack', '--exec']);

function stripHeredocs(cmd) {
  return cmd.replace(/<<-?\s*['"]?(\w+)['"]?[^\r\n]*\r?\n[\s\S]*?\r?\n[ \t]*\1(?=\s|$)/g, '');
}

function splitShellSegments(cmd) {
  const segments = [];
  let buf = '';
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote === "'") {
      buf += ch;
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      buf += ch;
      if (ch === '\\' && i + 1 < cmd.length) {
        buf += cmd[++i];
      } else if (ch === '"') {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '\r' || ch === '\n' || ch === ';') {
      if (buf.trim()) segments.push(buf.trim());
      buf = '';
      continue;
    }
    if ((ch === '&' && cmd[i + 1] === '&') || (ch === '|' && cmd[i + 1] === '|')) {
      if (buf.trim()) segments.push(buf.trim());
      buf = '';
      i++;
      continue;
    }
    if (ch === '|') {
      if (buf.trim()) segments.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) segments.push(buf.trim());
  return segments;
}

function tokenizeSegment(seg) {
  const tokens = [];
  let buf = '';
  let quote = null;
  let started = false;
  let quoted = false;
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        buf += ch;
      }
      continue;
    }
    if (quote === '"') {
      if (ch === '\\' && i + 1 < seg.length && (seg[i + 1] === '"' || seg[i + 1] === '\\')) {
        buf += seg[++i];
      } else if (ch === '"') {
        quote = null;
      } else {
        buf += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
      quoted = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) {
        tokens.push({ value: buf, quoted });
        buf = '';
        started = false;
        quoted = false;
      }
      continue;
    }
    started = true;
    buf += ch;
  }
  if (started) tokens.push({ value: buf, quoted });
  return tokens;
}

function commandBaseName(raw) {
  return path.win32.basename(String(raw || '')).toLowerCase();
}

function stripLeadingPrefixes(tokens) {
  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (!tok.quoted && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tok.value)) {
      idx++;
      continue;
    }
    const base = commandBaseName(tok.value);
    if (base === 'command' || base === 'env') {
      idx++;
      while (idx < tokens.length && !tokens[idx].quoted && (tokens[idx].value.startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx].value))) {
        idx++;
      }
      continue;
    }
    break;
  }
  return tokens.slice(idx);
}

function unwrapShellPayload(tokens) {
  if (tokens.length < 3) return null;
  const base = commandBaseName(tokens[0].value);
  const isPwsh = base === 'pwsh' || base === 'pwsh.exe' || base === 'powershell' || base === 'powershell.exe';
  const isPosix = base === 'bash' || base === 'bash.exe' || base === 'sh' || base === 'sh.exe' || base === 'zsh' || base === 'dash';
  const isCmd = base === 'cmd' || base === 'cmd.exe';
  if (!isPwsh && !isPosix && !isCmd) return null;

  for (let i = 1; i < tokens.length - 1; i++) {
    const flag = tokens[i].value;
    const matchFlag = isPwsh
      ? /^-(?:command|c)$/i.test(flag)
      : isPosix
        ? /^-[a-z]*c[a-z]*$/i.test(flag)
        : /^\/[ck]$/i.test(flag);
    if (!matchFlag) continue;
    const rest = tokens.slice(i + 1).map((t) => t.value);
    return rest.length === 1 ? rest[0] : rest.join(' ');
  }
  return null;
}

function collectLeafTokenLists(cmd, depth = 0) {
  if (depth > 2) return [];
  const results = [];
  for (const seg of splitShellSegments(cmd)) {
    const tokens = stripLeadingPrefixes(tokenizeSegment(seg));
    if (tokens.length === 0) continue;
    const nested = unwrapShellPayload(tokens);
    if (nested !== null) {
      results.push(...collectLeafTokenLists(nested, depth + 1));
    } else {
      results.push(tokens);
    }
  }
  return results;
}

function parseGitSubcommand(tokens) {
  const base = commandBaseName(tokens[0]?.value);
  if (base !== 'git' && base !== 'git.exe') return null;
  let i = 1;
  while (i < tokens.length) {
    const val = tokens[i].value;
    if (GIT_GLOBAL_VALUE_OPTS.has(val)) {
      i += 2;
      continue;
    }
    if (
      GIT_GLOBAL_FLAG_OPTS.has(val) ||
      /^--(?:git-dir|work-tree|namespace|super-prefix|exec-path|config-env)=/.test(val) ||
      (val.startsWith('-C') && val.length > 2) ||
      (val.startsWith('-c') && val.length > 2)
    ) {
      i++;
      continue;
    }
    break;
  }
  if (i >= tokens.length) return null;
  return { subcommand: tokens[i].value.toLowerCase(), args: tokens.slice(i + 1).map((t) => t.value) };
}

function splitAtDoubleDash(args) {
  const dd = args.indexOf('--');
  if (dd === -1) return { flagsAndArgs: args, pathspecs: null };
  return { flagsAndArgs: args.slice(0, dd), pathspecs: args.slice(dd + 1) };
}

/**
 * Detects irreversible destructive git commands across PowerShell, Bash, and cmd wrappers.
 * Override is honored strictly from process environment (`Z_GATE_ALLOW_DESTRUCTIVE=1`), never inline text.
 * @returns {string | null}
 */
export function detectDestructiveGitCommand(cmd, env = process.env) {
  if (!cmd || typeof cmd !== 'string') return null;
  if (String(env?.Z_GATE_ALLOW_DESTRUCTIVE || '') === '1') return null;

  const scrubbed = stripHeredocs(cmd);
  for (const tokens of collectLeafTokenLists(scrubbed)) {
    const parsed = parseGitSubcommand(tokens);
    if (!parsed) continue;
    const { subcommand, args } = parsed;
    if (subcommand === 'commit') continue;

    const { flagsAndArgs, pathspecs } = splitAtDoubleDash(args);

    if (subcommand === 'reset') {
      if (flagsAndArgs.includes('--hard')) {
        return `🛡️ [z-gate] Blocked destructive 'git reset --hard' (R_GIT). This permanently discards uncommitted tracked changes. Use 'git stash push -u' or 'git reset --soft/--mixed' instead (human override: set Z_GATE_ALLOW_DESTRUCTIVE=1 in process env).`;
      }
      continue;
    }

    if (subcommand === 'clean') {
      const hasForce = flagsAndArgs.some((a) => a === '--force' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a));
      const hasDryRun = flagsAndArgs.some((a) => a === '--dry-run' || /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a));
      if (hasForce && !hasDryRun) {
        return `🛡️ [z-gate] Blocked destructive 'git clean -f/--force' (R_GIT). Preview with 'git clean -nd' first so untracked files are not permanently deleted (human override: set Z_GATE_ALLOW_DESTRUCTIVE=1 in process env).`;
      }
      continue;
    }

    if (subcommand === 'push') {
      let hasPlainForce = false;
      let hasLeaseForce = false;
      const positionals = [];
      for (let i = 0; i < flagsAndArgs.length; i++) {
        const a = flagsAndArgs[i];
        if (GIT_PUSH_VALUE_OPTS.has(a)) {
          i++;
          continue;
        }
        if (a === '--force' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a)) {
          hasPlainForce = true;
          continue;
        }
        if (a.startsWith('--force-with-lease')) {
          hasLeaseForce = true;
          continue;
        }
        if (a.startsWith('-')) continue;
        positionals.push(a);
      }
      if (pathspecs) positionals.push(...pathspecs);
      const hasForceRefspec = positionals.some((p) => p.startsWith('+'));
      const targetsProtected = positionals.some((p) => /^\+?(?:[^:\s]+:)?(?:refs\/heads\/)?(?:main|master)$/i.test(p));

      if ((hasPlainForce || hasLeaseForce || hasForceRefspec) && targetsProtected) {
        return `🛡️ [z-gate] Blocked force push targeting protected branch 'main'/'master' (R_GIT). Never rewrite shared default branch history (human override: set Z_GATE_ALLOW_DESTRUCTIVE=1 in process env).`;
      }
      if (hasPlainForce && !hasLeaseForce) {
        return `🛡️ [z-gate] Blocked raw 'git push --force'/'-f' (R_GIT). Use '--force-with-lease' on non-protected feature branches instead (human override: set Z_GATE_ALLOW_DESTRUCTIVE=1 in process env).`;
      }
      continue;
    }

    if (subcommand === 'checkout') {
      if (flagsAndArgs.some((a) => a === '-b' || a === '-B' || a === '--orphan')) continue;
      const targets = pathspecs ?? flagsAndArgs.filter((a) => !a.startsWith('-'));
      if (targets.some((t) => MASS_DISCARD_TARGETS.has(t))) {
        return `🛡️ [z-gate] Blocked mass working-tree discard via 'git checkout' (R_GIT). Target specific files or run 'git stash' first (human override: set Z_GATE_ALLOW_DESTRUCTIVE=1 in process env).`;
      }
      continue;
    }

    if (subcommand === 'restore') {
      const hasStaged = flagsAndArgs.some((a) => a === '--staged' || /^-[a-zA-Z]*S[a-zA-Z]*$/.test(a));
      const hasWorktree = flagsAndArgs.some((a) => a === '--worktree' || /^-[a-zA-Z]*W[a-zA-Z]*$/.test(a));
      if (hasStaged && !hasWorktree) continue;
      let targets = pathspecs;
      if (!targets) {
        targets = [];
        for (let i = 0; i < flagsAndArgs.length; i++) {
          const a = flagsAndArgs[i];
          if (a === '-s' || a === '--source') {
            i++;
            continue;
          }
          if (a.startsWith('-')) continue;
          targets.push(a);
        }
      }
      if (targets.some((t) => MASS_DISCARD_TARGETS.has(t))) {
        return `🛡️ [z-gate] Blocked mass working-tree discard via 'git restore' (R_GIT). Target specific files or use 'git restore --staged .' to unstage only (human override: set Z_GATE_ALLOW_DESTRUCTIVE=1 in process env).`;
      }
    }
  }

  return null;
}

/**
 * Evaluates R_SEC, R_GIT, and (on git commit) staged diff review without spawning a child process.
 * @returns {Promise<{ decision: 'deny'|'ask', reason: string } | null>}
 */
export async function evaluateGitGuard(ev, tool, input) {
  if (READ_TOOLS.has(tool)) {
    const targetPath = String(input?.Path || input?.path || input?.file_path || input?.AbsolutePath || '');
    const secretFileReason = detectSecretFilePath(targetPath);
    if (secretFileReason) {
      return { decision: 'deny', reason: secretFileReason };
    }
    return null;
  }

  if (WRITE_TOOLS.has(tool)) {
    const overwriteReason = detectConfigOverwrite(input);
    if (overwriteReason) {
      return { decision: 'ask', reason: overwriteReason };
    }
    return null;
  }

  if (!['Bash', 'run_command', 'Terminal', 'execute_command'].includes(tool)) {
    return null;
  }

  const cmd = String(input?.command || input?.CommandLine || input?.cmd || '');
  if (!cmd) return null;

  // 0. Zero-Leak Safe Credentials Guard (R_SEC)
  const leakReason = detectSecretLeakCommand(cmd);
  if (leakReason) {
    return { decision: 'deny', reason: leakReason };
  }

  const hiddenReason = detectHiddenFlagCommand(cmd);
  if (hiddenReason) {
    return { decision: 'deny', reason: hiddenReason };
  }

  // 1. Intercept lazy git add -A / git add . (R_GIT)
  if (/\bgit\s+add\s+(-A|--all|\.)(?:\s+|$)/i.test(cmd)) {
    return {
      decision: 'deny',
      reason: "🛡️ [z-gate] Lazy staging detected ('git add -A' / 'git add .'). Invariant R_GIT mandates Targeted Staging: Stage only files strictly in scope (e.g. 'git add <file1> <file2>'). Never bundle unverified files, local rules, or config into staging."
    };
  }

  const destructiveReason = detectDestructiveGitCommand(cmd);
  if (destructiveReason) {
    return { decision: 'deny', reason: destructiveReason };
  }

  // 2. Intercept git commit (lazy-load heavy auditors only here)
  if (!/\bgit\s+commit\b/i.test(cmd)) {
    return null;
  }

  // Extract commit message from -m "msg", -m 'msg', or heredoc -m "$(cat <<'EOF'\n...\nEOF\n)"
  let commitMsg = '';
  const directMatch = cmd.match(/-m\s+["']([^"'$][^"']*)["']/);
  if (directMatch) {
    commitMsg = directMatch[1];
  } else {
    const heredocMatch = cmd.match(/-m\s+"?\$\(cat\s+<<'?(\w+)'?\s*\n([\s\S]+?)\n\1\s*\)/m);
    if (heredocMatch) commitMsg = heredocMatch[2].trim();
  }
  const cwd = ev.cwd || ev.workspacePaths?.[0] || process.cwd();

  let diff = '';
  try {
    diff = cp.execSync('git diff --cached', { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
  } catch {}

  if (!diff || diff.trim().length === 0) {
    return null;
  }

  const [{ auditDiff }, { reviewCode, registerLineReviewer, clearCustomLineReviewers }] = await Promise.all([
    import('./lib/nev-auditor.mjs'),
    import('./lib/code-reviewer.mjs')
  ]);

  clearCustomLineReviewers();
  try {
    const dlcMod = await loadRuntimeModule('dlc-loader.mjs', { from: import.meta.url });
    if (dlcMod?.loadDlcGateChecks) {
      const checks = await dlcMod.loadDlcGateChecks({ cwd });
      for (const fn of checks) registerLineReviewer(fn);
    }
  } catch {}

  const review = await reviewCode({ diff, commitMessage: commitMsg, cwd });
  const p0Blockers = review.findings.filter(f => f.severity === 'P0');

  if (p0Blockers.length > 0) {
    return {
      decision: 'deny',
      reason: [
        `🛑 [z-gate CRITICAL BLOCKER] Pre-Commit Review detected ${p0Blockers.length} P0 violation(s):`,
        ...p0Blockers.map(b => `  • [${b.rule}] ${b.file}:${b.line}: ${b.message} (Action: ${b.suggestion})`),
        `❌ Action Required: Fix all P0 security leaks / deadlocks before committing (R_NEV, R_DB, R_WPF).`
      ].join('\n')
    };
  }

  const domainFindings = review.findings.filter(f => f.severity === 'P1' && f.category?.startsWith('DOMAIN_'));
  if (domainFindings.length > 0) {
    return {
      decision: 'ask',
      reason: [
        `🛡️ [z-gate] Pre-Commit DLC Gate detected ${domainFindings.length} domain invariant finding(s):`,
        ...domainFindings.map(d => `  • [${d.rule}] ${d.file}:${d.line}: ${d.message} (Action: ${d.suggestion})`),
        `💡 Review and confirm before committing.`
      ].join('\n')
    };
  }

  const audit = auditDiff({ diff, commitMessage: commitMsg, cwd });
  if (!audit.passed) {
    return {
      decision: 'ask',
      reason: [
        `🛡️ [z-gate] Pre-Commit Gate flagged ${audit.warnings.length} NEV violation(s) (Score: ${audit.nevScore}/100):`,
        ...audit.warnings.map(w => `  • ${w}`),
        `💡 Resolve these invariants before proceeding with the commit (R_NEV, R_REUSE, R_GIT).`
      ].join('\n')
    };
  }

  return null;
}

function readStdin() {
  return new Promise((resolve) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (raw += c));
    process.stdin.on('end', () => resolve(raw));
    process.stdin.on('error', () => resolve(raw));
  });
}

function emit(isAntigravity, decision, text = '') {
  if (isAntigravity) {
    const out = text ? { decision, reason: text } : { decision };
    process.stdout.write(JSON.stringify(out));
    return;
  }
  if (decision === 'deny' && text) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: text
        }
      })
    );
    return;
  }
  if (decision === 'ask' && text) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'ask',
          additionalContext: text
        }
      })
    );
    return;
  }
  if (text) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          additionalContext: text
        }
      })
    );
  }
}

async function main() {
  const raw = await readStdin();
  let ev;
  try {
    ev = JSON.parse(raw || '{}');
  } catch {
    return;
  }

  const isAntigravity = Boolean(ev.toolCall || ev.hookEventName || ev.workspacePaths);
  const tool = ev.toolCall?.name || ev.tool_name || ev.toolName || '';
  const input = ev.toolCall?.args || ev.tool_input || {};

  const finding = await evaluateGitGuard(ev, tool, input);
  if (finding) {
    emit(isAntigravity, finding.decision, finding.reason);
    return;
  }

  if (isAntigravity) emit(true, 'allow');
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch(() => process.exit(0));
}
