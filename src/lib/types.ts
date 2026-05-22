/** Shared types for gitpulse-mcp. */

export interface CommitSummary {
  hash: string;
  shortHash: string;
  author: string;
  authorEmail: string;
  date: string; // ISO 8601
  relativeDate: string;
  subject: string;
  body?: string;
}

export interface FileStat {
  path: string;
  insertions: number;
  deletions: number;
  /** True when git reported binary (numstat "-\t-"). */
  binary: boolean;
}

export interface CommitWithStats extends CommitSummary {
  files: FileStat[];
  insertions: number;
  deletions: number;
  filesChanged: number;
}

export interface AuthorOwnership {
  author: string;
  email: string;
  lines: number;
  percent: number;
  lastTouched?: string; // ISO date
}

export interface BlameSummary {
  path: string;
  totalLines: number;
  authors: AuthorOwnership[];
  /** The single author owning the largest share, if dominant. */
  dominantAuthor?: { author: string; percent: number };
}

export interface Hotspot {
  path: string;
  /** Number of commits touching this file in the window (churn). */
  changes: number;
  insertions: number;
  deletions: number;
  /** Current size in lines (complexity proxy). 0 if file no longer exists. */
  lines: number;
  /** Distinct authors who touched it. */
  authors: number;
  lastChanged?: string;
  /** Normalized risk score (0-100): churn x size, scaled to the set. */
  riskScore: number;
}

export interface ContributorStat {
  author: string;
  email: string;
  commits: number;
  insertions: number;
  deletions: number;
  firstCommit?: string;
  lastCommit?: string;
}

export interface KnowledgeSilo {
  path: string;
  owner: string;
  ownershipPercent: number;
}

export interface LineAuthorship {
  startLine: number;
  endLine: number;
  hash: string;
  shortHash: string;
  author: string;
  authorEmail: string;
  date: string;
  subject: string;
}

export interface RepoOverview {
  repoPath: string;
  head: string;
  branch: string;
  totalCommits: number;
  contributors: number;
  firstCommitDate?: string;
  lastCommitDate?: string;
  ageDays?: number;
  topFiles: { path: string; changes: number }[];
  tags: string[];
}
