# mcp-pedant

[![CI](https://github.com/ACHultman/mcp-pedant/actions/workflows/ci.yml/badge.svg)](https://github.com/ACHultman/mcp-pedant/actions/workflows/ci.yml)

A code review for your MCP server from someone who has actually read the spec.

**[Try it in your browser](https://achultman.github.io/mcp-pedant/)**: paste the URL of a remote server, get the report. The audit runs in your browser and goes straight to the server you name; no server of mine sees the URL.

<picture>
  <source media="(prefers-color-scheme: dark) and (max-width: 640px)" srcset=".github/readme/hero-dark-narrow.svg">
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.svg">
  <source media="(max-width: 640px)" srcset=".github/readme/hero-light-narrow.svg">
  <img src=".github/readme/hero-light.svg" width="836" alt="Terminal output of mcp-pedant auditing the official filesystem reference server. Grade A, 94 out of 100: no high or medium findings, 2 low, 2 info. The first finding, that a tool description says what the tool does and not when to call it, is shown in full with its reason, its fix and a link to the spec. The other three findings are listed by title, then the start of the section saying what the audit did to the server, then the closing remark: Solid. What is left is the kind of thing that gets fixed on a Friday.">
</picture>

Point it at a server. It connects as a client, reads what the server declares, pokes it carefully, and writes down what it would say in review. Every finding names a rule, the reason, the fix, and the page of the spec or SDK docs it comes from. Rules that claim the spec's authority quote the sentence. It is deterministic. It calls no model, needs no API key, and sends nothing anywhere.

```sh
# a stdio server: everything after -- is the command that starts yours
npx -y github:ACHultman/mcp-pedant#v0.3.0 -- node dist/index.js

# a Streamable HTTP endpoint
npx -y github:ACHultman/mcp-pedant#v0.3.0 https://example.com/mcp
```

Node 22 or later. It is not on npm; it installs from GitHub and builds on install. npm 12 needs `--allow-git=root`. More under [Use it](#use-it).

This is the official filesystem reference server, unedited:

```
$ mcp-pedant -- npx -y @modelcontextprotocol/server-filesystem@2.5.0 .

mcp-pedant 0.3.0  npx -y @modelcontextprotocol/server-filesystem@2.5.0 .

secure-filesystem-server 2.5.0  stdio, 2026-07-28 + 2025-11-25
Grade A  94/100  0 high, 0 medium, 2 low, 2 info

LOW    Description says what the tool does, not when to call it  tool/description-no-usage-guidance [opinion]
  - read_file: Nothing about when to use it, when not to, or what it depends on.
  why  Tools are model-controlled: the model decides to call one from its description alone. A
       label gets a tool called at the wrong time, or never. I look for any phrasing about when,
       when not, or what must be true first, and only complain when there is none.
  fix  Add a sentence that starts "Use when" or "Do not use for", or name what to call instead.
  ref  https://modelcontextprotocol.io/specification/2026-07-28/server/tools#user-interaction-model

LOW    Free-text and array inputs with no declared bounds  tools/inputs-unbounded [opinion]
  - 8 parameters with no limit: `read_multiple_files.paths`, `write_file.content`,
    `append_file.content`, `edit_file.edits`, `edit_file.edits[].oldText`,
    `edit_file.edits[].newText`, `directory_tree.excludePatterns`,
    `search_files.excludePatterns`.
  why  The spec says servers must validate tool input; it does not say the limits have to be
       declared, and that part is mine. A limit that exists only in the handler is one the model
       discovers by hitting it; a limit that exists nowhere is a model pasting a whole file into
       `query`. I only look at arrays and at strings whose name or description says free text
       (`query`, `content`, a description asking for a sentence), at any depth the schema nests
       them, and report once per server: it is a habit, not a list of bugs.
  fix  Declare `maxLength` on the strings and `maxItems` on the arrays, with the limits the
       handler already enforces.
  ref  https://modelcontextprotocol.io/specification/2026-07-28/server/tools#security-considerations

INFO   No server instructions  server/instructions-missing [opinion]
  - The server returned no `instructions`.
  why  `instructions` is where a server says how its tools fit together: what to call first,
       what not to combine. Tool descriptions cannot do that job one tool at a time.
  fix  Add a short `instructions` string covering workflow across tools. Do not repeat the tool
       descriptions.
  ref  https://modelcontextprotocol.io/specification/2026-07-28/server/discover#discoverresult

INFO   Parameterless tool accepts any object  tool/no-params-open-schema [spec]
  - list_allowed_directories: No properties, and `additionalProperties` is not false.
  why  For a tool with no parameters the spec recommends `additionalProperties: false`, so
       arguments sent by mistake are rejected instead of ignored.
  fix  Use `{ "type": "object", "additionalProperties": false }`.
  ref  https://modelcontextprotocol.io/specification/2026-07-28/server/tools#tool

What I did
  Connected over stdio speaking 2026-07-28 and 2025-11-25, first reply after 676 ms.
  Read 18 tools, 0 prompts and 1 resource.
  Called with no arguments, because they are declared read-only: list_allowed_directories.
  Sent arguments their own schema rejects: read_file, read_text_file, read_media_file,
  read_multiple_files, list_directory, list_directory_with_sizes, directory_tree, search_files,
  get_file_info.
  Did not call (not declared read-only): write_file, append_file, edit_file, create_directory,
  move_file, copy_file, delete_file, delete_directory.
  Nothing was called that could change state. --probe-writes sends those tools invalid arguments
  too.

Solid. What is left is the kind of thing that gets fixed on a Friday.
```

That is a good server, and it still lost six points. That is the idea. Both findings that cost points are tagged `[opinion]`, because they are mine and not the spec's. The last section says exactly what was run against the server and what was not.

My own servers get the same treatment. [receipts-mcp](https://github.com/ACHultman/receipts-mcp) scored 97: its handler capped a claim at 500 characters and its schema never mentioned it. [The fix](https://github.com/ACHultman/receipts-mcp/commit/5ae92d00a54365649abdb510733a957f32ed1cbe) moved the limits into the schema. It, [too-loud](https://github.com/ACHultman/too-loud), [Blame](https://github.com/ACHultman/Blame) and [make-the-ferry](https://github.com/ACHultman/make-the-ferry) now run this audit in their own CI.

Writing a server and want the short version? [What a careful MCP server looks like](docs/careful-server.md) is the rules as a checklist.

## Why

I shipped a few MCP servers and kept making the same class of mistake. None of them were crashes. A description that says what a tool does but not when to call it. A tool with no annotations, which a client must then treat as destructive. A validation failure thrown as a protocol error, where the model never sees it and cannot correct itself. A server that only speaks the handshake protocol, five months after the spec dropped the handshake.

These are review comments. So I wrote the reviewer.

## Use it

Node 22 or later. It is not on npm; it installs from GitHub and builds on install.

```sh
npx -y github:ACHultman/mcp-pedant#v0.3.0 -- node dist/index.js
npx -y github:ACHultman/mcp-pedant#v0.3.0 --header "Authorization: Bearer $TOKEN" https://example.com/mcp

# npm 12 refuses git specs unless told otherwise
npx -y --allow-git=root github:ACHultman/mcp-pedant#v0.3.0 -- node dist/index.js
```

Pin a tag, as above. The rules change between releases, and a pinned tag makes a green run mean the same thing next month. Leave the `#v0.3.0` off and you get `main`.

Do not pin a full 40-character commit SHA in an `npx` git spec. npm 10, which is what Node 22 ships, fails on it with "GitFetcher requires an Arborist constructor to pack a tarball". A tag works on npm 10, 11 and 12, and so does a 12-character short SHA (`#4198c76f6935`). See [Install notes](#install-notes) for what I measured.

Useful flags:

| Flag | What it does |
| --- | --- |
| `--static` | Read the declared surface only. Call no tool, send no probe. |
| `--probe-writes` | Also send schema-invalid arguments to tools that are not declared read-only. |
| `--json`, `--markdown`, `--sarif` | The report as JSON, markdown or SARIF 2.1.0. |
| `--summary-file <path>`, `--sarif-file <path>` | Also write the markdown or SARIF report to a file. |
| `--fail-on <severity>` | Exit 1 at or above `high` (default), `medium`, `low` or `info`. `never` always exits 0. |
| `--disable <ids>` | Comma-separated rule ids. `tool/*` disables a category. |
| `--evidence` | Print the raw record the rules ran on. For when you think I am wrong. |
| `--pass-env <names>` | Hand the stdio command these variables from your environment. See [the safety model](#the-safety-model). |
| `--pass-all-env` | Hand it everything. |

Exit codes: 0 clean, 1 findings at or above `--fail-on`, 2 could not audit.

A `mcp-pedant.config.json` in the working directory does the same job as the flags:

```json
{
  "disable": ["tool/output-schema-missing"],
  "severity": { "era/legacy-only": "medium" },
  "failOn": "medium",
  "passEnv": ["DATABASE_URL"]
}
```

### In a browser

<https://achultman.github.io/mcp-pedant/> runs the same collector and the same rules against a Streamable HTTP endpoint, with nothing to install. It is a static page. There is no backend: the requests leave your browser for the server you typed, and nothing of mine is in between or sees the URL, the header or the report. No analytics, no cookies, nothing loaded from another origin. [The rules](https://achultman.github.io/mcp-pedant/rules/) are there too, one link per rule id.

A page is shown less than a terminal, and the report says what that left out:

- **It only works where the server allows it.** A browser lets a page read another site's replies only if that site sends CORS headers. Many MCP servers do not, because nothing but desktop apps and CLIs ever calls them. For those the page says "Blocked by CORS", says why, and gives you the `npx` line above.
- **No stdio.** A page cannot start a process, so the three `stdio/*` rules do not apply.
- **No Origin probe.** A browser sets `Origin` itself, so `http/origin-not-validated` is not tested.
- **https only.** Not plain http and not `localhost`, so `http/plaintext` cannot fire.
- **A reply it cannot read is not a finding.** A browser reports a CORS refusal, a failed preflight, a rate-limit page without CORS headers and a dropped connection as the same error. Each such request is listed under "What I did not look at", and no rule runs on it. The CLI, which sees the real answer, may find more.
- **Headers CORS hides.** Status and `Content-Type` are always readable. `Mcp-Session-Id` is readable only if the server lists it in `Access-Control-Expose-Headers`; a handshake-era server that does not cannot be audited from a page, and the page says so.

Everything it can read is judged by the code the CLI runs, so the same evidence gets the same findings: a test loads the engine file a browser downloads and compares it with the CLI over a record of every fault the fixtures can commit. If a server needs a token there is a header field; it is kept in memory, sent only to the server you typed, and never stored. Do not paste production credentials into a website, this one included. Use the CLI for those.

### In CI

There is a composite action in this repository. Build your server first, then:

```yaml
- uses: actions/setup-node@v7
  with:
    node-version: 22
- uses: ACHultman/mcp-pedant@v0
  with:
    target: node dist/index.js
    fail-on: medium
```

`target` is a URL or a command. The command is split on whitespace and never passed through a shell. The report is written to the job summary as markdown.

| Input | Default | What it does |
| --- | --- | --- |
| `target` | required | URL, or the command that starts a stdio server. |
| `fail-on` | `high` | Fail the step at or above this severity. `never` never fails. |
| `pass-env` | none | Variables to hand the server, comma or space separated, or `all`. The server does not see the job's environment otherwise. |
| `sarif-file` | none | Also write SARIF to this path. |
| `sarif-anchor` | `package.json` | The repository file SARIF results are attached to. |
| `args` | none | Extra flags, for example `--static`. |

**Which ref to use.** `v0` is a moving tag. It is moved to each `0.x.y` release by the release workflow, so `@v0` gets new rules as they ship, and a new rule can turn a green job red. That is the trade. If you want the rules to hold still, pin a release tag (`@v0.3.0`) or a full commit SHA, which Actions handles fine; the npm problem with full SHAs above does not apply to `uses:`. When there is a `1.0.0` there will be a `v1`, and `v0` will stop moving. Release tags are never moved.

**Code scanning.** To get findings into the Security tab, write SARIF and upload it:

```yaml
permissions:
  contents: read
  security-events: write
steps:
  # ... checkout, setup-node, build ...
  - uses: ACHultman/mcp-pedant@v0
    with:
      target: node dist/index.js
      fail-on: never
      sarif-file: mcp-pedant.sarif
      sarif-anchor: src/server.ts
  - uses: github/codeql-action/upload-sarif@v4
    if: always()
    with:
      sarif_file: mcp-pedant.sarif
      category: mcp-pedant
```

Code scanning insists on a file and a line for every result. A finding about a running server has neither, so every result is pinned to line 1 of `sarif-anchor`. Pick the file where your tools are registered. High findings upload as errors, medium as warnings, low and info as notes. The basis travels in each result's message and properties.

### As an MCP server

The same audit is available as tools, so an agent building a server can review its own work.

```sh
claude mcp add pedant -- npx -y -p github:ACHultman/mcp-pedant#v0.3.0 mcp-pedant-server

# npm 12
claude mcp add pedant -- npx -y --allow-git=root -p github:ACHultman/mcp-pedant#v0.3.0 mcp-pedant-server
```

| Tool | What it does |
| --- | --- |
| `audit_server` | Audits a stdio command or a URL and returns the report, structured and as text. Not read-only: it starts a process. |
| `list_rules` | Every rule, optionally filtered by severity. |
| `explain_rule` | One rule in full: rationale, fix, reference. |

HTTP credentials for audited servers come from the `MCP_PEDANT_HEADERS` environment variable, never from tool arguments. I have a rule about that. `audit_server` takes `pass_env`, a list of variable names, for a command that needs something from the environment; the values never pass through the model.

Each release also carries an MCP Bundle (`mcp-pedant-<version>.mcpb`) of the server mode, for hosts that install those, and the `server.json` that describes it to the [MCP Registry](https://modelcontextprotocol.io/registry/about). It is not listed in the registry yet.

The server mode audits itself in CI and has to come back with no findings.

## The safety model

Auditing a server means running it. I would rather say how than pretend otherwise.

- **A stdio command is arbitrary code.** It runs on your machine, as you, with your permissions. The CLI says so before it starts. Only audit commands you would run yourself.
- **It does not get your environment.** By default the command is started with the short list the official SDK client passes: `PATH`, `HOME`, `USER`, `SHELL`, `TERM`, `LOGNAME`, and the Windows equivalents. A `GITHUB_TOKEN` exported in your shell stays there. `--pass-env NAME` hands over one more variable, `--env NAME=value` sets one, and `--pass-all-env` passes everything. This limits what a server is handed. It is not a sandbox: the process can still read your files.
- **Only tools declared read-only are called.** That means `readOnlyHint: true`. A tool with no annotations is not called at all.
- **Calls are minimal or deliberately wrong.** A read-only tool with no required arguments is called once with `{}`. Every read-only tool is called once with arguments its own schema rejects, to see how it refuses.
- **`readOnlyHint` is a claim, not a guarantee.** A server can lie about it. If you do not trust the server, use `--static`.
- **`--probe-writes` is opt-in and does what it says.** It sends invalid arguments to the remaining tools. A server that validates will refuse them. One that does not may act on them, which is the bug it is looking for, and also a real side effect.
- **Everything has a deadline.** Ten seconds per request, thirty for startup, two minutes for the whole audit.
- **Resources are read and prompts are fetched, a few of each.** The first three listed resources are read by the URIs the server listed. Prompts that need no arguments are fetched with none, five at most. Reading is what those methods are for. One made-up URI and one made-up prompt name are sent to see how the server says no.
- **The child process does not outlive the audit.** Stdin is closed, then SIGTERM, then SIGKILL to the whole process group. On Windows, which has neither, it is `taskkill /T /F` on the process tree. There are tests with a server that ignores the polite steps and one that starts a child of its own, and they run on Windows too.
- **The report says what happened.** What was called, what was sent invalid input, what was skipped and why.

Three other probes are always sent unless `--static`: a call to a tool that does not exist, a method that does not exist, and a request for protocol version `1900-01-01`. For HTTP there is also a request with a hostile `Origin`, one with a mismatched `Mcp-Method` header, and a `DELETE` to end any session the audit opened.

## Rules

57 rules. Each has a stable id, a severity, and a basis: `spec: MUST`, `spec: SHOULD`, `spec` (the spec states the fact, such as a default; that it deserves a finding is my call), or `opinion`. Opinions are labelled in every report, and the rationale is the argument. Full text with references is in [docs/rules.md](docs/rules.md), which is generated from the code.

Every `spec: MUST` and `spec: SHOULD` rule quotes the sentence it relies on. A script fetches the cited pages and fails if a quote has gone. A finding is labelled down when the server only speaks a revision older than the sentence: a 2025-06-18 server is not told that 2026-07-28 said MUST.

**Protocol eras.** The 2026-07-28 revision removed the `initialize` handshake. Servers now come in three kinds.

| Rule | Severity | In one line |
| --- | --- | --- |
| `era/legacy-only` | low | Speaks only the handshake protocol. Current clients cope, for now. |
| `era/modern-only` | info | Speaks only 2026-07-28. Older clients cannot connect and cannot be told why. |
| `era/initialize-rejection-unhelpful` | low | Refuses `initialize` without naming the versions it does support. |
| `era/old-legacy-version` | low | Negotiates a handshake version older than 2025-11-25. |
| `era/surface-drift` | low | Offers different tools depending on which era the client speaks. |

**Protocol.**

| Rule | Severity | In one line |
| --- | --- | --- |
| `discover/invalid-result` | high | `server/discover` returns something the schema rejects. |
| `discover/server-info-missing` | low | No server name and version in the discover result. |
| `protocol/result-type-missing` | medium | A 2026-07-28 result without `resultType`. |
| `protocol/cache-hints-missing` | medium | A cacheable result without `ttlMs` and `cacheScope`. |
| `protocol/invalid-result` | high | A result the SDK's own schema for that message rejects. |
| `protocol/list-failed` | high | Declares a capability, then fails to list it. |
| `protocol/unsupported-version-accepted` | medium | Serves a request for a protocol version that does not exist. |
| `protocol/unknown-method` | low | An unknown method gets something other than -32601. |
| `protocol/reserved-error-code` | medium | Emits an error code the spec reserves or has retired. |
| `server/instructions-missing` | info | No `instructions`, so nothing explains how the tools fit together. |
| `resource/read-failed` | medium | A listed resource that cannot be read. |
| `resource/unknown-uri-not-error` | medium | A URI that does not exist answered with something other than -32602. |
| `prompt/get-failed` | medium | A listed prompt that cannot be fetched. |
| `prompt/unknown-name-not-error` | low | An unknown prompt name answered with something other than -32602. |
| `prompt/description-missing` | low | A prompt with no description. |
| `resource/description-missing` | info | A resource with no description. |

**Tool surface.** What the model sees before it decides anything.

| Rule | Severity | In one line |
| --- | --- | --- |
| `tool/name-invalid` | medium | A name outside `[A-Za-z0-9_.-]{1,128}`. |
| `tool/name-duplicate` | high | Two tools with one name. |
| `tool/description-missing` | medium | No description. |
| `tool/description-thin` | low | The description restates the name. |
| `tool/description-no-usage-guidance` | low | Says what the tool does, never when to call it. |
| `tool/description-too-long` | info | Over 2000 characters, paid for on every request. |
| `tool/param-undescribed` | low | Parameters with no description. |
| `tool/annotations-missing` | medium | No hints, so clients must assume destructive and open-world. |
| `tool/destructive-by-default` | low | Not read-only and silent on `destructiveHint`, which defaults to true. |
| `tool/annotations-contradictory` | medium | Read-only and destructive at once. |
| `tool/read-only-suspect` | medium | Declared read-only, named `delete_something`. |
| `tool/output-schema-missing` | info | No `outputSchema`. |
| `tool/input-schema-invalid` | high | An input schema that does not compile. |
| `tool/required-undefined` | medium | Requires a property it never defines. |
| `tools/inputs-unbounded` | low | Free-text strings and arrays with no declared limit. Once per server. |
| `tool/secret-argument` | medium | A parameter that looks like a credential. Secrets in arguments end up in transcripts. |
| `tool/x-mcp-header-invalid` | medium | An `x-mcp-header` that breaks the spec's constraints. |
| `tool/no-params-open-schema` | info | A parameterless tool that accepts any object. |
| `tools/order-unstable` | low | Two `tools/list` calls, two orders. That defeats prompt caching. |
| `tools/too-many` | info | More than 40 tools. |
| `tools/context-cost` | info | The tool list costs more than about 10,000 tokens. |

**Behaviour.** What it did when asked.

| Rule | Severity | In one line |
| --- | --- | --- |
| `call/unknown-tool-not-protocol-error` | low | An unknown tool answered with a result, not a JSON-RPC error. |
| `call/validation-as-protocol-error` | medium | Bad arguments answered with a JSON-RPC error. The model never sees it. |
| `call/invalid-input-accepted` | medium | Arguments the schema rejects, accepted anyway. |
| `call/no-reply` | medium | Invalid input made the server hang or drop the connection. |
| `call/error-without-message` | low | `isError: true` and nothing to read. |
| `call/output-schema-violation` | high | Declares an output schema and returns something else. |
| `call/structured-without-text` | low | Structured content with no text block for older clients. |
| `call/json-as-text` | low | Returns JSON inside a string and declares no structure. |
| `call/oversized-result` | info | A result over 100 kB from a call with no arguments. |

**Transports.**

| Rule | Severity | In one line |
| --- | --- | --- |
| `stdio/stdout-noise` | high | Something other than MCP messages on stdout. Usually a `console.log`. |
| `stdio/no-exit-on-eof` | low | Stays alive after stdin closes. |
| `stdio/slow-start` | low | More than 3 seconds to the first reply. Medium over 10. |
| `http/origin-not-validated` | high | A local server that answers any `Origin`. That is DNS rebinding. |
| `http/header-mismatch-accepted` | medium | Serves a request whose `Mcp-Method` header contradicts its body. |
| `http/plaintext` | medium | A remote endpoint over `http://`. |

### The grade

Start at 100. A high finding costs 15, medium 7, low 3, info nothing. A rule that fires on several tools costs its weight once, a third for each further hit, and never more than double. A is 90 and up, then 80, 65, 50. The number is a summary for people in a hurry. The findings are the review.

There is at most one remark at the bottom of a report. It is chosen by the outcome, not at random.

## What it does not check

- **Whether your tools are correct.** It cannot know what `search` should return.
- **Security, beyond the obvious.** No prompt-injection analysis, no tool-poisoning detection, no dependency scan. Use a security scanner for that. There are good ones.
- **Authorization.** It sends the headers you give it. It does not test your OAuth flow.
- **Anything it would have to change state to see.** Tools that are not read-only are never called with valid arguments, so their results are never compared with their output schemas.
- **Subscriptions, sampling, elicitation, completion.** Not exercised. Resource templates are listed and not expanded. Prompts that require arguments are not fetched.
- **The old HTTP+SSE transport.** Not tested, so not claimed.
- **A Windows server that exits and leaves children behind.** `taskkill /T` walks the tree from a living root. Node has no Job Objects, so orphans of a root that has already exited are not found.
- **Description quality in any deep sense.** The "when to call it" rule looks for the phrasing of guidance. It cannot tell good guidance from bad. A model can. I chose not to use one.

## How this differs from what exists

I looked before building. The field is not empty. Everything below is from each project's own documentation; I did not benchmark any of them.

- **[MCP Inspector](https://github.com/modelcontextprotocol/inspector)** is the official debugger. You drive it. It shows you everything and judges nothing, apart from a strict mode for schema portability. Use it to debug. It is not a review.
- **[modelcontextprotocol/conformance](https://github.com/modelcontextprotocol/conformance)** is the official conformance suite. It answers "does this implement the protocol" with pass or fail, across more of the protocol than I cover. If you are writing an SDK, that is your tool.
- **[mcpscore](https://github.com/mcp-box/mcpscore)** is the closest thing to this, and it is larger: more rules, registry checks, readiness checks for 2026-07-28, a GitHub Action. It is a Python engine. If you want the broadest deterministic scorecard, use it.
- **Security scanners** such as Snyk's agent-scan and Cisco's mcp-scanner look for malicious or vulnerable servers. Different job.
- There are also a dozen or so small linters and scorecards with overlapping ideas.

So this is not the first, and I am not going to pretend. What it does that I could not find together elsewhere:

- It is TypeScript and Node only. One `npx`, no Python.
- It talks to the server over the raw wire in both protocol eras, so findings quote what was actually sent back.
- Rules that say MUST or SHOULD quote the sentence, and a finding is labelled down when the server only speaks a revision older than the sentence.
- Its rules lean toward the tool surface as a model experiences it: when to call, declared bounds, credentials in arguments, JSON hidden in strings.
- It runs as an MCP server, so the agent writing your server can be the one who gets reviewed.
- It writes a review, in sentences, and says what it did not look at.

## Install notes

Measured on my machine (Mac, Node 24), not a benchmark:

- `npx -y github:ACHultman/mcp-pedant --version` with an empty npm cache: about 9 seconds. That is a clone, a dependency install and a TypeScript build. With a warm cache: about 2 seconds.
- An audit of a local Node server takes one to two seconds. Most of an `npx`-launched audit is the other server's own startup.
- The installed tree is about 33 MB, nearly all of it the MCP SDK, Zod and Ajv.

What each npm does with a git spec, run from an empty cache against this repository:

| npm | `#v0.1.0` (tag) | `#4198c76f6935` (12 characters) | full 40-character SHA |
| --- | --- | --- | --- |
| 10.9.11 (Node 22) | works | works | fails: "GitFetcher requires an Arborist constructor to pack a tarball" |
| 11.17.0 | works | works | works |
| 12.2.3 | works with `--allow-git=root` | not tried | works with `--allow-git=root` |

npm 12 refuses git specs by default ("Fetching packages of type "git" have been disabled"). `--allow-git=root` is enough for `npx github:owner/repo`; `--allow-git=all` also works and allows more than this needs.

## Development

```sh
npm install
npm run check        # lint, typecheck, tests, build, self-audit
npm run check:refs   # every link resolves, every quoted sentence is still in the spec (network)
npm run dogfood      # audit nine reference servers; a MUST finding there is my bug (network)
node scripts/mutate.mjs 40   # flip operators in the rules, see if the tests notice

npm ci --prefix web  # once: the playground's bundler and browser driver, kept out of the root package
npm run test:web     # build the site; the built engine against the CLI, and the audit behind CORS
npm run test:e2e     # the page in Chromium, Firefox and WebKit, with axe
```

Rules are pure functions over a recorded `Evidence` object. All the I/O happens first, in `src/collect.ts` and `src/collect-core.ts`; the rules in `src/rules/` never touch the network. Each rule is tested against a fixture server that commits exactly one sin, and the test requires that rule and no other to fire. The same fixtures run over a real child process and a real HTTP socket.

If a rule is wrong about the spec, that is the worst kind of bug this project can have. Open an issue with the output of `--evidence`. [CONTRIBUTING.md](CONTRIBUTING.md) says what a new rule needs, [SECURITY.md](SECURITY.md) says how to report a vulnerability and what the threat model is, and [CHANGELOG.md](CHANGELOG.md) says what changed.

## Related

- [mcp-pedant](https://github.com/ACHultman/mcp-pedant): the reviewer. It audits an MCP server and cites the spec for each finding.
- [mcp-stickler](https://github.com/ACHultman/mcp-stickler): the proxy. It sits between a client and a stdio server and enforces a policy.
- [careful-mcp-server](https://github.com/ACHultman/careful-mcp-server): the starter. It writes a TypeScript MCP server that passes the review.
- [claude-plugins](https://github.com/ACHultman/claude-plugins): the marketplace. It installs my MCP servers as Claude Code plugins.

## Licence

MIT. Adam Hultman.
