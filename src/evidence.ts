import type { Outcome } from "./wire/types.js";

/**
 * Everything the audit observed, as plain data. Collection and judgment are
 * separate on purpose: the collector talks to the server and records what
 * happened, and rules are pure functions over this record. A rule never
 * touches the network, so a rule can be tested with a hand-written record.
 */

export type EraName = "modern" | "legacy";

/** How far the audit is allowed to go. */
export type ProbeLevel = "static" | "safe" | "writes";

export type Json = Record<string, unknown>;

export interface ModernEra {
  status: "supported" | "unsupported" | "not-probed";
  /** The reply to `server/discover`. */
  outcome: Outcome | null;
  /** The version requests were sent with. */
  version: string | null;
  supportedVersions: string[];
}

export interface LegacyEra {
  status: "supported" | "unsupported" | "not-probed";
  /** The reply to `initialize`. */
  outcome: Outcome | null;
  requestedVersion: string;
  negotiatedVersion: string | null;
}

export interface ListEvidence {
  status: "ok" | "error" | "skipped";
  /** Why it was skipped, when it was. */
  reason?: string;
  items: Json[];
  /** Each page's result with the item array removed, for envelope checks. */
  envelopes: Json[];
  /** The failing reply, when status is "error". */
  outcome?: Outcome;
  truncated: boolean;
}

export interface ToolProbe {
  /** `annotations.readOnlyHint === true`, the only thing that unlocks a call by default. */
  declaredReadOnly: boolean;
  /** Arguments the tool's own inputSchema rejects, and what the server did with them. */
  invalid: { args: Json; why: string; outcome: Outcome } | null;
  invalidSkipped?: string;
  /** A call with `{}` to a read-only tool that requires nothing. */
  minimal: { outcome: Outcome } | null;
  minimalSkipped?: string;
}

/** A `resources/read` of a listed resource, or a `prompts/get` of a listed prompt. */
export interface FetchProbe {
  /** The resource's URI or the prompt's name. */
  subject: string;
  outcome: Outcome;
}

export interface StdioEvidence {
  /** Spawn to first reply, in milliseconds. */
  coldStartMs: number | null;
  /** True when the command is a package runner, so cold start includes resolution. */
  viaPackageRunner: boolean;
  stdoutNoise: string[];
  stdoutNoiseCount: number;
  stderrBytes: number;
  exitedOnEof: boolean | null;
  exitMs: number | null;
}

export interface HttpEvidence {
  /** Loopback or private host: the DNS rebinding case. */
  local: boolean;
  secure: boolean;
  /** A request carrying a hostile `Origin`. */
  origin: Outcome | null;
  /** Modern era: `Mcp-Method` header disagreeing with the body. */
  headerMismatch: Outcome | null;
}

export interface Evidence {
  target: { kind: "stdio"; display: string } | { kind: "http"; display: string };
  /** Set when no era could be established. Rules do not run. */
  fatal: string | null;
  eras: { modern: ModernEra; legacy: LegacyEra };
  /** The era the surface was read in and probes were sent in. */
  primary: EraName | null;
  server: {
    name: string | null;
    version: string | null;
    instructions: string | null;
    capabilities: Json;
  };
  stdio: StdioEvidence | null;
  http: HttpEvidence | null;
  lists: {
    tools: ListEvidence;
    prompts: ListEvidence;
    resources: ListEvidence;
    resourceTemplates: ListEvidence;
  };
  /** Did two consecutive `tools/list` calls return the same order? */
  toolOrderStable: boolean | null;
  /** Differences between the tool lists of the two eras, when both were read. */
  eraDrift: { onlyModern: string[]; onlyLegacy: string[]; changed: string[] } | null;
  probes: {
    level: ProbeLevel;
    unknownMethod: Outcome | null;
    unknownTool: Outcome | null;
    unsupportedVersion: Outcome | null;
    tools: Record<string, ToolProbe>;
    /** The first few listed resources, read. Reading is what resources are for. */
    resources: FetchProbe[];
    /** A read of a URI the server cannot have. */
    unknownResource: Outcome | null;
    /** Listed prompts that take no required arguments, fetched with none. */
    prompts: FetchProbe[];
    /** A get of a prompt name the server does not list. */
    unknownPrompt: Outcome | null;
  };
  elapsedMs: number;
  /**
   * What could not be observed from where the audit ran, in sentences. Absent
   * when nothing was out of reach, which is always the case from a terminal.
   * The browser build fills it in: a page cannot start a process, cannot
   * choose its own `Origin`, and is shown only what CORS lets it see.
   */
  unobserved?: string[];
}

export function emptyList(reason: string): ListEvidence {
  return { status: "skipped", reason, items: [], envelopes: [], truncated: false };
}

export const LEGACY_VERSION = "2025-11-25";
export const MODERN_VERSION = "2026-07-28";
