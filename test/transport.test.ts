import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createMcpHandler, originValidationResponse } from "@modelcontextprotocol/server";
import { audit } from "../src/audit.js";
import { collect } from "../src/collect.js";
import { StdioWire } from "../src/wire/stdio.js";
import { auditIds, FAST, httpTarget, RAW_SERVER, ruleIds, SDK_SERVER, stdioTarget } from "./helpers.js";
// @ts-expect-error Plain JavaScript fixtures.
import { createFetchHandler } from "./fixtures/raw-server.mjs";
// @ts-expect-error Plain JavaScript fixtures.
import { createSdkServer } from "./fixtures/sdk-server.mjs";

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("stdio child processes", () => {
  test("a clean server has no findings and reports what was exercised", async () => {
    const { report, evidence } = await audit(stdioTarget(), FAST);
    expect(report.findings).toEqual([]);
    expect(report.grade).toMatchObject({ score: 100, letter: "A" });
    expect(report.exercised).toMatchObject({
      eras: ["2026-07-28", "2025-11-25"],
      called: ["list_notes"],
      sentInvalid: ["get_note", "list_notes"],
      notCalled: { "not declared read-only": ["add_note"] },
    });
    expect(evidence.stdio).toMatchObject({ exitedOnEof: true, stdoutNoiseCount: 0 });
    expect(evidence.stdio?.coldStartMs).toBeGreaterThan(0);
  });

  test("the official SDK's server, built as its docs describe, has no findings", async () => {
    expect(await auditIds({ kind: "stdio", command: process.execPath, args: [SDK_SERVER] })).toEqual([]);
  });

  test("a tool not declared read-only is never called by default", async () => {
    const evidence = await collect(stdioTarget(), FAST);
    expect(evidence.probes.tools["add_note"]).toMatchObject({ declaredReadOnly: false, invalid: null, minimal: null, invalidSkipped: "not declared read-only" });
  });

  test("--probe-writes sends it invalid arguments, and still never a valid call", async () => {
    const evidence = await collect(stdioTarget(), { ...FAST, level: "writes" });
    const probe = evidence.probes.tools["add_note"];
    expect(probe?.invalid?.args).toEqual({});
    expect(probe?.invalid?.outcome).toMatchObject({ kind: "result", result: { isError: true } });
    expect(probe?.minimal).toBeNull();
  });

  test("a static audit calls no tool and sends no probe", async () => {
    const evidence = await collect(stdioTarget({ acceptInvalid: true, unknownMethodCode: -32000 }), { ...FAST, level: "static" });
    expect(evidence.probes).toMatchObject({ unknownMethod: null, unknownTool: null, unsupportedVersion: null, tools: {} });
    expect(evidence.lists.tools.items).toHaveLength(3);
    expect(ruleIds(evidence)).toEqual([]);
  });

  test("a command that does not exist is a clear failure, not a crash", async () => {
    const { report } = await audit({ kind: "stdio", command: "mcp-pedant-no-such-binary", args: [] }, FAST);
    expect(report.grade).toBeNull();
    expect(report.fatal).toContain("could not start");
    expect(report.findings).toEqual([]);
  });

  test("a server that exits on startup reports its stderr", async () => {
    const { report } = await audit(stdioTarget({ crashOnStart: true }), FAST);
    expect(report.fatal).toContain("process exited (code 3)");
    expect(report.fatal).toContain("fixture: refusing to start");
  });

  test("a process that is not an MCP server at all times out instead of hanging", async () => {
    const { report } = await audit({ kind: "stdio", command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"] }, { timeoutMs: 300, startupTimeoutMs: 600 });
    expect(report.fatal).toContain("no reply within");
  });

  test("a server that ignores stdin EOF and SIGTERM is still gone afterwards", async () => {
    const wire = new StdioWire({ command: process.execPath, args: [RAW_SERVER, JSON.stringify({ ignoreEof: true, ignoreSigterm: true })] });
    const outcome = await wire.request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "0" } }, { timeoutMs: 3000 });
    expect(outcome.kind).toBe("result");
    const pid = (wire as unknown as { child: { pid: number } }).child.pid;
    expect(isAlive(pid)).toBe(true);
    const report = await wire.close();
    expect(report.exitedOnEof).toBe(false);
    expect(isAlive(pid)).toBe(false);
  });

  test("whatever the server started is gone too, on every platform", async () => {
    const wire = new StdioWire({ command: process.execPath, args: [RAW_SERVER, JSON.stringify({ ignoreEof: true, spawnGrandchild: true })] });
    const outcome = await wire.request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "0" } }, { timeoutMs: 5000 });
    expect(outcome.kind).toBe("result");
    const grandchild = Number(/grandchild pid (\d+)/.exec(wire.stats().stderrTail.join("\n"))?.[1]);
    expect(isAlive(grandchild)).toBe(true);
    await wire.close();
    // The kill is delivered synchronously; the process table may take a moment to agree.
    for (let waited = 0; waited < 3000 && isAlive(grandchild); waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(isAlive(grandchild)).toBe(false);
  });

  test("stdout noise is quoted in the finding", async () => {
    const { report } = await audit(stdioTarget({ stdoutNoise: true }), FAST);
    expect(report.findings[0]).toMatchObject({ id: "stdio/stdout-noise", severity: "high" });
    expect(report.findings[0]?.message).toContain("fixture-notes starting up...");
  });
});

