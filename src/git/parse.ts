import type { CommitSummary, CommitWithStats, FileStat } from '../lib/types.js';

/**
 * Field and record separators chosen to be vanishingly unlikely to appear in
 * commit metadata. We use ASCII unit/record separators.
 */
export const FIELD_SEP = '\x1f'; // unit separator
export const RECORD_SEP = '\x1e'; // record separator

/**
 * Number of metadata fields emitted before the body. The body (%b) is last and
 * may itself contain newlines, so we parse fields positionally by FIELD_SEP.
 */
const META_FIELDS = 8; // hash, short, an, ae, aI, ar, subject, body

/**
 * git log --pretty format. We put the RECORD separator at the *front* so that
 * splitting on it yields one chunk per commit, each chunk being:
 *   <field>FS<field>...FS<body>\n<numstat lines>
 * The leading RECORD_SEP makes commit boundaries unambiguous even though both
 * the body and the numstat block contain newlines.
 *
 * Fields, in order:
 *   hash, shortHash, authorName, authorEmail, ISO date, relative date, subject, body
 */
export const LOG_FORMAT =
  RECORD_SEP +
  ['%H', '%h', '%an', '%ae', '%aI', '%ar', '%s', '%b'].join(FIELD_SEP);

/**
 * Parse `git log` output produced with LOG_FORMAT (metadata only, no stats).
 */
export function parseCommitSummaries(stdout: string): CommitSummary[] {
  return splitRecords(stdout).map((record) => toSummary(record).summary);
}

/**
 * Split the chunk into the META_FIELDS metadata fields plus the trailing
 * "rest" (everything after the body field's value up to end of chunk). Because
 * the body is the last field and may contain FIELD_SEP-free newlines, we split
 * on FIELD_SEP with a limit so the body+rest stays joined, then peel the body
 * off the leftover by taking everything before the first numstat-looking line.
 */
function toSummary(record: string): { summary: CommitSummary; rest: string } {
  // First META_FIELDS-1 separators delimit the leading fields; the remainder is
  // "body + numstat". Split into exactly META_FIELDS parts.
  const parts = splitN(record, FIELD_SEP, META_FIELDS);

  const [hash, shortHash, author, authorEmail, date, relativeDate, subject] = parts;
  const bodyAndRest = parts[META_FIELDS - 1] ?? '';

  // The body ends at the blank-line boundary that git inserts before numstat,
  // or simply at the first numstat line. numstat lines match: digits/`-` TAB ...
  // We locate the start of the numstat block.
  const { body, rest } = splitBodyAndStats(bodyAndRest);

  const summary: CommitSummary = {
    hash: (hash ?? '').trim(),
    shortHash: (shortHash ?? '').trim(),
    author: (author ?? '').trim(),
    authorEmail: (authorEmail ?? '').trim(),
    date: (date ?? '').trim(),
    relativeDate: (relativeDate ?? '').trim(),
    subject: (subject ?? '').trim(),
    body: body.trim() || undefined,
  };

  return { summary, rest };
}

/**
 * Separate a commit body from the trailing numstat block. numstat lines look
 * like "<ins>\t<del>\t<path>" where ins/del are digits or "-". We scan lines
 * and treat the first run of consecutive numstat-shaped lines (at end) as stats.
 */
function splitBodyAndStats(text: string): { body: string; rest: string } {
  const lines = text.split('\n');
  // Find the first line that looks like a numstat entry; everything from there
  // on is the stat block. Body is everything before it.
  let statStart = -1;
  for (let i = 0; i < lines.length; i++) {
    if (isNumstatLine(lines[i] ?? '')) {
      statStart = i;
      break;
    }
  }
  if (statStart === -1) {
    return { body: text, rest: '' };
  }
  const body = lines.slice(0, statStart).join('\n');
  const rest = lines.slice(statStart).join('\n');
  return { body, rest };
}

const NUMSTAT_RE = /^(\d+|-)\t(\d+|-)\t.+/;

function isNumstatLine(line: string): boolean {
  return NUMSTAT_RE.test(line.replace(/\r$/, ''));
}

/**
 * Parse `git log LOG_FORMAT --numstat` output into commits with file stats.
 */
export function parseCommitsWithStats(stdout: string): CommitWithStats[] {
  const commits: CommitWithStats[] = [];

  for (const record of splitRecords(stdout)) {
    const { summary, rest } = toSummary(record);
    const files = parseNumstat(rest);
    const insertions = files.reduce((acc, f) => acc + f.insertions, 0);
    const deletions = files.reduce((acc, f) => acc + f.deletions, 0);

    commits.push({
      ...summary,
      files,
      insertions,
      deletions,
      filesChanged: files.length,
    });
  }

  return commits;
}

/**
 * Parse numstat lines into FileStat[]. Handles rename notation
 * "old => new" and "{a => b}/c" by keeping the resulting (new) path.
 */
export function parseNumstat(text: string): FileStat[] {
  const stats: FileStat[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (line.trim().length === 0) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const [insStr, delStr, ...pathParts] = parts;
    const path = normalizeRenamePath(pathParts.join('\t'));
    const binary = insStr === '-' || delStr === '-';
    stats.push({
      path,
      insertions: binary ? 0 : parseInt(insStr ?? '0', 10) || 0,
      deletions: binary ? 0 : parseInt(delStr ?? '0', 10) || 0,
      binary,
    });
  }
  return stats;
}

/**
 * Normalize git's rename notation to the destination path.
 *   "src/old.ts => src/new.ts"        -> "src/new.ts"
 *   "src/{old => new}/file.ts"         -> "src/new/file.ts"
 *   "plain.ts"                          -> "plain.ts"
 */
export function normalizeRenamePath(path: string): string {
  // Single linear global pass instead of a test/replace loop (which rescanned
  // from the start each iteration — O(n^2) on adversarial inputs). The `[^}]*?`
  // classes cannot catastrophically backtrack, so this is linear-time.
  const p = path.replace(/\{([^}]*?) => ([^}]*?)\}/g, (_m, _from, to) => to);
  const arrowIdx = p.indexOf(' => ');
  const tail = arrowIdx !== -1 ? p.slice(arrowIdx + 4) : p;
  return tail.replace(/\/{2,}/g, '/');
}

/**
 * Split LOG output on the (leading) record separator and drop empty records.
 * The first chunk before the first RECORD_SEP is always empty and dropped.
 */
export function splitRecords(stdout: string): string[] {
  return stdout
    .split(RECORD_SEP)
    .map((r) => r.replace(/^\n/, '').replace(/\s+$/, ''))
    .filter((r) => r.length > 0);
}

/**
 * Split a string on `sep` into at most `n` parts; the final part keeps any
 * remaining separators joined back in (like Python's str.split(sep, n-1)).
 */
function splitN(s: string, sep: string, n: number): string[] {
  const out: string[] = [];
  let rest = s;
  for (let i = 0; i < n - 1; i++) {
    const idx = rest.indexOf(sep);
    if (idx === -1) {
      out.push(rest);
      rest = '';
      return out;
    }
    out.push(rest.slice(0, idx));
    rest = rest.slice(idx + sep.length);
  }
  out.push(rest);
  return out;
}
