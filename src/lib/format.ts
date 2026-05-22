/** Output formatting helpers shared by all tools. */

export interface ToolResult {
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/**
 * Build a successful tool result carrying both a human-readable markdown summary
 * and machine-parseable structured content.
 */
export function ok(text: string, structured?: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: 'text', text }],
    ...(structured ? { structuredContent: structured } : {}),
  };
}

/**
 * Build an error tool result. Never throws — MCP clients expect isError results.
 */
export function fail(message: string): ToolResult {
  return {
    content: [{ type: 'text', text: `Error: ${message}` }],
    isError: true,
  };
}

/**
 * Wrap a tool handler so any thrown error becomes a clean isError result and
 * diagnostics go to stderr (never stdout — that channel is sacred for JSON-RPC).
 */
export function safeHandler<A>(
  fn: (args: A) => Promise<ToolResult>,
): (args: A) => Promise<ToolResult> {
  return async (args: A) => {
    try {
      return await fn(args);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[gitpulse-mcp] tool error: ${message}\n`);
      return fail(message);
    }
  };
}

/** Render a simple markdown table. */
export function mdTable(headers: string[], rows: (string | number)[][]): string {
  const head = `| ${headers.join(' | ')} |`;
  const sep = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = rows
    .map((r) => `| ${r.map((c) => String(c).replace(/\|/g, '\\|')).join(' | ')} |`)
    .join('\n');
  return rows.length > 0 ? `${head}\n${sep}\n${body}` : `${head}\n${sep}`;
}

/** Pluralize helper: count + word with optional custom plural. */
export function plural(n: number, word: string, pluralWord?: string): string {
  return `${n} ${n === 1 ? word : (pluralWord ?? word + 's')}`;
}

/** Truncate a string to maxLen with an ellipsis. */
export function truncate(s: string, maxLen: number): string {
  return s.length <= maxLen ? s : s.slice(0, maxLen - 1) + '…';
}
