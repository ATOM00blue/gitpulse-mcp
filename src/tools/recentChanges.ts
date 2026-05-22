import { z } from 'zod';
import { git } from '../git/exec.js';
import { LOG_FORMAT, parseCommitsWithStats } from '../git/parse.js';
import { resolveRepo, hasCommits, validateRev, validatePathArg } from '../git/repo.js';
import { ok, fail, mdTable, plural, truncate, type ToolResult } from '../lib/format.js';
import type { CommitWithStats } from '../lib/types.js';

export const recentChangesInput = {
  repoPath: z
    .string()
    .optional()
    .describe('Path to the git repository. Defaults to the server\'s configured repo.'),
  ref: z
    .string()
    .optional()
    .describe('Branch, tag, or commit to start from (default: current HEAD).'),
  path: z
    .string()
    .optional()
    .describe('Limit to commits touching this file or directory.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe('Maximum number of commits to return (default: 20).'),
  author: z.string().optional().describe('Filter commits by author name or email substring.'),
  since: z
    .string()
    .optional()
    .describe('Only commits more recent than this date/relative ("2 weeks ago", "2026-01-01").'),
};

interface Args {
  repoPath?: string;
  ref?: string;
  path?: string;
  limit?: number;
  author?: string;
  since?: string;
}

export async function recentChanges(args: Args, defaultRepo: string): Promise<ToolResult> {
  const repo = await resolveRepo(args.repoPath ?? defaultRepo);
  if (!(await hasCommits(repo))) {
    return fail('Repository has no commits yet.');
  }

  const limit = args.limit ?? 20;
  const gitArgs = ['log', `--pretty=format:${LOG_FORMAT}`, '--numstat', `-n${limit}`];
  if (args.author) gitArgs.push(`--author=${args.author}`);
  if (args.since) gitArgs.push(`--since=${args.since}`);
  // `--end-of-options` ensures git treats the (validated) ref strictly as a
  // revision, never as an option, even if validation were ever bypassed.
  gitArgs.push('--end-of-options');
  if (args.ref) gitArgs.push(validateRev(args.ref, 'ref'));
  if (args.path) gitArgs.push('--', validatePathArg(args.path, 'path'));

  const stdout = await git(gitArgs, { cwd: repo });
  const commits = parseCommitsWithStats(stdout);

  if (commits.length === 0) {
    return ok('No commits matched the given filters.', { commits: [], count: 0 });
  }

  const text = renderRecentChanges(commits, { ref: args.ref, path: args.path });
  return ok(text, {
    count: commits.length,
    commits: commits.map(toStructured),
  });
}

function toStructured(c: CommitWithStats) {
  return {
    hash: c.hash,
    shortHash: c.shortHash,
    author: c.author,
    authorEmail: c.authorEmail,
    date: c.date,
    relativeDate: c.relativeDate,
    subject: c.subject,
    filesChanged: c.filesChanged,
    insertions: c.insertions,
    deletions: c.deletions,
    files: c.files.map((f) => f.path),
  };
}

function renderRecentChanges(
  commits: CommitWithStats[],
  ctx: { ref?: string; path?: string },
): string {
  const scope = [
    ctx.ref ? `ref \`${ctx.ref}\`` : null,
    ctx.path ? `path \`${ctx.path}\`` : null,
  ]
    .filter(Boolean)
    .join(', ');
  const header = `# Recent changes${scope ? ` (${scope})` : ''}\n\nShowing ${plural(
    commits.length,
    'commit',
  )}.\n`;

  const rows = commits.map((c) => [
    c.shortHash,
    truncate(c.subject, 60),
    c.author,
    c.relativeDate,
    `+${c.insertions}/-${c.deletions}`,
    plural(c.filesChanged, 'file'),
  ]);

  const table = mdTable(['Commit', 'Subject', 'Author', 'When', 'Lines', 'Files'], rows);
  return `${header}\n${table}`;
}
