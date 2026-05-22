import { describe, it, expect } from 'vitest';
import {
  FIELD_SEP,
  RECORD_SEP,
  parseCommitSummaries,
  parseCommitsWithStats,
  parseNumstat,
  normalizeRenamePath,
  splitRecords,
} from '../src/git/parse.js';

function rec(fields: string[]): string {
  // Mirror LOG_FORMAT: a leading RECORD_SEP, then FIELD_SEP-joined fields.
  return RECORD_SEP + fields.join(FIELD_SEP);
}

describe('parseNumstat', () => {
  it('parses normal stat lines', () => {
    const out = parseNumstat('10\t2\tsrc/app.ts\n0\t5\tREADME.md\n');
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ path: 'src/app.ts', insertions: 10, deletions: 2, binary: false });
    expect(out[1]).toEqual({ path: 'README.md', insertions: 0, deletions: 5, binary: false });
  });

  it('marks binary files', () => {
    const out = parseNumstat('-\t-\timage.png\n');
    expect(out[0]).toMatchObject({ path: 'image.png', binary: true, insertions: 0, deletions: 0 });
  });

  it('ignores blank lines', () => {
    expect(parseNumstat('\n\n')).toHaveLength(0);
  });

  it('handles CRLF line endings', () => {
    const out = parseNumstat('3\t1\tfile.ts\r\n');
    expect(out[0]).toMatchObject({ path: 'file.ts', insertions: 3, deletions: 1 });
  });
});

describe('normalizeRenamePath', () => {
  it('handles simple arrow renames', () => {
    expect(normalizeRenamePath('src/old.ts => src/new.ts')).toBe('src/new.ts');
  });

  it('handles brace renames', () => {
    expect(normalizeRenamePath('src/{old => new}/file.ts')).toBe('src/new/file.ts');
  });

  it('handles brace rename with empty from', () => {
    expect(normalizeRenamePath('{ => src}/file.ts')).toBe('src/file.ts');
  });

  it('passes through plain paths', () => {
    expect(normalizeRenamePath('src/app.ts')).toBe('src/app.ts');
  });
});

describe('splitRecords', () => {
  it('splits on record separator and drops empties', () => {
    const records = splitRecords(rec(['a']) + rec(['b']) + RECORD_SEP);
    expect(records).toEqual(['a', 'b']);
  });
});

describe('parseCommitSummaries', () => {
  it('parses metadata fields', () => {
    const stdout =
      rec([
        'abc123def456',
        'abc123d',
        'Alice',
        'alice@example.com',
        '2026-01-01T10:00:00+00:00',
        '2 days ago',
        'Initial commit',
        '',
      ]);
    const commits = parseCommitSummaries(stdout);
    expect(commits).toHaveLength(1);
    expect(commits[0]).toMatchObject({
      hash: 'abc123def456',
      shortHash: 'abc123d',
      author: 'Alice',
      authorEmail: 'alice@example.com',
      subject: 'Initial commit',
    });
    expect(commits[0]!.body).toBeUndefined();
  });
});

describe('parseCommitsWithStats', () => {
  it('attaches numstat to each commit', () => {
    const stdout =
      rec([
        'h1',
        'h1',
        'Alice',
        'alice@example.com',
        '2026-01-01T10:00:00+00:00',
        '1 day ago',
        'feat',
        '',
      ]) +
      '\n10\t2\tsrc/app.ts\n0\t5\tREADME.md\n';
    const commits = parseCommitsWithStats(stdout);
    expect(commits).toHaveLength(1);
    expect(commits[0]!.filesChanged).toBe(2);
    expect(commits[0]!.insertions).toBe(10);
    expect(commits[0]!.deletions).toBe(7);
    expect(commits[0]!.files.map((f) => f.path)).toEqual(['src/app.ts', 'README.md']);
  });

  it('handles commits with no file changes', () => {
    const stdout = rec([
      'h1',
      'h1',
      'Alice',
      'alice@example.com',
      '2026-01-01T10:00:00+00:00',
      '1 day ago',
      'empty',
      '',
    ]);
    const commits = parseCommitsWithStats(stdout);
    expect(commits).toHaveLength(1);
    expect(commits[0]!.filesChanged).toBe(0);
  });
});
