#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, VERSION } from './server.js';
import { parseArgs, HELP_TEXT } from './config.js';

async function main(): Promise<void> {
  const { config, help, version } = parseArgs(process.argv.slice(2));

  if (help) {
    process.stdout.write(HELP_TEXT);
    return;
  }
  if (version) {
    process.stdout.write(`gitpulse-mcp ${VERSION}\n`);
    return;
  }

  const server = createServer(config);
  const transport = new StdioServerTransport();

  // Graceful shutdown — close the transport so the client sees a clean exit.
  const shutdown = async (signal: string): Promise<void> => {
    process.stderr.write(`[gitpulse-mcp] received ${signal}, shutting down\n`);
    try {
      await server.close();
    } catch {
      // ignore
    }
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await server.connect(transport);
  // Diagnostics go to stderr — stdout is reserved for JSON-RPC.
  process.stderr.write(
    `[gitpulse-mcp] v${VERSION} ready on stdio (default repo: ${config.defaultRepoPath})\n`,
  );
}

main().catch((err) => {
  const message = err instanceof Error ? err.stack || err.message : String(err);
  process.stderr.write(`[gitpulse-mcp] fatal: ${message}\n`);
  process.exit(1);
});
