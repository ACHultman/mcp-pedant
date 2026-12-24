# Rules

Generated from `src/rules` by `npm run docs:rules`. Do not edit by hand.

Rule ids are stable: they are what `--disable` and the config file refer to.
Severity sets the cost to the grade: high 15 points, medium 7, low 3, info 0.
A rule costs its full weight once, a third of it for each further hit, and never more than double.

| Rule | Severity | Basis |
| --- | --- | --- |
| [`era/legacy-only`](#eralegacy-only) | low | spec |
| [`era/modern-only`](#eramodern-only) | info | spec |
| [`era/initialize-rejection-unhelpful`](#erainitialize-rejection-unhelpful) | low | spec-should |
| [`era/old-legacy-version`](#eraold-legacy-version) | low | spec |
| [`era/surface-drift`](#erasurface-drift) | low | opinion |
| [`discover/invalid-result`](#discoverinvalid-result) | high | spec-must |
| [`discover/server-info-missing`](#discoverserver-info-missing) | low | spec-should |
| [`protocol/result-type-missing`](#protocolresult-type-missing) | medium | spec-must |
| [`protocol/cache-hints-missing`](#protocolcache-hints-missing) | medium | spec-must |
| [`protocol/invalid-result`](#protocolinvalid-result) | high | spec-must |
| [`protocol/list-failed`](#protocollist-failed) | high | spec-must |
| [`protocol/unsupported-version-accepted`](#protocolunsupported-version-accepted) | medium | spec-must |
| [`protocol/unknown-method`](#protocolunknown-method) | low | spec |
| [`protocol/reserved-error-code`](#protocolreserved-error-code) | medium | spec-must |
| [`server/instructions-missing`](#serverinstructions-missing) | info | opinion |
| [`prompt/description-missing`](#promptdescription-missing) | low | opinion |
| [`resource/description-missing`](#resourcedescription-missing) | info | opinion |
| [`tool/name-invalid`](#toolname-invalid) | medium | spec-should |
| [`tool/name-duplicate`](#toolname-duplicate) | high | spec-should |
| [`tool/description-missing`](#tooldescription-missing) | medium | opinion |
| [`tool/description-thin`](#tooldescription-thin) | low | opinion |
| [`tool/description-no-usage-guidance`](#tooldescription-no-usage-guidance) | low | opinion |
| [`tool/description-too-long`](#tooldescription-too-long) | info | opinion |
| [`tool/param-undescribed`](#toolparam-undescribed) | low | opinion |
| [`tool/annotations-missing`](#toolannotations-missing) | medium | spec |
| [`tool/destructive-by-default`](#tooldestructive-by-default) | low | spec |
| [`tool/annotations-contradictory`](#toolannotations-contradictory) | medium | spec |
| [`tool/read-only-suspect`](#toolread-only-suspect) | medium | opinion |
| [`tool/output-schema-missing`](#tooloutput-schema-missing) | info | opinion |
| [`tool/input-schema-invalid`](#toolinput-schema-invalid) | high | spec-must |
| [`tool/required-undefined`](#toolrequired-undefined) | medium | opinion |
| [`tools/inputs-unbounded`](#toolsinputs-unbounded) | low | opinion |
| [`tool/secret-argument`](#toolsecret-argument) | medium | opinion |
| [`tool/x-mcp-header-invalid`](#toolx-mcp-header-invalid) | medium | spec-must |
| [`tool/no-params-open-schema`](#toolno-params-open-schema) | info | spec |
| [`tools/order-unstable`](#toolsorder-unstable) | low | spec-should |
| [`tools/too-many`](#toolstoo-many) | info | opinion |
| [`tools/context-cost`](#toolscontext-cost) | info | opinion |
| [`call/unknown-tool-not-protocol-error`](#callunknown-tool-not-protocol-error) | low | spec |
| [`call/validation-as-protocol-error`](#callvalidation-as-protocol-error) | medium | spec |
| [`call/invalid-input-accepted`](#callinvalid-input-accepted) | medium | spec-must |
| [`call/no-reply`](#callno-reply) | medium | opinion |
| [`call/error-without-message`](#callerror-without-message) | low | opinion |
| [`call/output-schema-violation`](#calloutput-schema-violation) | high | spec-must |
| [`call/structured-without-text`](#callstructured-without-text) | low | spec-should |
| [`call/json-as-text`](#calljson-as-text) | low | opinion |
| [`call/oversized-result`](#calloversized-result) | info | opinion |
| [`stdio/stdout-noise`](#stdiostdout-noise) | high | spec-must |
| [`stdio/no-exit-on-eof`](#stdiono-exit-on-eof) | low | spec-should |
| [`stdio/slow-start`](#stdioslow-start) | low | opinion |
| [`http/origin-not-validated`](#httporigin-not-validated) | high | spec-must |
| [`http/header-mismatch-accepted`](#httpheader-mismatch-accepted) | medium | spec-must |
| [`http/plaintext`](#httpplaintext) | medium | opinion |

## era/legacy-only

**Speaks only the handshake-era protocol.** Severity: low. The spec states the fact; that it deserves a finding is my call.

The current revision is 2026-07-28: stateless, no `initialize`, version and capabilities on every request. This server answers `initialize` and nothing newer. That is still supported, and it is the older of two eras.

Fix: On the TypeScript SDK, move to `@modelcontextprotocol/server` 2.x and serve with `serveStdio` or `createMcpHandler`. Both keep answering legacy clients by default.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning>

## era/modern-only

**Refuses handshake-era clients.** Severity: info. The spec states the fact; that it deserves a finding is my call.

Legacy clients have no fall-forward mechanism: a host that only speaks 2025-11-25 or earlier cannot connect at all. Fine if deliberate.

Fix: Nothing, if you meant it. Otherwise the SDK's `serveStdio` and `createMcpHandler` serve both eras unless given `legacy: 'reject'`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning#compatibility-matrix>

## era/initialize-rejection-unhelpful

**Rejects `initialize` without naming the versions it supports.** Severity: low. The spec says SHOULD.

A modern-only server should name its supported versions in any error it returns to `initialize`. For a legacy client that message is the only diagnostic it will ever show a user.

Fix: Answer `initialize` with an error that lists the supported protocol versions, for example the UnsupportedProtocolVersionError shape.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning#backward-compatibility-with-initialization-based-versions>

## era/old-legacy-version

**Handshake settles on an older revision than offered.** Severity: low. The spec states the fact; that it deserves a finding is my call.

A server that supports the requested version must answer with it. Offered 2025-11-25, this one answered with something older, so it predates the features of that revision.

Fix: Update the SDK the server is built on.

Reference: <https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle#version-negotiation>

## era/surface-drift

**Tool list differs between protocol eras.** Severity: low. My opinion. The rationale is the argument.

Nothing in the spec forbids it. But a tool that exists for one generation of client and not the other is usually an accident, and a hard one to notice from either side.

Fix: Register the same tools whichever era the factory is called for, or document why not.

Reference: <https://ts.sdk.modelcontextprotocol.io/v2/protocol-versions>

## discover/invalid-result

**`server/discover` result is malformed.** Severity: high. The spec says MUST.

`server/discover` is mandatory and is how a client learns which versions and capabilities it may use. A result the official client cannot parse is a failed connection.

Fix: Return `supportedVersions`, `capabilities`, `resultType`, `ttlMs` and `cacheScope`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/discover>

## discover/server-info-missing

**Server does not identify itself.** Severity: low. The spec says SHOULD.

Servers should put their name and version in `_meta` on results. It is what shows up in a host's server list and in every bug report about you.

Fix: Give the server a real `name` and `version`; the SDK attaches them for you.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/discover#discoverresult>

## protocol/result-type-missing

**Results omit `resultType`.** Severity: medium. The spec says MUST.

Every 2026-07-28 result carries a required `resultType`. Clients only excuse its absence for servers of earlier revisions, which this one claims not to be.

Fix: Add `resultType: "complete"` to ordinary results.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/changelog>

## protocol/cache-hints-missing

**Cacheable results carry no caching hints.** Severity: medium. The spec says MUST.

`server/discover` and the list results must include `ttlMs` (>= 0) and `cacheScope`. Without them a client either refetches every time or guesses.

Fix: Return `ttlMs` and `cacheScope` ("public" or "private") on discover and list results.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching>

## protocol/invalid-result

**A result does not match the protocol schema.** Severity: high. The spec says MUST.

Checked against the official TypeScript SDK's own wire schemas. If these reject a result, so does every client built on that SDK.

Fix: Return results in the shape the schema defines. The message names the first field that is wrong.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/schema>

## protocol/list-failed

**Declared capability does not answer.** Severity: high. The spec says MUST.

A server that declares a capability must respond to its list request. This one advertised the feature and then failed the first question about it.

Fix: Implement the list method, or stop declaring the capability.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#capabilities>

## protocol/unsupported-version-accepted

**Unsupported protocol version is not rejected properly.** Severity: medium. The spec says MUST.

A request for a version the server does not implement must get UnsupportedProtocolVersionError (-32022) with `data.supported`. That list is how a client recovers; without it, version skew is a dead end.

Fix: Reject unknown versions with code -32022 and `data: { supported: [...], requested }`. On HTTP the status must be 400.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning#protocol-version-negotiation>

## protocol/unknown-method

**Unknown method is not answered with -32601.** Severity: low. The spec states the fact; that it deserves a finding is my call.

JSON-RPC reserves -32601 for a method that does not exist, and clients use it to tell an old server from a broken one. Modern Streamable HTTP also requires status 404.

Fix: Return `-32601 Method not found` for methods you do not implement.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http#protocol-version-header>

## protocol/reserved-error-code

**Uses an error code reserved by the specification.** Severity: medium. The spec says MUST.

-32020 to -32099 belong to the MCP specification, and only -32020, -32021 and -32022 are defined. Clients are entitled to act on those meanings. Codes retired by earlier revisions must not be emitted either.

Fix: Use a standard JSON-RPC code, or allocate application codes outside -32768 to -32000.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic#error-codes>

## server/instructions-missing

**No server instructions.** Severity: info. My opinion. The rationale is the argument.

`instructions` is where a server says how its tools fit together: what to call first, what not to combine. Tool descriptions cannot do that job one tool at a time.

Fix: Add a short `instructions` string covering workflow across tools. Do not repeat the tool descriptions.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/discover#discoverresult>

## prompt/description-missing

**Prompt has no description.** Severity: low. My opinion. The rationale is the argument.

Prompts are picked by people from a menu. A prompt with only a name is a menu item nobody can evaluate.

Fix: Describe what the prompt produces and when it is the right one.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/prompts#prompt>

## resource/description-missing

**Resource has no description.** Severity: info. My opinion. The rationale is the argument.

A URI and a name rarely say what a resource contains or whether it is worth reading.

Fix: Describe what the resource contains.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/resources#resource>

## tool/name-invalid

**Tool name outside the recommended character set.** Severity: medium. The spec says SHOULD.

Names should be 1 to 128 characters from A-Z, a-z, 0-9, underscore, hyphen and dot. Hosts build identifiers and HTTP headers out of them.

Fix: Rename the tool using only letters, digits, `_`, `-` and `.`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#tool-names>

## tool/name-duplicate

**Two tools share a name.** Severity: high. The spec says SHOULD.

The name is the only thing `tools/call` has to go on. With a duplicate, one of the two can never be called.

Fix: Give every tool a unique name.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#tool-names>

## tool/description-missing

**Tool has no description.** Severity: medium. My opinion. The rationale is the argument.

The spec makes `description` optional and calls it a hint to the model. Without it the model chooses from a name and a schema, which is how tools get called for the wrong job.

Fix: Describe what the tool does, when to call it and what it returns.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/schema#tool>

## tool/description-thin

**Description says little more than the name.** Severity: low. My opinion. The rationale is the argument.

A description that restates the name costs tokens and tells the model nothing it had not already read.

Fix: Say what the tool actually does, what it needs and what comes back.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/schema#tool>

## tool/description-no-usage-guidance

**Description says what the tool does, not when to call it.** Severity: low. My opinion. The rationale is the argument.

Tools are model-controlled: the model decides to call one from its description alone. A label gets a tool called at the wrong time, or never. I look for any phrasing about when, when not, or what must be true first, and only complain when there is none.

Fix: Add a sentence that starts "Use when" or "Do not use for", or name what to call instead.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#user-interaction-model>

## tool/description-too-long

**Description is very long.** Severity: info. My opinion. The rationale is the argument.

Every tool description is paid for in every conversation the server is attached to, whether or not the tool is called.

Fix: Move reference material into a resource or the tool's error messages, and keep the description to what a model needs to choose correctly.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/schema#tool>

## tool/param-undescribed

**Parameters without descriptions.** Severity: low. My opinion. The rationale is the argument.

A property's `description` is the only documentation the model gets for that argument. The SDK docs say as much.

Fix: Describe each parameter: format, units, an example. With Zod, `.describe()` carries through to the schema.

Reference: <https://ts.sdk.modelcontextprotocol.io/v2/servers/tools>

## tool/annotations-missing

**Tool declares no behaviour hints.** Severity: medium. The spec states the fact; that it deserves a finding is my call.

With no annotations a client must assume the defaults: not read-only, destructive, open-world. A careful host will ask the user to confirm every call, and a careless one cannot tell your search tool from your delete tool.

Fix: Set `readOnlyHint` on tools that change nothing; on the rest set `destructiveHint`, `idempotentHint` and `openWorldHint` to what is true.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/schema#toolannotations>

## tool/destructive-by-default

**Writing tool leaves `destructiveHint` unset.** Severity: low. The spec states the fact; that it deserves a finding is my call.

`destructiveHint` defaults to true. A tool that only adds things, and does not say so, is presented to the user as one that may destroy them.

Fix: Set `destructiveHint: false` if the tool only adds or appends, or `true` if it really can overwrite or delete.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/schema#toolannotations>

## tool/annotations-contradictory

**Annotations contradict each other.** Severity: medium. The spec states the fact; that it deserves a finding is my call.

`destructiveHint` is only meaningful when `readOnlyHint` is false. A tool cannot both change nothing and destroy something.

Fix: Decide which it is. A read-only tool should set `destructiveHint: false` or leave it out.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/schema#toolannotations>

## tool/read-only-suspect

**Declared read-only, named like a write.** Severity: medium. My opinion. The rationale is the argument.

Hosts may run read-only tools without asking. If the name is honest and the hint is not, that is a write nobody approved. This is a guess from the name; I did not watch it write anything.

Fix: If the tool changes state, drop `readOnlyHint`. If it does not, the name is misleading.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/schema#toolannotations>

## tool/output-schema-missing

**No output schema.** Severity: info. My opinion. The rationale is the argument.

Without `outputSchema` and `structuredContent` every caller, model or program, has to parse prose. The spec lists what a schema buys: validation, types, and a model that knows the shape before it calls. Advice only: a tool that returns a sentence does not need one.

Fix: Declare `outputSchema` and return the same data as `structuredContent` alongside the text.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#output-schema>

## tool/input-schema-invalid

**Input schema is not a valid JSON Schema object.** Severity: high. The spec says MUST.

`inputSchema` must be a valid JSON Schema with `type: "object"`. Clients that validate arguments will refuse the tool, and the ones that do not will send it anything.

Fix: Make `inputSchema` a valid schema with `"type": "object"`. For no parameters: `{ "type": "object", "additionalProperties": false }`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#tool>

## tool/required-undefined

**`required` names a property the schema does not define.** Severity: medium. My opinion. The rationale is the argument.

The model is told an argument is mandatory and given no type, description or name to find it by. This is nearly always a rename that missed a line.

Fix: Define the property, or remove it from `required`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#tool>

## tools/inputs-unbounded

**Free-text and array inputs with no declared bounds.** Severity: low. My opinion. The rationale is the argument.

Servers must validate tool input. A limit that exists only in the handler is one the model discovers by hitting it; a limit that exists nowhere is a model pasting a whole file into `query`. I only look at arrays and at strings whose name or description says free text (`query`, `content`, a description asking for a sentence), and report once per server: it is a habit, not a list of bugs.

Fix: Declare `maxLength` on the strings and `maxItems` on the arrays, with the limits the handler already enforces.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#security-considerations>

## tool/secret-argument

**Tool takes a credential as an argument.** Severity: medium. My opinion. The rationale is the argument.

Tool arguments are written by the model. A secret passed this way has been through the model's context, the transcript and whatever logs the host keeps before the server sees it.

Fix: Take credentials from the server's environment or configuration, or through the transport's authorization, never from tool arguments.

Reference: <https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices>

## tool/x-mcp-header-invalid

**`x-mcp-header` annotation breaks its constraints.** Severity: medium. The spec says MUST.

Clients on Streamable HTTP must reject a tool whose `x-mcp-header` is malformed. The tool disappears from `tools/list` for them and nobody is told why.

Fix: Use a unique, valid header token on a string, integer or boolean property reachable only through `properties`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#x-mcp-header>

## tool/no-params-open-schema

**Parameterless tool accepts any object.** Severity: info. The spec states the fact; that it deserves a finding is my call.

For a tool with no parameters the spec recommends `additionalProperties: false`, so arguments sent by mistake are rejected instead of ignored.

Fix: Use `{ "type": "object", "additionalProperties": false }`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#tool>

## tools/order-unstable

**`tools/list` order changes between calls.** Severity: low. The spec says SHOULD.

Servers should return tools in a deterministic order. Tool definitions sit at the front of the model's context, and a reshuffle invalidates the prompt cache for everything after them.

Fix: Sort the list, or keep registration order stable.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#capabilities>

## tools/too-many

**A lot of tools.** Severity: info. My opinion. The rationale is the argument.

Every tool is a choice the model has to get right and a definition it has to carry. Past a few dozen, selection accuracy and context both suffer.

Fix: Merge near-duplicates, split the server by job, or put rarely used operations behind one tool with an `action` parameter.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#user-interaction-model>

## tools/context-cost

**Tool definitions are expensive to carry.** Severity: info. My opinion. The rationale is the argument.

The full `tools/list` result goes into the model's context on every turn. The estimate is characters divided by four, which is crude and close enough.

Fix: Shorten descriptions, drop redundant schema detail, or expose fewer tools.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#listing-tools>

## call/unknown-tool-not-protocol-error

**Unknown tool answered with a result instead of a protocol error.** Severity: low. The spec states the fact; that it deserves a finding is my call.

The spec files an unknown tool under protocol errors: a JSON-RPC error, as in its -32602 example. A result, even with `isError`, tells the client the call was dispatched.

Fix: Return a JSON-RPC error (-32602) when the tool name is not registered.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#error-handling>

## call/validation-as-protocol-error

**Invalid arguments rejected with a protocol error.** Severity: medium. The spec states the fact; that it deserves a finding is my call.

Input validation failures are tool execution errors: a result with `isError: true` and a message the model can act on. A JSON-RPC error goes to the host, and the model never learns what it got wrong.

Fix: Return `{ isError: true, content: [{ type: "text", text: "what was wrong and what would be right" }] }`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#error-handling>

## call/invalid-input-accepted

**Arguments the schema forbids were accepted.** Severity: medium. The spec says MUST.

Servers must validate all tool inputs. The arguments I sent fail the tool's own `inputSchema`, and the call succeeded anyway.

Fix: Validate arguments against the declared schema before the handler runs. The SDK does this when the tool is registered with a schema.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#security-considerations>

## call/no-reply

**A probe call got no answer.** Severity: medium. My opinion. The rationale is the argument.

A tool that hangs or drops the connection on bad input takes the model's whole turn with it. Any answer is better than none.

Fix: Make sure every `tools/call` produces a result or an error, including for input the handler did not expect.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#error-handling>

## call/error-without-message

**Error result with nothing to read.** Severity: low. My opinion. The rationale is the argument.

The text of an `isError` result is the only thing the model has to recover with.

Fix: Put the cause and the fix in a text block.

Reference: <https://ts.sdk.modelcontextprotocol.io/v2/servers/errors>

## call/output-schema-violation

**Result does not conform to the declared output schema.** Severity: high. The spec says MUST.

A tool with an `outputSchema` must return structured results that conform to it. Clients validate; a mismatch is a failed call on their side.

Fix: Return `structuredContent` that validates against `outputSchema`, or correct the schema.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#output-schema>

## call/structured-without-text

**Structured content with no text fallback.** Severity: low. The spec says SHOULD.

For backwards compatibility a tool that returns `structuredContent` should also return the serialized JSON in a text block. Clients that predate structured output show the user nothing otherwise.

Fix: Add a text block containing the JSON, or a readable summary of it.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#structured-content>

## call/json-as-text

**Returns JSON as text, with no structured content.** Severity: low. My opinion. The rationale is the argument.

The tool already produces structured data and then hides it in a string. Declaring it costs a schema; not declaring it means every client parses text and hopes.

Fix: Declare `outputSchema` and return the object as `structuredContent`. Keep the text block for older clients.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#structured-content>

## call/oversized-result

**A no-argument call returns a very large result.** Severity: info. My opinion. The rationale is the argument.

Hosts truncate or reject large tool results, and whatever survives is paid for in context. A call with no arguments is the one a model makes when it is exploring.

Fix: Paginate, summarize by default, or return a resource link.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/pagination>

## stdio/stdout-noise

**Writes non-protocol output to stdout.** Severity: high. The spec says MUST.

On stdio, stdout is the protocol channel and nothing else may be written to it. One stray log line is a parse error in a strict client and a mystery in a lenient one.

Fix: Send logs to stderr. In Node that is `console.error`; `console.log` is the usual culprit.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio>

## stdio/no-exit-on-eof

**Does not exit when stdin closes.** Severity: low. The spec says SHOULD.

Closing stdin is the transport's shutdown signal and the only portable one. A server that ignores it has to be killed, and anything it was flushing is lost.

Fix: Exit on stdin end-of-file. If a timer, pool or watcher keeps the event loop alive, release it when the connection closes.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio#shutdown>

## stdio/slow-start

**Slow to answer its first request.** Severity: low. My opinion. The rationale is the argument.

A host starts every configured server before the user can do anything, and most give up on one that takes too long. The time is from spawn to the first reply.

Fix: Defer expensive setup until a tool needs it, and answer the opening request first.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio>

## http/origin-not-validated

**Local server accepts requests from an unknown Origin.** Severity: high. The spec says MUST.

Servers must validate the `Origin` header and answer 403 to one they do not recognise. On a local server this is the whole defence against DNS rebinding: any web page the user visits can otherwise drive it. Only checked on loopback and private addresses.

Fix: Reject unrecognised origins with 403. The SDK's framework adapters do this for localhost binds; on a bare handler use `originValidationResponse` or `localhostOriginValidation`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http#security-%26-endpoint>

## http/header-mismatch-accepted

**Header and body disagree, and the request is served.** Severity: medium. The spec says MUST.

Modern Streamable HTTP mirrors the method into `Mcp-Method` so gateways can route and police on it. A server must reject a mismatch with 400 and -32020, or the gateway and the server are enforcing different requests.

Fix: Compare `Mcp-Method`, `Mcp-Name` and `MCP-Protocol-Version` with the body and reject mismatches with HTTP 400 and error -32020.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http#server-validation>

## http/plaintext

**Remote endpoint served over plain HTTP.** Severity: medium. My opinion. The rationale is the argument.

Tool arguments, results and any bearer token cross the network readable. The authorization spec requires HTTPS for everything it touches.

Fix: Serve the endpoint over HTTPS.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization>
