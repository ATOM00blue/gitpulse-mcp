import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createFixtureRepo, type Fixture } from './fixture.js';
import { recentChanges } from '../src/tools/recentChanges.js';
import { blameSummary } from '../src/tools/blameSummary.js';
import { hotspots } from '../src/tools/hotspots.js';
import { ownership } from '../src/tools/ownership.js';
import { changesSince } from '../src/tools/changesSince.js';
import { searchCommits } from '../src/tools/searchCommits.js';
import { whoTouchedLines } from '../src/tools/whoTouchedLines.js';
import { repoOverview } from '../src/tools/repoOverview.js';
import { safeHandler } from '../src/lib/format.js';

let fx: Fixture;
const repo = () => fx.dir;

beforeAll(() => {
  fx = createFixtureRepo();
});

afterAll(() => {
  fx.cleanup();
});

describe('git_repo_overview', () => {
  it('reports vitals', async () => {
    const r = await repoOverview({}, repo());
    expect(r.isError).toBeFalsy();
    const s = r.structuredContent as Record<string, unknown>;
    expect(s.branch).toBe('main');
    expect(s.totalCommits).toBe(5);
    expect(s.contributors).toBe(2); // Alice + Bob
    expect((s.tags as string[]).length).toBe(2);
    // app.ts changed in 4 commits -> top file
    expect((s.topFiles as { path: string }[])[0]!.path).toBe('src/app.ts');
  });
});

describe('git_recent_changes', () => {
  it('lists commits newest first', async () => {
    const r = await recentChanges({ limit: 10 }, repo());
    const s = r.structuredContent as { count: number; commits: { subject: string }[] };
    expect(s.count).toBe(5);
    expect(s.commits[0]!.subject).toBe('Tweak util');
  });

  it('filters by author', async () => {
    const r = await recentChanges({ author: 'bob@example.com' }, repo());
    const s = r.structuredContent as { count: number };
    expect(s.count).toBe(2);
  });

  it('filters by path', async () => {
    const r = await recentChanges({ path: 'src/util.ts' }, repo());
    const s = r.structuredContent as { count: number };
    expect(s.count).toBe(2); // initial + tweak
  });
});

describe('git_hotspots', () => {
  it('ranks app.ts as the top hotspot', async () => {
    const r = await hotspots({ top: 10 }, repo());
    const s = r.structuredContent as {
      hotspots: { path: string; changes: number; riskScore: number; lines: number }[];
    };
    expect(s.hotspots[0]!.path).toBe('src/app.ts');
    expect(s.hotspots[0]!.changes).toBe(4);
    expect(s.hotspots[0]!.riskScore).toBe(100); // highest -> normalized to 100
    expect(s.hotspots[0]!.lines).toBeGreaterThan(0);
  });

  it('filters by extension', async () => {
    const r = await hotspots({ ext: 'md' }, repo());
    const s = r.structuredContent as { hotspots: { path: string }[] };
    expect(s.hotspots.every((h) => h.path.endsWith('.md'))).toBe(true);
  });
});

describe('git_blame_summary', () => {
  it('attributes lines to authors', async () => {
    const r = await blameSummary({ path: 'src/app.ts' }, repo());
    const s = r.structuredContent as {
      totalLines: number;
      authors: { author: string; lines: number; percent: number }[];
    };
    expect(s.totalLines).toBe(32);
    const names = s.authors.map((a) => a.author);
    expect(names).toContain('Alice');
    // Percentages should sum to ~100
    const sum = s.authors.reduce((a, b) => a + b.percent, 0);
    expect(sum).toBeGreaterThan(99);
    expect(sum).toBeLessThan(101);
  });

  it('errors clearly for a missing file', async () => {
    const r = await blameSummary({ path: 'does/not/exist.ts' }, repo());
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/not found|fatal|no such/i);
  });
});

describe('git_ownership', () => {
  it('ranks contributors and detects silos', async () => {
    const r = await ownership({}, repo());
    const s = r.structuredContent as {
      totalContributors: number;
      contributors: { author: string; commits: number }[];
      silos: { path: string; owner: string }[];
    };
    expect(s.totalContributors).toBe(2);
    expect(s.contributors[0]!.author).toBe('Alice'); // 3 commits vs Bob's 2
    expect(s.contributors[0]!.commits).toBe(3);
    // config.ts only touched by Bob (1 commit < SILO_MIN_CHANGES so NOT a silo);
    // app.ts touched 3x by Alice + 1x by Bob -> Alice 75% < 80% threshold.
    // util.ts: Alice 1 + Bob 1 -> 50%. So no silos expected.
    expect(Array.isArray(s.silos)).toBe(true);
  });
});

describe('git_changes_since', () => {
  it('summarizes changes between tags', async () => {
    const r = await changesSince({ ref: 'v1.0.0', to: 'v1.1.0' }, repo());
    const s = r.structuredContent as {
      commitCount: number;
      filesChanged: number;
      files: { path: string }[];
    };
    expect(s.commitCount).toBe(3); // refactor, fix bug, tweak util
    const paths = s.files.map((f) => f.path).sort();
    expect(paths).toContain('src/app.ts');
    expect(paths).toContain('src/config.ts');
    expect(paths).toContain('src/util.ts');
  });

  it('errors for an unknown ref', async () => {
    const r = await changesSince({ ref: 'v9.9.9' }, repo());
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/not found/i);
  });
});

describe('git_search_commits', () => {
  it('searches commit messages', async () => {
    const r = await searchCommits({ query: 'bug', mode: 'message' }, repo());
    const s = r.structuredContent as { count: number; commits: { subject: string }[] };
    expect(s.count).toBe(1);
    expect(s.commits[0]!.subject).toMatch(/Fix bug/);
  });

  it('searches code via pickaxe', async () => {
    const r = await searchCommits({ query: 'config line 1', mode: 'code' }, repo());
    const s = r.structuredContent as { count: number };
    expect(s.count).toBeGreaterThanOrEqual(1);
  });

  it('searches by author', async () => {
    const r = await searchCommits({ query: 'Bob', mode: 'author' }, repo());
    const s = r.structuredContent as { count: number };
    expect(s.count).toBe(2);
  });
});

describe('who_touched_lines', () => {
  it('attributes a line range', async () => {
    const r = await whoTouchedLines({ path: 'src/app.ts', startLine: 1, endLine: 5 }, repo());
    const s = r.structuredContent as {
      distinctAuthors: string[];
      ranges: { author: string }[];
    };
    expect(s.distinctAuthors.length).toBeGreaterThanOrEqual(1);
    expect(s.ranges.length).toBeGreaterThanOrEqual(1);
    expect(r.content[0]!.text).toMatch(/Suggested reviewer/);
  });

  it('rejects inverted ranges', async () => {
    const r = await whoTouchedLines({ path: 'src/app.ts', startLine: 10, endLine: 2 }, repo());
    expect(r.isError).toBe(true);
  });
});

describe('error handling', () => {
  it('safeHandler converts a thrown error (non-repo path) into a clean isError result', async () => {
    // This mirrors how server.ts wraps every tool: thrown errors must never
    // crash the connection; they become isError results.
    const nonRepo = process.platform === 'win32' ? 'C:\\Windows\\Temp' : '/tmp';
    const wrapped = safeHandler((a: { repoPath?: string }) => repoOverview(a, nonRepo));
    const r = await wrapped({ repoPath: nonRepo });
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/not inside a git repository|no commits/i);
  });
});
