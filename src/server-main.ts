#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.js";
import { VERSION } from "./version.js";

const arg = process.argv[2];
if (arg === "--version" || arg === "-v") {
  console.log(VERSION);
  process.exit(0);
}
if (arg === "--help" || arg === "-h") {
  console.log(
    [
      `mcp-pedant-server ${VERSION}`,
      "",
      "The mcp-pedant audit as an MCP server, over stdio. It is started by an MCP client, not by hand:",
      "",
      "  claude mcp add pedant -- npx -y -p github:ACHultman/mcp-pedant mcp-pedant-server",
      "",
      "MCP_PEDANT_HEADERS may hold a JSON object of HTTP headers to send to audited URLs.",
    ].join("\n"),
  );
  process.exit(0);
}

/** Credentials for audited endpoints come from this server's environment, never from tool arguments. */
function headersFromEnv(): Record<string, string> | undefined {
  const raw = process.env["MCP_PEDANT_HEADERS"];
  if (raw === undefined || raw.trim().length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch (error) {
    console.error(`mcp-pedant: ignoring MCP_PEDANT_HEADERS (${error instanceof Error ? error.message : String(error)})`);
    return undefined;
  }
}

const headers = headersFromEnv();
// stdout belongs to the protocol. Anything for a human goes to stderr.
serveStdio(() => createServer(headers ? { headers } : {}), {
  onerror: (error) => {
    console.error(`mcp-pedant: ${error.message}`);
  },
});
