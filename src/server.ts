import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ServerConfig } from './config.js';
import { safeHandler, type ToolResult } from './lib/format.js';

import { recentChanges, recentChangesInput } from './tools/recentChanges.js';
import { blameSummary, blameSummaryInput } from './tools/blameSummary.js';
import { hotspots, hotspotsInput } from './tools/hotspots.js';
import { ownership, ownershipInput } from './tools/ownership.js';
import { changesSince, changesSinceInput } from './tools/changesSince.js';
import { searchCommits, searchCommitsInput } from './tools/searchCommits.js';
import { whoTouchedLines, whoTouchedLinesInput } from './tools/whoTouchedLines.js';
import { repoOverview, repoOverviewInput } from './tools/repoOverview.js';

// Read version from package.json at runtime (kept in sync with the published pkg).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

function readVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    // dist/server.js -> ../package.json
    const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const VERSION = readVersion();

/**
 * Build the MCP server with all gitpulse tools registered. The handlers are
 * wrapped so any error is converted to a clean MCP isError result rather than
 * crashing the connection.
 */
export function createServer(config: ServerConfig): McpServer {
  const server = new McpServer({
    name: 'gitpulse-mcp',
    version: VERSION,
  });

  const repo = config.defaultRepoPath;

  // The MCP SDK expects CallToolResult; our ToolResult is structurally
  // compatible. Cast through a narrow adapter to keep types tidy.
  const adapt = <A>(fn: (args: A) => Promise<ToolResult>) => safeHandler(fn) as never;

  server.registerTool(
    'git_repo_overview',
    {
      title: 'Repository overview',
      description:
        'Quick vitals for a git repo: current branch/HEAD, total commits, contributor count, age, latest tags, and most-changed files. Ideal first call to orient in an unfamiliar repository.',
      inputSchema: repoOverviewInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    adapt((a: Parameters<typeof repoOverview>[0]) => repoOverview(a, repo)),
  );

  server.registerTool(
    'git_recent_changes',
    {
      title: 'Recent changes summary',
      description:
        'Summarize recent commits (author, date, subject, files changed, +/- lines) for a branch/ref, optionally filtered by path, author, or date. Use to see what is happening in a repo or area.',
      inputSchema: recentChangesInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    adapt((a: Parameters<typeof recentChanges>[0]) => recentChanges(a, repo)),
  );

  server.registerTool(
    'git_hotspots',
    {
      title: 'Code hotspots (risk-ranked)',
      description:
        'Find the riskiest files: ranked by change frequency × file size (the "code as a crime scene" hotspot signal). Surfaces where bugs and rework concentrate so an agent knows where to focus tests and review.',
      inputSchema: hotspotsInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    adapt((a: Parameters<typeof hotspots>[0]) => hotspots(a, repo)),
  );

  server.registerTool(
    'git_blame_summary',
    {
      title: 'Blame summary (ownership of a file)',
      description:
        'Per-file blame rolled up by author: who owns how many of the current lines, their share %, and last-touched date. Flags knowledge concentration. Far more useful than raw blame for reasoning about a file.',
      inputSchema: blameSummaryInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    adapt((a: Parameters<typeof blameSummary>[0]) => blameSummary(a, repo)),
  );

  server.registerTool(
    'git_ownership',
    {
      title: 'Ownership & bus-factor map',
      description:
        'Contributor/ownership map for a path or the whole repo: top authors by commits and lines, plus detection of "knowledge silos" (files dominated by a single author = bus-factor risk).',
      inputSchema: ownershipInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    adapt((a: Parameters<typeof ownership>[0]) => ownership(a, repo)),
  );

  server.registerTool(
    'git_changes_since',
    {
      title: 'Changes since a ref',
      description:
        'Everything that changed between a base ref (tag/branch/commit) and HEAD (or another ref): commit list, files changed, +/- stats, grouped by directory. Perfect for "what is in this release/PR".',
      inputSchema: changesSinceInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    adapt((a: Parameters<typeof changesSince>[0]) => changesSince(a, repo)),
  );

  server.registerTool(
    'git_search_commits',
    {
      title: 'Search commits',
      description:
        'Search commit history by message text, author, or by code change (git pickaxe -S/-G). Use code mode to find when a string/symbol was introduced or removed.',
      inputSchema: searchCommitsInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    adapt((a: Parameters<typeof searchCommits>[0]) => searchCommits(a, repo)),
  );

  server.registerTool(
    'who_touched_lines',
    {
      title: 'Who touched these lines',
      description:
        'Line-level blame for a file + line range: the commits and authors responsible for those lines, with a suggested reviewer. Use to find who to ask or why a chunk of code exists.',
      inputSchema: whoTouchedLinesInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    adapt((a: Parameters<typeof whoTouchedLines>[0]) => whoTouchedLines(a, repo)),
  );

  return server;
}
