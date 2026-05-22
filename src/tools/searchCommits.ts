import { z } from 'zod';
import { git } from '../git/exec.js';
import { LOG_FORMAT, parseCommitSummaries } from '../git/parse.js';
import { resolveRepo, hasCommits, validatePathArg } from '../git/repo.js';
import { ok, fail, mdTable, plural, truncate, type ToolResult } from '../lib/format.js';

export const searchCommitsInput = {
  repoPath: z.string().optional().describe('Path to the git repository.'),
  query: z.string().min(1).max(1000).describe('Text to search for.'),
  mode: z
    .enum(['message', 'code', 'code-regex', 'author'])
    .optional()
    .describe(
      'Where to search: "message" (commit messages, default), "code" (added/removed code via pickaxe -S), "code-regex" (regex over diffs via -G), or "author".',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe('Maximum matches to return (default: 25).'),
  path: z.string().optional().describe('Limit search to commits touching this path.'),
};

interface Args {
  repoPath?: string;
  query: string;
  mode?: 'message' | 'code' | 'code-regex' | 'author';
  limit?: number;
  path?: string;
}

/**
 * Search commit history by message, author, or code change (git "pickaxe").
 * Code search is what makes this powerful for agents: "when was this string
 * introduced or removed?".
 */
export async function searchCommits(args: Args, defaultRepo: string): Promise<ToolResult> {
  const repo = await resolveRepo(args.repoPath ?? defaultRepo);
  if (!(await hasCommits(repo))) {
    return fail('Repository has no commits yet.');
  }

  const mode = args.mode ?? 'message';
  const limit = args.limit ?? 25;
  const logArgs = ['log', `--pretty=format:${LOG_FORMAT}`, `-n${limit}`];

  switch (mode) {
    case 'message':
      logArgs.push('-i', `--grep=${args.query}`);
      break;
    case 'author':
      logArgs.push('-i', `--author=${args.query}`);
      break;
    case 'code':
      logArgs.push(`-S${args.query}`);
      break;
    case 'code-regex':
      logArgs.push(`-G${args.query}`, '--pickaxe-regex');
      break;
  }

  if (args.path) logArgs.push('--', validatePathArg(args.path, 'path'));

  const commits = parseCommitSummaries(await git(logArgs, { cwd: repo }));

  if (commits.length === 0) {
    return ok(`No commits matched "${args.query}" (mode: ${mode}).`, {
      query: args.query,
      mode,
      count: 0,
      commits: [],
    });
  }

  const rows = commits.map((c) => [
    c.shortHash,
    truncate(c.subject, 60),
    c.author,
    c.date.slice(0, 10),
  ]);
  const table = mdTable(['Commit', 'Subject', 'Author', 'Date'], rows);
  const modeLabel: Record<string, string> = {
    message: 'commit messages',
    code: 'code changes (added/removed text)',
    'code-regex': 'code changes (regex)',
    author: 'authors',
  };
  const text = `# Commit search\n\nSearched **${modeLabel[mode]}** for \`${
    args.query
  }\` — ${plural(commits.length, 'match', 'matches')}.\n\n${table}`;

  return ok(text, {
    query: args.query,
    mode,
    count: commits.length,
    commits: commits.map((c) => ({
      hash: c.hash,
      shortHash: c.shortHash,
      author: c.author,
      authorEmail: c.authorEmail,
      date: c.date,
      subject: c.subject,
      body: c.body,
    })),
  });
}
