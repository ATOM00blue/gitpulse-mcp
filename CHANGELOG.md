# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-05-22

### Added
- Initial release of **gitpulse-mcp**, an MCP (Model Context Protocol) stdio
  server providing read-only git intelligence to AI agents.
- Eight MCP tools:
  - `git_repo_overview` — repository vitals (branch, commits, contributors, age, tags, top files).
  - `git_recent_changes` — recent commit summary with stats, filterable by ref/path/author/date.
  - `git_hotspots` — risk-scored hotspots (change frequency × file size).
  - `git_blame_summary` — per-author ownership rollup for a file, with knowledge-concentration flag.
  - `git_ownership` — contributor/ownership map plus knowledge-silo / bus-factor detection.
  - `git_changes_since` — diff/changes since a tag/branch/commit, grouped by directory.
  - `git_search_commits` — search by message, author, or code change (git pickaxe `-S`/`-G`).
  - `who_touched_lines` — line-level blame for a range with suggested reviewer.
- Safe git execution via `execFile` (no shell), with timeouts and large output buffers.
- Both human-readable markdown and structured JSON output from every tool.
- Cross-platform support (Windows, macOS, Linux).
- Vitest unit + integration test suite and an end-to-end MCP stdio smoke test.
- GitHub Actions CI (build, lint, test) on a Node/OS matrix.

[Unreleased]: https://github.com/ATOM00blue/gitpulse-mcp/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/ATOM00blue/gitpulse-mcp/releases/tag/v0.1.0
