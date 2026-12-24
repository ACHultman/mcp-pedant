// A hand-written MCP server with a switch for every mistake the rules look for.
//
// With no flags it is a careful dual-era server and the audit should find
// nothing. Each flag commits exactly one sin, so a test can assert that the
// sin produces its rule and no other. It deliberately uses no SDK: the point
// is to control the bytes on the wire.
//
// Run directly it speaks stdio: `node raw-server.mjs '{"stdoutNoise":true}'`.

const MODERN = "2026-07-28";
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO = { name: "fixture-notes", version: "1.2.3" };
const INSTRUCTIONS = "Notes server. Call list_notes to find an id before get_note.";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const CLEAN_TOOLS = [
  {
    name: "get_note",
    description: "Read one note by its id. Use when the user asks what a note says; call list_notes first if you do not have an id.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Note id, as returned by list_notes.", maxLength: 64 } },
      required: ["id"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { id: { type: "string" }, text: { type: "string" } },
      required: ["id", "text"],
    },
    annotations: READ_ONLY,
  },
  {
    name: "list_notes",
    description: "List the ids of every saved note. Use when you need an id for get_note.",
    inputSchema: { type: "object", additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: { ids: { type: "array", items: { type: "string" } } },
      required: ["ids"],
    },
    annotations: READ_ONLY,
  },
  {
    name: "add_note",
    description: "Save a new note. Use when the user asks you to remember something. It never overwrites an existing note.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "The note, as plain text.", maxLength: 2000 } },
      required: ["text"],
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
];

const PROMPTS = [{ name: "summarize_notes", description: "Summarize every saved note in a paragraph." }];
const RESOURCES = [{ uri: "notes://all", name: "all-notes", description: "Every note, as one text document.", mimeType: "text/plain" }];

export const HANG = Symbol("hang");

const error = (id, code, message, data) => ({ jsonrpc: "2.0", id, error: data === undefined ? { code, message } : { code, message, data } });

function typeMatches(type, value) {
  if (type === "string") return typeof value === "string";
  if (type === "number") return typeof value === "number";
  if (type === "integer") return Number.isInteger(value);
  if (type === "boolean") return typeof value === "boolean";
  if (type === "array") return Array.isArray(value);
  if (type === "object") return typeof value === "object" && value !== null && !Array.isArray(value);
  return true;
}

function problemWith(schema, args) {
  const properties = schema.properties ?? {};
  for (const name of schema.required ?? []) if (!(name in args)) return `missing required argument "${name}"`;
  for (const [name, value] of Object.entries(args)) {
    if (!(name in properties)) {
      if (schema.additionalProperties === false) return `unexpected argument "${name}"`;
      continue;
    }
    if (!typeMatches(properties[name].type, value)) return `"${name}" must be a ${properties[name].type}`;
  }
  return null;
}

