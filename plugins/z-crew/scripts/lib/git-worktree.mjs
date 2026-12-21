import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { validateSafeArg } from './process-utils.mjs';

const execFileAsync = promisify(execFile);

async function runGit(args, cwd) {
  return execFileAsync('git', args, {
    cwd,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
}

export async function isGitRepo(repoPath) {
  try {
    await runGit(['rev-parse', '--show-toplevel'], repoPath);
    await runGit(['rev-parse', '--verify', 'HEAD'], repoPath);
    return true;
  } catch {
    return false;
  }
}

export async function assertGitRepo(repoPath) {
  const { stdout: topOut } = await runGit(['rev-parse', '--show-toplevel'], repoPath);
  const root = path.resolve(topOut.trim());
  await runGit(['rev-parse', '--verify', 'HEAD'], root);
  const { stdout: branchOut } = await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], root);
  return { root, currentBranch: branchOut.trim() };
}

export async function createWorktree(repoRoot, dataDir, jobId, baseBranch) {
  const info = await assertGitRepo(repoRoot);
  const targetBase = baseBranch ? validateSafeArg(baseBranch, 'baseBranch') : info.currentBranch;
  const startPoint = targetBase === 'HEAD' ? 'HEAD' : targetBase;
  const branchName = `crew/${validateSafeArg(jobId, 'jobId')}`;
  const worktreePath = path.join(dataDir, 'worktrees', jobId);

  fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
  await runGit(['worktree', 'add', '-b', branchName, worktreePath, startPoint], info.root);

  return {
    worktreePath,
    branchName,
    baseBranch: targetBase === 'HEAD' ? info.currentBranch : targetBase,
  };
}

export async function getWorktreeDiff(workDir, maxChars = 40_000) {
  const { stdout: statusRaw } = await runGit(['status', '--porcelain', '-uall'], workDir);
  const statusText = statusRaw.trimEnd();
  const statusLines = statusText ? statusText.split(/\r?\n/) : [];
  const changedFiles = statusLines.map((line) => line.slice(3).trim()).filter(Boolean);

  const { stdout: trackedDiff } = await runGit(['diff', 'HEAD'], workDir);
  let combined = trackedDiff;

  const untracked = statusLines
    .filter((line) => line.startsWith('?? '))
    .map((line) => line.slice(3).trim())
    .filter(Boolean);

  for (const relPath of untracked) {
    if (combined.length >= maxChars) break;
    const absPath = path.resolve(workDir, relPath);
    if (!absPath.startsWith(path.resolve(workDir))) continue;
    try {
      const stat = fs.statSync(absPath);
      if (!stat.isFile()) continue;
      if (stat.size > 16 * 1024) {
        combined += `\n--- /dev/null\n+++ b/${relPath}\n[untracked file omitted: ${stat.size} bytes]\n`;
        continue;
      }
      const buf = fs.readFileSync(absPath);
      if (buf.includes(0)) {
        combined += `\n--- /dev/null\n+++ b/${relPath}\n[binary untracked file]\n`;
        continue;
      }
      const lines = buf.toString('utf8').split(/\r?\n/);
      const body = lines.map((l) => `+${l}`).join('\n');
      combined += `\ndiff --git a/${relPath} b/${relPath}\nnew file mode 100644\n--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${lines.length} @@\n${body}\n`;
    } catch {
      // Skip unreadable paths
    }
  }

  let truncated = false;
  if (combined.length > maxChars) {
    combined = `${combined.slice(0, maxChars)}\n\n... [diff truncated at ${maxChars} chars]`;
    truncated = true;
  }

  return {
    changedFiles,
    statusText,
    diffText: combined.trim(),
    truncated,
  };
}

export async function mergeWorktree(repoRoot, worktreePath, branchName, targetBranch, commitMessage) {
  const safeTarget = validateSafeArg(targetBranch, 'targetBranch');
  const safeBranch = validateSafeArg(branchName, 'branchName');

  const { stdout: wtStatus } = await runGit(['status', '--porcelain'], worktreePath);
  if (wtStatus.trim().length > 0) {
    await runGit(['add', '-A'], worktreePath);
    await runGit(['commit', '-m', commitMessage], worktreePath);
  }

  const { stdout: mainStatus } = await runGit(['status', '--porcelain', '-uno'], repoRoot);
  if (mainStatus.trim().length > 0) {
    throw new Error(
      'Repository working tree has uncommitted changes. Commit or stash changes in the main repo before merging.',
    );
  }

  const { stdout: currentMainBranch } = await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot);
  if (currentMainBranch.trim() !== safeTarget && safeTarget !== 'HEAD') {
    await runGit(['checkout', safeTarget], repoRoot);
  }

  try {
    await runGit(['merge', '--no-ff', safeBranch, '-m', commitMessage], repoRoot);
  } catch (err) {
    try {
      await runGit(['merge', '--abort'], repoRoot);
    } catch {
      // Ignore if merge did not start
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Merge conflict or failure merging ${safeBranch} into ${safeTarget}. Worktree preserved. ${msg}`);
  }

  const { stdout: headSha } = await runGit(['rev-parse', 'HEAD'], repoRoot);
  await discardWorktree(repoRoot, worktreePath, safeBranch, false);

  return { mergedCommit: headSha.trim() };
}

export async function discardWorktree(repoRoot, worktreePath, branchName, forceBranchDelete = true) {
  try {
    await runGit(['worktree', 'remove', '--force', worktreePath], repoRoot);
  } catch {
    if (fs.existsSync(worktreePath)) {
      fs.rmSync(worktreePath, { recursive: true, force: true });
    }
    try {
      await runGit(['worktree', 'prune'], repoRoot);
    } catch {
      // Ignore prune error
    }
  }

  try {
    await runGit(['branch', forceBranchDelete ? '-D' : '-d', branchName], repoRoot);
  } catch {
    // Ignore if branch was already deleted or never created
  }
}
