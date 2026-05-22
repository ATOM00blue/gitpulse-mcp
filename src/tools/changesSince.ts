import { z } from 'zod';
import { git } from '../git/exec.js';
import { LOG_FORMAT, parseCommitsWithStats, parseNumstat } from '../git/parse.js';
import { resolveRepo, hasCommits, refExists, validateRev, validatePathArg } from '../git/repo.js';
import { ok, fail, mdTable, plural, truncate, type ToolResult } from '../lib/format.js';

export const changesSinceInput = {
  repoPath: z.string().optional().describe('Path to the git repository.'),
  ref: z
    .string()
    .describe('The base ref to compare from: a tag, branch, or commit (e.g. "v1.2.0", "main").'),
  to: z
    .string()
    .optional()
    .describe('The target ref to compare to (default: current HEAD).'),
  path: z.string().optional().describe('Limit to changes under this path.'),
};

interface Args {
  repoPath?: string;
  ref: string;
  to?: string;
  path?: string;
}

/**
 * Summarize everything that changed between a base ref and HEAD (or `to`).
 * Ideal for "what's in this release" or reviewing a branch/PR.
 */
export async function changesSince(args: Args, defaultRepo: string): Promise<ToolResult> {
  const repo = await resolveRepo(args.repoPath ?? defaultRepo);
  if (!(await hasCommits(repo))) {
    return fail('Repository has no commits yet.');
  }

  // Validate refs up front: reject anything git could interpret as an option.
  const base = validateRev(args.ref, 'ref');
  const target = validateRev(args.to ?? 'HEAD', 'to');

  if (!(await refExists(repo, base))) {
    return fail(`Base ref not found: "${base}". Use a valid tag, branch, or commit.`);
  }
  if (args.to && !(await refExists(repo, target))) {
    return fail(`Target ref not found: "${target}".`);
  }

  const range = `${base}..${target}`;
  const path = args.path ? validatePathArg(args.path, 'path') : undefined;

  // Commit list in the range. `--end-of-options` guarantees the range is treated
  // as a revision, never as an option.
  const logArgs = ['log', `--pretty=format:${LOG_FORMAT}`, '--numstat', '--end-of-options', range];
  if (path) logArgs.push('--', path);
  const commits = parseCommitsWithStats(await git(logArgs, { cwd: repo }));

  // Aggregate diff stats from base to target (true net diff, handles squashes).
  const diffArgs = ['diff', '--numstat', '--end-of-options', range];
  if (path) diffArgs.push('--', path);
  const diffFiles = parseNumstat(await git(diffArgs, { cwd: repo }));

  const totalIns = diffFiles.reduce((a, f) => a + f.insertions, 0);
  const totalDel = diffFiles.reduce((a, f) => a + f.deletions, 0);

  if (commits.length === 0 && diffFiles.length === 0) {
    return ok(`No changes between \`${base}\` and \`${target}\`.`, {
      base,
      target,
      commits: [],
      files: [],
    });
  }

  // Group changed files by top-level directory.
  const byDir = new Map<string, { files: number; insertions: number; deletions: number }>();
  for (const f of diffFiles) {
    const dir = f.path.includes('/') ? f.path.split('/')[0]! : '(root)';
    const e = byDir.get(dir) ?? { files: 0, insertions: 0, deletions: 0 };
    e.files += 1;
    e.insertions += f.insertions;
    e.deletions += f.deletions;
    byDir.set(dir, e);
  }

  const structured = {
    base,
    target,
    commitCount: commits.length,
    filesChanged: diffFiles.length,
    insertions: totalIns,
    deletions: totalDel,
    commits: commits.map((c) => ({
      shortHash: c.shortHash,
      subject: c.subject,
      author: c.author,
      date: c.date,
    })),
    files: diffFiles.map((f) => ({
      path: f.path,
      insertions: f.insertions,
      deletions: f.deletions,
      binary: f.binary,
    })),
    byDirectory: [...byDir.entries()].map(([dir, v]) => ({ directory: dir, ...v })),
  };

  return ok(renderChanges(structured), structured as unknown as Record<string, unknown>);
}

function renderChanges(s: {
  base: string;
  target: string;
  commitCount: number;
  filesChanged: number;
  insertions: number;
  deletions: number;
  commits: { shortHash: string; subject: string; author: string }[];
  byDirectory: { directory: string; files: number; insertions: number; deletions: number }[];
}): string {
  const header =
    `# Changes since \`${s.base}\` → \`${s.target}\`\n\n` +
    `**${plural(s.commitCount, 'commit')}**, **${plural(
      s.filesChanged,
      'file',
    )} changed**, **+${s.insertions} / -${s.deletions}** lines.\n`;

  const dirRows = s.byDirectory
    .sort((a, b) => b.insertions + b.deletions - (a.insertions + a.deletions))
    .map((d) => [d.directory, plural(d.files, 'file'), `+${d.insertions}/-${d.deletions}`]);
  const dirTable =
    s.byDirectory.length > 0
      ? `\n## By area\n\n${mdTable(['Directory', 'Files', 'Lines'], dirRows)}`
      : '';

  const commitRows = s.commits
    .slice(0, 40)
    .map((c) => [c.shortHash, truncate(c.subject, 70), c.author]);
  const commitTable =
    s.commits.length > 0
      ? `\n## Commits\n\n${mdTable(['Commit', 'Subject', 'Author'], commitRows)}` +
        (s.commits.length > 40 ? `\n\n_…and ${s.commits.length - 40} more._` : '')
      : '';

  return `${header}${dirTable}${commitTable}`;
}
