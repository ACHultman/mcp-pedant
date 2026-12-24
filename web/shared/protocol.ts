/**
 * What the page and the engine frame say to each other, over one MessagePort.
 *
 * The page holds the network and nothing that evaluates code. The engine
 * frame holds the rule engine (which compiles the audited server's JSON
 * Schemas, and so needs `eval`) and no network at all. Every HTTP request the
 * engine wants is a message to the page, which sends it to the one URL the
 * visitor typed.
 */
import type { Evidence, Report } from "../../src/browser.js";

export interface FindingLine {
  subjects: string[];
  message: string;
}

export interface FindingGroup {
  id: string;
  severity: "high" | "medium" | "low" | "info";
  basisLabel: string;
  title: string;
  lines: FindingLine[];
  rationale: string;
  fix: string;
  ref: string;
  cites: { quote: string; url: string }[];
}

/** A report, already grouped and worded by the same code that prints it in a terminal. */
export interface ReportView {
  target: string;
  identity: string;
  transport: string;
  eras: string[];
  letter: string;
  score: number;
  summary: string;
  groups: FindingGroup[];
  did: string[];
  didNot: string[];
  didNotTitle: string;
  remark: string;
  elapsedMs: number;
}

/** Why there is no report. Each of these is an answer, not a crash. */
export type Blocked =
  /** The server is there, and will not let this page read its replies. */
  | { kind: "cors"; partial: boolean }
  /** Nothing the page could detect: no server, or one that forbids even an unreadable cross-site reply. */
  | { kind: "unreachable" }
  | { kind: "redirect" }
  | { kind: "auth"; status: number }
  /** A handshake-era session that a page cannot continue. */
  | { kind: "session"; status: number }
  /** It answered, and not as an MCP server. */
  | { kind: "no-mcp"; detail: string };

export interface AuditResult {
  blocked: Blocked | null;
  view: ReportView | null;
  markdown: string;
  report: Report;
  /** HTTP requests the page sent on the engine's behalf. */
  requests: number;
}

export type FailReason = "network" | "redirect";

/** What a request that asks to read nothing can still learn about a URL: whether anything answered. */
export type Reach = "answered" | "silent";

export type ToEngine =
  | { t: "audit"; url: string }
  /** Judge a record collected elsewhere. The parity test uses it; the page does not. */
  | { t: "judge"; evidence: Evidence }
  | { t: "head"; id: number; status: number; headers: Record<string, string> }
  | { t: "chunk"; id: number; bytes: ArrayBuffer }
  | { t: "end"; id: number }
  | { t: "fail"; id: number; why: FailReason }
  | { t: "reached"; id: number; answer: Reach };

export type FromEngine =
  | { t: "ready"; version: string }
  | { t: "progress"; message: string }
  | { t: "fetch"; id: number; verb: string; headers: Record<string, string>; body: string | null }
  | { t: "abort"; id: number }
  /** Ask the page whether anything answers at the URL at all. */
  | { t: "reach"; id: number }
  | { t: "done"; result: AuditResult }
  | { t: "crash"; message: string };

/** The only request headers the engine may ask the page to send. */
export const ENGINE_HEADERS: readonly string[] = ["accept", "content-type", "mcp-method", "mcp-name", "mcp-protocol-version", "mcp-session-id"];
export const ENGINE_VERBS: readonly string[] = ["POST", "DELETE"];
