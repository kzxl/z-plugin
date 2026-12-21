import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { createWorktree, mergeWorktree } from '../scripts/lib/git-worktree.mjs';

const execGit = promisify(execFile);

async function git(cwd, ...args) {
  return (await execGit('git', args, { cwd, windowsHide: true })).stdout.trimEnd();
}

test('scoped merge rejects untracked, staged rename, and committed changes while preserving the worktree', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcrew-scope-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  await fs.mkdir(repo);
  await git(repo, 'init', '-b', 'main');
  await git(repo, 'config', 'user.name', 'Crew Test');
  await git(repo, 'config', 'user.email', 'test@zcrew.local');
  await git(repo, 'config', 'core.autocrlf', 'false');
  await fs.writeFile(path.join(repo, 'outside.txt'), 'original\n');
  await git(repo, 'add', 'outside.txt');
  await git(repo, 'commit', '-m', 'chore: initialize fixture');

  const { worktreePath, branchName, baseBranch } = await createWorktree(repo, root, 'scope-fixture');
  const merge = () => mergeWorktree(repo, worktreePath, branchName, baseBranch, 'chore: merge fixture', ['.\\src\\']);
  const initialHead = await git(worktreePath, 'rev-parse', 'HEAD');
  const checkRejection = async (outside) => {
    const before = await git(worktreePath, 'status', '--porcelain', '-uall');
    const head = await git(worktreePath, 'rev-parse', 'HEAD');
    await assert.rejects(merge, { code: 'WORKTREE_SCOPE', outside });
    assert.equal(await git(repo, 'rev-parse', 'HEAD'), initialHead);
    assert.equal(await git(worktreePath, 'rev-parse', 'HEAD'), head);
    assert.equal(await git(worktreePath, 'status', '--porcelain', '-uall'), before);
  };

  await fs.mkdir(path.join(worktreePath, 'src'));
  const lookalike = path.join(worktreePath, 'src-other.txt');
  await fs.writeFile(lookalike, 'prefix must stop at the directory boundary\n');
  await checkRejection(['src-other.txt']);
  await fs.unlink(lookalike);

  await git(worktreePath, 'mv', 'outside.txt', 'src/renamed file.txt');
  await checkRejection(['outside.txt']);
  await git(worktreePath, 'commit', '-m', 'chore: move file without scope');
  await checkRejection(['outside.txt']);

  await fs.writeFile(path.join(worktreePath, 'outside.txt'), 'original\n');
  await fs.writeFile(path.join(repo, 'unrelated.txt'), 'main branch update\n');
  await git(repo, 'add', 'unrelated.txt');
  await git(repo, 'commit', '-m', 'chore: advance main independently');

  const { mergedCommit } = await merge();
  assert.equal(await git(repo, 'rev-parse', 'HEAD'), mergedCommit);
  assert.equal(await fs.readFile(path.join(repo, 'src', 'renamed file.txt'), 'utf8'), 'original\n');
  assert.equal(await fs.readFile(path.join(repo, 'outside.txt'), 'utf8'), 'original\n');
  assert.equal(await fs.readFile(path.join(repo, 'unrelated.txt'), 'utf8'), 'main branch update\n');
  await assert.rejects(fs.access(worktreePath), { code: 'ENOENT' });
});
