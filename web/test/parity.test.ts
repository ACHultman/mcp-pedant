import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { collect } from "../../src/collect.js";
import type { Evidence } from "../../src/evidence.js";
import { reportOf } from "../../src/judge.js";
import { renderMarkdown } from "../../src/report.js";
import { VERSION } from "../../src/version.js";
import { ENGINE_HEADERS, type FromEngine } from "../shared/protocol.js";
import { withholdUnreadable } from "../engine/audit.js";
import { FAST, httpTarget, stdioTarget, type Flags } from "../../test/helpers.js";
import { loadFrame, type Frame } from "./engine-frame.js";
// @ts-expect-error Plain JavaScript fixtures.
import { createRouter, listen } from "../fixtures/cors-server.mjs";

// One record per fault the fixture can commit, so every behavioural rule is in at least one of them.
const FAULTS: Flags[] = [
  {},
  { eras: "legacy" },
  { eras: "modern" },
  { eras: "modern", rudeInitialize: true },
  { eraDrift: true },
  { discoverInvalid: true },
  { noServerInfo: true },
  { noResultType: true },
  { noCacheHints: true },
  { malformedResult: true },
  { listFails: true },
  { acceptAnyVersion: true },
  { unknownMethodCode: -32000 },
  { reservedCode: true },
  { noInstructions: true },
  { readFails: true },
  { readMalformed: true },
  { unknownResourceEmpty: true },
  { promptGetFails: true },
  { unknownPromptAsResult: true },
  { unknownToolAsResult: true },
  { validationAsProtocolError: true },
  { acceptInvalid: true },
  { silentError: true },
  { outputViolation: true },
  { noStructured: true },
  { structuredNoText: true },
  { jsonAsText: true },
  { bigResult: true },
  { unstableOrder: true },
  { noOriginCheck: true },
  { noHeaderCheck: true },
  { wrongStatus: true },
  // Schemas Ajv refuses, and several faults at once: the grade arithmetic has to agree too.
  { tools: [{ name: "broken", description: "Use when testing. Has a schema that is not one.", inputSchema: { type: "object", properties: { n: { type: "nonsense" } } }, annotations: { readOnlyHint: true } }] },
  { tools: [{ name: "Bad Name!", inputSchema: { type: "object", properties: { q: { type: "string" } }, required: ["q", "missing"] } }, { name: "Bad Name!", inputSchema: { type: "array" } }] },
  { noCacheHints: true, outputViolation: true, silentError: true, noInstructions: true, unknownToolAsResult: true, noResultType: true },
];

let frame: Frame;
beforeAll(async () => {
  frame = await loadFrame();
});
afterAll(() => {
  frame.close();
});

/** What a file on disk would give back: the record with nothing but its JSON. */
const recorded = (evidence: Evidence): Evidence => JSON.parse(JSON.stringify(evidence)) as Evidence;

async function bothWays(evidence: Evidence): Promise<void> {
  const record = recorded(evidence);
  const cli = reportOf(recorded(record));
  frame.post({ t: "judge", evidence: record });
  const browser = await frame.next();
  // Compared as JSON, which is what both the CLI's --json and the page's download write.
  expect(JSON.parse(JSON.stringify(browser.report))).toEqual(JSON.parse(JSON.stringify(cli)));
  expect(browser.markdown).toBe(renderMarkdown(cli));
  expect(browser.view?.groups.map((group) => group.id) ?? []).toEqual([...new Set(cli.findings.map((finding) => `${finding.severity} ${finding.id}`))].map((key) => key.split(" ")[1]));
}

