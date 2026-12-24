# Security

## Reporting a vulnerability

Use GitHub's private reporting: [Report a vulnerability](https://github.com/ACHultman/mcp-pedant/security/advisories/new). It goes to me and nobody else. Please do not open a public issue for something exploitable.

I maintain this alone. Expect an answer within a week. Fixes go into a new release; the latest release is the only supported one.

## What this tool does, said plainly

mcp-pedant runs the command you give it. That is the product, not a flaw in it. `mcp-pedant -- some command` starts `some command` on your machine, as you, with your permissions and your files. Nothing here sandboxes it. Audit commands you would be willing to run yourself.

The same holds for the MCP server mode. `audit_server` takes a command from whoever is driving the model and runs it. If you add `mcp-pedant-server` to a client, you have given that client's model a way to start processes. Clients ask before tool calls for this reason. Do not put the server mode behind an auto-approve rule.

For an HTTP target, it sends requests to the URL you give it, from your machine. Given the server mode and a model, that is a way to make requests to hosts on your network.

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
