import { z } from 'zod';
import { git } from '../git/exec.js';
import { LOG_FORMAT, parseCommitsWithStats } from '../git/parse.js';
import { resolveRepo, hasCommits, validatePathArg } from '../git/repo.js';
import { ok, fail, mdTable, plural, type ToolResult } from '../lib/format.js';
import type { ContributorStat, KnowledgeSilo } from '../lib/types.js';

export const ownershipInput = {
  repoPath: z.string().optional().describe('Path to the git repository.'),
  path: z.string().optional().describe('Limit ownership analysis to this file or directory.'),
  since: z.string().optional().describe('Only consider commits since this date/relative.'),
  top: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Number of top contributors to list (default: 10).'),
  detectSilos: z
    .boolean()
    .optional()
    .describe('Detect knowledge silos / bus-factor risks (default: true).'),
};

interface Args {
  repoPath?: string;
  path?: string;
  since?: string;
  top?: number;
  detectSilos?: boolean;
}

const SILO_THRESHOLD = 80; // % of commits to a file by a single author => silo
const SILO_MIN_CHANGES = 3; // ignore rarely-touched files

export async function ownership(args: Args, defaultRepo: string): Promise<ToolResult> {
  const repo = await resolveRepo(args.repoPath ?? defaultRepo);
  if (!(await hasCommits(repo))) {
    return fail('Repository has no commits yet.');
  }

  const top = args.top ?? 10;
  const detectSilos = args.detectSilos ?? true;

  const logArgs = ['log', `--pretty=format:${LOG_FORMAT}`, '--numstat', '--no-merges'];
  if (args.since) logArgs.push(`--since=${args.since}`);
  if (args.path) logArgs.push('--', validatePathArg(args.path, 'path'));

  const stdout = await git(logArgs, { cwd: repo });
  const commits = parseCommitsWithStats(stdout);

  if (commits.length === 0) {
    return ok('No commits in the selected scope.', { contributors: [], silos: [] });
  }

  // Contributor aggregation.
  const byAuthor = new Map<string, ContributorStat>();
  // Per-file author commit counts (for silo detection).
  const fileAuthors = new Map<string, Map<string, number>>();

  for (const c of commits) {
    const key = c.authorEmail || c.author;
    const existing = byAuthor.get(key);
    if (existing) {
      existing.commits += 1;
      existing.insertions += c.insertions;
      existing.deletions += c.deletions;
      if (!existing.firstCommit || c.date < existing.firstCommit) existing.firstCommit = c.date;
      if (!existing.lastCommit || c.date > existing.lastCommit) existing.lastCommit = c.date;
    } else {
      byAuthor.set(key, {
        author: c.author,
        email: c.authorEmail,
        commits: 1,
        insertions: c.insertions,
        deletions: c.deletions,
        firstCommit: c.date,
        lastCommit: c.date,
      });
    }

    if (detectSilos) {
      for (const f of c.files) {
        let m = fileAuthors.get(f.path);
        if (!m) {
          m = new Map();
          fileAuthors.set(f.path, m);
        }
        m.set(c.author, (m.get(c.author) ?? 0) + 1);
      }
    }
  }

  const contributors = [...byAuthor.values()]
    .sort((a, b) => b.commits - a.commits)
    .slice(0, top);

  const silos: KnowledgeSilo[] = detectSilos ? findSilos(fileAuthors) : [];

  return ok(renderOwnership(contributors, silos, commits.length, args), {
    totalContributors: byAuthor.size,
    commitsAnalyzed: commits.length,
    contributors: contributors as unknown as Record<string, unknown>[],
    silos: silos as unknown as Record<string, unknown>[],
  });
}

function findSilos(fileAuthors: Map<string, Map<string, number>>): KnowledgeSilo[] {
  const silos: KnowledgeSilo[] = [];
  for (const [path, authors] of fileAuthors) {
    let totalChanges = 0;
    let topAuthor = '';
    let topCount = 0;
    for (const [author, count] of authors) {
      totalChanges += count;
      if (count > topCount) {
        topCount = count;
        topAuthor = author;
      }
    }
    if (totalChanges < SILO_MIN_CHANGES) continue;
    const percent = Math.round((topCount / totalChanges) * 1000) / 10;
    if (percent >= SILO_THRESHOLD) {
      silos.push({ path, owner: topAuthor, ownershipPercent: percent });
    }
  }
  return silos.sort((a, b) => b.ownershipPercent - a.ownershipPercent).slice(0, 25);
}

function renderOwnership(
  contributors: ContributorStat[],
  silos: KnowledgeSilo[],
  commitsAnalyzed: number,
  args: Args,
): string {
  const scope = args.path ? ` for \`${args.path}\`` : '';
  const header = `# Ownership map${scope}\n\nBased on ${plural(
    commitsAnalyzed,
    'commit',
  )}.\n`;

  const rows = contributors.map((c, i) => [
    i + 1,
    c.author,
    plural(c.commits, 'commit'),
    `+${c.insertions}/-${c.deletions}`,
    c.lastCommit ? c.lastCommit.slice(0, 10) : '—',
  ]);
  const table = mdTable(['#', 'Contributor', 'Commits', 'Lines', 'Last active'], rows);

  let siloSection = '';
  if (silos.length > 0) {
    const siloRows = silos
      .slice(0, 15)
      .map((s) => [s.path, s.owner, `${s.ownershipPercent}%`]);
    siloSection =
      `\n\n## ⚠️ Knowledge silos (bus-factor risk)\n\n` +
      `Files where a single contributor authored most changes. If they leave, knowledge is lost — spread reviews here.\n\n` +
      mdTable(['File', 'Sole owner', 'Share of changes'], siloRows);
  } else if (args.detectSilos !== false) {
    siloSection = `\n\n## Knowledge silos\n\nNone detected — change ownership is well distributed. ✅`;
  }

  return `${header}\n${table}${siloSection}`;
}
