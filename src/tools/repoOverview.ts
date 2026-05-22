import { z } from 'zod';
import { git, gitLines } from '../git/exec.js';
import { resolveRepo, hasCommits } from '../git/repo.js';
import { ok, fail, mdTable, plural, type ToolResult } from '../lib/format.js';
import type { RepoOverview } from '../lib/types.js';

export const repoOverviewInput = {
  repoPath: z.string().optional().describe('Path to the git repository.'),
};

interface Args {
  repoPath?: string;
}

/**
 * Quick repo vitals — the ideal first call for an agent orienting itself in an
 * unfamiliar repository.
 */
export async function repoOverview(args: Args, defaultRepo: string): Promise<ToolResult> {
  const repo = await resolveRepo(args.repoPath ?? defaultRepo);
  if (!(await hasCommits(repo))) {
    return fail('Repository has no commits yet.');
  }

  const [head, branch, totalCommitsStr, contributorsRaw, firstDate, lastDate, tags, topFilesRaw] =
    await Promise.all([
      git(['rev-parse', '--short', 'HEAD'], { cwd: repo }).then((s) => s.trim()),
      git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repo })
        .then((s) => s.trim())
        .catch(() => 'HEAD'),
      git(['rev-list', '--count', 'HEAD'], { cwd: repo }).then((s) => s.trim()),
      gitLines(['shortlog', '-sne', 'HEAD'], { cwd: repo }).catch(() => [] as string[]),
      git(['log', '--reverse', '--max-parents=0', '--format=%aI', '-n1'], { cwd: repo })
        .then((s) => s.trim())
        .catch(() => ''),
      git(['log', '-1', '--format=%aI'], { cwd: repo })
        .then((s) => s.trim())
        .catch(() => ''),
      gitLines(['tag', '--sort=-creatordate'], { cwd: repo }).catch(() => [] as string[]),
      gitLines(
        // Files most frequently changed across all history (top 5 by churn).
        ['log', '--name-only', '--pretty=format:', '--no-merges'],
        { cwd: repo },
      ).catch(() => [] as string[]),
    ]);

  const contributors = contributorsRaw.length;
  const totalCommits = parseInt(totalCommitsStr, 10) || 0;

  // Top files by churn from the name-only log.
  const churn = new Map<string, number>();
  for (const f of topFilesRaw) {
    const p = f.trim();
    if (p) churn.set(p, (churn.get(p) ?? 0) + 1);
  }
  const topFiles = [...churn.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([path, changes]) => ({ path, changes }));

  let ageDays: number | undefined;
  if (firstDate && lastDate) {
    const ms = new Date(lastDate).getTime() - new Date(firstDate).getTime();
    ageDays = Math.max(0, Math.round(ms / 86_400_000));
  }

  const overview: RepoOverview = {
    repoPath: repo,
    head,
    branch,
    totalCommits,
    contributors,
    firstCommitDate: firstDate || undefined,
    lastCommitDate: lastDate || undefined,
    ageDays,
    topFiles,
    tags: tags.slice(0, 10),
  };

  return ok(renderOverview(overview), overview as unknown as Record<string, unknown>);
}

function renderOverview(o: RepoOverview): string {
  const lines = [
    `# Repository overview`,
    ``,
    `- **Path:** \`${o.repoPath}\``,
    `- **Branch:** \`${o.branch}\` (HEAD \`${o.head}\`)`,
    `- **Commits:** ${o.totalCommits.toLocaleString('en-US')}`,
    `- **Contributors:** ${o.contributors}`,
    o.firstCommitDate ? `- **First commit:** ${o.firstCommitDate.slice(0, 10)}` : '',
    o.lastCommitDate ? `- **Last commit:** ${o.lastCommitDate.slice(0, 10)}` : '',
    o.ageDays !== undefined ? `- **Active span:** ${plural(o.ageDays, 'day')}` : '',
    o.tags.length > 0 ? `- **Latest tags:** ${o.tags.slice(0, 5).join(', ')}` : '- **Tags:** none',
  ].filter((l) => l !== '');

  let topSection = '';
  if (o.topFiles.length > 0) {
    const rows = o.topFiles.map((f) => [f.path, plural(f.changes, 'change')]);
    topSection = `\n\n## Most-changed files\n\n${mdTable(['File', 'Changes'], rows)}`;
  }

  return `${lines.join('\n')}${topSection}`;
}
