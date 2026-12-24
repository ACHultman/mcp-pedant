import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { collect } from "../../src/collect.js";
import { judge } from "../../src/judge.js";
import { renderMarkdown, renderText } from "../../src/report.js";
import { auditInBrowser, REDIRECTED, tracked, UNREADABLE, withholdUnreadable, type BrowserAudit, type Exchange } from "../engine/audit.js";
import { browserLikeFetch, reachable } from "./cors-fetch.js";
// @ts-expect-error Plain JavaScript fixtures.
import { createRouter, listen } from "../fixtures/cors-server.mjs";

const ORIGIN = "http://localhost:5173";
const FAST = { timeoutMs: 1500, startupTimeoutMs: 5000 };

let server: { origin: string; close(): Promise<void> };
beforeAll(async () => {
  server = (await listen(createRouter())) as typeof server;
});
afterAll(async () => {
  await server.close();
});

function run(path: string, header?: Record<string, string>): Promise<BrowserAudit> {
  const url = `${server.origin}/${path}`;
  const inner = browserLikeFetch(ORIGIN);
  return auditInBrowser({
    url,
    // The page adds the visitor's header to every request; the engine never holds it.
    fetch: header ? (input, init) => inner(input, { ...init, headers: { ...(init.headers as Record<string, string>), ...header } }) : inner,
    reachable: reachable(url),
    options: FAST,
  });
}

const ids = (audit: BrowserAudit): string[] => [...new Set(audit.report.findings.map((finding) => finding.id))].sort();

describe("a server that answers browsers", () => {
  test("a clean server has no findings, and the report says what a page could not see", async () => {
    const audit = await run("clean/mcp");
    expect(audit.blocked).toBeNull();
    expect(audit.report.findings).toEqual([]);
    expect(audit.report.grade).toMatchObject({ score: 100, letter: "A" });
    expect(audit.report.exercised).toMatchObject({
      eras: ["2026-07-28", "2025-11-25"],
      called: ["list_notes"],
      sentInvalid: ["get_note", "list_notes"],
      notCalled: { "not declared read-only": ["add_note"] },
    });
    const notObserved = audit.report.exercised.notObserved ?? [];
    expect(notObserved).toHaveLength(5);
    expect(notObserved.join("\n")).toContain("stdio/stdout-noise");
    expect(notObserved.join("\n")).toContain("http/origin-not-validated");
    expect(notObserved.join("\n")).toContain("Access-Control-Expose-Headers");
  });

  test("the Origin probe is not sent, and the record does not pretend it was", async () => {
    const audit = await run("clean/mcp");
    expect(audit.evidence.http).toMatchObject({ origin: null });
    expect(audit.evidence.http?.headerMismatch).toMatchObject({ kind: "error", error: { code: -32020 } });
  });

  test("the safe level is the CLI's: a tool not declared read-only is never called", async () => {
    const audit = await run("flawed/mcp");
    expect(audit.evidence.probes.level).toBe("safe");
    expect(audit.evidence.probes.tools["delete_note"]).toMatchObject({ declaredReadOnly: false, invalid: null, minimal: null, invalidSkipped: "not declared read-only" });
    expect(audit.evidence.probes.tools["add_note"]).toMatchObject({ invalid: null, minimal: null });
    expect(audit.report.exercised.notCalled["not declared read-only"]).toEqual(["add_note", "delete_note"]);
  });

  test("over the same HTTP, the page and the CLI find the same things", async () => {
    for (const path of ["clean/mcp", "flawed/mcp", "sse/mcp", "legacy/mcp"]) {
      const fromPage = await run(path);
      const fromCli = await collect({ kind: "http", url: `${server.origin}/${path}` }, FAST);
      expect(ids(fromPage), path).toEqual([...new Set(judge(fromCli).map((finding) => finding.id))].sort());
    }
  });

  test("a flawed server is graded, with every finding the CLI would make", async () => {
    const audit = await run("flawed/mcp");
    expect(audit.blocked).toBeNull();
    expect(ids(audit)).toEqual(expect.arrayContaining(["call/output-schema-violation", "call/error-without-message", "protocol/cache-hints-missing", "tool/description-missing", "tool/annotations-missing"]));
    expect(audit.report.grade?.letter).not.toBe("A");
  });

  test("the rendered reports carry the section, and only when there is something in it", async () => {
    const { report } = await run("clean/mcp");
    expect(renderMarkdown(report)).toContain("### What I did not look at");
    expect(renderText(report)).toContain("What I did not look at");
    const fromCli = await collect({ kind: "http", url: `${server.origin}/clean/mcp` }, FAST);
    expect(fromCli.unobserved).toBeUndefined();
  });
});

