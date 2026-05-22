# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Security
- **Fixed git argument/option injection via untrusted `ref` parameters**
  (`git_recent_changes`, `git_blame_summary`, `who_touched_lines`,
  `git_changes_since`). A ref value such as `--output=<file>` or
  `--contents=<file>` was previously passed to `git` as a bare positional and
  interpreted as an option, allowing **arbitrary file write** (breaking the
  read-only guarantee) and **arbitrary file read**. Refs are now validated
  (no leading `-`, no control characters, bounded length), fenced with git's
  `--end-of-options`/`--` sentinels, and screened by a central option allowlist
  in the exec layer (defense-in-depth). Pathspec arguments are likewise
  validated.
- **Added an exec-layer allowlist** (`assertNoArgInjection`) that every `git`
  call passes through; any unexpected option-shaped argument is refused before
  reaching `git`.
- **Resolved all `npm audit` advisories** (5 moderate, dev-only) by upgrading
  `vitest` 2 → 4 (pulls fixed `vite`/`esbuild`). `npm audit` now reports
  0 vulnerabilities.

### Changed
- **Raised the minimum supported Node.js from 18 to 20.** Node 18 is end-of-life,
  and the dev/test toolchain (vitest 4 / vite) now requires Node ≥ 20. Runtime
  dependencies still work on 18, but the supported/tested floor is now 20. CI
  matrix updated to Node 20/22/24.
- `normalizeRenamePath` rewritten as a single linear-time pass (was an
  O(n²) test/replace loop) — robustness/ReDoS hardening.
- `currentLineCounts` (hotspots) now uses a bounded worker pool instead of
  unbounded `Promise.all`, capping concurrent `git show` processes.
- README FAQ clarified: injection safety now covers both shell *and* git option
  injection.

### Added
- `SECURITY_REVIEW.md` documenting the full audit.
- Regression test suite (`test/security.test.ts`) covering ref/path validation,
  the exec allowlist, end-to-end option-injection rejection, and ReDoS bounds.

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
