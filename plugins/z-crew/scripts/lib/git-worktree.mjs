import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { validateSafeArg } from './process-utils.mjs';
import { isSecretCopyTrusted, isSecretPath, validateRelativeRepoPath } from './repo-config.mjs';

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
  const { stdout: headOut } = await runGit(['rev-parse', '--verify', 'HEAD'], root);
  const { stdout: branchOut } = await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], root);
  return { root, currentBranch: branchOut.trim(), headCommit: headOut.trim() };
}

const VALID_FINALIZE_STRATEGIES = new Set(['merge', 'squash', 'keep_branch']);

export function normalizeAllowedFiles(allowedFiles = []) {
  if (!Array.isArray(allowedFiles)) return [];
  return allowedFiles
    .filter((file) => typeof file === 'string' && file.trim())
    .map((file) => file.trim().replaceAll('\\', '/').replace(/^(\.\/)+/, ''));
}

export function findOutOfScopeFiles(files = [], allowedFiles = []) {
  const scope = normalizeAllowedFiles(allowedFiles);
  if (!scope.length) return [];
  const ci = process.platform === 'win32';
  const normalizedScope = scope.map((allowed) => (ci ? allowed.toLowerCase() : allowed));
  return files.filter((file) => {
    if (!file) return false;
    const normFile = String(file).replaceAll('\\', '/').replace(/^(\.\/)+/, '');
    const cmpFile = ci ? normFile.toLowerCase() : normFile;
    return !normalizedScope.some((allowed) =>
      allowed === cmpFile || (allowed.endsWith('/') && cmpFile.startsWith(allowed)),
    );
  });
}

export async function createWorktree(repoRoot, dataDir, jobId, baseBranch) {
  const info = await assertGitRepo(repoRoot);
  const targetBase = baseBranch ? validateSafeArg(baseBranch, 'baseBranch') : info.currentBranch;
  const startPoint = targetBase === 'HEAD' ? 'HEAD' : targetBase;
  const { stdout: baseCommitRaw } = await runGit(['rev-parse', '--verify', `${startPoint}^{commit}`], info.root);
  const baseCommit = baseCommitRaw.trim();
  const branchName = `crew/${validateSafeArg(jobId, 'jobId')}`;
  const worktreePath = path.join(dataDir, 'worktrees', jobId);

  fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
  await runGit(['worktree', 'add', '-b', branchName, worktreePath, baseCommit], info.root);

  return {
    worktreePath,
    branchName,
    baseBranch: targetBase === 'HEAD' ? info.currentBranch : targetBase,
    baseCommit,
  };
}

