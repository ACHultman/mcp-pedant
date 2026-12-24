# Security

## Reporting a vulnerability

Use GitHub's private reporting: [Report a vulnerability](https://github.com/ACHultman/mcp-pedant/security/advisories/new). It goes to me and nobody else. Please do not open a public issue for something exploitable.

I maintain this alone. Expect an answer within a week. Fixes go into a new release; the latest release is the only supported one.

## What this tool does, said plainly

mcp-pedant runs the command you give it. That is the product, not a flaw in it. `mcp-pedant -- some command` starts `some command` on your machine, as you, with your permissions and your files. Nothing here sandboxes it. Audit commands you would be willing to run yourself.

The same holds for the MCP server mode. `audit_server` takes a command from whoever is driving the model and runs it. If you add `mcp-pedant-server` to a client, you have given that client's model a way to start processes. Clients ask before tool calls for this reason. Do not put the server mode behind an auto-approve rule.

For an HTTP target, it sends requests to the URL you give it, from your machine. Given the server mode and a model, that is a way to make requests to hosts on your network.

## The web playground

<https://achultman.github.io/mcp-pedant/> is the same audit run from a static page. What that changes:

- There is no backend. Requests go from the visitor's browser to the URL the visitor typed. No server of mine fetches a URL for anyone, so there is no relay to point at someone else's network.
- The page can connect only to https origins and loads nothing from any other origin. Its Content-Security-Policy is `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src https:; frame-src 'self'; base-uri 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types 'none'`. It is delivered in a `<meta>` element, because GitHub Pages sets no headers; `frame-ancestors` cannot be set that way, so the page can be framed.
- The rule engine compiles the audited server's JSON Schemas with Ajv, which needs `eval`. It runs in a sandboxed iframe with an opaque origin, under `default-src 'none'; script-src 'self' 'unsafe-eval'`: it can evaluate and can reach nothing, store nothing and touch nothing in the page. Each request it wants is a message to the page, which sends it to the one URL the visitor typed, as `POST` or `DELETE`, with six permitted header names.
- A header the visitor supplies is added by the page and never enters the engine frame. It is held in memory and is not written to storage, the link or the report. It is still a secret typed into a web page: the warning on the page is meant.
- A link to the page can carry a server URL, in the fragment. Opening one fills the field in and sends nothing until the visitor presses Audit.
- Text from the audited server reaches the page as text nodes. Nothing sets `innerHTML`, and Trusted Types are enforced so that nothing can.

For the playground I would treat as a vulnerability: any request to an origin other than the page's own and the one the visitor typed; anything that persists or discloses the header; a server's text being interpreted as markup or script; a link that starts an audit without a click; and the engine frame reaching the network, storage or the page.

## What it does to limit the damage

- A stdio server is started with a short list of environment variables (the list the official SDK client uses: `PATH`, `HOME` and similar), not your whole environment. Secrets exported in your shell are not handed over unless you name them with `--pass-env` or ask for everything with `--pass-all-env`. This is about what the process is handed. It can still read anything your user can read.
- The command is never passed through a shell. It is split on whitespace and executed directly. On Windows, `.cmd` shims are resolved by `cross-spawn`, which escapes arguments for `cmd.exe`.
- Only tools the server declares read-only are called, once, with no arguments. The declaration is the server's claim and can be a lie. `--static` calls nothing.
- Credentials for HTTP targets come from `--header` or the `MCP_PEDANT_HEADERS` environment variable. The server mode does not accept them as tool arguments, and `pass_env` takes names, never values.
- Everything has a deadline, and the child process tree is killed when the audit ends.
- It calls no model and has no telemetry. The only network traffic is to the target you named.

## What I would treat as a vulnerability

- A way for a server under audit to make mcp-pedant run something, write a file, or send data anywhere, other than through the process you told it to start. Reports are built from text the audited server controls, so injection into the terminal, Markdown or SARIF output counts.
- The default environment leaking a variable that is not on the list.
- The action evaluating `target` or `args` as shell.
- A child process that survives the audit on a supported platform.
- Anything that makes a hostile server's audit look clean when a rule should have fired is a bug, and I want to hear about it, but a public issue is fine.

## What is not

- "It ran the command I gave it."
- A server that declared a destructive tool read-only and got called. That is the server's bug; mcp-pedant has a rule that tries to catch the obvious cases.
