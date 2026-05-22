import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface GitExecOptions {
  /** Working directory: must be inside the target repo. */
  cwd: string;
  /** Per-call timeout in ms. */
  timeoutMs?: number;
  /** Max stdout buffer in bytes. */
  maxBuffer?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024; // 64 MB — large repos produce large logs.

/**
 * Error thrown when a git invocation fails. Carries stderr for diagnostics.
 */
export class GitError extends Error {
  public readonly stderr: string;
  public readonly code: number | undefined;

  constructor(message: string, stderr: string, code?: number) {
    super(message);
    this.name = 'GitError';
    this.stderr = stderr;
    this.code = code;
  }
}

/**
 * Run a git command safely. Uses execFile (NO shell) so arguments are never
 * interpreted by a shell — this prevents command injection. All arguments are
 * passed as an explicit array.
 *
 * Returns trimmed stdout. Throws GitError on non-zero exit.
 */
export async function git(args: string[], options: GitExecOptions): Promise<string> {
  const {
    cwd,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBuffer = DEFAULT_MAX_BUFFER,
  } = options;

  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer,
      // Force a stable, parseable environment regardless of the user's git config.
      env: {
        ...process.env,
        GIT_PAGER: 'cat',
        PAGER: 'cat',
        GIT_TERMINAL_PROMPT: '0',
        LC_ALL: 'C',
      },
      windowsHide: true,
    });
    return stdout;
  } catch (err: unknown) {
    const e = err as { stderr?: string; message?: string; code?: number };
    const stderr = (e.stderr ?? '').toString().trim();
    const msg = stderr || e.message || 'git command failed';
    throw new GitError(`git ${args.join(' ')} failed: ${msg}`, stderr, e.code);
  }
}

/**
 * Run git and return stdout split into non-empty lines.
 */
export async function gitLines(args: string[], options: GitExecOptions): Promise<string[]> {
  const out = await git(args, options);
  return out.split('\n').filter((line) => line.length > 0);
}
