/** CLI argument parsing and server configuration. */

export interface ServerConfig {
  /** Default repository path used when a tool call omits repoPath. */
  defaultRepoPath: string;
}

export const PACKAGE_NAME = 'gitpulse-mcp';

/**
 * Parse argv (excluding node + script). Supports:
 *   --repo <path> / --repo=<path>   default repo path (defaults to cwd)
 *   -h / --help
 *   -v / --version
 */
export function parseArgs(argv: string[]): {
  config: ServerConfig;
  help: boolean;
  version: boolean;
} {
  let defaultRepoPath = process.cwd();
  let help = false;
  let version = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--version' || arg === '-v') {
      version = true;
    } else if (arg === '--repo' || arg === '-r') {
      const next = argv[i + 1];
      if (next) {
        defaultRepoPath = next;
        i++;
      }
    } else if (arg && arg.startsWith('--repo=')) {
      defaultRepoPath = arg.slice('--repo='.length);
    }
  }

  return { config: { defaultRepoPath }, help, version };
}

export const HELP_TEXT = `${PACKAGE_NAME} — MCP server for deep git intelligence

Usage:
  npx ${PACKAGE_NAME} [--repo <path>]

Options:
  -r, --repo <path>   Default repository path (default: current directory)
  -v, --version       Print version and exit
  -h, --help          Show this help

This is a Model Context Protocol (MCP) server that communicates over stdio.
Add it to an MCP client (Claude Code, Cursor, etc.). See:
  https://github.com/ATOM00blue/gitpulse-mcp
`;
