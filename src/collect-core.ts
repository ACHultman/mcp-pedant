import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
  SERVER_INFO_META_KEY,
} from "@modelcontextprotocol/client";
import {
  emptyList,
  LEGACY_VERSION,
  MODERN_VERSION,
  type EraName,
  type Evidence,
  type FetchProbe,
  type HttpEvidence,
  type Json,
  type LegacyEra,
  type ListEvidence,
  type ModernEra,
  type ProbeLevel,
  type ToolProbe,
} from "./evidence.js";
import { acceptsEmptyObject, buildInvalidArgs, requiredOf } from "./schema.js";
import { HttpWire, type FetchLike } from "./wire/http.js";
import type { InheritEnv } from "./wire/stdio.js";
import { isRecord, type Outcome, type Wire } from "./wire/types.js";
import { VERSION } from "./version.js";

export type Target =
  | { kind: "stdio"; command: string; args: string[]; env?: Record<string, string>; inheritEnv?: InheritEnv; cwd?: string }
  | {
      kind: "http";
      url: string;
      headers?: Record<string, string>;
      fetch?: FetchLike;
      /**
       * Leave out the request that carries a hostile `Origin`. For a client
       * that cannot choose its own: a browser sets `Origin` itself, so the
       * probe would test nothing and the record would say it had.
       */
      skipOriginProbe?: boolean;
    };

/** Opens a connection to a target. Passed in, so this file needs nothing a browser lacks. */
export type WireFactory = (target: Target) => Wire;

export interface CollectOptions {
  level: ProbeLevel;
  /** Deadline for an ordinary request. */
  timeoutMs: number;
  /** Deadline for the first reply from a freshly started server. */
  startupTimeoutMs: number;
  /** Total time allowed for per-tool probes. Tools past the budget are skipped and reported. */
  budgetMs: number;
  onProgress?: (message: string) => void;
}

export const DEFAULT_OPTIONS: CollectOptions = {
  level: "safe",
  timeoutMs: 10_000,
  startupTimeoutMs: 30_000,
  budgetMs: 120_000,
};

const CLIENT_INFO = { name: "mcp-pedant", version: VERSION };
const UNKNOWN_METHOD = "mcp-pedant/no-such-method";
const UNKNOWN_TOOL = "mcp_pedant_no_such_tool";
const BOGUS_VERSION = "1900-01-01";
const HOSTILE_ORIGIN = "https://mcp-pedant.invalid";
const UNKNOWN_RESOURCE = "mcp-pedant://no-such-resource";
const UNKNOWN_PROMPT = "mcp_pedant_no_such_prompt";
const MAX_PAGES = 20;
/** Reads and gets are cheap and repeatable, but a server may list thousands. A few say what all would. */
const MAX_RESOURCE_READS = 3;
const MAX_PROMPT_GETS = 5;
const PACKAGE_RUNNERS = new Set(["npx", "pnpx", "pnpm", "yarn", "bunx", "uvx", "uv", "pipx", "docker", "deno"]);

interface Session {
  era: EraName;
  wire: Wire;
  request(method: string, params?: Json, name?: string, extraHeaders?: Record<string, string>): Promise<Outcome>;
}

function modernMeta(version: string): Json {
  return {
    [PROTOCOL_VERSION_META_KEY]: version,
    [CLIENT_INFO_META_KEY]: CLIENT_INFO,
    [CLIENT_CAPABILITIES_META_KEY]: {},
  };
}

