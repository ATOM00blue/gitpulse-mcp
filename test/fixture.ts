import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface Fixture {
  dir: string;
  cleanup: () => void;
}

function run(cwd: string, args: string[], env: Record<string, string> = {}): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      ...env,
    },
  });
}

interface CommitSpec {
  author: { name: string; email: string };
  date: string; // e.g. "2026-01-01T00:00:00"
  message: string;
  files: Record<string, string>;
  tag?: string;
}

/**
 * Build a deterministic git repo with a known, multi-author history so tests can
 * assert exact analytics. Returns the repo dir + a cleanup function.
 */
export function createFixtureRepo(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'gitpulse-test-'));

  run(dir, ['init', '-q', '-b', 'main']);
  run(dir, ['config', 'commit.gpgsign', 'false']);
  run(dir, ['config', 'core.autocrlf', 'false']);

  const alice = { name: 'Alice', email: 'alice@example.com' };
  const bob = { name: 'Bob', email: 'bob@example.com' };

  const commits: CommitSpec[] = [
    {
      author: alice,
      date: '2026-01-01T10:00:00',
      message: 'Initial commit',
      files: {
        'README.md': '# Demo\n',
        'src/app.ts': line('app', 10),
        'src/util.ts': line('util', 5),
      },
    },
    {
      author: alice,
      date: '2026-01-05T10:00:00',
      message: 'Add feature to app',
      files: { 'src/app.ts': line('app', 20) },
      tag: 'v1.0.0',
    },
    {
      author: bob,
      date: '2026-01-10T10:00:00',
      message: 'Refactor app and add config',
      files: { 'src/app.ts': line('app', 30), 'src/config.ts': line('config', 8) },
    },
    {
      author: alice,
      date: '2026-01-15T10:00:00',
      message: 'Fix bug in app handling SECRET_TOKEN',
      files: { 'src/app.ts': line('app', 32) },
    },
    {
      author: bob,
      date: '2026-01-20T10:00:00',
      message: 'Tweak util',
      files: { 'src/util.ts': line('util', 6) },
      tag: 'v1.1.0',
    },
  ];

  for (const c of commits) {
    for (const [path, content] of Object.entries(c.files)) {
      const full = join(dir, path);
      const slash = path.lastIndexOf('/');
      if (slash !== -1) mkdirSync(join(dir, path.slice(0, slash)), { recursive: true });
      writeFileSync(full, content);
    }
    run(dir, ['add', '-A']);
    const env = {
      GIT_AUTHOR_NAME: c.author.name,
      GIT_AUTHOR_EMAIL: c.author.email,
      GIT_COMMITTER_NAME: c.author.name,
      GIT_COMMITTER_EMAIL: c.author.email,
      GIT_AUTHOR_DATE: c.date,
      GIT_COMMITTER_DATE: c.date,
    };
    run(dir, ['commit', '-q', '-m', c.message], env);
    if (c.tag) run(dir, ['tag', c.tag], env);
  }

  return {
    dir,
    cleanup: () => {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // best effort
      }
    },
  };
}

function line(prefix: string, n: number): string {
  return (
    Array.from({ length: n }, (_, i) => `// ${prefix} line ${i + 1}`).join('\n') + '\n'
  );
}
