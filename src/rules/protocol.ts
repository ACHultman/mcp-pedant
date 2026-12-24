import { SERVER_INFO_META_KEY, specTypeSchemas } from "@modelcontextprotocol/client";
import { LEGACY_VERSION, MODERN_VERSION, type Evidence, type Json, type ListEvidence } from "../evidence.js";
import { isRecord, type Outcome } from "../wire/types.js";
import { isComplete } from "./behaviour.js";
import { listNames, plural, predates, SDK_DOCS, SPEC, type Hit, type Rule } from "./types.js";

const VERSIONING = `${SPEC}/basic/versioning`;

type WireSchemaName = "ReadResourceResult" | "GetPromptResult" | "DiscoverResult" | "InitializeResult" | "ListToolsResult" | "ListPromptsResult" | "ListResourcesResult" | "ListResourceTemplatesResult" | "CallToolResult";

/** Validate against the official SDK's wire schema: what its own client would accept. */
export function wireProblem(schema: WireSchemaName, value: unknown): string | null {
  const result = specTypeSchemas[schema]["~standard"].validate(value);
  if (result instanceof Promise) return null;
  const issue = result.issues?.[0];
  if (!issue) return null;
  const path = (issue.path ?? []).map((segment) => String(isRecord(segment) ? segment["key"] : segment)).join(".");
  return `${path || "(root)"}: ${issue.message}`;
}

interface ObservedResult {
  label: string;
  result: Json;
}

/** Every result the audit received, labelled by the request that produced it. */
function observedResults(evidence: Evidence): ObservedResult[] {
  const out: ObservedResult[] = [];
  const opening = evidence.primary === "modern" ? evidence.eras.modern.outcome : evidence.eras.legacy.outcome;
  if (opening?.kind === "result") out.push({ label: evidence.primary === "modern" ? "server/discover" : "initialize", result: opening.result });
  const lists: [string, ListEvidence][] = [
    ["tools/list", evidence.lists.tools],
    ["prompts/list", evidence.lists.prompts],
    ["resources/list", evidence.lists.resources],
    ["resources/templates/list", evidence.lists.resourceTemplates],
  ];
  for (const [label, list] of lists) for (const envelope of list.envelopes) out.push({ label, result: envelope });
  for (const [name, probe] of Object.entries(evidence.probes.tools)) {
    for (const outcome of [probe.invalid?.outcome, probe.minimal?.outcome]) {
      if (outcome?.kind === "result") out.push({ label: `tools/call ${name}`, result: outcome.result });
    }
  }
  for (const { subject, outcome } of evidence.probes.resources) if (outcome.kind === "result") out.push({ label: `resources/read ${subject}`, result: outcome.result });
  for (const { subject, outcome } of evidence.probes.prompts) if (outcome.kind === "result") out.push({ label: `prompts/get ${subject}`, result: outcome.result });
  return out;
}

