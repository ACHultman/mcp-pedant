/**
 * An audit as a browser can run one: the CLI's collector and rules, and an
 * honest account of what a page was not shown.
 *
 * Nothing in this file touches the DOM or the network directly. It is handed
 * a `fetch` and runs anywhere, which is how it is tested.
 */
import { collectHttp, reportOf, type CollectOptions, type Evidence, type FetchLike, type Outcome, type Report } from "../../src/browser.js";
import type { Blocked, Reach } from "../shared/protocol.js";

/** Wording of a request that produced nothing readable. Rules never see these outcomes. */
export const UNREADABLE = "no reply this page could read (blocked by CORS, or lost on the network; a browser does not say which)";
export const REDIRECTED = "the server answered with a redirect, and a browser will not show a page where one leads";
const SKIPPED = "the reply was not readable from a browser";

/** One HTTP exchange, as much of it as a page is allowed to know. */
export interface Exchange {
  /** The JSON-RPC method, or the HTTP verb for a request with no body. */
  rpc: string;
  /** Null when no response was readable. */
  status: number | null;
  redirected: boolean;
  /** Was `Mcp-Session-Id` readable on the response? */
  sessionId: boolean;
}

function rpcOf(init: RequestInit): string {
  if (typeof init.body === "string") {
    try {
      const parsed: unknown = JSON.parse(init.body);
      if (typeof parsed === "object" && parsed !== null && "method" in parsed && typeof parsed.method === "string") return parsed.method;
    } catch {
      // Not JSON: fall through to the verb.
    }
  }
  return init.method ?? "GET";
}

/**
 * Wrap a fetch so that every exchange is logged and every failure reads the
 * same way. A browser reports a CORS refusal, a failed preflight, a DNS error
 * and a dropped connection as one indistinguishable `TypeError`. This does
 * not pretend to know more than that.
 */
export function tracked(inner: FetchLike, log: Exchange[]): FetchLike {
  return async (input, init) => {
    const exchange: Exchange = { rpc: rpcOf(init), status: null, redirected: false, sessionId: false };
    log.push(exchange);
    let response: Response;
    try {
      response = await inner(input, init);
    } catch (error) {
      // The deadline belongs to the wire, which reports it as a timeout.
      if (init.signal?.aborted) throw error;
      if (error instanceof Error && error.message === REDIRECTED) {
        exchange.redirected = true;
        throw error;
      }
      // The browser's own wording is dropped on purpose. It differs by browser, means the same thing in all
      // of them, and the wire would append it to the one sentence the rest of this file matches on.
      // eslint-disable-next-line preserve-caught-error
      throw new Error(UNREADABLE);
    }
    // What `redirect: "manual"` yields in a browser: a response with nothing in it.
    if (response.type === "opaqueredirect" || response.status === 0) {
      exchange.redirected = true;
      throw new Error(REDIRECTED);
    }
    exchange.status = response.status;
    exchange.sessionId = response.headers.get("mcp-session-id") !== null;
    return response;
  };
}

function unreadable(outcome: Outcome | null | undefined): boolean {
  return outcome?.kind === "closed" && (outcome.detail === UNREADABLE || outcome.detail === REDIRECTED);
}

function code(names: string[]): string {
  return names.map((name) => `\`${name}\``).join(", ");
}

/**
 * Remove every exchange the page could not read from the record, and write
 * down what that leaves unexamined.
 *
 * From a terminal a dropped connection is evidence: the server hung up. From
 * a page it is not, because the browser reports its own refusals the same
 * way. So an unreadable reply becomes "not observed" and no rule runs on it.
 * The alternative is a report that blames a server for its CORS policy.
 */
