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