describe("streamable http", () => {
  let server: Server;
  let url: string;
  const handler = createFetchHandler({ session: true }) as (request: Request) => Promise<Response>;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) if (typeof value === "string") headers.set(name, value);
        const hasBody = req.method !== "GET" && req.method !== "DELETE";
        void handler(new Request(`http://127.0.0.1${req.url ?? "/"}`, { method: req.method ?? "GET", headers, ...(hasBody ? { body: Buffer.concat(chunks) } : {}) })).then(async (response) => {
          res.writeHead(response.status, Object.fromEntries(response.headers));
          res.end(Buffer.from(await response.arrayBuffer()));
        });
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/mcp`;
  });
  afterAll(() => {
    server.close();
  });

  test("a clean server over a real socket has no findings", async () => {
    const { report, evidence } = await audit({ kind: "http", url }, FAST);
    expect(report.findings).toEqual([]);
    expect(report.exercised.eras).toEqual(["2026-07-28", "2025-11-25"]);
    expect(evidence.http).toMatchObject({ local: true, secure: false });
    expect(evidence.http?.origin).toMatchObject({ kind: "http", http: { status: 403 } });
    expect(evidence.http?.headerMismatch).toMatchObject({ kind: "error", error: { code: -32020 }, http: { status: 400 } });
  });

  test("responses delivered as an event stream are read the same way", async () => {
    expect(await auditIds(httpTarget({ sse: true }))).toEqual([]);
  });

  test("a legacy-only server is probed for Origin through initialize", async () => {
    expect(await auditIds(httpTarget({ eras: "legacy", noOriginCheck: true, session: true }))).toEqual(["era/legacy-only", "http/origin-not-validated"]);
  });

  test("an unvalidated Origin is a finding on a local server and not on a public one", async () => {
    const local = await audit(httpTarget({ noOriginCheck: true }), FAST);
    const remote = await audit(httpTarget({ noOriginCheck: true }, "https://mcp.example.com/mcp"), FAST);
    expect(local.report.findings.map((finding) => [finding.id, finding.severity])).toEqual([["http/origin-not-validated", "high"]]);
    expect(remote.report.findings).toEqual([]);
  });

  test("a 401 is reported as needing credentials, and --header supplies them", async () => {
    const denied = await audit(httpTarget({ requireAuth: true }), FAST);
    expect(denied.report.fatal).toContain("HTTP 401");
    const allowed = await audit(httpTarget({ requireAuth: true }, undefined, { authorization: "Bearer test" }), FAST);
    expect(allowed.report.findings).toEqual([]);
  });

  test("nothing listening is a clear failure", async () => {
    const { report } = await audit({ kind: "http", url: "http://127.0.0.1:9/mcp" }, FAST);
    expect(report.fatal).toContain("Could not establish a connection");
  });

  // The SDK's handler validates no Origin by itself, and its docs say so.
  // The audit should notice exactly that, and stop noticing once it is wrapped.
  test("the SDK's bare createMcpHandler is flagged for Origin, and only for that", async () => {
    const bare = createMcpHandler(createSdkServer as never);
    const ids = await auditIds({ kind: "http", url: "http://127.0.0.1:9/mcp", fetch: (input, init) => bare.fetch(new Request(input, init)) });
    expect(ids).toEqual(["http/origin-not-validated"]);
  });

  test("the SDK's handler behind its own Origin check is clean", async () => {
    const guarded = createMcpHandler(createSdkServer as never);
    const ids = await auditIds({
      kind: "http",
      url: "http://127.0.0.1:9/mcp",
      fetch: async (input, init) => {
        const request = new Request(input, init);
        return originValidationResponse(request, ["http://localhost", "http://127.0.0.1"]) ?? guarded.fetch(request);
      },
    });
    expect(ids).toEqual([]);
  });
});