describe("the engine a browser downloads judges a record exactly as the CLI does", () => {
  test("it is the same version", () => {
    expect(frame.version).toBe(VERSION);
  });

  test.each(FAULTS.map((flags) => [JSON.stringify(flags).slice(0, 90), flags] as const))("HTTP record %s", async (_label, flags) => {
    await bothWays(await collect(httpTarget(flags), FAST));
  });

  test.each([{}, { stdoutNoise: true }, { ignoreEof: true }, { eras: "legacy", legacyVersion: "2024-11-05" }].map((flags) => [JSON.stringify(flags), flags] as const))("stdio record %s", async (_label, flags) => {
    // A browser cannot collect this record. It must still judge it the same way.
    await bothWays(await collect(stdioTarget(flags), FAST));
  });

  test("a record with things withheld", async () => {
    const evidence = await collect(httpTarget({ noCacheHints: true }), FAST);
    withholdUnreadable(evidence);
    await bothWays(evidence);
  });

  test("a record of a failed connection", async () => {
    const evidence = await collect({ kind: "http", url: "http://127.0.0.1:9/mcp" }, FAST);
    const record = recorded(evidence);
    frame.post({ t: "judge", evidence: record });
    const browser = await frame.next();
    expect(browser.view).toBeNull();
    expect(browser.markdown).toBe(renderMarkdown(reportOf(record)));
  });
});

describe("the engine a browser downloads audits through the page's fetch", () => {
  let server: { origin: string; close(): Promise<void> };
  beforeAll(async () => {
    server = (await listen(createRouter())) as typeof server;
  });
  afterAll(async () => {
    await server.close();
  });

  /** The page's half of the bridge, with Node's fetch standing in for the browser's. */
  async function audit(path: string): Promise<{ result: Awaited<ReturnType<Frame["next"]>>; asked: Extract<FromEngine, { t: "fetch" }>[]; progress: string[] }> {
    const url = `${server.origin}/${path}`;
    const asked: Extract<FromEngine, { t: "fetch" }>[] = [];
    const progress: string[] = [];
    const controllers = new Map<number, AbortController>();
    const done = frame.next((message) => {
      if (message.t === "progress") progress.push(message.message);
      if (message.t === "abort") controllers.get(message.id)?.abort();
      if (message.t === "reach") frame.post({ t: "reached", id: message.id, answer: "answered" });
      if (message.t !== "fetch") return;
      asked.push(message);
      const controller = new AbortController();
      controllers.set(message.id, controller);
      void (async () => {
        try {
          const response = await fetch(url, { method: message.verb, headers: { ...message.headers, origin: "http://localhost:5173" }, body: message.body, signal: controller.signal });
          frame.post({ t: "head", id: message.id, status: response.status, headers: Object.fromEntries(response.headers) });
          if (response.body) {
            for await (const chunk of response.body) {
              const bytes = (chunk as Uint8Array).slice().buffer;
              frame.post({ t: "chunk", id: message.id, bytes }, [bytes]);
            }
          }
          frame.post({ t: "end", id: message.id });
        } catch {
          if (!controller.signal.aborted) frame.post({ t: "fail", id: message.id, why: "network" });
        }
      })();
    });
    frame.post({ t: "audit", url });
    return { result: await done, asked, progress };
  }

  test("a clean server: the report, progress, and only lawful requests", async () => {
    const { result, asked, progress } = await audit("clean/mcp");
    expect(result.blocked).toBeNull();
    expect(result.view).toMatchObject({ letter: "A", score: 100, identity: "fixture-notes 1.2.3", groups: [] });
    expect(result.view?.didNot).toHaveLength(5);
    expect(progress[0]).toBe("opening with initialize (2025-11-25)");
    expect(asked.length).toBeGreaterThan(10);
    for (const request of asked) {
      expect(["POST", "DELETE"]).toContain(request.verb);
      // No Origin, no Authorization, nothing the page has not agreed to send for it.
      for (const name of Object.keys(request.headers)) expect(ENGINE_HEADERS).toContain(name);
    }
  });

  test("a server that streams its replies as events", async () => {
    const { result } = await audit("sse/mcp");
    expect(result.view).toMatchObject({ letter: "A", score: 100 });
  });

  test("a flawed server: the same findings as the CLI over the same HTTP", async () => {
    const { result } = await audit("flawed/mcp");
    const cli = reportOf(await collect({ kind: "http", url: `${server.origin}/flawed/mcp` }, FAST));
    expect(result.report.findings.map((finding) => [finding.id, finding.severity, finding.subject, finding.message])).toEqual(
      cli.findings.map((finding) => [finding.id, finding.severity, finding.subject, finding.message]),
    );
    expect(result.report.grade).toEqual(cli.grade);
  });
});