export function withholdUnreadable(evidence: Evidence): void {
  const lost: string[] = [];
  const notes: string[] = [
    "Anything about stdio. A page cannot start a process, so `stdio/stdout-noise`, `stdio/no-exit-on-eof` and `stdio/slow-start` are not applicable in the browser.",
    "Origin validation (`http/origin-not-validated`). The probe sends a request with a hostile `Origin`. A browser sets that header itself and will not let a page change it, so the probe was not sent.",
    "Response headers the server does not expose to pages. I can always read the status and `Content-Type`. `Mcp-Session-Id`, `WWW-Authenticate` and `Allow` are visible only when `Access-Control-Expose-Headers` lists them.",
    "Plain-HTTP and local endpoints. This page may only connect to https URLs, so `http/plaintext` cannot fire here.",
    "Anything below `fetch`. Preflight requests, redirects and dropped connections are hidden from a page, so a request with no readable reply is listed here and not held against the server.",
  ];

  const { modern, legacy } = evidence.eras;
  const modernLost = unreadable(modern.outcome);
  if (modernLost) {
    evidence.eras.modern = { status: "not-probed", outcome: null, version: null, supportedVersions: [] };
    lost.push("server/discover");
  }
  if (unreadable(legacy.outcome)) {
    evidence.eras.legacy = { status: "not-probed", outcome: null, requestedVersion: legacy.requestedVersion, negotiatedVersion: null };
    lost.push("initialize");
  }

  const lists = [
    ["tools/list", evidence.lists.tools],
    ["prompts/list", evidence.lists.prompts],
    ["resources/list", evidence.lists.resources],
    ["resources/templates/list", evidence.lists.resourceTemplates],
  ] as const;
  for (const [label, list] of lists) {
    if (list.status !== "error" || !unreadable(list.outcome)) continue;
    list.status = "skipped";
    list.reason = SKIPPED;
    delete list.outcome;
    lost.push(label);
  }

  const probes = evidence.probes;
  if (unreadable(probes.unknownMethod)) {
    probes.unknownMethod = null;
    lost.push("the unknown-method probe");
  }
  if (unreadable(probes.unknownTool)) {
    probes.unknownTool = null;
    lost.push("the unknown-tool probe");
  }
  if (unreadable(probes.unsupportedVersion)) {
    probes.unsupportedVersion = null;
    lost.push("the unsupported-version probe");
  }
  if (unreadable(probes.unknownResource)) {
    probes.unknownResource = null;
    lost.push("the unknown-resource probe");
  }
  if (unreadable(probes.unknownPrompt)) {
    probes.unknownPrompt = null;
    lost.push("the unknown-prompt probe");
  }
  for (const [name, probe] of Object.entries(probes.tools)) {
    let dropped = false;
    if (unreadable(probe.invalid?.outcome)) {
      probe.invalid = null;
      probe.invalidSkipped = SKIPPED;
      dropped = true;
    }
    if (unreadable(probe.minimal?.outcome)) {
      probe.minimal = null;
      probe.minimalSkipped = SKIPPED;
      dropped = true;
    }
    if (dropped) lost.push(`tools/call ${name}`);
  }
  for (const probe of probes.resources) if (unreadable(probe.outcome)) lost.push(`resources/read ${probe.subject}`);
  probes.resources = probes.resources.filter((probe) => !unreadable(probe.outcome));
  for (const probe of probes.prompts) if (unreadable(probe.outcome)) lost.push(`prompts/get ${probe.subject}`);
  probes.prompts = probes.prompts.filter((probe) => !unreadable(probe.outcome));
  if (evidence.http && unreadable(evidence.http.headerMismatch)) {
    evidence.http.headerMismatch = null;
    lost.push("the header-mismatch probe");
  }

  if (lost.length > 0) {
    const shown = lost.slice(0, 12);
    const more = lost.length > shown.length ? ` and ${String(lost.length - shown.length)} more` : "";
    notes.unshift(
      `${String(lost.length)} ${lost.length === 1 ? "request" : "requests"} got no reply this page could read: ${code(shown)}${more}. The usual reason is a reply without CORS headers, which is common on error pages and on rate-limit refusals, and a browser does not say. The rules that judge those replies did not run.` +
        (modernLost ? " That includes whether the server speaks 2026-07-28 at all, so `era/legacy-only` was not judged." : ""),
    );
  }
  evidence.unobserved = notes;
}

export interface BrowserAuditInput {
  url: string;
  fetch: FetchLike;
  /** Does anything answer at the URL, readable or not? Asked only when the first request fails. */
  reachable: () => Promise<Reach>;
  onProgress?: (message: string) => void;
  options?: Partial<CollectOptions>;
}

export interface BrowserAudit {
  evidence: Evidence;
  report: Report;
  blocked: Blocked | null;
  exchanges: Exchange[];
}

async function diagnose(evidence: Evidence, log: Exchange[], reachable: () => Promise<Reach>): Promise<Blocked | null> {
  const opening = log.find((exchange) => exchange.rpc === "initialize");
  if (opening?.redirected) return { kind: "redirect" };
  // "Blocked by CORS" is only a claim this can make if something is there to
  // do the blocking. A request that asks to read nothing settles that much.
  if (opening && opening.status === null) return (await reachable()) === "answered" ? { kind: "cors", partial: false } : { kind: "unreachable" };

  if (evidence.fatal !== null) {
    if (opening && (opening.status === 401 || opening.status === 403)) return { kind: "auth", status: opening.status };
    const discover = log.find((exchange) => exchange.rpc === "server/discover");
    // It answered the plain request and the one with MCP headers vanished.
    if (discover && discover.status === null && !discover.redirected) return { kind: "cors", partial: true };
    return { kind: "no-mcp", detail: evidence.fatal };
  }

  // A handshake-era server that pins the session to a header this page was not shown.
  if (evidence.primary === "legacy" && opening && !opening.sessionId) {
    const next = log.find((exchange) => exchange.rpc === "notifications/initialized");
    if (next && next.status !== null && next.status >= 400) return { kind: "session", status: next.status };
  }
  return null;
}

/**
 * Collect with the CLI's defaults (the safe level: nothing that is not
 * declared read-only is called), then judge what was actually seen.
 */
export async function auditInBrowser(input: BrowserAuditInput): Promise<BrowserAudit> {
  const exchanges: Exchange[] = [];
  const evidence = await collectHttp(
    { kind: "http", url: input.url, fetch: tracked(input.fetch, exchanges), skipOriginProbe: true },
    { ...input.options, ...(input.onProgress ? { onProgress: input.onProgress } : {}) },
  );
  const blocked = await diagnose(evidence, exchanges, input.reachable);
  withholdUnreadable(evidence);
  return { evidence, report: reportOf(evidence), blocked, exchanges };
}
