/**
 * Detects nested checkouts so directory walks stay inside the current one.
 *
 * Source of truth: packages/z-runtime/src/linked-worktree.mjs. tools/sync-shared.mjs copies it into
 * each plugin that uses it as scripts/lib/linked-worktree.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';

/**
 * True when `dir` is the root of a linked git worktree: another checkout, on its own branch.
 * Git marks it with a `.git` file pointing into `<repo>/.git/worktrees/<name>`; a submodule's
 * points into `.git/modules` instead and stays part of this checkout.
 * Walkers must not apply this to the folder the walk starts from.
 * @param {string} dir
 * @param {import('node:fs').Dirent[]} entries entries of `dir`, already read by the caller
 */
export function isLinkedWorktree(dir, entries) {
  if (!entries.some((ent) => ent.name === '.git' && ent.isFile())) return false;
  try {
    return /^gitdir:.*[\\/]worktrees[\\/][^\\/]+$/.test(fs.readFileSync(path.join(dir, '.git'), 'utf8').trim());
  } catch {
    return false;
  }
}