export function createRawServer(flags = {}) {
  const eras = flags.eras ?? "both";
  let listCalls = 0;

  const toolsFor = (era) => {
    let tools = flags.tools ?? CLEAN_TOOLS;
    if (flags.jsonAsText) tools = tools.map((tool) => (tool.name === "list_notes" ? { ...tool, outputSchema: undefined } : tool));
    if (flags.eraDrift && era === "legacy") tools = tools.filter((tool) => tool.name !== "add_note");
    if (flags.unstableOrder && listCalls++ % 2 === 1) tools = [...tools].reverse();
    return tools;
  };

  const capabilities = flags.capabilities ?? { tools: {}, prompts: {}, resources: {} };

  const finish = (id, era, result, cacheable) => {
    if (era === "modern") {
      if (!flags.noResultType) result.resultType = "complete";
      if (cacheable && !flags.noCacheHints) Object.assign(result, { ttlMs: 60_000, cacheScope: "public" });
      if (!flags.noServerInfo) result._meta = { "io.modelcontextprotocol/serverInfo": SERVER_INFO };
    }
    return { jsonrpc: "2.0", id, result };
  };

  const callTool = (id, era, params) => {
    const tool = (flags.tools ?? CLEAN_TOOLS).find((candidate) => candidate.name === params?.name);
    if (!tool) {
      if (flags.unknownToolAsResult) return finish(id, era, { content: [{ type: "text", text: "no such tool" }], isError: true });
      return error(id, flags.reservedCode ? -32050 : -32602, `Unknown tool: ${String(params?.name)}`);
    }
    const args = params.arguments ?? {};
    const problem = problemWith(tool.inputSchema, args);
    if (problem && !flags.acceptInvalid) {
      if (flags.hangOnInvalid) return HANG;
      if (flags.validationAsProtocolError) return error(id, -32602, `Invalid params: ${problem}`);
      if (flags.silentError) return finish(id, era, { content: [], isError: true });
      return finish(id, era, { content: [{ type: "text", text: `Invalid arguments: ${problem}.` }], isError: true });
    }
    let structured = tool.name === "list_notes" ? { ids: ["n1", "n2"] } : tool.name === "get_note" ? { id: "n1", text: "milk" } : { id: "n3" };
    if (flags.outputViolation) structured = { ids: "not-an-array" };
    const text = JSON.stringify(structured);
    if (flags.malformedResult) return finish(id, era, { content: [{ type: "text", text }, { type: "hologram" }], structuredContent: structured });
    if (flags.jsonAsText || flags.noStructured) return finish(id, era, { content: [{ type: "text", text }] });
    if (flags.structuredNoText) return finish(id, era, { content: [], structuredContent: structured });
    if (flags.bigResult) return finish(id, era, { content: [{ type: "text", text: "x".repeat(150_000) }], structuredContent: structured });
    return finish(id, era, { content: [{ type: "text", text }], structuredContent: structured });
  };

  const dispatch = (id, era, method, params) => {
    switch (method) {
      case "tools/list":
        if (flags.listFails) return error(id, -32603, "Internal error");
        return finish(id, era, { tools: toolsFor(era) }, true);
      case "tools/call":
        return callTool(id, era, params);
      case "prompts/list":
        return finish(id, era, { prompts: flags.prompts ?? PROMPTS }, true);
      case "resources/list":
        return finish(id, era, { resources: flags.resources ?? RESOURCES }, true);
      case "resources/templates/list":
        return finish(id, era, { resourceTemplates: [] }, true);
      default:
        return error(id, flags.unknownMethodCode ?? -32601, "Method not found");
    }
  };

  /** One message in, one response out. `null` for notifications, `HANG` for silence. */
  return function handle(message) {
    const { id, method, params } = message;
    if (id === undefined) return null;
    const meta = params?._meta ?? {};
    const requested = meta["io.modelcontextprotocol/protocolVersion"];

    if (method === "initialize") {
      if (eras === "modern") {
        if (flags.rudeInitialize) return error(id, -32601, "Method not found");
        return error(id, -32022, `Unsupported protocol version: ${String(params?.protocolVersion)}`, { supported: [MODERN], requested: params?.protocolVersion });
      }
      const version = flags.legacyVersion ?? (LEGACY_VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : LEGACY_VERSIONS[0]);
      const result = { protocolVersion: version, capabilities, serverInfo: SERVER_INFO };
      if (!flags.noInstructions) result.instructions = INSTRUCTIONS;
      return { jsonrpc: "2.0", id, result };
    }

    if (requested !== undefined) {
      if (eras === "legacy") return error(id, -32601, "Method not found");
      if (requested !== MODERN && !flags.acceptAnyVersion) {
        return error(id, -32022, `Unsupported protocol version: ${String(requested)}`, { supported: [MODERN], requested });
      }
      if (method === "server/discover") {
        const result = { supportedVersions: flags.discoverInvalid ? [] : [MODERN], capabilities };
        if (!flags.noInstructions) result.instructions = INSTRUCTIONS;
        return finish(id, "modern", result, true);
      }
      return dispatch(id, "modern", method, params);
    }

    if (eras === "modern") return error(id, -32602, "Request is missing the required _meta envelope");
    return dispatch(id, "legacy", method, params);
  };
}

const STATUS = { [-32022]: 400, [-32020]: 400, [-32601]: 404 };

/** The same server as a fetch handler, with the Streamable HTTP rules on top. */
export function createFetchHandler(flags = {}) {
  const handle = createRawServer(flags);
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

  return async function fetchHandler(request) {
    if (flags.requireAuth && !request.headers.get("authorization")) return new Response("Unauthorized", { status: 401, headers: { "www-authenticate": "Bearer" } });
    const origin = request.headers.get("origin");
    if (origin !== null && !flags.noOriginCheck && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      return new Response("Forbidden", { status: 403 });
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });

    const message = await request.json();
    const versionHeader = request.headers.get("mcp-protocol-version");
    const bodyVersion = message.params?._meta?.["io.modelcontextprotocol/protocolVersion"];
    const modern = bodyVersion !== undefined;
    if (modern && !flags.noHeaderCheck) {
      const methodHeader = request.headers.get("mcp-method");
      if (versionHeader !== bodyVersion || methodHeader !== message.method) {
        return json(400, error(message.id, -32020, `Header mismatch: Mcp-Method is '${String(methodHeader)}', body says '${message.method}'`));
      }
    }

    const response = handle(message);
    if (response === null) return new Response(null, { status: 202 });
    if (response === HANG) return new Promise(() => undefined);
    const status = modern && response.error ? (STATUS[response.error.code] ?? 200) : !modern && response.error?.code === -32022 ? 400 : 200;
    const headers = message.method === "initialize" && flags.session && response.result ? { "mcp-session-id": "fixture-session" } : {};
    if (flags.sse && !response.error) {
      return new Response(`event: message\ndata: ${JSON.stringify(response)}\n\n`, { status, headers: { "content-type": "text/event-stream", ...headers } });
    }
    return json(flags.wrongStatus ? 200 : status, response, headers);
  };
}

async function serveStdio(flags) {
  if (flags.crashOnStart) {
    console.error("fixture: refusing to start");
    process.exit(3);
  }
  if (flags.stdoutNoise) console.log("fixture-notes starting up...");
  if (flags.slowStartMs) await new Promise((resolve) => setTimeout(resolve, flags.slowStartMs));
  const handle = createRawServer(flags);
  if (flags.ignoreEof) setInterval(() => undefined, 60_000);
  else process.stdin.on("end", () => process.exit(0));
  if (flags.ignoreSigterm) process.on("SIGTERM", () => undefined);

  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.trim().length === 0) continue;
      const response = handle(JSON.parse(line));
      if (response !== null && response !== HANG) process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  await serveStdio(JSON.parse(process.argv[2] ?? "{}"));
}
