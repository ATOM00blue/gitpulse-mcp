import { resolve } from 'node:path';
import { git, GitError } from './exec.js';

/**
 * Resolve and validate that `repoPath` is inside a git work tree.
 * Returns the absolute path to the top level of the work tree.
 *
 * Throws a descriptive Error if the path is not a git repository.
 */
export async function resolveRepo(repoPath: string): Promise<string> {
  const abs = resolve(repoPath);
  try {
    const top = await git(['rev-parse', '--show-toplevel'], { cwd: abs, timeoutMs: 10_000 });
    const trimmed = top.trim();
    return trimmed.length > 0 ? trimmed : abs;
  } catch (err) {
    if (err instanceof GitError) {
      throw new Error(
        `"${abs}" is not inside a git repository (or git is not installed). ` +
          `Provide a valid repoPath, or run the server from within a git repo.`,
      );
    }
    throw err;
  }
}

/**
 * Return true if the repo has at least one commit. Empty/just-initialized repos
 * have no HEAD and would make most analytics meaningless.
 */
export async function hasCommits(repoCwd: string): Promise<boolean> {
  try {
    await git(['rev-parse', '--verify', 'HEAD'], { cwd: repoCwd, timeoutMs: 10_000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Validate a ref (branch, tag, or commit) exists. Returns true/false.
 */
export async function refExists(repoCwd: string, ref: string): Promise<boolean> {
  try {
    await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], {
      cwd: repoCwd,
      timeoutMs: 10_000,
    });
    return true;
  } catch {
    return false;
  }
}
