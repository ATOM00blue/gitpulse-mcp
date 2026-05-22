import { z } from 'zod';
import { git, gitLines } from '../git/exec.js';
import { LOG_FORMAT, parseCommitsWithStats } from '../git/parse.js';
import { resolveRepo, hasCommits, validatePathArg } from '../git/repo.js';
import { ok, fail, mdTable, plural, type ToolResult } from '../lib/format.js';
import type { Hotspot } from '../lib/types.js';

export const hotspotsInput = {
  repoPath: z.string().optional().describe('Path to the git repository.'),
  since: z
    .string()
    .optional()
    .describe('Analysis window start (e.g. "6 months ago", "2026-01-01"). Default: all history.'),
  path: z.string().optional().describe('Limit analysis to this subdirectory or file glob.'),
  top: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Number of hotspots to return (default: 15).'),
  ext: z
    .string()
    .optional()
    .describe('Only include files with this extension (e.g. "ts", "py"). Optional.'),
};

interface Args {
  repoPath?: string;
  since?: string;
  path?: string;
  top?: number;
  ext?: string;
}

/**
 * Hotspots = files that change frequently AND are large/complex. The product of
 * churn (commit count) and size (current line count) is the classic
 * "Code as a Crime Scene" risk signal — frequently-edited large files are where
 * bugs concentrate and where an agent should focus its attention.
 */
export async function hotspots(args: Args, defaultRepo: string): Promise<ToolResult> {
  const repo = await resolveRepo(args.repoPath ?? defaultRepo);
  if (!(await hasCommits(repo))) {
    return fail('Repository has no commits yet.');
  }

  const top = args.top ?? 15;
  const logArgs = ['log', `--pretty=format:${LOG_FORMAT}`, '--numstat', '--no-merges'];
  if (args.since) logArgs.push(`--since=${args.since}`);
  if (args.path) logArgs.push('--', validatePathArg(args.path, 'path'));

  const stdout = await git(logArgs, { cwd: repo });
  const commits = parseCommitsWithStats(stdout);

  if (commits.length === 0) {
    return ok('No commits in the selected window.', { hotspots: [], count: 0 });
  }

  // Aggregate churn per file.
  interface Agg {
    changes: number;
    insertions: number;
    deletions: number;
    authors: Set<string>;
    lastChanged: string;
  }
  const agg = new Map<string, Agg>();

  for (const c of commits) {
    for (const f of c.files) {
      if (args.ext && !f.path.endsWith(`.${args.ext}`)) continue;
      const existing = agg.get(f.path);
      if (existing) {
        existing.changes += 1;
        existing.insertions += f.insertions;
        existing.deletions += f.deletions;
        existing.authors.add(c.authorEmail || c.author);
        if (c.date > existing.lastChanged) existing.lastChanged = c.date;
      } else {
        agg.set(f.path, {
          changes: 1,
          insertions: f.insertions,
          deletions: f.deletions,
          authors: new Set([c.authorEmail || c.author]),
          lastChanged: c.date,
        });
      }
    }
  }

  // Take the most-churned candidates first, then fetch current line counts only
  // for those (avoids reading every file in history).
  const candidates = [...agg.entries()]
    .sort((a, b) => b[1].changes - a[1].changes)
    .slice(0, Math.max(top * 3, top));

  const sizes = await currentLineCounts(
    repo,
    candidates.map(([p]) => p),
  );

  const raw = candidates.map(([path, a]) => ({
    path,
    changes: a.changes,
    insertions: a.insertions,
    deletions: a.deletions,
    authors: a.authors.size,
    lastChanged: a.lastChanged,
    lines: sizes.get(path) ?? 0,
    rawScore: a.changes * Math.max(sizes.get(path) ?? 0, 1),
  }));

  const maxScore = Math.max(...raw.map((r) => r.rawScore), 1);
  const list: Hotspot[] = raw
    .map((r) => ({
      path: r.path,
      changes: r.changes,
      insertions: r.insertions,
      deletions: r.deletions,
      lines: r.lines,
      authors: r.authors,
      lastChanged: r.lastChanged,
      riskScore: Math.round((r.rawScore / maxScore) * 1000) / 10,
    }))
    .sort((a, b) => b.riskScore - a.riskScore)
    .slice(0, top);

  return ok(renderHotspots(list, commits.length, args), {
    count: list.length,
    commitsAnalyzed: commits.length,
    hotspots: list as unknown as Record<string, unknown>[],
  });
}

/**
 * Get current line counts for a set of tracked files at HEAD. Files that no
 * longer exist (deleted) get 0.
 */
async function currentLineCounts(repo: string, paths: string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  // Which of these still exist at HEAD?
  let tracked: Set<string>;
  try {
    const lines = await gitLines(['ls-files', '--', ...paths], { cwd: repo });
    tracked = new Set(lines);
  } catch {
    tracked = new Set();
  }

  // Bound concurrency: each path spawns a `git show` child process. Without a
  // cap, a large `top` would fan out into hundreds of simultaneous processes
  // (resource exhaustion). A small worker pool keeps process count bounded.
  const CONCURRENCY = 16;
  let idx = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = idx++;
      if (i >= paths.length) return;
      const p = paths[i]!;
      if (!tracked.has(p)) {
        result.set(p, 0);
        continue;
      }
      try {
        // `HEAD:<path>` is a single token, so `<path>` can never be an option.
        const content = await git(['show', `HEAD:${p}`], { cwd: repo });
        // Count newlines; add 1 if the file does not end with a newline but has content.
        const count =
          content.length === 0
            ? 0
            : content.split('\n').length - (content.endsWith('\n') ? 1 : 0);
        result.set(p, count);
      } catch {
        result.set(p, 0);
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, paths.length) }, () => worker()),
  );

  return result;
}

function renderHotspots(list: Hotspot[], commitsAnalyzed: number, args: Args): string {
  const windowDesc = args.since ? ` since ${args.since}` : ' (all history)';
  const header = `# 🔥 Code hotspots${windowDesc}\n\nRanked by **risk score** = change frequency × file size — the classic "code as a crime scene" signal for where bugs and rework concentrate. Analyzed ${plural(
    commitsAnalyzed,
    'commit',
  )}.\n`;

  const rows = list.map((h, i) => [
    i + 1,
    h.path,
    h.riskScore,
    plural(h.changes, 'change'),
    `${h.lines}`,
    `${h.authors}`,
    h.lastChanged ? h.lastChanged.slice(0, 10) : '—',
  ]);

  const table = mdTable(
    ['#', 'File', 'Risk', 'Changes', 'Lines', 'Authors', 'Last changed'],
    rows,
  );

  const tip = list[0]
    ? `\n\n> 💡 **\`${list[0].path}\`** is the top hotspot — it changes the most relative to its size. Prioritize tests and review there.`
    : '';

  return `${header}\n${table}${tip}`;
}
