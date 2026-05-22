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
 * Allowlist of git flags this server is permitted to emit. Every leading-dash
 * argument MUST match one of these (exact, or `--name=...` / `-X...` prefixed
 * forms) or the call is refused. This is a defense-in-depth control: even if a
 * tool forgets to validate a user-supplied value, an attacker cannot smuggle an
 * arbitrary git option (e.g. `--output=`, `--contents=`) through this layer.
 *
 * Keep this list in sync with the flags actually used by the tools.
 */
const ALLOWED_FLAGS: ReadonlySet<string> = new Set([
  // separators / sentinels
  '--',
  '--end-of-options',
  // rev-parse / verification
  '--show-toplevel',
  '--verify',
  '--quiet',
  '--short',
  '--abbrev-ref',
  // log / diff / blame / show options
  '--pretty',
  '--format',
  '--numstat',
  '--name-only',
  '--no-merges',
  '--reverse',
  '--max-parents',
  '--since',
  '--author',
  '--grep',
  '--pickaxe-regex',
  '-i',
  '-n',
  '-S',
  '-G',
  '-L',
  '-w',
  '--line-porcelain',
  // rev-list / shortlog / tag
  '--count',
  '-sne',
  '--sort',
]);

/**
 * Validate the argument vector before handing it to git. Throws if any
 * leading-dash token is not an allowed flag. Non-dash tokens (revisions, paths,
 * format strings, etc.) are always permitted — they cannot be interpreted as
 * options by git, and tools additionally place untrusted values after `--` or
 * `--end-of-options`.
 */
/**
 * Short flags that carry an attached value, e.g. `-S<query>`, `-n<count>`,
 * `-L<start>,<end>`, `-G<regex>`. For these we match only the 2-char prefix.
 */
const VALUE_SHORT_FLAGS: ReadonlySet<string> = new Set(['-S', '-G', '-L', '-n']);

export function assertNoArgInjection(args: string[]): void {
  for (const arg of args) {
    if (typeof arg !== 'string') {
      throw new GitError('git argument must be a string', '', undefined);
    }
    if (!arg.startsWith('-')) continue; // revision / path / value — safe
    if (isAllowedFlag(arg)) continue;
    throw new GitError(
      `Refusing to run git: argument "${arg}" looks like an option but is not on the allowlist. ` +
        `This is a safety guard against git option injection.`,
      '',
      undefined,
    );
  }
}

function isAllowedFlag(arg: string): boolean {
  // 1. Exact match (covers bare flags and bundled short flags like `-sne`).
  if (ALLOWED_FLAGS.has(arg)) return true;
  // 2. Long option with attached value: `--name=value` -> match `--name`.
  if (arg.startsWith('--')) {
    const eq = arg.indexOf('=');
    if (eq !== -1 && ALLOWED_FLAGS.has(arg.slice(0, eq))) return true;
    return false;
  }
  // 3. Value-bearing short flag: `-S<value>` -> match `-S` (only for the small,
  //    explicit set of short flags that take an attached value).
  if (arg.length > 2) {
    const short = arg.slice(0, 2);
    if (VALUE_SHORT_FLAGS.has(short)) return true;
  }
  return false;
}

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

  // Defense-in-depth: refuse any unexpected option-shaped argument before we
  // ever reach git. Tools also validate user input, but this is the single
  // chokepoint every git call passes through.
  assertNoArgInjection(args);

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
