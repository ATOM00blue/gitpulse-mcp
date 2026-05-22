import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFixtureRepo, type Fixture } from './fixture.js';
import { validateRev, validatePathArg, InvalidRefError, refExists } from '../src/git/repo.js';
import { assertNoArgInjection, GitError } from '../src/git/exec.js';
import { recentChanges } from '../src/tools/recentChanges.js';
import { blameSummary } from '../src/tools/blameSummary.js';
import { whoTouchedLines } from '../src/tools/whoTouchedLines.js';
import { changesSince } from '../src/tools/changesSince.js';
import { normalizeRenamePath } from '../src/git/parse.js';
import { safeHandler } from '../src/lib/format.js';

// Tools are always invoked through safeHandler in server.ts, which converts a
// thrown validation error into a clean isError result. Mirror that here so the
// regression tests exercise the exact production path.
const guard =
  <A>(fn: (a: A, repo: string) => ReturnType<typeof recentChanges>, repoDir: string) =>
  (a: A) =>
    safeHandler((args: A) => fn(args, repoDir))(a);

let fx: Fixture;
const repo = () => fx.dir;

beforeAll(() => {
  fx = createFixtureRepo();
});

afterAll(() => {
  fx.cleanup();
});

// A path the exploit payloads would try to create/read if injection succeeded.
const pwned = () => join(tmpdir(), `gitpulse-pwned-${process.pid}.txt`);

describe('validateRev (unit)', () => {
  it('accepts ordinary refs', () => {
    expect(validateRev('main')).toBe('main');
    expect(validateRev('v1.2.0')).toBe('v1.2.0');
    expect(validateRev('HEAD~3')).toBe('HEAD~3');
    expect(validateRev('feature/foo')).toBe('feature/foo');
    expect(validateRev('a1b2c3d')).toBe('a1b2c3d');
  });

  it('rejects refs starting with "-" (option injection)', () => {
    expect(() => validateRev('--output=/tmp/x')).toThrow(InvalidRefError);
    expect(() => validateRev('--contents=/etc/passwd')).toThrow(InvalidRefError);
    expect(() => validateRev('-S')).toThrow(InvalidRefError);
    expect(() => validateRev('--help')).toThrow(InvalidRefError);
  });

  it('rejects empty / whitespace refs', () => {
    expect(() => validateRev('')).toThrow(InvalidRefError);
    expect(() => validateRev('   ')).toThrow(InvalidRefError);
  });

  it('rejects refs with control characters (NUL / newline)', () => {
    expect(() => validateRev('main\x00evil')).toThrow(InvalidRefError);
    expect(() => validateRev('main\nrm -rf')).toThrow(InvalidRefError);
  });

  it('rejects absurdly long refs', () => {
    expect(() => validateRev('a'.repeat(300))).toThrow(InvalidRefError);
  });
});

describe('validatePathArg (unit)', () => {
  it('accepts ordinary paths (including leading-dash-looking names after --)', () => {
    expect(validatePathArg('src/app.ts')).toBe('src/app.ts');
    expect(validatePathArg('a/b/c.md')).toBe('a/b/c.md');
  });
  it('rejects empty paths', () => {
    expect(() => validatePathArg('')).toThrow(InvalidRefError);
  });
  it('rejects control characters', () => {
    expect(() => validatePathArg('a\x00b')).toThrow(InvalidRefError);
  });
});

describe('assertNoArgInjection (exec defense-in-depth)', () => {
  it('allows the flags the tools actually use', () => {
    expect(() =>
      assertNoArgInjection([
        'log',
        '--pretty=format:x',
        '--numstat',
        '--no-merges',
        '-n20',
        '--author=alice',
        '--since=2 weeks ago',
        '--end-of-options',
        'HEAD',
        '--',
        'src/app.ts',
      ]),
    ).not.toThrow();
    expect(() => assertNoArgInjection(['shortlog', '-sne', 'HEAD'])).not.toThrow();
    expect(() => assertNoArgInjection(['blame', '--line-porcelain', '-w', '-L1,5'])).not.toThrow();
    expect(() => assertNoArgInjection(['log', '-Ssearchstring'])).not.toThrow();
    expect(() => assertNoArgInjection(['tag', '--sort=-creatordate'])).not.toThrow();
    expect(() => assertNoArgInjection(['log', '--max-parents=0'])).not.toThrow();
  });

  it('rejects dangerous options that are not on the allowlist', () => {
    expect(() => assertNoArgInjection(['log', '--output=/tmp/x'])).toThrow(GitError);
    expect(() => assertNoArgInjection(['blame', '--contents=/etc/passwd'])).toThrow(GitError);
    expect(() => assertNoArgInjection(['log', '--exec=evil'])).toThrow(GitError);
    expect(() => assertNoArgInjection(['log', '-z'])).toThrow(GitError);
  });

  it('always allows non-dash positional arguments (revisions, paths, values)', () => {
    expect(() => assertNoArgInjection(['log', 'HEAD', 'v1.0.0', 'src/app.ts'])).not.toThrow();
    expect(() => assertNoArgInjection(['show', 'HEAD:src/app.ts'])).not.toThrow();
  });
});

describe('option-injection regression — tools must not write/read arbitrary files', () => {
  it('git_recent_changes: malicious ref cannot write a file via --output', async () => {
    const target = pwned();
    if (existsSync(target)) rmSync(target);
    const r = await guard(recentChanges, repo())({ ref: `--output=${target}` });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/option injection|may not start with/i);
    expect(existsSync(target)).toBe(false);
  });

  it('git_blame_summary: malicious ref cannot read external file via --contents', async () => {
    const r = await guard(blameSummary, repo())({
      path: 'src/app.ts',
      ref: '--contents=/etc/passwd',
    });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/option injection|may not start with/i);
  });

  it('who_touched_lines: malicious ref is rejected', async () => {
    const r = await guard(whoTouchedLines, repo())({
      path: 'src/app.ts',
      startLine: 1,
      endLine: 3,
      ref: '--contents=/etc/passwd',
    });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/option injection|may not start with/i);
  });

  it('git_changes_since: malicious base/target refs are rejected', async () => {
    const target = pwned();
    if (existsSync(target)) rmSync(target);
    const r = await guard(changesSince, repo())({ ref: `--output=${target}` });
    expect(r.isError).toBe(true);
    expect(existsSync(target)).toBe(false);
  });

  it('refExists rejects option-shaped refs without invoking git unsafely', async () => {
    expect(await refExists(repo(), '--output=/tmp/x')).toBe(false);
    expect(await refExists(repo(), 'v1.0.0')).toBe(true);
  });
});

describe('normalizeRenamePath — ReDoS / correctness regression', () => {
  it('handles many nested brace groups in linear time without hanging', () => {
    const input = 'a/' + '{x => y}/'.repeat(2000) + 'f.ts';
    const t0 = Date.now();
    const out = normalizeRenamePath(input);
    const elapsed = Date.now() - t0;
    // Should resolve every brace and finish near-instantly.
    expect(out.includes('=>')).toBe(false);
    expect(elapsed).toBeLessThan(1000);
  });

  it('handles unterminated braces without catastrophic backtracking', () => {
    const input = '{'.repeat(20000) + ' => x';
    const t0 = Date.now();
    normalizeRenamePath(input);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});