/** Base64 of the UTF-8 bytes, without `Buffer`: this file also runs in a browser. */
function base64(value: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The last path segment, with either separator. `node:path` is not available in a browser. */
function commandName(command: string): string {
  return command.split(/[\\/]/).pop() ?? command;
}

/** Header-safe as is, or wrapped in the transport's Base64 sentinel. */
function headerValue(value: string): string {
  const plain = /^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(value) && !(value.startsWith("=?base64?") && value.endsWith("?="));
  return plain ? value : `=?base64?${base64(value)}?=`;
}

function modernHeaders(version: string, method: string, name?: string): Record<string, string> {
  const headers: Record<string, string> = { "mcp-protocol-version": version, "mcp-method": method };
  if (name !== undefined) headers["mcp-name"] = headerValue(name);
  return headers;
}

function modernSession(wire: Wire, version: string, timeoutMs: number): Session {
  return {
    era: "modern",
    wire,
    request: (method, params, name, extraHeaders) =>
      wire.request(
        method,
        { ...params, _meta: modernMeta(version) },
        { timeoutMs, headers: { ...modernHeaders(version, method, name), ...extraHeaders } },
      ),
  };
}

function legacySession(wire: Wire, headers: Record<string, string>, timeoutMs: number): Session {
  return {
    era: "legacy",
    wire,
    request: (method, params, _name, extraHeaders) => wire.request(method, params, { timeoutMs, headers: { ...headers, ...extraHeaders } }),
  };
}

function versionsIn(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

interface ModernOpen {
  era: ModernEra;
  session: Session | null;
}

async function openModern(wire: Wire, firstTimeoutMs: number, timeoutMs: number): Promise<ModernOpen> {
  const discover = (version: string): Promise<Outcome> =>
    wire.request("server/discover", { _meta: modernMeta(version) }, { timeoutMs: firstTimeoutMs, headers: modernHeaders(version, "server/discover") });

  let version = MODERN_VERSION;
  let outcome = await discover(version);
  if (outcome.kind === "error" && outcome.error.code === -32022 && isRecord(outcome.error.data)) {
    // A modern server that speaks some other modern revision. Use the newest it offers.
    const offered = versionsIn(outcome.error.data["supported"]).filter((entry) => entry >= "2026-").sort();
    const newest = offered.at(-1);
    if (newest !== undefined) {
      version = newest;
      outcome = await discover(version);
    }
  }
  if (outcome.kind === "result") {
    const supportedVersions = versionsIn(outcome.result["supportedVersions"]);
    return {
      era: { status: "supported", outcome, version, supportedVersions },
      session: modernSession(wire, version, timeoutMs),
    };
  }
  return { era: { status: "unsupported", outcome, version: null, supportedVersions: [] }, session: null };
}

interface LegacyOpen {
  era: LegacyEra;
  session: Session | null;
  sessionHeaders: Record<string, string>;
}

async function openLegacy(wire: Wire, firstTimeoutMs: number, timeoutMs: number, extraHeaders?: Record<string, string>): Promise<LegacyOpen> {
  const outcome = await wire.request(
    "initialize",
    { protocolVersion: LEGACY_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
    { timeoutMs: firstTimeoutMs, ...(extraHeaders ? { headers: extraHeaders } : {}) },
  );
  const negotiated = outcome.kind === "result" && typeof outcome.result["protocolVersion"] === "string" ? outcome.result["protocolVersion"] : null;
  if (outcome.kind !== "result" || negotiated === null) {
    return {
      era: { status: "unsupported", outcome, requestedVersion: LEGACY_VERSION, negotiatedVersion: null },
      session: null,
      sessionHeaders: {},
    };
  }
  const sessionHeaders: Record<string, string> = { "mcp-protocol-version": negotiated };
  const sessionId = outcome.http?.headers["mcp-session-id"];
  if (sessionId !== undefined) sessionHeaders["mcp-session-id"] = sessionId;
  await wire.notify("notifications/initialized", undefined, { headers: sessionHeaders });
  return {
    era: { status: "supported", outcome, requestedVersion: LEGACY_VERSION, negotiatedVersion: negotiated },
    session: legacySession(wire, sessionHeaders, timeoutMs),
    sessionHeaders,
  };
}

async function readList(session: Session, method: string, field: string): Promise<ListEvidence> {
  const list: ListEvidence = { status: "ok", items: [], envelopes: [], truncated: false };
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const outcome = await session.request(method, cursor === undefined ? {} : { cursor });
    if (outcome.kind !== "result") {
      list.status = "error";
      list.outcome = outcome;
      return list;
    }
    const { [field]: items, ...envelope } = outcome.result;
    list.envelopes.push(envelope);
    if (Array.isArray(items)) list.items.push(...items.filter(isRecord));
    else list.envelopes[list.envelopes.length - 1] = { ...envelope, [field]: items ?? null };
    const next = outcome.result["nextCursor"];
    if (typeof next !== "string" || next.length === 0) return list;
    cursor = next;
  }
  list.truncated = true;
  return list;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function toolName(tool: Json): string {
  return typeof tool["name"] === "string" ? tool["name"] : "";
}

function driftBetween(modern: Json[], legacy: Json[]): Evidence["eraDrift"] {
  const fingerprint = (tool: Json): string =>
    stable({ d: tool["description"], i: tool["inputSchema"], o: tool["outputSchema"], a: tool["annotations"] });
  const a = new Map(modern.map((tool) => [toolName(tool), fingerprint(tool)]));
  const b = new Map(legacy.map((tool) => [toolName(tool), fingerprint(tool)]));
  return {
    onlyModern: [...a.keys()].filter((name) => !b.has(name)),
    onlyLegacy: [...b.keys()].filter((name) => !a.has(name)),
    changed: [...a.keys()].filter((name) => b.has(name) && b.get(name) !== a.get(name)),
  };
}

function isLocalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "::1" ||
    host === "0.0.0.0" ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

function describeFailure(label: string, outcome: Outcome | null): string {
  if (!outcome) return `${label}: not attempted`;
  switch (outcome.kind) {
    case "result":
      return `${label}: answered, but not with a usable result`;
    case "error":
      return `${label}: JSON-RPC error ${String(outcome.error.code)} (${outcome.error.message})`;
    case "timeout":
      return `${label}: no reply within ${String(Math.round(outcome.ms))} ms`;
    case "closed":
      return `${label}: ${outcome.detail}`;
    case "http":
      return `${label}: HTTP ${String(outcome.http.status)}`;
  }
}

async function probeTools(session: Session, tools: Json[], options: CollectOptions, startedAt: number): Promise<Record<string, ToolProbe>> {
  const probes: Record<string, ToolProbe> = {};
  for (const tool of tools) {
    const name = toolName(tool);
    if (name.length === 0 || name in probes) continue;
    const annotations = isRecord(tool["annotations"]) ? tool["annotations"] : {};
    const declaredReadOnly = annotations["readOnlyHint"] === true;
    const probe: ToolProbe = { declaredReadOnly, invalid: null, minimal: null };
    probes[name] = probe;

    if (performance.now() - startedAt > options.budgetMs) {
      probe.invalidSkipped = probe.minimalSkipped = "probe time budget spent";
      continue;
    }

    if (!declaredReadOnly && options.level !== "writes") {
      probe.invalidSkipped = "not declared read-only";
    } else {
      const invalid = buildInvalidArgs(tool["inputSchema"]);
      if (!invalid) {
        probe.invalidSkipped = "its schema accepts anything I could send";
      } else {
        options.onProgress?.(`probing ${name} with invalid arguments`);
        const outcome = await session.request("tools/call", { name, arguments: invalid.args }, name);
        probe.invalid = { ...invalid, outcome };
      }
    }

    // A valid call is only ever made to a tool that says it changes nothing.
    if (!declaredReadOnly) {
      probe.minimalSkipped = "not declared read-only";
    } else if (requiredOf(tool["inputSchema"]).length > 0 || !acceptsEmptyObject(tool["inputSchema"])) {
      probe.minimalSkipped = "needs arguments I will not invent";
    } else {
      options.onProgress?.(`calling ${name} with no arguments`);
      probe.minimal = { outcome: await session.request("tools/call", { name, arguments: {} }, name) };
    }
  }
  return probes;
}

/** Read the first few listed resources. `resources/read` changes nothing by definition. */
async function probeResources(session: Session, resources: Json[], options: CollectOptions): Promise<FetchProbe[]> {
  const probes: FetchProbe[] = [];
  for (const resource of resources) {
    const uri = resource["uri"];
    if (typeof uri !== "string" || uri.length === 0 || probes.some((probe) => probe.subject === uri)) continue;
    if (probes.length >= MAX_RESOURCE_READS) break;
    options.onProgress?.(`reading ${uri}`);
    probes.push({ subject: uri, outcome: await session.request("resources/read", { uri }, uri) });
  }
  return probes;
}

/** True when a prompt can be fetched without inventing an argument. */
function needsNoArguments(prompt: Json): boolean {
  const args = prompt["arguments"];
  return !Array.isArray(args) || args.every((arg) => !isRecord(arg) || arg["required"] !== true);
}

async function probePrompts(session: Session, prompts: Json[], options: CollectOptions): Promise<FetchProbe[]> {
  const probes: FetchProbe[] = [];
  for (const prompt of prompts) {
    const name = prompt["name"];
    if (typeof name !== "string" || name.length === 0 || !needsNoArguments(prompt) || probes.some((probe) => probe.subject === name)) continue;
    if (probes.length >= MAX_PROMPT_GETS) break;
    options.onProgress?.(`getting prompt ${name}`);
    probes.push({ subject: name, outcome: await session.request("prompts/get", { name }, name) });
  }
  return probes;
}

/**
 * Connect, read the declared surface, and run the probes the level allows.
 * `wireFor` opens the connections: `collect` in `collect.ts` passes one that
 * knows both transports, the browser build passes one that only knows HTTP.
 */
export async function collectWith(wireFor: WireFactory, target: Target, overrides: Partial<CollectOptions> = {}): Promise<Evidence> {
  const options: CollectOptions = { ...DEFAULT_OPTIONS, ...overrides };
  const startedAt = performance.now();
  const wires: Wire[] = [];
  const progress = options.onProgress ?? (() => undefined);

  const evidence: Evidence = {
    target:
      target.kind === "stdio"
        ? { kind: "stdio", display: [target.command, ...target.args].join(" ") }
        : { kind: "http", display: target.url },
    fatal: null,
    eras: {
      modern: { status: "not-probed", outcome: null, version: null, supportedVersions: [] },
      legacy: { status: "not-probed", outcome: null, requestedVersion: LEGACY_VERSION, negotiatedVersion: null },
    },
    primary: null,
    server: { name: null, version: null, instructions: null, capabilities: {} },
    stdio: null,
    http: null,
    lists: {
      tools: emptyList("not reached"),
      prompts: emptyList("not reached"),
      resources: emptyList("not reached"),
      resourceTemplates: emptyList("not reached"),
    },
    toolOrderStable: null,
    eraDrift: null,
    probes: { level: options.level, unknownMethod: null, unknownTool: null, unsupportedVersion: null, tools: {}, resources: [], unknownResource: null, prompts: [], unknownPrompt: null },
    elapsedMs: 0,
  };

  const open = (): Wire => {
    const wire = wireFor(target);
    wires.push(wire);
    return wire;
  };

  try {
    // Legacy first. Every server answers `initialize`, even if only to refuse
    // it, so this gives a cold-start time that is then used to bound the
    // modern probe: a legacy stdio server may never answer `server/discover`.
    progress("opening with initialize (2025-11-25)");
    const legacyWire = open();
    const legacy = await openLegacy(legacyWire, options.startupTimeoutMs, options.timeoutMs);
    evidence.eras.legacy = legacy.era;
    const firstReply = legacy.era.outcome;
    const answered = firstReply !== null && (firstReply.kind === "result" || firstReply.kind === "error");

    if (firstReply?.kind === "http" && (firstReply.http.status === 401 || firstReply.http.status === 403)) {
      evidence.fatal = `The server answered HTTP ${String(firstReply.http.status)}. It wants credentials; pass them with --header "Authorization: Bearer ...".`;
      return evidence;
    }

    progress("opening with server/discover (2026-07-28)");
    // On stdio the two eras need separate processes: a server pins a
    // connection to the era of its opening message.
    const modernWire = target.kind === "stdio" ? open() : legacyWire;
    const probeTimeout =
      target.kind === "stdio" && answered ? Math.min(options.startupTimeoutMs, Math.max(3000, firstReply.ms * 3 + 2000)) : options.startupTimeoutMs;
    const modern = await openModern(modernWire, probeTimeout, options.timeoutMs);
    evidence.eras.modern = modern.era;

    const primary = modern.session ?? legacy.session;
    if (!primary) {
      const stderr = legacyWire.stats().stderrTail;
      evidence.fatal = [
        "Could not establish a connection in either protocol era.",
        describeFailure("initialize", legacy.era.outcome),
        describeFailure("server/discover", modern.era.outcome),
        ...(stderr.length > 0 ? ["stderr:", ...stderr.map((line) => `  ${line}`)] : []),
      ].join("\n");
      return evidence;
    }
    evidence.primary = primary.era;

    const opening = primary.era === "modern" ? modern.era.outcome : legacy.era.outcome;
    if (opening?.kind === "result") {
      const result = opening.result;
      const meta = isRecord(result["_meta"]) ? result["_meta"] : {};
      const info = primary.era === "modern" ? meta[SERVER_INFO_META_KEY] : result["serverInfo"];
      if (isRecord(info)) {
        evidence.server.name = typeof info["name"] === "string" ? info["name"] : null;
        evidence.server.version = typeof info["version"] === "string" ? info["version"] : null;
      }
      evidence.server.instructions = typeof result["instructions"] === "string" ? result["instructions"] : null;
      evidence.server.capabilities = isRecord(result["capabilities"]) ? result["capabilities"] : {};
    }

    progress("reading the declared surface");
    const capabilities = evidence.server.capabilities;
    const declared = (name: string): boolean => name in capabilities;
    evidence.lists.tools = declared("tools") ? await readList(primary, "tools/list", "tools") : emptyList("tools capability not declared");
    evidence.lists.prompts = declared("prompts") ? await readList(primary, "prompts/list", "prompts") : emptyList("prompts capability not declared");
    if (declared("resources")) {
      evidence.lists.resources = await readList(primary, "resources/list", "resources");
      evidence.lists.resourceTemplates = await readList(primary, "resources/templates/list", "resourceTemplates");
    } else {
      evidence.lists.resources = emptyList("resources capability not declared");
      evidence.lists.resourceTemplates = emptyList("resources capability not declared");
    }

    const tools = evidence.lists.tools.items;
    if (evidence.lists.tools.status === "ok" && tools.length > 1) {
      const again = await readList(primary, "tools/list", "tools");
      if (again.status === "ok") {
        evidence.toolOrderStable = stable(again.items.map(toolName)) === stable(tools.map(toolName));
      }
    }

    if (modern.session && legacy.session && evidence.lists.tools.status === "ok") {
      const legacyTools = await readList(legacy.session, "tools/list", "tools");
      if (legacyTools.status === "ok") evidence.eraDrift = driftBetween(tools, legacyTools.items);
    }
    // The secondary connection has told us what it can.
    if (target.kind === "stdio" && modern.session && legacy.session) await legacyWire.close();
    if (target.kind === "stdio" && !modern.session) await modernWire.close();

    if (options.level !== "static") {
      progress("probing error handling");
      evidence.probes.unknownMethod = await primary.request(UNKNOWN_METHOD, {});
      if (evidence.lists.tools.status === "ok") {
        evidence.probes.unknownTool = await primary.request("tools/call", { name: UNKNOWN_TOOL, arguments: {} }, UNKNOWN_TOOL);
        evidence.probes.tools = await probeTools(primary, tools, options, performance.now());
      }
      if (evidence.lists.resources.status === "ok") {
        evidence.probes.resources = await probeResources(primary, evidence.lists.resources.items, options);
        evidence.probes.unknownResource = await primary.request("resources/read", { uri: UNKNOWN_RESOURCE }, UNKNOWN_RESOURCE);
      }
      if (evidence.lists.prompts.status === "ok") {
        evidence.probes.prompts = await probePrompts(primary, evidence.lists.prompts.items, options);
        evidence.probes.unknownPrompt = await primary.request("prompts/get", { name: UNKNOWN_PROMPT }, UNKNOWN_PROMPT);
      }
    }

    if (target.kind === "http") {
      const url = new URL(target.url);
      const http: HttpEvidence = { local: isLocalHost(url.hostname), secure: url.protocol === "https:", origin: null, headerMismatch: null };
      evidence.http = http;
      if (options.level !== "static") {
        progress("probing transport validation");
        if (modern.session) {
          if (!target.skipOriginProbe) http.origin = await modern.session.request("server/discover", {}, undefined, { origin: HOSTILE_ORIGIN });
          http.headerMismatch = await modern.session.request("tools/list", {}, undefined, { "mcp-method": "prompts/list" });
        } else if (!target.skipOriginProbe) {
          const hostile = await openLegacy(legacyWire, options.timeoutMs, options.timeoutMs, { origin: HOSTILE_ORIGIN });
          http.origin = hostile.era.outcome;
          await endHttpSession(legacyWire, hostile.sessionHeaders, options.timeoutMs);
        }
      }
      await endHttpSession(legacyWire, legacy.sessionHeaders, options.timeoutMs);
    }

    // Shutdown is part of the transport contract, so close the primary
    // connection deliberately and keep what happened.
    const primaryStats = primary.wire.stats();
    const closeReport = await primary.wire.close();
    if (target.kind === "stdio") {
      const coldStart = answered ? firstReply.ms : modern.era.outcome && modern.era.outcome.kind !== "timeout" ? modern.era.outcome.ms : null;
      const otherStats = legacyWire.stats();
      evidence.stdio = {
        coldStartMs: coldStart,
        viaPackageRunner: PACKAGE_RUNNERS.has(commandName(target.command).replace(/\.(cmd|exe)$/i, "")),
        stdoutNoise: [...new Set([...primaryStats.stdoutNoise, ...otherStats.stdoutNoise])],
        stdoutNoiseCount: Math.max(primaryStats.stdoutNoiseCount, otherStats.stdoutNoiseCount),
        stderrBytes: primaryStats.stderrBytes,
        exitedOnEof: closeReport.exitedOnEof,
        exitMs: closeReport.exitMs,
      };
    }

    if (modern.session && options.level !== "static") {
      progress("probing version negotiation");
      // On stdio this must be an opening message: once a connection is pinned
      // to an era, some servers stop checking the version of later requests.
      const wire = target.kind === "stdio" ? open() : modernWire;
      evidence.probes.unsupportedVersion = await wire.request(
        "server/discover",
        { _meta: modernMeta(BOGUS_VERSION) },
        { timeoutMs: probeTimeout, headers: modernHeaders(BOGUS_VERSION, "server/discover") },
      );
    }
    return evidence;
  } finally {
    await Promise.all(wires.map((wire) => wire.close()));
    evidence.elapsedMs = performance.now() - startedAt;
  }
}

/** Legacy Streamable HTTP sessions are ended with DELETE. Best effort. */
async function endHttpSession(wire: Wire, sessionHeaders: Record<string, string>, timeoutMs: number): Promise<void> {
  if (!(wire instanceof HttpWire) || sessionHeaders["mcp-session-id"] === undefined) return;
  await wire.raw("DELETE", { timeoutMs: Math.min(timeoutMs, 5000), headers: sessionHeaders });
}
