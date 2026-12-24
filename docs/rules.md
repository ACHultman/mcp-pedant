# Rules

Generated from `src/rules` by `npm run docs:rules`. Do not edit by hand.

Rule ids are stable: they are what `--disable` and the config file refer to.
A rule whose basis is the spec's MUST or SHOULD quotes the sentence it relies on. `npm run check:refs` fetches each cited page and fails if a quote is no longer there, or if a reference has gone dead.
A finding can carry a weaker basis than its rule when the server speaks only a revision that predates the sentence. The rule's text says when.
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
| [`protocol/invalid-result`](#protocolinvalid-result) | high | spec |
| [`protocol/list-failed`](#protocollist-failed) | high | spec-must |
| [`protocol/unsupported-version-accepted`](#protocolunsupported-version-accepted) | medium | spec-must |
| [`protocol/unknown-method`](#protocolunknown-method) | low | spec |
| [`protocol/reserved-error-code`](#protocolreserved-error-code) | medium | spec-must |
| [`resource/read-failed`](#resourceread-failed) | medium | opinion |
| [`resource/unknown-uri-not-error`](#resourceunknown-uri-not-error) | medium | spec-must |
| [`prompt/get-failed`](#promptget-failed) | medium | opinion |
| [`prompt/unknown-name-not-error`](#promptunknown-name-not-error) | low | spec-should |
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

> A server that supports only modern versions SHOULD name the protocol versions it supports in any error it returns to an initialize request, on any transport: legacy clients have no fall-forward mechanism, and this message may be the only diagnostic they can surface to users.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning>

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

`server/discover` is mandatory and is how a client learns which versions and capabilities it may use. The schema makes `supportedVersions` and `capabilities` required fields of its result. An empty `supportedVersions` passes the schema and tells the client nothing, so that case is reported on my authority, not the spec's.

> server/discover lets a client query a server's supported protocol versions, capabilities, and identity before sending any other requests. Servers MUST implement it.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/discover>

> This specification defines the authoritative protocol requirements, based on the TypeScript schema in schema.ts.
>
> <https://modelcontextprotocol.io/specification/2026-07-28>

Fix: Return `supportedVersions`, `capabilities`, `resultType`, `ttlMs` and `cacheScope`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/discover>

## discover/server-info-missing

**Server does not identify itself.** Severity: low. The spec says SHOULD.

Servers should put their name and version in `_meta` on results. It is what shows up in a host's server list and in every bug report about you.

> _meta['io.modelcontextprotocol/serverInfo']: Name and version of the server software. Servers SHOULD include this field.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/discover>

Fix: Give the server a real `name` and `version`; the SDK attaches them for you.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/discover#discoverresult>

## protocol/result-type-missing

**Results omit `resultType`.** Severity: medium. The spec says MUST.

Every 2026-07-28 result carries a required `resultType`. Clients only excuse its absence for servers of earlier revisions, which this one claims not to be.

> The result MUST include a resultType field to indicate the type of the result.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic>

Fix: Add `resultType: "complete"` to ordinary results.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic#result-responses>

## protocol/cache-hints-missing

**Cacheable results carry no caching hints.** Severity: medium. The spec says MUST.

`server/discover`, the list results and `resources/read` must include `ttlMs` (>= 0) and `cacheScope`. Without them a client either refetches every time or guesses.

> Servers MUST include caching hints on results with resultType: "complete" returned by the following operations:
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching>

> Servers MUST provide a ttlMs value that is >= 0.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching>

Fix: Return `ttlMs` and `cacheScope` ("public" or "private") on discover, list and `resources/read` results.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching#cacheable-results>

## protocol/invalid-result

**A result does not match the protocol schema.** Severity: high. The spec states the fact; that it deserves a finding is my call.

Checked against the official TypeScript SDK's own wire schemas. If these reject a result, so does every client built on that SDK. The spec calls its schema the source of truth; the verdict here is the SDK's reading of that schema, not a sentence I can quote, so the basis is `spec` and not `spec: MUST`.

Fix: Return results in the shape the schema defines. The message names the first field that is wrong.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/schema>

## protocol/list-failed

**Declared capability does not answer.** Severity: high. The spec says MUST.

A server that declares a capability must respond to its list request. This one advertised the feature and then failed the first question about it. The MUST was written into 2026-07-28 for tools, prompts and resources. For a server that speaks only an earlier revision, and for `resources/templates/list`, the finding stands on the declared capability alone and is labelled `spec`.

> Servers that declare the tools capability MUST respond to tools/list requests with the set of tools currently available to the requesting client.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

> Servers that declare the prompts capability MUST respond to prompts/list requests with the set of prompts currently available to the requesting client.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/prompts>

> Servers that declare the resources capability MUST respond to resources/list requests with the set of resources currently available to the requesting client.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/resources>

Fix: Implement the list method, or stop declaring the capability.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#capabilities>

## protocol/unsupported-version-accepted

**Unsupported protocol version is not rejected properly.** Severity: medium. The spec says MUST.

A request for a version the server does not implement must get UnsupportedProtocolVersionError (-32022) with `data.supported`. That list is how a client recovers; without it, version skew is a dead end.

> If the server does not implement the requested version (whether the version is unknown to the server, or is a known version the server has chosen not to support), it MUST respond with an UnsupportedProtocolVersionError listing the versions it does support:
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning>

> it MUST respond with 400 Bad Request and an UnsupportedProtocolVersionError listing its supported versions.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http>

Fix: Reject unknown versions with code -32022 and `data: { supported: [...], requested }`. On HTTP the status must be 400.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning#protocol-version-negotiation>

## protocol/unknown-method

**Unknown method is not answered with -32601.** Severity: low. The spec states the fact; that it deserves a finding is my call.

JSON-RPC reserves -32601 for a method that does not exist, and clients use it to tell an old server from a broken one. Modern Streamable HTTP also requires status 404.

> If the server does not implement the requested RPC method, it MUST respond with 404 Not Found and a JSON-RPC error with code -32601 (Method not found).
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http>

Fix: Return `-32601 Method not found` for methods you do not implement.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http#protocol-version-header>

## protocol/reserved-error-code

**Uses an error code reserved by the specification.** Severity: medium. The spec says MUST.

-32020 to -32099 belong to the MCP specification, and only -32020, -32021 and -32022 are defined. Clients are entitled to act on those meanings. Codes retired by earlier revisions must not be emitted either. The reservation was made in 2026-07-28. A server that speaks only an earlier revision is not bound by it, so there the finding is low and labelled `spec`: the collision is real, the MUST is not theirs.

> Implementations MUST NOT emit any code from this sub-range that is not defined by this specification and MUST use defined codes only with their specified meanings.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic>

> Codes defined by earlier protocol versions remain reserved and will not be reused. Implementations of this protocol version MUST NOT emit these codes:
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic>

Fix: Use a standard JSON-RPC code, or allocate application codes outside -32768 to -32000.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic#error-codes>

## resource/read-failed

**A listed resource cannot be read.** Severity: medium. My opinion. The rationale is the argument.

`resources/list` is a menu. I read the first few items on it, with the URIs the server itself gave me, and one did not come back. A host that shows this resource to a user is showing a dead link.

Fix: Make every listed resource readable, or stop listing the ones that are not.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/resources#reading-resources>

## resource/unknown-uri-not-error

**A resource that does not exist is not reported as -32602.** Severity: medium. The spec says MUST.

A read of a URI the server does not have must fail with -32602, and must not come back as an empty `contents`: empty is also what a real, empty resource looks like. Revisions before 2026-07-28 asked for -32002 and only as a SHOULD, so a server that speaks only those is held to less: any error will do, and an empty result is a low opinion. A result with content is not judged at all. Some servers answer every URI on purpose.

> If the requested resource does not exist, servers MUST return a JSON-RPC error with code -32602 (Invalid Params).
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/resources>

> Servers MUST NOT return an empty contents array for a non-existent resource.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/resources>

Fix: Answer `resources/read` for an unknown URI with JSON-RPC error -32602.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/resources#error-handling>

## prompt/get-failed

**A listed prompt cannot be fetched.** Severity: medium. My opinion. The rationale is the argument.

I fetch each of the first few listed prompts that need no arguments, by the name the server listed. One that fails is a menu item that does nothing when picked.

Fix: Make `prompts/get` work for every prompt in `prompts/list`. If the prompt needs an argument, mark it `required`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/prompts#getting-a-prompt>

## prompt/unknown-name-not-error

**An unknown prompt name is not answered with -32602.** Severity: low. The spec says SHOULD.

Servers should answer an invalid prompt name with JSON-RPC error -32602. A result, or some other code, leaves a client unable to tell a typo from a server fault.

> Servers SHOULD return standard JSON-RPC errors for common failure cases:
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/prompts>

> Invalid prompt name: -32602 (Invalid params)
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/prompts>

Fix: Answer `prompts/get` for a name you do not list with JSON-RPC error -32602.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/prompts#error-handling>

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

Names should be 1 to 128 characters from A-Z, a-z, 0-9, underscore, hyphen and dot. Hosts build identifiers and HTTP headers out of them. The guidance dates from 2025-11-25; on a server that speaks only an older revision this is labelled opinion.

> Tool names SHOULD be between 1 and 128 characters in length (inclusive).
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

> The following SHOULD be the only allowed characters: uppercase and lowercase ASCII letters (A-Z, a-z), digits (0-9), underscore (_), hyphen (-), and dot (.)
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

Fix: Rename the tool using only letters, digits, `_`, `-` and `.`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#tool-names>

## tool/name-duplicate

**Two tools share a name.** Severity: high. The spec says SHOULD.

The name is the only thing `tools/call` has to go on. With a duplicate, one of the two can never be called.

> Tool names SHOULD be unique within a server.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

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

A property's `description` is the only documentation the model gets for that argument. The SDK docs say as much. Nested properties count: the model writes `edits[].newText` with the same care, or lack of it, as `path`.

Fix: Describe each parameter: format, units, an example. With Zod, `.describe()` carries through to the schema.

Reference: <https://ts.sdk.modelcontextprotocol.io/v2/servers/tools>

## tool/annotations-missing

**Tool declares no behaviour hints.** Severity: medium. The spec states the fact; that it deserves a finding is my call.

With no annotations a client must assume the defaults: not read-only, destructive, open-world. A careful host will ask the user to confirm every call, and a careless one cannot tell your search tool from your delete tool. Annotations arrived in 2025-03-26. A server that negotiated something older could not have declared them, so there the label is opinion: today's hosts still assume the worst.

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

`inputSchema` must be a valid JSON Schema, and the `Tool` type in the schema fixes its `type` to `"object"`. Clients that validate arguments will refuse the tool, and the ones that do not will send it anything.

> MUST be a valid JSON Schema object (not null)
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

> Schemas MUST be valid according to their declared or default dialect
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic>

Fix: Make `inputSchema` a valid schema with `"type": "object"`. For no parameters: `{ "type": "object", "additionalProperties": false }`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#tool>

## tool/required-undefined

**`required` names a property the schema does not define.** Severity: medium. My opinion. The rationale is the argument.

The model is told an argument is mandatory and given no type, description or name to find it by. This is nearly always a rename that missed a line.

Fix: Define the property, or remove it from `required`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#tool>

## tools/inputs-unbounded

**Free-text and array inputs with no declared bounds.** Severity: low. My opinion. The rationale is the argument.

The spec says servers must validate tool input; it does not say the limits have to be declared, and that part is mine. A limit that exists only in the handler is one the model discovers by hitting it; a limit that exists nowhere is a model pasting a whole file into `query`. I only look at arrays and at strings whose name or description says free text (`query`, `content`, a description asking for a sentence), at any depth the schema nests them, and report once per server: it is a habit, not a list of bugs.

Fix: Declare `maxLength` on the strings and `maxItems` on the arrays, with the limits the handler already enforces.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#security-considerations>

## tool/secret-argument

**Tool takes a credential as an argument.** Severity: medium. My opinion. The rationale is the argument.

Tool arguments are written by the model. A secret passed this way has been through the model's context, the transcript and whatever logs the host keeps before the server sees it.

Fix: Take credentials from the server's environment or configuration, or through the transport's authorization, never from tool arguments.

Reference: <https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices>

## tool/x-mcp-header-invalid

**`x-mcp-header` annotation breaks its constraints.** Severity: medium. The spec says MUST.

Clients on Streamable HTTP must reject a tool whose `x-mcp-header` is malformed. The tool disappears from `tools/list` for them and nobody is told why. Mirroring a credential into a header is a SHOULD NOT, and is reported as low on that basis when it is the only problem.

> MUST match HTTP field-name token syntax (1*tchar, RFC 9110 Section 5.1)
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

> MUST be case-insensitively unique among all x-mcp-header values in the inputSchema
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

> MUST only be applied to parameters with primitive types (integer, string, boolean). Parameters with type number are not permitted.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

> Clients using the Streamable HTTP transport MUST reject tool definitions where any x-mcp-header value violates these constraints.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

> Server developers SHOULD NOT mark sensitive parameters (passwords, API keys, tokens, PII) with x-mcp-header, as header values are visible to network intermediaries.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

Fix: Use a unique, valid header token on a string, integer or boolean property reachable only through `properties`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#x-mcp-header>

## tool/no-params-open-schema

**Parameterless tool accepts any object.** Severity: info. The spec states the fact; that it deserves a finding is my call.

For a tool with no parameters the spec recommends `additionalProperties: false`, so arguments sent by mistake are rejected instead of ignored.

> { "type": "object", "additionalProperties": false } - Recommended: explicitly accepts only empty objects
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

Fix: Use `{ "type": "object", "additionalProperties": false }`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#tool>

## tools/order-unstable

**`tools/list` order changes between calls.** Severity: low. The spec says SHOULD.

Servers should return tools in a deterministic order. Tool definitions sit at the front of the model's context, and a reshuffle invalidates the prompt cache for everything after them. The sentence was added in 2026-07-28; on a server that speaks only an older revision the argument is the same and the label is opinion.

> Servers SHOULD return tools in a deterministic order (i.e., the same ordering across requests when the underlying set of tools has not changed).
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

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

> Protocol Errors indicate issues with the request structure itself that models are less likely to be able to fix:
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

Fix: Return a JSON-RPC error (-32602) when the tool name is not registered.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#error-handling>

## call/validation-as-protocol-error

**Invalid arguments rejected with a protocol error.** Severity: medium. The spec states the fact; that it deserves a finding is my call.

Input validation failures are tool execution errors: a result with `isError: true` and a message the model can act on. A JSON-RPC error goes to the host, and the model never learns what it got wrong. The spec has said so since 2025-11-25. Before that it listed "invalid arguments" under protocol errors, so a server that negotiated an older revision gets this as a low opinion.

> Tool Execution Errors contain actionable feedback that language models can use to self-correct and retry with adjusted parameters:
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

> Input validation errors (e.g., date in wrong format, value out of range)
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

Fix: Return `{ isError: true, content: [{ type: "text", text: "what was wrong and what would be right" }] }`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#error-handling>

## call/invalid-input-accepted

**Arguments the schema forbids were accepted.** Severity: medium. The spec says MUST.

Servers must validate all tool inputs. The arguments I sent fail the tool's own `inputSchema`, and the call succeeded anyway. The spec's sentence is a four-word list item and does not name the schema; I read "validate" as at least "against what you published". An extra property that a schema forbids and a handler ignores is reported as low and `spec`: nothing wrong was acted on.

> Servers MUST: Validate all tool inputs
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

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

> Servers MUST provide structured results that conform to this schema.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

Fix: Return `structuredContent` that validates against `outputSchema`, or correct the schema.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/server/tools#output-schema>

## call/structured-without-text

**Structured content with no text fallback.** Severity: low. The spec says SHOULD.

For backwards compatibility a tool that returns `structuredContent` should also return the serialized JSON in a text block. Clients that predate structured output show the user nothing otherwise.

> For backwards compatibility, a tool that returns structured content SHOULD also return the serialized JSON in a TextContent block.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/server/tools>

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

> The server MUST NOT write anything to its stdout that is not a valid MCP message.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio>

Fix: Send logs to stderr. In Node that is `console.error`; `console.log` is the usual culprit.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio>

## stdio/no-exit-on-eof

**Does not exit when stdin closes.** Severity: low. The spec says SHOULD.

Closing stdin is the transport's shutdown signal and the only portable one. A server that ignores it has to be killed, and anything it was flushing is lost. The SHOULD on servers is new in 2026-07-28. Earlier revisions only told the client to close stdin and wait, so for a server that speaks only those the label is `spec`.

> Servers SHOULD exit promptly when their standard input is closed or reads return end-of-file. This is the primary graceful-shutdown signal and the only portable one, so honoring it reduces the need for forced termination.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio>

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

> Servers MUST validate the Origin header on all incoming connections to prevent DNS rebinding attacks.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http>

> If the Origin header is present and invalid, servers MUST respond with HTTP 403 Forbidden.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http>

Fix: Reject unrecognised origins with 403. The SDK's framework adapters do this for localhost binds; on a bare handler use `originValidationResponse` or `localhostOriginValidation`.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http#security-%26-endpoint>

## http/header-mismatch-accepted

**Header and body disagree, and the request is served.** Severity: medium. The spec says MUST.

Modern Streamable HTTP mirrors the method into `Mcp-Method` so gateways can route and police on it. A server must reject a mismatch with 400 and -32020, or the gateway and the server are enforcing different requests.

> Servers that process the request body MUST reject requests where the values specified in the headers do not match the corresponding values in the request body.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http>

> When rejecting a request due to header validation failure, servers MUST return HTTP status 400 Bad Request and MUST include a JSON-RPC error response using the following error code:
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http>

Fix: Compare `Mcp-Method`, `Mcp-Name` and `MCP-Protocol-Version` with the body and reject mismatches with HTTP 400 and error -32020.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http#server-validation>

## http/plaintext

**Remote endpoint served over plain HTTP.** Severity: medium. My opinion. The rationale is the argument.

Tool arguments, results and any bearer token cross the network readable. The spec requires HTTPS of authorization server endpoints and never says it of the MCP endpoint itself, which is why this is an opinion.

> All authorization server endpoints MUST be served over HTTPS.
>
> <https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations>

Fix: Serve the endpoint over HTTPS.

Reference: <https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations#communication-security>
