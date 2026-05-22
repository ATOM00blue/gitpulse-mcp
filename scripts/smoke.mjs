#!/usr/bin/env node
/**
 * End-to-end smoke test: spawn the built server and speak real MCP over stdio
 * using the official client SDK. Creates a throwaway git repo so it works on a
 * clean checkout, lists tools, and exercises several of them.
 *
 * Exits 0 on success, non-zero on any failure.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SERVER = join(ROOT, 'dist', 'index.js');

const log = (...a) => process.stdout.write(a.join(' ') + '\n');
let failures = 0;

function check(name, cond, detail = '') {
  if (cond) {
    log(`  PASS  ${name}`);
  } else {
    failures++;
    log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`);
  }
}

function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'gitpulse-smoke-'));
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Smoke',
    GIT_AUTHOR_EMAIL: 'smoke@example.com',
    GIT_COMMITTER_NAME: 'Smoke',
    GIT_COMMITTER_EMAIL: 'smoke@example.com',
  };
  const run = (args, extra = {}) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...env, ...extra } });
  run(['init', '-q', '-b', 'main']);
  run(['config', 'commit.gpgsign', 'false']);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'core.ts'), 'export const a = 1;\nexport const b = 2;\n');
  run(['add', '-A']);
  run(['commit', '-q', '-m', 'feat: initial core'], {
    GIT_AUTHOR_DATE: '2026-02-01T10:00:00',
    GIT_COMMITTER_DATE: '2026-02-01T10:00:00',
  });
  run(['tag', 'v0.1.0']);
  writeFileSync(join(dir, 'src', 'core.ts'), 'export const a = 1;\nexport const b = 3;\nexport const c = 4;\n');
  run(['add', '-A']);
  run(['commit', '-q', '-m', 'fix: bump values'], {
    GIT_AUTHOR_DATE: '2026-02-05T10:00:00',
    GIT_COMMITTER_DATE: '2026-02-05T10:00:00',
  });
  return dir;
}

async function main() {
  const repo = makeRepo();
  log(`Smoke test repo: ${repo}`);
  log(`Server: ${SERVER}\n`);

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER, '--repo', repo],
  });
  const client = new Client({ name: 'gitpulse-smoke', version: '1.0.0' });

  try {
    await client.connect(transport);
    log('Connected to server over stdio.\n');

    // 1. List tools
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    log('Tools advertised: ' + names.join(', ') + '\n');
    const expected = [
      'git_blame_summary',
      'git_changes_since',
      'git_hotspots',
      'git_ownership',
      'git_recent_changes',
      'git_repo_overview',
      'git_search_commits',
      'who_touched_lines',
    ];
    check('lists all 8 tools', expected.every((e) => names.includes(e)), names.join(','));

    const call = async (name, args = {}) => {
      const res = await client.callTool({ name, arguments: args });
      return res;
    };

    // 2. repo overview
    const ov = await call('git_repo_overview');
    check('git_repo_overview returns text', !ov.isError && ov.content?.[0]?.text?.length > 0);
    check(
      'git_repo_overview structured has 2 commits',
      ov.structuredContent?.totalCommits === 2,
      JSON.stringify(ov.structuredContent?.totalCommits),
    );

    // 3. recent changes
    const rc = await call('git_recent_changes', { limit: 5 });
    check('git_recent_changes lists commits', rc.structuredContent?.count === 2);

    // 4. hotspots
    const hs = await call('git_hotspots', { top: 5 });
    check(
      'git_hotspots ranks src/core.ts',
      hs.structuredContent?.hotspots?.[0]?.path === 'src/core.ts',
      JSON.stringify(hs.structuredContent?.hotspots?.[0]?.path),
    );

    // 5. blame summary
    const bl = await call('git_blame_summary', { path: 'src/core.ts' });
    check('git_blame_summary attributes lines', bl.structuredContent?.totalLines === 3);

    // 6. changes since tag
    const cs = await call('git_changes_since', { ref: 'v0.1.0' });
    check('git_changes_since since v0.1.0', cs.structuredContent?.commitCount === 1);

    // 7. search commits
    const sc = await call('git_search_commits', { query: 'fix', mode: 'message' });
    check('git_search_commits finds fix commit', sc.structuredContent?.count === 1);

    // 8. who touched lines
    const wt = await call('who_touched_lines', { path: 'src/core.ts', startLine: 1, endLine: 3 });
    check('who_touched_lines attributes range', (wt.structuredContent?.ranges?.length ?? 0) >= 1);

    // 9. ownership
    const ow = await call('git_ownership');
    check('git_ownership lists contributors', (ow.structuredContent?.contributors?.length ?? 0) >= 1);

    // 10. error path: bad file
    const err = await call('git_blame_summary', { path: 'nope/missing.ts' });
    check('error path returns isError (not a crash)', err.isError === true);

    log('\nSample output (git_hotspots):');
    log(hs.content[0].text.split('\n').slice(0, 8).join('\n'));
  } finally {
    await client.close().catch(() => {});
    rmSync(repo, { recursive: true, force: true });
  }

  log('');
  if (failures === 0) {
    log('SMOKE TEST PASSED ✅  (all checks green)');
    process.exit(0);
  } else {
    log(`SMOKE TEST FAILED ❌  (${failures} check(s) failed)`);
    process.exit(1);
  }
}

main().catch((err) => {
  log('SMOKE TEST ERROR: ' + (err?.stack || err));
  process.exit(1);
});
