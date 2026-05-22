import { z } from 'zod';
import { git } from '../git/exec.js';
import { resolveRepo, hasCommits, validateRev, validatePathArg } from '../git/repo.js';
import { ok, fail, mdTable, plural, type ToolResult } from '../lib/format.js';
import type { AuthorOwnership, BlameSummary } from '../lib/types.js';

export const blameSummaryInput = {
  repoPath: z.string().optional().describe('Path to the git repository.'),
  path: z.string().describe('File to analyze (relative to repo root or absolute within repo).'),
  ref: z.string().optional().describe('Ref to blame at (default: working tree / HEAD).'),
  top: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Maximum number of authors to list (default: 10).'),
};

interface Args {
  repoPath?: string;
  path: string;
  ref?: string;
  top?: number;
}

interface PorcelainEntry {
  author: string;
  email: string;
  time: number; // unix seconds
}

/**
 * Parse `git blame --line-porcelain` output, returning one entry per source line.
 */
export function parseLinePorcelain(stdout: string): PorcelainEntry[] {
  const lines = stdout.split('\n');
  const entries: PorcelainEntry[] = [];

  // Porcelain reuses commit headers; cache metadata by commit hash.
  const cache = new Map<string, { author: string; email: string; time: number }>();
  let current: { hash?: string; author?: string; email?: string; time?: number } = {};

  for (const line of lines) {
    if (/^[0-9a-f]{40} /.test(line)) {
      // New blamed line header: "<sha> <orig> <final> [count]"
      const hash = line.slice(0, 40);
      current = { hash };
      const cached = cache.get(hash);
      if (cached) {
        current.author = cached.author;
        current.email = cached.email;
        current.time = cached.time;
      }
    } else if (line.startsWith('author ')) {
      current.author = line.slice('author '.length);
    } else if (line.startsWith('author-mail ')) {
      current.email = line.slice('author-mail '.length).replace(/[<>]/g, '');
    } else if (line.startsWith('author-time ')) {
      current.time = parseInt(line.slice('author-time '.length), 10);
    } else if (line.startsWith('\t')) {
      // The actual source line — finalize this entry.
      const author = current.author ?? 'Unknown';
      const email = current.email ?? '';
      const time = current.time ?? 0;
      if (current.hash) {
        cache.set(current.hash, { author, email, time });
      }
      entries.push({ author, email, time });
    }
  }

  return entries;
}

export async function blameSummary(args: Args, defaultRepo: string): Promise<ToolResult> {
  const repo = await resolveRepo(args.repoPath ?? defaultRepo);
  if (!(await hasCommits(repo))) {
    return fail('Repository has no commits yet.');
  }

  const top = args.top ?? 10;
  const blameArgs = ['blame', '--line-porcelain', '-w'];
  // Validate the ref (no leading "-", no control chars) so it can never be
  // interpreted by git as an option such as --contents=/--output=. `git blame`
  // does not accept `--end-of-options` before the rev, so validation + the
  // exec-layer allowlist are the controls here; the path is fenced after `--`.
  if (args.ref) blameArgs.push(validateRev(args.ref, 'ref'));
  blameArgs.push('--', validatePathArg(args.path, 'path'));

  let stdout: string;
  try {
    stdout = await git(blameArgs, { cwd: repo });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no such path|does not exist|no such file/i.test(msg)) {
      return fail(`File not found in repository: ${args.path}`);
    }
    if (/binary/i.test(msg)) {
      return fail(`Cannot blame a binary file: ${args.path}`);
    }
    return fail(msg);
  }

  const entries = parseLinePorcelain(stdout);
  if (entries.length === 0) {
    return ok(`File \`${args.path}\` is empty (no lines to attribute).`, {
      path: args.path,
      totalLines: 0,
      authors: [],
    });
  }

  const summary = rollup(args.path, entries, top);
  return ok(renderBlame(summary), summary as unknown as Record<string, unknown>);
}

function rollup(path: string, entries: PorcelainEntry[], top: number): BlameSummary {
  const byAuthor = new Map<string, { email: string; lines: number; latest: number }>();
  for (const e of entries) {
    const existing = byAuthor.get(e.author);
    if (existing) {
      existing.lines += 1;
      if (e.time > existing.latest) existing.latest = e.time;
    } else {
      byAuthor.set(e.author, { email: e.email, lines: 1, latest: e.time });
    }
  }

  const total = entries.length;
  const authors: AuthorOwnership[] = [...byAuthor.entries()]
    .map(([author, v]) => ({
      author,
      email: v.email,
      lines: v.lines,
      percent: Math.round((v.lines / total) * 1000) / 10,
      lastTouched: v.latest > 0 ? new Date(v.latest * 1000).toISOString() : undefined,
    }))
    .sort((a, b) => b.lines - a.lines);

  const dominant = authors[0];
  const dominantAuthor =
    dominant && dominant.percent >= 50
      ? { author: dominant.author, percent: dominant.percent }
      : undefined;

  return {
    path,
    totalLines: total,
    authors: authors.slice(0, top),
    dominantAuthor,
  };
}

function renderBlame(s: BlameSummary): string {
  const rows = s.authors.map((a) => [
    a.author,
    plural(a.lines, 'line'),
    `${a.percent}%`,
    a.lastTouched ? a.lastTouched.slice(0, 10) : '—',
  ]);
  const table = mdTable(['Author', 'Lines owned', 'Share', 'Last touched'], rows);
  const silo = s.dominantAuthor
    ? `\n\n> ⚠️ **Knowledge concentration:** ${s.dominantAuthor.author} owns ${s.dominantAuthor.percent}% of this file — consider them the primary reviewer / point of contact.`
    : '';
  return `# Blame summary — \`${s.path}\`\n\n${plural(
    s.totalLines,
    'line',
  )} attributed across ${plural(s.authors.length, 'author')}.\n\n${table}${silo}`;
}
