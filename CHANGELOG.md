# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow semver, with the usual caveat for 0.x: a minor release can break things, and says so here. A new rule can turn a green run red; new rules are listed with their severity.

## [0.3.0] - 2026-12-24

### Added

- **A browser playground: <https://achultman.github.io/mcp-pedant/>.** Paste the URL of a Streamable HTTP server and get the report, with nothing installed. A static page with no backend: the audit runs in your browser and the requests go to the server you typed. It runs the CLI's collector and rules, and a test holds the built engine to the CLI's output for the same evidence. Where the server's CORS policy does not let a page read it, the page says so and prints the `npx` command. The README says what a page cannot see.
- A rules browser at <https://achultman.github.io/mcp-pedant/rules/>, generated from the registry, one link per rule id.
- `mcp-pedant/browser`: the HTTP collector, the rules, grading and rendering with no Node built-in behind them, for bundling. A test bundles it for a browser to keep it that way.
- `Evidence.unobserved` and `Report.exercised.notObserved`: what was out of reach from where the audit ran. The text and Markdown reports print it under "What I did not look at". Only the browser build sets it. From the CLI the field is absent and the output is unchanged.
- A `skipOriginProbe` option on HTTP targets in the library API, for a client that cannot choose its own `Origin`.

### Changed

- Internal: collection moved to `src/collect-core.ts` and judging to `src/judge.ts`. `collect`, `audit`, `judge` and `reportOf` are exported from where they were.
- No rule was added, removed or changed. A run that was green on 0.2.0 is green on 0.3.0.

## [0.2.0] - 2026-12-24

### Changed

- **Breaking: an audited stdio server no longer inherits your environment.** It gets the short list the official SDK client passes (`PATH`, `HOME` and the like). A server that needs a variable gets it by name with `--pass-env`, `passEnv` in the config file, `pass-env` on the action or `pass_env` on `audit_server`. `--pass-all-env` restores the old behaviour.
- Every rule with a `spec: MUST` or `spec: SHOULD` basis now quotes the sentence it rests on, in `docs/rules.md` and in `explain_rule`. Checking each one against the published spec changed several:
  - `protocol/invalid-result`: `spec: MUST` to `spec`. No single sentence says it; the schema does.
  - `http/plaintext`: the rationale claimed the spec requires HTTPS for remote servers. It requires it for authorization endpoints. Still an opinion, now an accurate one.
  - Findings are labelled down when the server only speaks a revision older than the sentence: `tool/name-invalid`, `tool/name-duplicate`, `tools/order-unstable`, `tool/annotations-missing`, `call/validation-as-protocol-error`, `stdio/no-exit-on-eof`, `protocol/list-failed`, `protocol/reserved-error-code`.
  - `call/invalid-input-accepted` is low and `spec` when the only thing accepted was an extra property, which JSON Schema allows unless the schema says otherwise.
  - `tool/x-mcp-header-invalid` is low and `spec: SHOULD` when the only problem is a credential-shaped parameter.
- `tool/param-undescribed`, `tools/inputs-unbounded` and `tool/secret-argument` look inside nested objects, arrays and `$ref`s, and report paths such as `edit_file.edits[].oldText`. Expect more parameters named in existing findings.

### Added

- Rules: `resource/read-failed` (medium), `resource/unknown-uri-not-error` (medium), `prompt/get-failed` (medium), `prompt/unknown-name-not-error` (low). The audit now reads up to three listed resources and fetches up to five prompts that need no arguments. `--static` skips this.
- `--sarif`, `--sarif-file` and `--sarif-anchor`: SARIF 2.1.0 for GitHub code scanning.
- Action inputs `pass-env`, `sarif-file` and `sarif-anchor`. A moving `v0` tag for `uses: ACHultman/mcp-pedant@v0`.
- Windows support: `.cmd` shims such as `npx` start, and the process tree is killed with `taskkill`. CI runs on Windows and macOS as well as Linux.
- An MCP Bundle of the server mode attached to each release.
- `docs/careful-server.md`, the rules as a checklist. `SECURITY.md`, `CONTRIBUTING.md`, this file.
- `npm run check:refs` (links and quotes, weekly in CI) and `npm run dogfood` (nine pinned reference servers, weekly in CI).

### Fixed

- `explain_rule`'s description gave an example rule id that does not exist.
- README: pinning a full commit SHA in an `npx` git spec fails on npm 10. Examples pin a tag.

## [0.1.0] - 2026-12-24

First release. 53 rules, a CLI, a composite action and an MCP server.

[0.3.0]: https://github.com/ACHultman/mcp-pedant/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/ACHultman/mcp-pedant/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/ACHultman/mcp-pedant/releases/tag/v0.1.0