export async function checkMergeability(repoRoot, targetRef, candidateTreeOrCommit, mergeBase) {
  try {
    const { stdout: targetRaw } = await runGit(['rev-parse', '--verify', `${targetRef}^{commit}`], repoRoot);
    const targetCommit = targetRaw.trim();
    const args = ['merge-tree', '--write-tree', '--name-only', '-z', '--no-messages'];
    if (mergeBase) args.push(`--merge-base=${mergeBase}`);
    args.push(targetCommit, candidateTreeOrCommit);
    await runGit(args, repoRoot);
    return { status: 'clean', conflictFiles: [] };
  } catch (err) {
    if (err?.code === 1 && typeof err.stdout === 'string') {
      const tokens = err.stdout.split('\0');
      const conflicts = new Set();
      // Index 0 is the resulting tree OID; file paths follow until the first empty token.
      for (let i = 1; i < tokens.length; i++) {
        const entry = tokens[i];
        if (!entry) break;
        conflicts.add(entry);
      }
      return { status: 'conflict', conflictFiles: Array.from(conflicts).sort() };
    }
    return {
      status: 'unknown',
      conflictFiles: [],
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

async function tryGit(args, cwd) {
  try {
    return (await runGit(args, cwd)).stdout.trim();
  } catch {
    return null;
  }
}

async function findLandedCommit(repoRoot, ref, jobId, branchHead) {
  const tagged = await tryGit(['log', ref, '-n', '1', '--fixed-strings', `--grep=${jobId}`, '--format=%H%x00%s'], repoRoot);
  if (tagged) {
    const [commit, subject] = tagged.split('\0');
    // The newest mention decides, so work that landed and was reverted afterwards does not count.
    return /^revert\b/i.test(subject) ? null : commit;
  }
  if (!branchHead) return null;
  // `git cherry` lists one line per branch commit: '-' when ref already holds the same patch.
  const cherry = await tryGit(['cherry', ref, branchHead], repoRoot);
  if (!cherry || cherry.split('\n').some((line) => !line.startsWith('- '))) return null;
  return tryGit(['rev-parse', '--verify', `${ref}^{commit}`], repoRoot);
}

/**
 * Explains why a finished worktree job can no longer be merged, or returns null when it still can.
 * 'landed' requires evidence in history (job id or identical patches); anything else is 'lost', because
 * the leftover folder may then be the only copy of the work.
 */
export async function inspectBranchIssue(job) {
  const root = job.repoPath;
  const resolve = (ref) => tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root);
  const linked = fs.existsSync(path.join(job.worktreePath, '.git')) && (await isGitRepo(job.worktreePath));
  const branchHead = await resolve(`refs/heads/${job.branchName}`);
  const baseExists = !job.baseBranch || Boolean(await resolve(job.baseBranch));
  if (linked && branchHead && baseExists) return null;

  const issue = {
    state: 'lost',
    branchExists: Boolean(branchHead),
    baseExists,
    folder: fs.existsSync(job.worktreePath) ? job.worktreePath : null,
    commit: null,
    landedIn: null,
  };
  const current = await tryGit(['symbolic-ref', '--quiet', '--short', 'HEAD'], root);
  for (const ref of new Set([job.baseBranch, current, 'main', 'master'].filter(Boolean))) {
    if (!(await resolve(ref))) continue;
    const commit = await findLandedCommit(root, ref, job.id, branchHead);
    if (commit) return { ...issue, state: 'landed', commit, landedIn: ref };
  }
  return issue;
}

export async function getWorktreeDiff(workDir, maxChars = 40_000, options = {}) {
  const { stdout: statusRaw } = await runGit(['status', '--porcelain', '-uall'], workDir);
  const statusText = statusRaw.trimEnd();
  const { stdout: headRaw } = await runGit(['rev-parse', '--verify', 'HEAD'], workDir);
  const headCommit = headRaw.trim();

  let mergeBase = headCommit;
  const baseRef = options.baseRef ? String(options.baseRef).trim() : null;
  if (baseRef) {
    try {
      const { stdout: mbRaw } = await runGit(['merge-base', baseRef, headCommit], workDir);
      if (mbRaw.trim()) mergeBase = mbRaw.trim();
    } catch {
      mergeBase = headCommit;
    }
  }

  const treeHash = await snapshotWorktree(workDir);
  const { stdout: namesRaw } = await runGit(
    ['diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=none', mergeBase, treeHash, '--'],
    workDir,
  );
  const changedFiles = namesRaw.split('\0').filter(Boolean);

  let combined = '';
  let truncated = false;
  try {
    const { stdout: diffRaw } = await runGit(
      ['diff', '--no-ext-diff', '--ignore-submodules=none', mergeBase, treeHash, '--'],
      workDir,
    );
    combined = diffRaw;
  } catch {
    try {
      const { stdout: statRaw } = await runGit(['diff', '--stat', mergeBase, treeHash, '--'], workDir);
      combined = `${statRaw}\n\n[diff omitted: exceeded max buffer]`;
    } catch {
      combined = '[diff omitted: exceeded max buffer]';
    }
    truncated = true;
  }

  if (combined.length > maxChars) {
    combined = `${combined.slice(0, maxChars)}\n\n... [diff truncated at ${maxChars} chars]`;
    truncated = true;
  }

  const outOfScopeFiles = findOutOfScopeFiles(changedFiles, options.allowedFiles);
  const mergeability =
    options.repoRoot && options.targetBranch
      ? await checkMergeability(options.repoRoot, options.targetBranch, treeHash, mergeBase)
      : null;

  return {
    changedFiles,
    outOfScopeFiles,
    statusText,
    diffText: combined.trim(),
    truncated,
    baseCommit: baseRef,
    mergeBase,
    headCommit,
    treeHash,
    mergeability,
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
  const outside = findOutOfScopeFiles(stdout.split('\0').filter(Boolean), allowedFiles);
  if (outside.length) {
    throw Object.assign(
      new Error(`Merge blocked. Files outside the assigned scope: ${outside.map((file) => JSON.stringify(file)).join(', ')}. Worktree preserved.`),
      { code: 'WORKTREE_SCOPE', outside },
    );
  }
}

async function removeWorktreeDirectory(repoRoot, worktreePath) {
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
}

export async function getBranchHead(repoRoot, ref) {
  const safeRef = validateSafeArg(ref, 'ref');
  const { stdout } = await runGit(['rev-parse', '--verify', `${safeRef}^{commit}`], repoRoot);
  return stdout.trim();
}

export async function abortRebaseIfNeeded(worktreePath) {
  if (!worktreePath || !fs.existsSync(worktreePath)) return false;
  let hasRebase = false;
  for (const marker of ['rebase-merge', 'rebase-apply']) {
    try {
      const { stdout } = await runGit(['rev-parse', '--path-format=absolute', '--git-path', marker], worktreePath);
      const markerPath = stdout.trim();
      if (markerPath && fs.existsSync(markerPath)) {
        hasRebase = true;
        break;
      }
    } catch {
      // Ignore git-path probe errors
    }
  }
  if (!hasRebase) return false;
  try {
    await runGit(['rebase', '--abort'], worktreePath);
    return true;
  } catch {
    return false;
  }
}

export async function rebaseWorktreeOnto(
  repoRoot,
  worktreePath,
  branchName,
  targetBranch,
  commitMessage,
  allowedFiles = [],
  expectedTree,
  options = {},
) {
  const safeTarget = validateSafeArg(targetBranch, 'targetBranch');
  const safeBranch = validateSafeArg(branchName, 'branchName');
  const allowBranchSwitch = Boolean(options?.allowBranchSwitch);
  const baseCommit = options?.baseCommit ? String(options.baseCommit).trim() : null;

  if (!Array.isArray(allowedFiles) || allowedFiles.some((file) => typeof file !== 'string')) {
    throw new Error('Invalid allowedFiles. Expected a list of repository paths.');
  }
  const scope = normalizeAllowedFiles(allowedFiles);

  const { stdout: mainStatus } = await runGit(['status', '--porcelain', '-uno'], repoRoot);
  if (mainStatus.trim().length > 0) {
    throw Object.assign(
      new Error('Repository working tree has uncommitted changes. Commit or stash changes in the main repo before merging.'),
      { code: 'REPO_DIRTY' },
    );
  }

  const { stdout: currentMainBranch } = await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot);
  const activeBranch = currentMainBranch.trim();
  if (safeTarget !== 'HEAD' && activeBranch !== safeTarget && !allowBranchSwitch) {
    throw Object.assign(
      new Error(
        `Merge blocked. Main repository is on branch '${activeBranch}', not target branch '${safeTarget}'. Switch branches manually, pass allowBranchSwitch: true, or use strategy 'keep_branch'.`,
      ),
      { code: 'BRANCH_MISMATCH' },
    );
  }

  const { stdout: checkout } = await runGit(['symbolic-ref', '-q', 'HEAD'], worktreePath);
  if (checkout.trim() !== `refs/heads/${safeBranch}`) {
    throw new Error(`Merge blocked. Restore the job branch ${safeBranch} in its worktree before rebasing.`);
  }

  const { stdout: wtStatus } = await runGit(['status', '--porcelain', '--untracked-files=normal'], worktreePath);
  const hasChanges = Boolean(wtStatus.trim());
  const { stdout: workerHeadRaw } = await runGit(['rev-parse', '--verify', 'HEAD'], worktreePath);
  const workerHead = workerHeadRaw.trim();
  const candidateTree = hasChanges ? await snapshotWorktree(worktreePath) : `${workerHead}^{tree}`;
  const { stdout: candidateTreeRaw } = await runGit(['rev-parse', '--verify', candidateTree], worktreePath);
  const candidateTreeHash = candidateTreeRaw.trim();

  if (expectedTree && candidateTreeHash !== expectedTree) {
    throw new Error('Cannot merge. Worktree changed after review and verification. Resume the team mission.');
  }

  const targetHead = await getBranchHead(repoRoot, safeTarget);
  let mergeBase = baseCommit || workerHead;
  try {
    const { stdout: mbRaw } = await runGit(['merge-base', targetHead, workerHead], repoRoot);
    if (mbRaw.trim()) mergeBase = mbRaw.trim();
  } catch {
    // Keep fallback mergeBase
  }

  if (scope.length) {
    await assertMergeScope(worktreePath, targetHead, workerHead, candidateTreeHash, scope);
  }

  const preflight = await checkMergeability(repoRoot, targetHead, candidateTreeHash, mergeBase);
  if (preflight.status === 'conflict') {
    throw Object.assign(
      new Error(
        `Merge conflict predicted rebasing ${safeBranch} onto ${safeTarget}: ${preflight.conflictFiles.join(', ')}. Worktree preserved.`,
      ),
      { code: 'MERGE_CONFLICT', conflictFiles: preflight.conflictFiles },
    );
  }

  if (targetHead === mergeBase) {
    return {
      rebased: false,
      targetHead,
      mergeBase,
      headCommit: workerHead,
      treeHash: candidateTreeHash,
      preRebaseBase: mergeBase,
    };
  }

  let didAutoCommit = false;
  if (hasChanges) {
    await runGit(['add', '-A'], worktreePath);
    await runGit(['commit', '-m', commitMessage], worktreePath);
    didAutoCommit = true;
  }

  try {
    await runGit(['rebase', targetHead], worktreePath);
  } catch (err) {
    let conflictFiles = [];
    try {
      const { stdout: unmergedRaw } = await runGit(['diff', '--name-only', '--diff-filter=U'], worktreePath);
      conflictFiles = unmergedRaw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).sort();
    } catch {
      conflictFiles = [];
    }
    await abortRebaseIfNeeded(worktreePath);
    if (didAutoCommit) {
      try {
        await runGit(['reset', '--mixed', workerHead], worktreePath);
      } catch {
        // Leave best-effort clean state
      }
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw Object.assign(
      new Error(
        conflictFiles.length > 0
          ? `Rebase conflict rebasing ${safeBranch} onto ${safeTarget}: ${conflictFiles.join(', ')}. Worktree preserved.`
          : `Rebase failed for ${safeBranch} onto ${safeTarget}. Worktree preserved. ${msg}`,
      ),
      conflictFiles.length > 0 || /conflict/i.test(msg)
        ? { code: 'MERGE_CONFLICT', conflictFiles }
        : undefined,
    );
  }

  const { stdout: rebasedHeadRaw } = await runGit(['rev-parse', '--verify', 'HEAD'], worktreePath);
  const rebasedHead = rebasedHeadRaw.trim();
  const { stdout: rebasedTreeRaw } = await runGit(['rev-parse', '--verify', `${rebasedHead}^{tree}`], worktreePath);
  const rebasedTree = rebasedTreeRaw.trim();
  if (scope.length) {
    await assertMergeScope(worktreePath, targetHead, rebasedHead, rebasedTree, scope);
  }

  return {
    rebased: true,
    targetHead,
    mergeBase,
    headCommit: rebasedHead,
    treeHash: rebasedTree,
    preRebaseBase: mergeBase,
  };
}

export async function mergeWorktree(
  repoRoot,
  worktreePath,
  branchName,
  targetBranch,
  commitMessage,
  allowedFiles = [],
  expectedTree,
  options = {},
) {
  const safeTarget = validateSafeArg(targetBranch, 'targetBranch');
  const safeBranch = validateSafeArg(branchName, 'branchName');
  const strategy = options?.strategy ?? 'merge';
  const allowBranchSwitch = Boolean(options?.allowBranchSwitch);
  const baseCommit = options?.baseCommit ? String(options.baseCommit).trim() : null;

  if (!VALID_FINALIZE_STRATEGIES.has(strategy)) {
    throw new Error(`Invalid finalize strategy '${strategy}'. Expected merge, squash, or keep_branch.`);
  }
  if (!Array.isArray(allowedFiles) || allowedFiles.some((file) => typeof file !== 'string')) {
    throw new Error('Invalid allowedFiles. Expected a list of repository paths.');
  }
  const scope = normalizeAllowedFiles(allowedFiles);

  const { stdout: wtStatus } = await runGit(['status', '--porcelain', '--untracked-files=normal'], worktreePath);
  const hasChanges = Boolean(wtStatus.trim());
  const { stdout: checkout } = await runGit(['symbolic-ref', '-q', 'HEAD'], worktreePath);
  if (checkout.trim() !== `refs/heads/${safeBranch}`) {
    throw new Error(`Merge blocked. Restore the job branch ${safeBranch} in its worktree before merging.`);
  }
  const { stdout: workerHead } = await runGit(['rev-parse', '--verify', 'HEAD'], worktreePath);
  let mergeRef = workerHead.trim();
  const candidateTree = hasChanges ? await snapshotWorktree(worktreePath) : `${mergeRef}^{tree}`;
  let targetCommit;

  if (scope.length || expectedTree) {
    const targetLookupRef = strategy === 'keep_branch' && baseCommit ? baseCommit : safeTarget;
    const { stdout: target } = await runGit(['rev-parse', '--verify', `${targetLookupRef}^{commit}`], repoRoot);
    targetCommit = target.trim();
    if (scope.length) await assertMergeScope(worktreePath, targetCommit, mergeRef, candidateTree, scope);
    if (expectedTree) {
      const { stdout: candidate } = await runGit(['rev-parse', '--verify', candidateTree], worktreePath);
      if (candidate.trim() !== expectedTree) {
        throw new Error('Cannot merge. Worktree changed after review and verification. Resume the team mission.');
      }
    }
  }

  let targetHead = null;
  if (strategy !== 'keep_branch') {
    const { stdout: mainStatus } = await runGit(['status', '--porcelain', '-uno'], repoRoot);
    if (mainStatus.trim().length > 0) {
      throw new Error(
        'Repository working tree has uncommitted changes. Commit or stash changes in the main repo before merging.',
      );
    }

    const { stdout: currentMainBranch } = await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot);
    const activeBranch = currentMainBranch.trim();
    if (safeTarget !== 'HEAD' && activeBranch !== safeTarget) {
      if (!allowBranchSwitch) {
        throw Object.assign(
          new Error(
            `Merge blocked. Main repository is on branch '${activeBranch}', not target branch '${safeTarget}'. Switch branches manually, pass allowBranchSwitch: true, or use strategy 'keep_branch'.`,
          ),
          { code: 'BRANCH_MISMATCH' },
        );
      }
      await runGit(['checkout', safeTarget], repoRoot);
    }

    const { stdout: targetHeadRaw } = await runGit(['rev-parse', '--verify', 'HEAD'], repoRoot);
    targetHead = targetHeadRaw.trim();
    if (scope.length && targetCommit && targetHead !== targetCommit) {
      await assertMergeScope(worktreePath, targetHead, mergeRef, candidateTree, scope);
    }

    let preflightBase = baseCommit;
    try {
      const { stdout: mbRaw } = await runGit(['merge-base', targetHead, mergeRef], repoRoot);
      if (mbRaw.trim()) preflightBase = mbRaw.trim();
    } catch {
      // Keep fallback baseCommit
    }
    const preflight = await checkMergeability(repoRoot, targetHead, candidateTree, preflightBase);
    if (preflight.status === 'conflict') {
      throw Object.assign(
        new Error(
          `Merge conflict predicted merging ${safeBranch} into ${safeTarget}: ${preflight.conflictFiles.join(', ')}. Worktree preserved.`,
        ),
        { code: 'MERGE_CONFLICT', conflictFiles: preflight.conflictFiles },
      );
    }
  }

  if (hasChanges) {
    await runGit(['add', '-A'], worktreePath);
    await runGit(['commit', '-m', commitMessage], worktreePath);
    const { stdout: committed } = await runGit(['rev-parse', '--verify', `refs/heads/${safeBranch}`], worktreePath);
    mergeRef = committed.trim();
    if (scope.length || expectedTree) {
      const postTarget = targetHead ?? targetCommit;
      if (scope.length && postTarget) await assertMergeScope(worktreePath, postTarget, mergeRef, mergeRef, scope);
      if (expectedTree) {
        const { stdout: committedTree } = await runGit(['rev-parse', '--verify', `${mergeRef}^{tree}`], worktreePath);
        if (committedTree.trim() !== expectedTree) {
          throw new Error('Cannot merge. The commit differs from the reviewed tree. Resume the team mission.');
        }
      }
    }
  }

  if (strategy === 'keep_branch') {
    await removeWorktreeDirectory(repoRoot, worktreePath);
    return { mergedCommit: mergeRef, strategy: 'keep_branch', branchName: safeBranch };
  }

  if (strategy === 'squash') {
    try {
      await runGit(['merge', '--squash', mergeRef], repoRoot);
      const { stdout: staged } = await runGit(['diff', '--cached', '--name-only'], repoRoot);
      if (!staged.trim()) {
        throw new Error(`Squash merge blocked: ${safeBranch} has no changes relative to ${safeTarget}. Worktree preserved.`);
      }
      await runGit(['commit', '-m', commitMessage], repoRoot);
    } catch (err) {
      try {
        await runGit(['reset', '--merge'], repoRoot);
      } catch {
        // Ignore if index was clean
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('Squash merge blocked:')) throw err;
      throw new Error(`Merge conflict or failure squashing ${safeBranch} into ${safeTarget}. Worktree preserved. ${msg}`);
    }
  } else {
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
  }

  const { stdout: headSha } = await runGit(['rev-parse', 'HEAD'], repoRoot);
  await discardWorktree(repoRoot, worktreePath, safeBranch, strategy === 'squash');

  return { mergedCommit: headSha.trim(), strategy };
}

export async function discardWorktree(repoRoot, worktreePath, branchName, forceBranchDelete = true) {
  await removeWorktreeDirectory(repoRoot, worktreePath);

  try {
    await runGit(['branch', forceBranchDelete ? '-D' : '-d', branchName], repoRoot);
  } catch {
    // Ignore if branch was already deleted or never created
  }
}

function removeHydratedTarget(targetPath) {
  try {
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink()) fs.unlinkSync(targetPath);
    else fs.rmSync(targetPath, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors
  }
}

function copyDirectorySafe(srcDir, destDir, repoRealRoot) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcChild = path.join(srcDir, entry.name);
    const destChild = path.join(destDir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Hydration blocked: symlink inside copyPaths source '${srcChild}'.`);
    }
    if (entry.isDirectory()) {
      const realChild = fs.realpathSync(srcChild);
      const rel = path.relative(repoRealRoot, realChild);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error(`Hydration blocked: directory escapes repository root '${srcChild}'.`);
      }
      copyDirectorySafe(srcChild, destChild, repoRealRoot);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcChild, destChild);
    }
  }
}

export async function hydrateWorktree(repoRoot, worktreePath, config, options = {}) {
  const symlinkPaths = Array.isArray(config?.symlinkPaths) ? config.symlinkPaths : [];
  const copyPaths = Array.isArray(config?.copyPaths) ? config.copyPaths : [];
  if (symlinkPaths.length === 0 && copyPaths.length === 0) {
    return { hydratedPaths: [], skippedMissing: [] };
  }

  const repoRealRoot = fs.realpathSync(repoRoot);
  const { stdout: excludePathRaw } = await runGit(
    ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'],
    worktreePath,
  );
  const excludePath = excludePathRaw.trim();
  const hydratedPaths = [];
  const skippedMissing = [];
  const createdTargets = [];
  const excludeEntries = [];

  for (const rawPath of symlinkPaths) {
    const { norm, srcAbs } = validateRelativeRepoPath(rawPath, repoRoot);
    if (!fs.existsSync(srcAbs)) {
      skippedMissing.push(norm);
      continue;
    }
    const destAbs = path.resolve(worktreePath, norm);
    const isDir = fs.statSync(srcAbs).isDirectory();
    if (!fs.existsSync(destAbs)) {
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      const linkType = process.platform === 'win32' && isDir ? 'junction' : isDir ? 'dir' : 'file';
      fs.symlinkSync(srcAbs, destAbs, linkType);
      createdTargets.push(destAbs);
    }
    hydratedPaths.push(norm);
    excludeEntries.push(isDir ? `/${norm}/` : `/${norm}`);
    if (isDir) excludeEntries.push(`/${norm}`);
  }

  for (const rawPath of copyPaths) {
    const { norm, srcAbs } = validateRelativeRepoPath(rawPath, repoRoot);
    if (isSecretPath(norm) && !isSecretCopyTrusted(options.dataDir, repoRoot, norm)) {
      throw Object.assign(
        new Error(`Hydration blocked: '${norm}' matches secret denylist. Explicitly trust it before copying.`),
        { code: 'HYDRATION_SECRET' },
      );
    }
    if (!fs.existsSync(srcAbs)) {
      skippedMissing.push(norm);
      continue;
    }
    const destAbs = path.resolve(worktreePath, norm);
    const srcStat = fs.lstatSync(srcAbs);
    if (srcStat.isSymbolicLink()) {
      throw new Error(`Hydration blocked: copyPaths entry '${norm}' is a symlink.`);
    }
    if (!fs.existsSync(destAbs)) {
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      if (srcStat.isDirectory()) copyDirectorySafe(srcAbs, destAbs, repoRealRoot);
      else fs.copyFileSync(srcAbs, destAbs);
      createdTargets.push(destAbs);
    }
    hydratedPaths.push(norm);
    excludeEntries.push(srcStat.isDirectory() ? `/${norm}/` : `/${norm}`);
    if (srcStat.isDirectory()) excludeEntries.push(`/${norm}`);
  }

  if (hydratedPaths.length > 0) {
    fs.mkdirSync(path.dirname(excludePath), { recursive: true });
    const existingText = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, 'utf8') : '';
    const existingLines = new Set(existingText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
    const toAppend = Array.from(new Set(excludeEntries)).filter((entry) => !existingLines.has(entry));
    if (toAppend.length > 0) {
      const prefix = existingText && !existingText.endsWith('\n') ? '\n' : '';
      fs.appendFileSync(excludePath, `${prefix}${toAppend.join('\n')}\n`, 'utf8');
    }

    for (const rel of hydratedPaths) {
      try {
        await runGit(['check-ignore', '-q', '--', rel], worktreePath);
      } catch {
        for (const target of createdTargets) removeHydratedTarget(target);
        throw new Error(`Hydration blocked: failed to verify git-ignore for '${rel}'.`);
      }
    }
  }

  return { hydratedPaths, skippedMissing };
}