describe("a server that does not", () => {
  test("no CORS headers: blocked, and named as CORS because something did answer", async () => {
    const audit = await run("nocors/mcp");
    expect(audit.blocked).toEqual({ kind: "cors", partial: false });
    expect(audit.report.grade).toBeNull();
    expect(audit.report.findings).toEqual([]);
  });

  test("nothing listening: unreachable, not CORS", async () => {
    const url = "http://127.0.0.1:9/mcp";
    const audit = await auditInBrowser({ url, fetch: browserLikeFetch(ORIGIN), reachable: reachable(url), options: FAST });
    expect(audit.blocked).toEqual({ kind: "unreachable" });
  });

  test("a redirect the page is shown is reported as one", async () => {
    expect((await run("redirect/mcp")).blocked).toEqual({ kind: "redirect" });
  });

  test("a redirect the page is not shown looks like any other refusal, and is not called more than that", async () => {
    expect((await run("moved/mcp")).blocked).toEqual({ kind: "cors", partial: false });
  });

  test("something that is not an MCP server", async () => {
    const audit = await run("html/mcp");
    expect(audit.blocked).toMatchObject({ kind: "no-mcp" });
    expect(audit.report.findings).toEqual([]);
  });
});

describe("a server that needs a header", () => {
  test("without it: HTTP 401, and no report", async () => {
    expect((await run("auth/mcp")).blocked).toEqual({ kind: "auth", status: 401 });
  });

  test("with it: an audit", async () => {
    const audit = await run("auth/mcp", { authorization: "Bearer test-token" });
    expect(audit.blocked).toBeNull();
    expect(audit.report.findings).toEqual([]);
  });

  test("the header is not in the record", async () => {
    const audit = await run("auth/mcp", { authorization: "Bearer test-token" });
    expect(JSON.stringify([audit.evidence, audit.report])).not.toContain("test-token");
  });
});

describe("a server that answers some requests and not others", () => {
  test("CORS that predates the 2026-07-28 headers: the modern era is unobserved, not absent", async () => {
    const audit = await run("old-headers/mcp");
    expect(audit.blocked).toBeNull();
    expect(audit.evidence.eras.modern).toMatchObject({ status: "not-probed", outcome: null });
    expect(audit.evidence.primary).toBe("legacy");
    // The CLI would be right to say "legacy only" of a server that refused server/discover. The page saw no refusal.
    expect(ids(audit)).not.toContain("era/legacy-only");
    expect(ids(audit)).toEqual([]);
    const first = audit.report.exercised.notObserved?.[0] ?? "";
    expect(first).toContain("1 request got no reply this page could read: `server/discover`");
    expect(first).toContain("`era/legacy-only` was not judged");
  });

  test("CORS headers on successes only: the error probes are unobserved, and no rule runs on them", async () => {
    const audit = await run("success-only/mcp");
    expect(audit.blocked).toBeNull();
    expect(audit.evidence.probes).toMatchObject({ unknownMethod: null, unsupportedVersion: null });
    expect(ids(audit)).toEqual([]);
    const first = audit.report.exercised.notObserved?.[0] ?? "";
    expect(first).toContain("the unknown-method probe");
    expect(first).toContain("the unsupported-version probe");
    // Nothing unreadable is left anywhere for a rule to find.
    expect(JSON.stringify(audit.evidence)).not.toContain(UNREADABLE);
  });

  test("a session id the page is not shown: no report, and the reason", async () => {
    expect((await run("session-hidden/mcp")).blocked).toEqual({ kind: "session", status: 400 });
  });

  test("a session id the server exposes: an audit", async () => {
    const audit = await run("session-exposed/mcp");
    expect(audit.blocked).toBeNull();
    expect(ids(audit)).toEqual(["era/legacy-only"]);
  });
});

describe("the fetch wrapper", () => {
  const init = (method: string): RequestInit => ({ method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }) });

  test("every failure reads the same, because a browser tells a page nothing more", async () => {
    const log: Exchange[] = [];
    const failing = tracked(() => Promise.reject(new TypeError("Load failed")), log);
    await expect(failing("https://x.example/mcp", init("initialize"))).rejects.toThrow(UNREADABLE);
    expect(log).toEqual([{ rpc: "initialize", status: null, redirected: false, sessionId: false }]);
  });

  test("an opaque redirect is recognised", async () => {
    const log: Exchange[] = [];
    const redirecting = tracked(() => Promise.resolve({ type: "opaqueredirect", status: 0, headers: new Headers() } as Response), log);
    await expect(redirecting("https://x.example/mcp", init("initialize"))).rejects.toThrow(REDIRECTED);
    expect(log[0]).toMatchObject({ redirected: true, status: null });
  });

  test("a deadline stays a deadline", async () => {
    const controller = new AbortController();
    controller.abort();
    const aborted = tracked(() => Promise.reject(new DOMException("aborted", "AbortError")), []);
    await expect(aborted("https://x.example/mcp", { ...init("tools/list"), signal: controller.signal })).rejects.toThrow("aborted");
  });

  test("withholding is idempotent and leaves a readable record alone", async () => {
    const evidence = await collect({ kind: "http", url: `${server.origin}/clean/mcp` }, FAST);
    const before = JSON.stringify(judge(evidence));
    withholdUnreadable(evidence);
    withholdUnreadable(evidence);
    expect(JSON.stringify(judge(evidence))).toBe(before);
    expect(evidence.unobserved).toHaveLength(5);
  });
});
