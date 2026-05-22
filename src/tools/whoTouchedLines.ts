import { z } from 'zod';
import { git } from '../git/exec.js';
import { resolveRepo, hasCommits, validateRev, validatePathArg } from '../git/repo.js';
import { ok, fail, mdTable, plural, truncate, type ToolResult } from '../lib/format.js';
import type { LineAuthorship } from '../lib/types.js';

export const whoTouchedLinesInput = {
  repoPath: z.string().optional().describe('Path to the git repository.'),
  path: z.string().describe('File to inspect.'),
  startLine: z.number().int().min(1).describe('First line of the range (1-based, inclusive).'),
  endLine: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe('Last line of the range (inclusive). Defaults to startLine.'),
  ref: z.string().optional().describe('Ref to blame at (default: working tree / HEAD).'),
};

interface Args {
  repoPath?: string;
  path: string;
  startLine: number;
  endLine?: number;
  ref?: string;
}

interface PorcelainLine {
  hash: string;
  author: string;
  email: string;
  time: number;
  subject: string;
  lineNo: number;
}

/**
 * "Who last touched these lines?" — line-level blame for a specific range.
 * Returns the commits/authors responsible, ideal for finding the right reviewer
 * or understanding why a chunk of code looks the way it does.
 */
export async function whoTouchedLines(args: Args, defaultRepo: string): Promise<ToolResult> {
  const repo = await resolveRepo(args.repoPath ?? defaultRepo);
  if (!(await hasCommits(repo))) {
    return fail('Repository has no commits yet.');
  }

  const start = args.startLine;
  const end = args.endLine ?? args.startLine;
  if (end < start) {
    return fail(`endLine (${end}) must be >= startLine (${start}).`);
  }

  // start/end are zod-validated positive integers, so `-L<start>,<end>` is safe.
  const blameArgs = ['blame', '--line-porcelain', `-L${start},${end}`];
  // Validate the ref so it can never be interpreted as a git option (e.g.
  // --contents=/--output=). Path is fenced after `--`.
  if (args.ref) blameArgs.push(validateRev(args.ref, 'ref'));
  blameArgs.push('--', validatePathArg(args.path, 'path'));

  let stdout: string;
  try {
    stdout = await git(blameArgs, { cwd: repo });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/has only \d+ lines|no such path|does not exist|no such file/i.test(msg)) {
      return fail(`Cannot blame ${args.path}:${start}-${end} — ${msg}`);
    }
    return fail(msg);
  }

  const lines = parsePorcelainWithSubject(stdout);
  if (lines.length === 0) {
    return ok(`No lines found in range ${start}-${end} of \`${args.path}\`.`, {
      path: args.path,
      ranges: [],
    });
  }

  // Collapse consecutive lines from the same commit into ranges.
  const ranges = collapse(lines);

  const distinctAuthors = [...new Set(lines.map((l) => l.author))];
  const distinctCommits = [...new Set(lines.map((l) => l.hash))];

  return ok(renderWho(args.path, start, end, ranges, distinctAuthors), {
    path: args.path,
    startLine: start,
    endLine: end,
    distinctAuthors,
    distinctCommits: distinctCommits.length,
    ranges: ranges as unknown as Record<string, unknown>[],
  });
}

function parsePorcelainWithSubject(stdout: string): PorcelainLine[] {
  const out: PorcelainLine[] = [];
  const cache = new Map<string, { author: string; email: string; time: number; subject: string }>();
  let cur: Partial<PorcelainLine> & { hash?: string } = {};

  for (const line of stdout.split('\n')) {
    const header = /^([0-9a-f]{40}) \d+ (\d+)/.exec(line);
    if (header) {
      const hash = header[1]!;
      const finalLine = parseInt(header[2]!, 10);
      cur = { hash, lineNo: finalLine };
      const cached = cache.get(hash);
      if (cached) {
        cur.author = cached.author;
        cur.email = cached.email;
        cur.time = cached.time;
        cur.subject = cached.subject;
      }
    } else if (line.startsWith('author ')) {
      cur.author = line.slice('author '.length);
    } else if (line.startsWith('author-mail ')) {
      cur.email = line.slice('author-mail '.length).replace(/[<>]/g, '');
    } else if (line.startsWith('author-time ')) {
      cur.time = parseInt(line.slice('author-time '.length), 10);
    } else if (line.startsWith('summary ')) {
      cur.subject = line.slice('summary '.length);
    } else if (line.startsWith('\t')) {
      const entry: PorcelainLine = {
        hash: cur.hash ?? '',
        author: cur.author ?? 'Unknown',
        email: cur.email ?? '',
        time: cur.time ?? 0,
        subject: cur.subject ?? '',
        lineNo: cur.lineNo ?? 0,
      };
      if (entry.hash) {
        cache.set(entry.hash, {
          author: entry.author,
          email: entry.email,
          time: entry.time,
          subject: entry.subject,
        });
      }
      out.push(entry);
    }
  }
  return out;
}

function collapse(lines: PorcelainLine[]): LineAuthorship[] {
  const ranges: LineAuthorship[] = [];
  for (const l of lines) {
    const last = ranges[ranges.length - 1];
    if (last && last.hash === l.hash && l.lineNo === last.endLine + 1) {
      last.endLine = l.lineNo;
    } else {
      ranges.push({
        startLine: l.lineNo,
        endLine: l.lineNo,
        hash: l.hash,
        shortHash: l.hash.slice(0, 7),
        author: l.author,
        authorEmail: l.email,
        date: l.time > 0 ? new Date(l.time * 1000).toISOString() : '',
        subject: l.subject,
      });
    }
  }
  return ranges;
}

function renderWho(
  path: string,
  start: number,
  end: number,
  ranges: LineAuthorship[],
  authors: string[],
): string {
  const header = `# Who touched \`${path}\`:${start}-${end}\n\n${plural(
    authors.length,
    'author',
  )} across ${plural(ranges.length, 'commit')}.\n`;

  const rows = ranges.map((r) => [
    r.startLine === r.endLine ? `${r.startLine}` : `${r.startLine}–${r.endLine}`,
    r.shortHash,
    r.author,
    r.date ? r.date.slice(0, 10) : '—',
    truncate(r.subject, 50),
  ]);
  const table = mdTable(['Lines', 'Commit', 'Author', 'Date', 'Subject'], rows);

  const reviewer =
    authors.length > 0
      ? `\n\n> 💡 **Suggested reviewer(s):** ${authors.slice(0, 3).join(', ')} — they authored these lines.`
      : '';

  return `${header}\n${table}${reviewer}`;
}
