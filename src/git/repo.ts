import { resolve } from 'node:path';
import { git, GitError } from './exec.js';

/**
 * Error thrown when a user-supplied revision/ref fails validation.
 */
export class InvalidRefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidRefError';
  }
}

/** True if the string contains any ASCII control character (0x00-0x1f or 0x7f). */
function hasControlChar(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) return true;
  }
  return false;
}

/**
 * Validate a user-supplied ref/revision string before it is passed to git as a
 * positional argument.
 *
 * git interprets any argument that starts with "-" as an option, so a ref like
 * "--output=/etc/cron.d/x" or "--contents=/etc/passwd" would be an
 * option-injection vector (arbitrary file write/read). We refuse:
 *   - empty / whitespace-only values,
 *   - anything starting with "-",
 *   - control characters (incl. NUL and newlines),
 *   - excessively long values (defensive bound).
 *
 * Anything that passes is still additionally guarded at the call site by
 * `--end-of-options` so git can never treat it as a flag. Returns the
 * validated ref unchanged.
 */
export function validateRev(ref: string, label = 'ref'): string {
  const v = ref;
  if (typeof v !== 'string' || v.trim().length === 0) {
    throw new InvalidRefError(`${label} must be a non-empty string.`);
  }
  if (v.length > 256) {
    throw new InvalidRefError(`${label} is unreasonably long (max 256 chars).`);
  }
  if (hasControlChar(v)) {
    throw new InvalidRefError(`${label} contains control characters.`);
  }
  if (v.startsWith('-')) {
    throw new InvalidRefError(
      `${label} "${v}" may not start with "-" (rejected to prevent git option injection).`,
    );
  }
  return v;
}

/**
 * Validate a user-supplied pathspec before it is passed to git. Paths are always
 * placed after a `--` separator at the call sites, so they cannot be interpreted
 * as options; this guard additionally rejects NUL/control characters and absurd
 * lengths. Returns the path unchanged.
 */
export function validatePathArg(path: string, label = 'path'): string {
  if (typeof path !== 'string' || path.length === 0) {
    throw new InvalidRefError(`${label} must be a non-empty string.`);
  }
  if (path.length > 4096) {
    throw new InvalidRefError(`${label} is unreasonably long (max 4096 chars).`);
  }
  // Reject NUL specifically (it terminates C strings) and other control chars.
  if (hasControlChar(path)) {
    throw new InvalidRefError(`${label} contains control characters.`);
  }
  return path;
}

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
 *
 * The ref is validated for shape first (no leading "-", no control chars) so a
 * malicious value can never reach git as an option, and the `^{commit}` peel is
 * appended to a value that has already been screened.
 */
export async function refExists(repoCwd: string, ref: string): Promise<boolean> {
  try {
    validateRev(ref);
  } catch {
    return false;
  }
  try {
    await git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], {
      cwd: repoCwd,
      timeoutMs: 10_000,
    });
    return true;
  } catch {
    return false;
  }
}
