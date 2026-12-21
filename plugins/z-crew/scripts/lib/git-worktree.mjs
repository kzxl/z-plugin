import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { validateSafeArg } from './process-utils.mjs';

const execFileAsync = promisify(execFile);

async function runGit(args, cwd, env) {
  return execFileAsync('git', args, {
    cwd,
    env,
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

export async function snapshotWorktree(worktreePath) {
  const { stdout: indexPath } = await runGit(['rev-parse', '--path-format=absolute', '--git-path', 'index'], worktreePath);
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'zcrew-index-'));
  const tempIndex = path.join(tempDir, 'index');
  const env = { ...process.env, GIT_INDEX_FILE: tempIndex };
  // Validate what would be staged without changing the worktree index on rejection.
  try {
    try {
      await fs.promises.copyFile(indexPath.trimEnd(), tempIndex);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    await runGit(['add', '-A'], worktreePath, env);
    const { stdout } = await runGit(['write-tree'], worktreePath, env);
    return stdout.trim();
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }
}

async function assertMergeScope(worktreePath, targetCommit, headCommit, tree, allowedFiles) {
  // Use the common ancestor to exclude independent changes on the target branch.
  const { stdout: base } = await runGit(['merge-base', targetCommit, headCommit], worktreePath);
  const { stdout } = await runGit(
    ['diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=none', base.trim(), tree, '--'],
    worktreePath,
  );
  const outside = stdout.split('\0').filter((file) => file && !allowedFiles.some((allowed) =>
    allowed === file || (allowed.endsWith('/') && file.startsWith(allowed)),
  ));
  if (outside.length) {
    throw Object.assign(
      new Error(`Merge blocked. Files outside the assigned scope: ${outside.map((file) => JSON.stringify(file)).join(', ')}. Worktree preserved.`),
      { code: 'WORKTREE_SCOPE', outside },
    );
  }
}

export async function mergeWorktree(repoRoot, worktreePath, branchName, targetBranch, commitMessage, allowedFiles = [], expectedTree) {
  const safeTarget = validateSafeArg(targetBranch, 'targetBranch');
  const safeBranch = validateSafeArg(branchName, 'branchName');
  if (!Array.isArray(allowedFiles) || allowedFiles.some((file) => typeof file !== 'string')) {
    throw new Error('Invalid allowedFiles. Expected a list of repository paths.');
  }
  const scope = allowedFiles.map((file) => file.replaceAll('\\', '/').replace(/^(\.\/)+/, ''));

  const { stdout: wtStatus } = await runGit(['status', '--porcelain', '--untracked-files=normal'], worktreePath);
  const hasChanges = Boolean(wtStatus.trim());
  let mergeRef = safeBranch;
  let targetCommit;
  if (scope.length || expectedTree) {
    const { stdout: checkout } = await runGit(['symbolic-ref', '-q', 'HEAD'], worktreePath);
    if (checkout.trim() !== `refs/heads/${safeBranch}`) {
      throw new Error(`Merge blocked. Restore the job branch ${safeBranch} in its worktree before merging.`);
    }
    const { stdout: target } = await runGit(['rev-parse', '--verify', `${safeTarget}^{commit}`], repoRoot);
    const { stdout: workerHead } = await runGit(['rev-parse', '--verify', 'HEAD'], worktreePath);
    targetCommit = target.trim();
    mergeRef = workerHead.trim();
    const tree = hasChanges ? await snapshotWorktree(worktreePath) : `${mergeRef}^{tree}`;
    if (scope.length) await assertMergeScope(worktreePath, targetCommit, mergeRef, tree, scope);
    if (expectedTree) {
      const { stdout: candidate } = await runGit(['rev-parse', '--verify', tree], worktreePath);
      if (candidate.trim() !== expectedTree) throw new Error('Cannot merge. Worktree changed after review and verification. Resume the team mission.');
    }
  }

  if (hasChanges) {
    await runGit(['add', '-A'], worktreePath);
    await runGit(['commit', '-m', commitMessage], worktreePath);
    if (scope.length || expectedTree) {
      const { stdout: committed } = await runGit(['rev-parse', '--verify', `refs/heads/${safeBranch}`], worktreePath);
      mergeRef = committed.trim();
      if (scope.length) await assertMergeScope(worktreePath, targetCommit, mergeRef, mergeRef, scope);
      if (expectedTree) {
        const { stdout: committedTree } = await runGit(['rev-parse', '--verify', `${mergeRef}^{tree}`], worktreePath);
        if (committedTree.trim() !== expectedTree) throw new Error('Cannot merge. The commit differs from the reviewed tree. Resume the team mission.');
      }
    }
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

  if (scope.length) {
    const { stdout: targetHead } = await runGit(['rev-parse', '--verify', 'HEAD'], repoRoot);
    if (targetHead.trim() !== targetCommit) {
      await assertMergeScope(worktreePath, targetHead.trim(), mergeRef, mergeRef, scope);
    }
  }

  try {
    await runGit(['merge', '--no-ff', mergeRef, '-m', commitMessage], repoRoot);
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
