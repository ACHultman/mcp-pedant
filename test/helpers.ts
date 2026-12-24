import { fileURLToPath } from "node:url";
import { judge } from "../src/audit.js";
import { collect, type CollectOptions, type Target } from "../src/collect.js";
import type { Evidence } from "../src/evidence.js";
// @ts-expect-error The fixture is plain JavaScript so it can run as a child process.
import { createFetchHandler } from "./fixtures/raw-server.mjs";

export type Flags = Record<string, unknown>;

export const RAW_SERVER = fileURLToPath(new URL("./fixtures/raw-server.mjs", import.meta.url));
export const SDK_SERVER = fileURLToPath(new URL("./fixtures/sdk-server.mjs", import.meta.url));

/** Short deadlines: the fixtures answer in milliseconds, and the hanging ones never do. */
export const FAST: Partial<CollectOptions> = { timeoutMs: 1500, startupTimeoutMs: 5000 };

export function stdioTarget(flags: Flags = {}): Target {
  return { kind: "stdio", command: process.execPath, args: [RAW_SERVER, JSON.stringify(flags)] };
}

/** The fixture behind a fetch function: Streamable HTTP with no socket. */
export function httpTarget(flags: Flags = {}, url = "http://127.0.0.1:9/mcp", headers?: Record<string, string>): Target {
  const handler = createFetchHandler(flags) as (request: Request) => Promise<Response>;
  return { kind: "http", url, fetch: (input, init) => handler(new Request(input, init)), ...(headers ? { headers } : {}) };
}

export function ruleIds(evidence: Evidence): string[] {
  return [...new Set(judge(evidence).map((finding) => finding.id))].sort();
}

export async function auditIds(target: Target, options: Partial<CollectOptions> = {}): Promise<string[]> {
  return ruleIds(await collect(target, { ...FAST, ...options }));
}