function observedErrors(evidence: Evidence): { label: string; code: number }[] {
  const out: { label: string; code: number }[] = [];
  const add = (label: string, outcome: Outcome | null | undefined): void => {
    if (outcome?.kind === "error") out.push({ label, code: outcome.error.code });
  };
  add("an unknown method", evidence.probes.unknownMethod);
  add("an unknown tool", evidence.probes.unknownTool);
  for (const [label, list] of [["tools/list", evidence.lists.tools], ["prompts/list", evidence.lists.prompts], ["resources/list", evidence.lists.resources]] as const) {
    add(label, list.outcome);
  }
  for (const [name, probe] of Object.entries(evidence.probes.tools)) {
    add(`tools/call ${name}`, probe.invalid?.outcome);
    add(`tools/call ${name}`, probe.minimal?.outcome);
  }
  // The two unknown-name probes are judged by their own rules, which know which code each revision wants.
  for (const { subject, outcome } of evidence.probes.resources) add(`resources/read ${subject}`, outcome);
  for (const { subject, outcome } of evidence.probes.prompts) add(`prompts/get ${subject}`, outcome);
  return out;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function describeOutcome(outcome: Outcome): string {
  switch (outcome.kind) {
    case "result":
      return "a successful result";
    case "error":
      return `error ${String(outcome.error.code)} ("${outcome.error.message.slice(0, 80)}")`;
    case "timeout":
      return "no reply";
    case "closed":
      return `a closed connection (${outcome.detail})`;
    case "http":
      return `HTTP ${String(outcome.http.status)} with no JSON-RPC body`;
  }
}

export const protocolRules: Rule[] = [
  {
    id: "era/legacy-only",
    severity: "low",
    basis: "spec",
    title: "Speaks only the handshake-era protocol",
    rationale: `The current revision is ${MODERN_VERSION}: stateless, no \`initialize\`, version and capabilities on every request. This server answers \`initialize\` and nothing newer. That is still supported, and it is the older of two eras.`,
    ref: VERSIONING,
    fix: "On the TypeScript SDK, move to `@modelcontextprotocol/server` 2.x and serve with `serveStdio` or `createMcpHandler`. Both keep answering legacy clients by default.",
    check: (evidence) =>
      evidence.primary === "legacy" && evidence.eras.modern.status === "unsupported"
        ? [{ message: `\`initialize\` negotiated ${evidence.eras.legacy.negotiatedVersion ?? "a version"}; \`server/discover\` got ${evidence.eras.modern.outcome ? describeOutcome(evidence.eras.modern.outcome) : "nothing"}.` }]
        : [],
  },
  {
    id: "era/modern-only",
    severity: "info",
    basis: "spec",
    title: "Refuses handshake-era clients",
    rationale: "Legacy clients have no fall-forward mechanism: a host that only speaks 2025-11-25 or earlier cannot connect at all. Fine if deliberate.",
    ref: `${VERSIONING}#compatibility-matrix`,
    fix: "Nothing, if you meant it. Otherwise the SDK's `serveStdio` and `createMcpHandler` serve both eras unless given `legacy: 'reject'`.",
    check: (evidence) =>
      evidence.primary === "modern" && evidence.eras.legacy.status === "unsupported"
        ? [{ message: `\`initialize\` got ${evidence.eras.legacy.outcome ? describeOutcome(evidence.eras.legacy.outcome) : "nothing"}.` }]
        : [],
  },
  {
    id: "era/initialize-rejection-unhelpful",
    severity: "low",
    basis: "spec-should",
    title: "Rejects `initialize` without naming the versions it supports",
    rationale: "A modern-only server should name its supported versions in any error it returns to `initialize`. For a legacy client that message is the only diagnostic it will ever show a user.",
    ref: `${VERSIONING}#backward-compatibility-with-initialization-based-versions`,
    cites: [
      {
        quote: "A server that supports only modern versions SHOULD name the protocol versions it supports in any error it returns to an initialize request, on any transport: legacy clients have no fall-forward mechanism, and this message may be the only diagnostic they can surface to users.",
        url: VERSIONING,
      },
    ],
    fix: "Answer `initialize` with an error that lists the supported protocol versions, for example the UnsupportedProtocolVersionError shape.",
    check: (evidence) => {
      const outcome = evidence.eras.legacy.outcome;
      if (evidence.primary !== "modern" || evidence.eras.legacy.status !== "unsupported" || !outcome) return [];
      const text = outcome.kind === "error" ? JSON.stringify(outcome.error) : outcome.kind === "http" ? outcome.body : "";
      return /20\d\d-\d\d-\d\d/.test(text.replace(LEGACY_VERSION, "")) ? [] : [{ message: `\`initialize\` got ${describeOutcome(outcome)}, which names no supported version.` }];
    },
  },
  {
    id: "era/old-legacy-version",
    severity: "low",
    basis: "spec",
    title: "Handshake settles on an older revision than offered",
    rationale: `A server that supports the requested version must answer with it. Offered ${LEGACY_VERSION}, this one answered with something older, so it predates the features of that revision.`,
    ref: "https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle#version-negotiation",
    fix: "Update the SDK the server is built on.",
    check: (evidence) => {
      const negotiated = evidence.eras.legacy.negotiatedVersion;
      return negotiated !== null && negotiated < LEGACY_VERSION ? [{ message: `Offered ${LEGACY_VERSION}, got ${negotiated}.` }] : [];
    },
  },
  {
    id: "era/surface-drift",
    severity: "low",
    basis: "opinion",
    title: "Tool list differs between protocol eras",
    rationale: "Nothing in the spec forbids it. But a tool that exists for one generation of client and not the other is usually an accident, and a hard one to notice from either side.",
    ref: `${SDK_DOCS}/protocol-versions`,
    fix: "Register the same tools whichever era the factory is called for, or document why not.",
    check: (evidence) => {
      const drift = evidence.eraDrift;
      if (!drift) return [];
      const parts: string[] = [];
      if (drift.onlyModern.length > 0) parts.push(`only in ${MODERN_VERSION}: ${listNames(drift.onlyModern)}`);
      if (drift.onlyLegacy.length > 0) parts.push(`only in ${LEGACY_VERSION}: ${listNames(drift.onlyLegacy)}`);
      if (drift.changed.length > 0) parts.push(`defined differently: ${listNames(drift.changed)}`);
      return parts.length > 0 ? [{ message: `${parts.join("; ")}.` }] : [];
    },
  },
  {
    id: "discover/invalid-result",
    severity: "high",
    basis: "spec-must",
    title: "`server/discover` result is malformed",
    rationale: "`server/discover` is mandatory and is how a client learns which versions and capabilities it may use. The schema makes `supportedVersions` and `capabilities` required fields of its result. An empty `supportedVersions` passes the schema and tells the client nothing, so that case is reported on my authority, not the spec's.",
    ref: `${SPEC}/server/discover`,
    cites: [
      { quote: "server/discover lets a client query a server's supported protocol versions, capabilities, and identity before sending any other requests. Servers MUST implement it.", url: `${SPEC}/server/discover` },
      { quote: "This specification defines the authoritative protocol requirements, based on the TypeScript schema in schema.ts.", url: SPEC },
    ],
    fix: "Return `supportedVersions`, `capabilities`, `resultType`, `ttlMs` and `cacheScope`.",
    check: (evidence) => {
      const outcome = evidence.eras.modern.outcome;
      if (evidence.eras.modern.status !== "supported" || outcome?.kind !== "result") return [];
      if (!Array.isArray(outcome.result["supportedVersions"])) return [{ message: "`supportedVersions` is missing." }];
      if (evidence.eras.modern.supportedVersions.length === 0) return [{ message: "`supportedVersions` is empty, so there is no version a client could choose.", basis: "spec" }];
      if (!isRecord(outcome.result["capabilities"])) return [{ message: "`capabilities` is missing." }];
      return [];
    },
  },
  {
    id: "discover/server-info-missing",
    severity: "low",
    basis: "spec-should",
    title: "Server does not identify itself",
    rationale: "Servers should put their name and version in `_meta` on results. It is what shows up in a host's server list and in every bug report about you.",
    ref: `${SPEC}/server/discover#discoverresult`,
    cites: [{ quote: "_meta['io.modelcontextprotocol/serverInfo']: Name and version of the server software. Servers SHOULD include this field.", url: `${SPEC}/server/discover` }],
    fix: "Give the server a real `name` and `version`; the SDK attaches them for you.",
    check: (evidence) => {
      const outcome = evidence.eras.modern.outcome;
      if (evidence.primary !== "modern" || outcome?.kind !== "result") return [];
      const meta = isRecord(outcome.result["_meta"]) ? outcome.result["_meta"] : {};
      const info = meta[SERVER_INFO_META_KEY];
      return isRecord(info) && typeof info["name"] === "string" && typeof info["version"] === "string"
        ? []
        : [{ message: `The discover result has no \`${SERVER_INFO_META_KEY}\` with a name and version.` }];
    },
  },
  {
    id: "protocol/result-type-missing",
    severity: "medium",
    basis: "spec-must",
    title: "Results omit `resultType`",
    rationale: `Every ${MODERN_VERSION} result carries a required \`resultType\`. Clients only excuse its absence for servers of earlier revisions, which this one claims not to be.`,
    ref: `${SPEC}/basic#result-responses`,
    cites: [{ quote: "The result MUST include a resultType field to indicate the type of the result.", url: `${SPEC}/basic` }],
    fix: 'Add `resultType: "complete"` to ordinary results.',
    check: (evidence) => {
      if (evidence.primary !== "modern") return [];
      const missing = unique(observedResults(evidence).filter(({ result }) => typeof result["resultType"] !== "string").map(({ label }) => label));
      return missing.length > 0 ? [{ message: `Missing on ${listNames(missing)}.` }] : [];
    },
  },
  {
    id: "protocol/cache-hints-missing",
    severity: "medium",
    basis: "spec-must",
    title: "Cacheable results carry no caching hints",
    rationale: "`server/discover`, the list results and `resources/read` must include `ttlMs` (>= 0) and `cacheScope`. Without them a client either refetches every time or guesses.",
    ref: `${SPEC}/server/utilities/caching#cacheable-results`,
    cites: [
      { quote: "Servers MUST include caching hints on results with resultType: \"complete\" returned by the following operations:", url: `${SPEC}/server/utilities/caching` },
      { quote: "Servers MUST provide a ttlMs value that is >= 0.", url: `${SPEC}/server/utilities/caching` },
    ],
    fix: 'Return `ttlMs` and `cacheScope` ("public" or "private") on discover, list and `resources/read` results.',
    check: (evidence) => {
      if (evidence.primary !== "modern") return [];
      // Only complete results carry hints; an `input_required` reply is not cacheable.
      const cacheable = observedResults(evidence).filter(({ label, result }) => !label.startsWith("tools/call") && !label.startsWith("prompts/get") && isComplete(result));
      const bad = unique(
        cacheable
          .filter(({ result }) => {
            const ttl = result["ttlMs"];
            return typeof ttl !== "number" || ttl < 0 || (result["cacheScope"] !== "public" && result["cacheScope"] !== "private");
          })
          .map(({ label }) => label),
      );
      return bad.length > 0 ? [{ message: `Missing or invalid on ${listNames(bad)}.` }] : [];
    },
  },
  {
    id: "protocol/invalid-result",
    severity: "high",
    basis: "spec",
    title: "A result does not match the protocol schema",
    rationale: "Checked against the official TypeScript SDK's own wire schemas. If these reject a result, so does every client built on that SDK. The spec calls its schema the source of truth; the verdict here is the SDK's reading of that schema, not a sentence I can quote, so the basis is `spec` and not `spec: MUST`.",
    ref: `${SPEC}/schema`,
    fix: "Return results in the shape the schema defines. The message names the first field that is wrong.",
    check: (evidence) => {
      const hits: Hit[] = [];
      const check = (schema: WireSchemaName, label: string, value: unknown): void => {
        const problem = wireProblem(schema, value);
        // A broken inputSchema has its own rule, which says more about it.
        if (problem && !/^tools\.\d+\.inputSchema/.test(problem)) hits.push({ subject: label, message: problem });
      };
      const legacy = evidence.eras.legacy.outcome;
      if (evidence.primary === "legacy" && legacy?.kind === "result") check("InitializeResult", "initialize", legacy.result);
      const lists: [WireSchemaName, string, string, ListEvidence][] = [
        ["ListToolsResult", "tools/list", "tools", evidence.lists.tools],
        ["ListPromptsResult", "prompts/list", "prompts", evidence.lists.prompts],
        ["ListResourcesResult", "resources/list", "resources", evidence.lists.resources],
        ["ListResourceTemplatesResult", "resources/templates/list", "resourceTemplates", evidence.lists.resourceTemplates],
      ];
      for (const [schema, label, field, list] of lists) {
        const envelope = list.envelopes[0];
        if (list.status !== "ok" || !envelope) continue;
        // Reassemble what was sent: a non-array list field was kept in the envelope.
        check(schema, label, field in envelope ? envelope : { ...envelope, [field]: list.items });
      }
      for (const [name, probe] of Object.entries(evidence.probes.tools)) {
        for (const outcome of [probe.invalid?.outcome, probe.minimal?.outcome]) {
          if (outcome?.kind === "result" && isComplete(outcome.result)) check("CallToolResult", `tools/call ${name}`, outcome.result);
        }
      }
      for (const { subject, outcome } of evidence.probes.resources) {
        if (outcome.kind === "result" && isComplete(outcome.result)) check("ReadResourceResult", `resources/read ${subject}`, outcome.result);
      }
      for (const { subject, outcome } of evidence.probes.prompts) {
        if (outcome.kind === "result" && isComplete(outcome.result)) check("GetPromptResult", `prompts/get ${subject}`, outcome.result);
      }
      const seen = new Set<string>();
      return hits.filter((hit) => !seen.has(hit.subject ?? "") && seen.add(hit.subject ?? ""));
    },
  },
  {
    id: "protocol/list-failed",
    severity: "high",
    basis: "spec-must",
    title: "Declared capability does not answer",
    rationale: "A server that declares a capability must respond to its list request. This one advertised the feature and then failed the first question about it. The MUST was written into 2026-07-28 for tools, prompts and resources. For a server that speaks only an earlier revision, and for `resources/templates/list`, the finding stands on the declared capability alone and is labelled `spec`.",
    ref: `${SPEC}/server/tools#capabilities`,
    cites: [
      { quote: "Servers that declare the tools capability MUST respond to tools/list requests with the set of tools currently available to the requesting client.", url: `${SPEC}/server/tools` },
      { quote: "Servers that declare the prompts capability MUST respond to prompts/list requests with the set of prompts currently available to the requesting client.", url: `${SPEC}/server/prompts` },
      { quote: "Servers that declare the resources capability MUST respond to resources/list requests with the set of resources currently available to the requesting client.", url: `${SPEC}/server/resources` },
    ],
    fix: "Implement the list method, or stop declaring the capability.",
    check: (evidence) => {
      const hits: Hit[] = [];
      for (const [label, list] of [["tools/list", evidence.lists.tools], ["prompts/list", evidence.lists.prompts], ["resources/list", evidence.lists.resources], ["resources/templates/list", evidence.lists.resourceTemplates]] as const) {
        if (list.status !== "error" || !list.outcome) continue;
        // Templates are optional under the resources capability.
        if (label === "resources/templates/list" && list.outcome.kind === "error" && list.outcome.error.code === -32601) continue;
        const quoted = label !== "resources/templates/list" && !predates(evidence, MODERN_VERSION);
        hits.push({ subject: label, message: `Got ${describeOutcome(list.outcome)}.`, ...(quoted ? {} : { basis: "spec" as const }) });
      }
      return hits;
    },
  },
  {
    id: "protocol/unsupported-version-accepted",
    severity: "medium",
    basis: "spec-must",
    title: "Unsupported protocol version is not rejected properly",
    rationale: "A request for a version the server does not implement must get UnsupportedProtocolVersionError (-32022) with `data.supported`. That list is how a client recovers; without it, version skew is a dead end.",
    ref: `${VERSIONING}#protocol-version-negotiation`,
    cites: [
      {
        quote: "If the server does not implement the requested version (whether the version is unknown to the server, or is a known version the server has chosen not to support), it MUST respond with an UnsupportedProtocolVersionError listing the versions it does support:",
        url: VERSIONING,
      },
      {
        quote: "it MUST respond with 400 Bad Request and an UnsupportedProtocolVersionError listing its supported versions.",
        url: `${SPEC}/basic/transports/streamable-http`,
      },
    ],
    fix: "Reject unknown versions with code -32022 and `data: { supported: [...], requested }`. On HTTP the status must be 400.",
    check: (evidence) => {
      const outcome = evidence.probes.unsupportedVersion;
      if (!outcome) return [];
      const ok = outcome.kind === "error" && outcome.error.code === -32022 && isRecord(outcome.error.data) && Array.isArray(outcome.error.data["supported"]);
      if (!ok) return [{ message: `A request for protocol version 1900-01-01 got ${describeOutcome(outcome)}.` }];
      if (outcome.http && outcome.http.status !== 400) return [{ message: `Right error, wrong status: HTTP ${String(outcome.http.status)} instead of 400.`, severity: "low" }];
      return [];
    },
  },
  {
    id: "protocol/unknown-method",
    severity: "low",
    basis: "spec",
    title: "Unknown method is not answered with -32601",
    rationale: "JSON-RPC reserves -32601 for a method that does not exist, and clients use it to tell an old server from a broken one. Modern Streamable HTTP also requires status 404.",
    ref: `${SPEC}/basic/transports/streamable-http#protocol-version-header`,
    cites: [
      {
        quote: "If the server does not implement the requested RPC method, it MUST respond with 404 Not Found and a JSON-RPC error with code -32601 (Method not found).",
        url: `${SPEC}/basic/transports/streamable-http`,
      },
    ],
    fix: "Return `-32601 Method not found` for methods you do not implement.",
    check: (evidence) => {
      const outcome = evidence.probes.unknownMethod;
      if (!outcome) return [];
      if (outcome.kind !== "error" || outcome.error.code !== -32601) return [{ message: `A made-up method got ${describeOutcome(outcome)}.` }];
      if (evidence.primary === "modern" && outcome.http && outcome.http.status !== 404) {
        return [{ message: `Right error, wrong status: HTTP ${String(outcome.http.status)} instead of 404.` }];
      }
      return [];
    },
  },
  {
    id: "protocol/reserved-error-code",
    severity: "medium",
    basis: "spec-must",
    title: "Uses an error code reserved by the specification",
    rationale: "-32020 to -32099 belong to the MCP specification, and only -32020, -32021 and -32022 are defined. Clients are entitled to act on those meanings. Codes retired by earlier revisions must not be emitted either. The reservation was made in 2026-07-28. A server that speaks only an earlier revision is not bound by it, so there the finding is low and labelled `spec`: the collision is real, the MUST is not theirs.",
    ref: `${SPEC}/basic#error-codes`,
    cites: [
      {
        quote: "Implementations MUST NOT emit any code from this sub-range that is not defined by this specification and MUST use defined codes only with their specified meanings.",
        url: `${SPEC}/basic`,
      },
      { quote: "Codes defined by earlier protocol versions remain reserved and will not be reused. Implementations of this protocol version MUST NOT emit these codes:", url: `${SPEC}/basic` },
    ],
    fix: "Use a standard JSON-RPC code, or allocate application codes outside -32768 to -32000.",
    check: (evidence) => {
      const defined = new Set([-32020, -32021, -32022]);
      const retired = new Set(evidence.primary === "modern" ? [-32002, -32042] : []);
      const bad = observedErrors(evidence).filter(({ code }) => (code <= -32020 && code >= -32099 && !defined.has(code) && !(evidence.primary === "legacy" && code === -32042)) || retired.has(code));
      if (bad.length === 0) return [];
      const message = `${plural(bad.length, "reply", "replies")}: ${unique(bad.map(({ label, code }) => `${String(code)} for ${label}`)).join("; ")}.`;
      return evidence.primary === "legacy" ? [{ message: `${message} This server speaks a revision older than the reservation.`, severity: "low", basis: "spec" }] : [{ message }];
    },
  },
  {
    id: "resource/read-failed",
    severity: "medium",
    basis: "opinion",
    title: "A listed resource cannot be read",
    rationale: "`resources/list` is a menu. I read the first few items on it, with the URIs the server itself gave me, and one did not come back. A host that shows this resource to a user is showing a dead link.",
    ref: `${SPEC}/server/resources#reading-resources`,
    fix: "Make every listed resource readable, or stop listing the ones that are not.",
    check: (evidence) =>
      evidence.probes.resources.filter(({ outcome }) => outcome.kind !== "result").map(({ subject, outcome }) => ({ subject, message: `\`resources/read\` got ${describeOutcome(outcome)}.` })),
  },
  {
    id: "resource/unknown-uri-not-error",
    severity: "medium",
    basis: "spec-must",
    title: "A resource that does not exist is not reported as -32602",
    rationale: "A read of a URI the server does not have must fail with -32602, and must not come back as an empty `contents`: empty is also what a real, empty resource looks like. Revisions before 2026-07-28 asked for -32002 and only as a SHOULD, so a server that speaks only those is held to less: any error will do, and an empty result is a low opinion. A result with content is not judged at all. Some servers answer every URI on purpose.",
    ref: `${SPEC}/server/resources#error-handling`,
    cites: [
      { quote: "If the requested resource does not exist, servers MUST return a JSON-RPC error with code -32602 (Invalid Params).", url: `${SPEC}/server/resources` },
      { quote: "Servers MUST NOT return an empty contents array for a non-existent resource.", url: `${SPEC}/server/resources` },
    ],
    fix: "Answer `resources/read` for an unknown URI with JSON-RPC error -32602.",
    check: (evidence) => {
      const outcome = evidence.probes.unknownResource;
      if (!outcome) return [];
      const legacy = predates(evidence, MODERN_VERSION);
      if (outcome.kind === "result") {
        const contents = outcome.result["contents"];
        if (!isComplete(outcome.result) || (Array.isArray(contents) && contents.length > 0)) return [];
        const message = "A read of `mcp-pedant://no-such-resource` returned a result with no contents.";
        return legacy ? [{ message, severity: "low", basis: "opinion" }] : [{ message }];
      }
      if (outcome.kind !== "error" || legacy || outcome.error.code === -32602) return [];
      return [{ message: `A read of \`mcp-pedant://no-such-resource\` got error ${String(outcome.error.code)}, not -32602.` }];
    },
  },
  {
    id: "prompt/get-failed",
    severity: "medium",
    basis: "opinion",
    title: "A listed prompt cannot be fetched",
    rationale: "I fetch each of the first few listed prompts that need no arguments, by the name the server listed. One that fails is a menu item that does nothing when picked.",
    ref: `${SPEC}/server/prompts#getting-a-prompt`,
    fix: "Make `prompts/get` work for every prompt in `prompts/list`. If the prompt needs an argument, mark it `required`.",
    check: (evidence) =>
      evidence.probes.prompts.filter(({ outcome }) => outcome.kind !== "result").map(({ subject, outcome }) => ({ subject, message: `\`prompts/get\` got ${describeOutcome(outcome)}.` })),
  },
  {
    id: "prompt/unknown-name-not-error",
    severity: "low",
    basis: "spec-should",
    title: "An unknown prompt name is not answered with -32602",
    rationale: "Servers should answer an invalid prompt name with JSON-RPC error -32602. A result, or some other code, leaves a client unable to tell a typo from a server fault.",
    ref: `${SPEC}/server/prompts#error-handling`,
    cites: [
      { quote: "Servers SHOULD return standard JSON-RPC errors for common failure cases:", url: `${SPEC}/server/prompts` },
      { quote: "Invalid prompt name: -32602 (Invalid params)", url: `${SPEC}/server/prompts` },
    ],
    fix: "Answer `prompts/get` for a name you do not list with JSON-RPC error -32602.",
    check: (evidence) => {
      const outcome = evidence.probes.unknownPrompt;
      if (!outcome) return [];
      if (outcome.kind === "result") return isComplete(outcome.result) ? [{ message: "A get of a prompt that does not exist returned a result." }] : [];
      if (outcome.kind === "error" && outcome.error.code !== -32602) return [{ message: `A get of a prompt that does not exist got error ${String(outcome.error.code)}, not -32602.` }];
      return [];
    },
  },
  {
    id: "server/instructions-missing",
    severity: "info",
    basis: "opinion",
    title: "No server instructions",
    rationale: "`instructions` is where a server says how its tools fit together: what to call first, what not to combine. Tool descriptions cannot do that job one tool at a time.",
    ref: `${SPEC}/server/discover#discoverresult`,
    fix: "Add a short `instructions` string covering workflow across tools. Do not repeat the tool descriptions.",
    check: (evidence) => (evidence.server.instructions === null || evidence.server.instructions.trim().length === 0 ? [{ message: "The server returned no `instructions`." }] : []),
  },
  {
    id: "prompt/description-missing",
    severity: "low",
    basis: "opinion",
    title: "Prompt has no description",
    rationale: "Prompts are picked by people from a menu. A prompt with only a name is a menu item nobody can evaluate.",
    ref: `${SPEC}/server/prompts#prompt`,
    fix: "Describe what the prompt produces and when it is the right one.",
    check: (evidence) =>
      evidence.lists.prompts.items
        .filter((prompt) => typeof prompt["description"] !== "string" || prompt["description"].trim().length === 0)
        .map((prompt) => ({ subject: typeof prompt["name"] === "string" ? prompt["name"] : "(unnamed)", message: "No description." })),
  },
  {
    id: "resource/description-missing",
    severity: "info",
    basis: "opinion",
    title: "Resource has no description",
    rationale: "A URI and a name rarely say what a resource contains or whether it is worth reading.",
    ref: `${SPEC}/server/resources#resource`,
    fix: "Describe what the resource contains.",
    check: (evidence) =>
      [...evidence.lists.resources.items, ...evidence.lists.resourceTemplates.items]
        .filter((resource) => typeof resource["description"] !== "string" || resource["description"].trim().length === 0)
        .map((resource) => ({ subject: typeof resource["name"] === "string" ? resource["name"] : "(unnamed)", message: "No description." })),
  },
];
