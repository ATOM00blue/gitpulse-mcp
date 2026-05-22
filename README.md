# gitpulse-mcp

> An MCP server that gives AI agents **deep git intelligence** about any repo — history, blame, hotspots, ownership, and diffs since any ref.

[![CI](https://github.com/ATOM00blue/gitpulse-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/ATOM00blue/gitpulse-mcp/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/gitpulse-mcp.svg)](https://www.npmjs.com/package/gitpulse-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Model Context Protocol](https://img.shields.io/badge/MCP-server-7c3aed.svg)](https://modelcontextprotocol.io)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](https://nodejs.org)

Most git MCP servers turn an agent into a git *CLI wrapper* — `commit`, `push`, `merge`, `rebase`.
**gitpulse-mcp is different: it is read-only and analytical.** It applies the *"Code as a Crime Scene"* / code-forensics school of analysis (churn, ownership, hotspots, bus-factor) and exposes it as clean, structured MCP tools your agent can reason about.

Ask high-level questions and get ranked, ready-to-use answers:

- _"What are the riskiest files in this repo?"_ → risk-scored **hotspots**
- _"Who should review this change?"_ → **blame summary** + line-level authorship
- _"What's fragile if someone leaves?"_ → **knowledge-silo / bus-factor** detection
- _"What changed since `v1.2.0`?"_ → **diff since any ref**, grouped by area
- _"When was this code introduced?"_ → **commit search** with git pickaxe

---

## Why gitpulse-mcp

| | Typical git MCP servers | **gitpulse-mcp** |
|---|---|---|
| Focus | Git *operations* (write) | Git *intelligence* (read) |
| Safety | Can commit / push / force-push | **Read-only by design** |
| Standout | — | Risk-scored hotspots, bus-factor detection, reviewer suggestions |
| Output | Raw git text | Human markdown **+ structured JSON** for reliable parsing |
| Deps | Often native libgit2 | Pure git via `child_process` — no native build |

---

## Install / Run

No install needed — run it straight from npm:

```bash
npx gitpulse-mcp
```

Or install globally:

```bash
npm install -g gitpulse-mcp
gitpulse-mcp --help
```

It's an MCP **stdio** server: it talks JSON-RPC over stdin/stdout and is meant to be launched by an MCP client (Claude Code, Cursor, etc.), not run by hand. By default it analyzes the current working directory; pass `--repo <path>` to point it elsewhere. Every tool also accepts a per-call `repoPath`.

---

## Add it to your MCP client

### Claude Code

```bash
claude mcp add gitpulse -- npx -y gitpulse-mcp
```

Or add it to your MCP config JSON manually (see below).

### Claude Desktop / Cursor / generic MCP config

Add this to your client's MCP servers config (e.g. `claude_desktop_config.json`, or Cursor's `mcp.json`):

```json
{
  "mcpServers": {
    "gitpulse": {
      "command": "npx",
      "args": ["-y", "gitpulse-mcp"]
    }
  }
}
```

To pin a default repository for the server:

```json
{
  "mcpServers": {
    "gitpulse": {
      "command": "npx",
      "args": ["-y", "gitpulse-mcp", "--repo", "/absolute/path/to/your/repo"]
    }
  }
}
```

On Windows, an absolute path looks like `"C:\\Users\\you\\projects\\repo"` (escape the backslashes in JSON), or use forward slashes.

> Tip: if a tool call omits `repoPath`, the server uses `--repo` (or its current working directory). Most clients launch MCP servers from the open project folder, so it usually "just works".

---

## Tool reference

Every tool returns **both** a human-readable markdown summary (`content[0].text`) and machine-parseable `structuredContent`. All tools are read-only and accept an optional `repoPath`.

### `git_repo_overview`
Quick vitals for a repo — ideal first call to orient in an unfamiliar codebase.

| Param | Type | Description |
|---|---|---|
| `repoPath` | string? | Repo path (default: server's repo) |

Returns: branch, HEAD, total commits, contributor count, active span, latest tags, most-changed files.

### `git_recent_changes`
Summarize recent commits for a branch/ref, with stats.

| Param | Type | Description |
|---|---|---|
| `repoPath` | string? | Repo path |
| `ref` | string? | Branch/tag/commit to start from (default HEAD) |
| `path` | string? | Limit to commits touching this file/dir |
| `limit` | number? | Max commits (default 20, max 200) |
| `author` | string? | Filter by author name/email substring |
| `since` | string? | e.g. `"2 weeks ago"`, `"2026-01-01"` |

### `git_hotspots` ⭐
Find the riskiest files: ranked by **change frequency × file size** — the classic code-forensics hotspot signal for where bugs and rework concentrate.

| Param | Type | Description |
|---|---|---|
| `repoPath` | string? | Repo path |
| `since` | string? | Window start (default: all history) |
| `path` | string? | Limit to a subdirectory |
| `top` | number? | Number of hotspots (default 15) |
| `ext` | string? | Only files with this extension, e.g. `"ts"` |

Returns each hotspot's churn (commit count), current line count, distinct authors, last-changed date, and a normalized `riskScore` (0–100).

### `git_blame_summary`
Per-file blame rolled up **by author** — who owns how many current lines, their share %, and last-touched date. Flags knowledge concentration.

| Param | Type | Description |
|---|---|---|
| `repoPath` | string? | Repo path |
| `path` | string | File to analyze (**required**) |
| `ref` | string? | Ref to blame at |
| `top` | number? | Max authors to list (default 10) |

### `git_ownership` ⭐
Contributor/ownership map + **bus-factor detection**: flags "knowledge silos" — files where a single author wrote most changes.

| Param | Type | Description |
|---|---|---|
| `repoPath` | string? | Repo path |
| `path` | string? | Limit to a file/dir |
| `since` | string? | Only commits since this date |
| `top` | number? | Top contributors (default 10) |
| `detectSilos` | boolean? | Detect bus-factor risks (default true) |

### `git_changes_since`
Everything that changed between a base ref and HEAD (or another ref): commits, files, +/- stats, grouped by directory. Great for "what's in this release/PR".

| Param | Type | Description |
|---|---|---|
| `repoPath` | string? | Repo path |
| `ref` | string | Base ref — tag/branch/commit (**required**) |
| `to` | string? | Target ref (default HEAD) |
| `path` | string? | Limit to a path |

### `git_search_commits`
Search history by message, author, or **code change** (git pickaxe). Code mode finds when a string/symbol was introduced or removed.

| Param | Type | Description |
|---|---|---|
| `repoPath` | string? | Repo path |
| `query` | string | Search text (**required**) |
| `mode` | `"message"` \| `"code"` \| `"code-regex"` \| `"author"` | Where to search (default `message`) |
| `limit` | number? | Max matches (default 25) |
| `path` | string? | Limit to a path |

### `who_touched_lines` ⭐
Line-level blame for a file + range: the commits/authors responsible, with a **suggested reviewer**.

| Param | Type | Description |
|---|---|---|
| `repoPath` | string? | Repo path |
| `path` | string | File (**required**) |
| `startLine` | number | First line, 1-based (**required**) |
| `endLine` | number? | Last line (default = startLine) |
| `ref` | string? | Ref to blame at |

---

## Example agent prompts

Once gitpulse is connected, try asking your agent:

- _"Use gitpulse to show me the top 10 hotspots in this repo and explain the riskiest one."_
- _"Which files are bus-factor risks here? Who owns them?"_
- _"Summarize everything that changed since the `v1.0.0` tag."_
- _"Who last touched lines 40–80 of `src/server.ts`? Suggest a reviewer."_
- _"Find the commit that introduced the string `LEGACY_FLAG`."_

---

## How hotspot risk is scored

Hotspots combine two signals from decades of empirical software research:

1. **Churn** — how many commits touched the file in the analysis window.
2. **Size/complexity** — current line count (a fast, language-agnostic complexity proxy).

`riskScore = normalize(churn × size)` to 0–100 across the analyzed set. Files that are both **frequently changed** and **large** are where defects and rework cluster — exactly where an agent (or human) should focus tests and review. This is the core idea behind tools like CodeScene and Code Maat, made available to AI agents over MCP.

---

## FAQ

**Does it modify my repository?**
No. gitpulse-mcp is strictly read-only — it only runs read commands (`log`, `blame`, `diff`, `rev-parse`, …). It never writes, commits, or pushes.

**Is it safe from command injection?**
Yes, on two levels. (1) **Shell injection:** all git invocations use `execFile` with an
explicit argument array — **no shell** is involved, so arguments are never interpreted
by a shell. (2) **Git option injection:** user-supplied refs are validated (rejected if
they start with `-` or contain control characters), placed after git's
`--end-of-options` / `--` sentinels, and a central allowlist in the exec layer refuses
any unexpected option-shaped argument. This prevents tricks like passing
`--output=`/`--contents=` as a "ref" to write or read arbitrary files.

**Does it work on Windows?**
Yes — it's tested on Windows, macOS, and Linux in CI. It shells out to your installed `git`, so just make sure `git` is on your `PATH`.

**Do I need to clone a repo first?**
It analyzes a **local** git repository (the one you point it at). It does not fetch remote repos for you.

**What if the repo is huge?**
git is fast and each call has timeouts + large buffers. For very large histories, narrow the window with `since` / `path` parameters.

**Does it require GitHub?**
No. It works with any local git repository regardless of where it's hosted.

---

## Development

```bash
git clone https://github.com/ATOM00blue/gitpulse-mcp.git
cd gitpulse-mcp
npm install
npm run build      # compile TypeScript -> dist/
npm test           # run the vitest suite
npm run smoke      # spawn the server and exercise tools end-to-end
npm run lint       # eslint
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for more.

---

## Contributing

Issues and PRs welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[MIT](./LICENSE) © 2026 ATOM00blue
