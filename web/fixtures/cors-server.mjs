// The raw fixture server behind the CORS policies a browser actually meets.
// The unit tests reach it over plain HTTP through a fetch that applies the
// CORS rules itself; the Playwright tests reach it over HTTPS from real
// browsers, which apply their own.
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { CLEAN_TOOLS, createFetchHandler } from "../../test/fixtures/raw-server.mjs";

const EVERY_HEADER = "content-type, accept, authorization, x-api-key, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id";

/** How much a server lets a page see. */
const POLICIES = {
  // What a server meant for browsers sends.
  open: { preflight: true, allowHeaders: EVERY_HEADER, expose: "mcp-session-id", on: "all" },
  // What a server that has never heard of browsers sends: nothing.
  none: { preflight: false, allowHeaders: "", expose: "", on: "never" },
  // CORS from before 2026-07-28: the new request headers are not on the list.
  "old-headers": { preflight: true, allowHeaders: "content-type, accept, mcp-protocol-version, mcp-session-id", expose: "mcp-session-id", on: "all" },
  // A framework that adds CORS headers to handlers and not to its error pages.
  "success-only": { preflight: true, allowHeaders: EVERY_HEADER, expose: "mcp-session-id", on: "2xx" },
  // Open, except that the session header is not exposed.
  "no-expose": { preflight: true, allowHeaders: EVERY_HEADER, expose: "", on: "all" },
};

const FLAWED_TOOLS = [
  ...CLEAN_TOOLS,
  // No description, no annotations, an undescribed parameter. Never called: it does not say it is read-only.
  { name: "delete_note", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
];

const MARKUP_TOOLS = [
  { name: "<img src=x onerror=alert(1)>", description: "<script>alert(1)</script> Use when testing how a page treats a server's strings.", inputSchema: { type: "object", additionalProperties: false } },
];

/** Path prefix to server. Each is one situation the page has to handle. */
export const ROUTES = {
  clean: { flags: {}, policy: "open" },
  sse: { flags: { sse: true }, policy: "open" },
  flawed: { flags: { tools: FLAWED_TOOLS, noCacheHints: true, outputViolation: true, silentError: true, noInstructions: true, unknownToolAsResult: true }, policy: "open" },
  nocors: { flags: {}, policy: "none" },
  auth: { flags: { requireAuth: true }, policy: "open" },
  "old-headers": { flags: {}, policy: "old-headers" },
  "success-only": { flags: {}, policy: "success-only" },
  "session-hidden": { flags: { eras: "legacy", session: true }, policy: "no-expose", requireSession: true },
  "session-exposed": { flags: { eras: "legacy", session: true }, policy: "open", requireSession: true },
  legacy: { flags: { eras: "legacy" }, policy: "open" },
  // Never answers a call with invalid arguments: an audit that takes long enough to cancel.
  hang: { flags: { hangOnInvalid: true }, policy: "open" },
  // A server whose own strings are markup. The page must show them as text.
  markup: { flags: { tools: MARKUP_TOOLS }, policy: "open" },
};

function withCors(response, policy, origin) {
  const applies = policy.on === "all" || (policy.on === "2xx" && response.status >= 200 && response.status < 300);
  if (!applies || origin === null) return response;
  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", "*");
  if (policy.expose) headers.set("access-control-expose-headers", policy.expose);
  return new Response(response.body, { status: response.status, headers });
}

function routeHandler({ flags, policy: policyName, requireSession }) {
  const policy = POLICIES[policyName];
  const inner = createFetchHandler(flags);
  return async (request) => {
    const origin = request.headers.get("origin");
    if (request.method === "OPTIONS") {
      if (!policy.preflight) return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });
      return new Response(null, {
        status: 204,
        headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, DELETE, OPTIONS", "access-control-allow-headers": policy.allowHeaders, "access-control-max-age": "0" },
      });
    }
    if (request.method === "DELETE") return withCors(new Response(null, { status: 204 }), policy, origin);
    if (requireSession && request.method === "POST") {
      const message = await request.clone().json();
      if (message.method !== "initialize" && request.headers.get("mcp-session-id") !== "fixture-session") {
        return withCors(Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Bad Request: Mcp-Session-Id header is required" } }, { status: 400 }), policy, origin);
      }
    }
    return withCors(await inner(request), policy, origin);
  };
}

/** One handler for every route: `/clean/mcp`, `/nocors/mcp`, and a few that are not MCP servers at all. */
export function createRouter() {
  const handlers = new Map(Object.entries(ROUTES).map(([name, route]) => [name, routeHandler(route)]));
  return async (request) => {
    const url = new URL(request.url);
    const [, name, rest] = url.pathname.split("/");
    // Something that answers a browser and is not an MCP server.
    if (name === "html") return new Response("<!doctype html><title>Not MCP</title><p>Hello.", { status: 200, headers: { "content-type": "text/html", "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
    // A redirect a page is allowed to notice: the preflight is answered, and the redirect itself carries CORS headers.
    if (name === "redirect") {
      const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, DELETE, OPTIONS" };
      return request.method === "OPTIONS" ? new Response(null, { status: 204, headers: cors }) : new Response(null, { status: 307, headers: { location: `${url.origin}/clean/mcp`, ...cors } });
    }
    // The usual kind: everything is redirected, preflight included, and nothing says a page may look.
    if (name === "moved") return new Response(null, { status: 308, headers: { location: `${url.origin}/clean/mcp` } });
    const handler = handlers.get(name ?? "");
    if (!handler || rest !== "mcp") return new Response("Not found", { status: 404 });
    return handler(request);
  };
}

/** Serve a fetch-style handler over HTTP, or HTTPS when given a key and certificate. */
export function listen(handler, { port = 0, tls } = {}) {
  const onRequest = async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const hasBody = req.method !== "GET" && req.method !== "HEAD" && chunks.length > 0;
      const request = new Request(`${tls ? "https" : "http"}://${req.headers.host}${req.url}`, {
        method: req.method,
        headers: Object.entries(req.headers).flatMap(([name, value]) => (value === undefined ? [] : [[name, Array.isArray(value) ? value.join(", ") : value]])),
        ...(hasBody ? { body: Buffer.concat(chunks) } : {}),
      });
      const response = await handler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) for await (const chunk of response.body) res.write(chunk);
      res.end();
    } catch (error) {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end(String(error));
    }
  };
  const server = tls ? createHttpsServer(tls, onRequest) : createHttpServer(onRequest);
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const scheme = tls ? "https" : "http";
      resolve({
        origin: `${scheme}://127.0.0.1:${String(server.address().port)}`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}
