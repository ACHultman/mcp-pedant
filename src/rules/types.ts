import type { Evidence, Json } from "../evidence.js";
import { isRecord } from "../wire/types.js";

export type Severity = "high" | "medium" | "low" | "info";

/**
 * Where a rule's authority comes from. "opinion" rules are mine: they are
 * labelled in every report and argued in their rationale, not smuggled in
 * next to the spec's MUSTs.
 */
export type Basis = "spec-must" | "spec-should" | "spec" | "opinion";

export interface Hit {
  /** The tool, prompt or resource the hit is about, when there is one. */
  subject?: string;
  message: string;
  /** Overrides the rule's severity for this hit. */
  severity?: Severity;
  /**
   * Overrides the rule's basis for this hit. Used when the sentence a rule
   * rests on is not in the revision this server speaks: the finding may still
   * be worth making, but it is not that revision's MUST.
   */
  basis?: Basis;
}

/** A sentence of the specification, quoted, and the page it is on. */
export interface Cite {
  /** Verbatim, with markdown emphasis and code marks removed. `scripts/check-refs.mjs` checks it against the published page. */
  quote: string;
  url: string;
}

export interface RuleMeta {
  /** Stable. Renaming one is a breaking change for anyone's config. */
  id: string;
  severity: Severity;
  basis: Basis;
  title: string;
  /** Why it matters, in a sentence or two. */
  rationale: string;
  /** The part of the spec or SDK docs the rule rests on, or the argument for an opinion. */
  ref: string;
  /**
   * The sentences the rule relies on. Required for `spec-must` and
   * `spec-should`: a rule that claims the spec's authority has to show the
   * words. A test enforces that, and a script checks the words are still there.
   */
  cites?: Cite[];
  fix: string;
}

export interface Rule extends RuleMeta {
  check(evidence: Evidence): Hit[];
}

export interface Finding extends RuleMeta {
  subject: string | null;
  message: string;
}

export const SPEC = "https://modelcontextprotocol.io/specification/2026-07-28";
export const SPEC_2025_11 = "https://modelcontextprotocol.io/specification/2025-11-25";
export const SDK_DOCS = "https://ts.sdk.modelcontextprotocol.io/v2";

/** The newest protocol revision the server was seen to speak, or null. */
export function revisionOf(evidence: Evidence): string | null {
  if (evidence.eras.modern.status === "supported") return evidence.eras.modern.version ?? "2026-07-28";
  return evidence.eras.legacy.negotiatedVersion;
}

/**
 * True when the server speaks nothing as new as `revision`. Rules use it to
 * avoid holding a server to a sentence that was written after the revision it
 * implements.
 */
export function predates(evidence: Evidence, revision: string): boolean {
  const spoken = revisionOf(evidence);
  return spoken !== null && spoken < revision;
}

export function toolsOf(evidence: Evidence): Json[] {
  return evidence.lists.tools.items;
}

export function nameOf(item: Json): string {
  return typeof item["name"] === "string" ? item["name"] : "(unnamed)";
}

export function annotationsOf(tool: Json): Json {
  return isRecord(tool["annotations"]) ? tool["annotations"] : {};
}

export function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

export function listNames(names: string[], max = 6): string {
  const shown = names.slice(0, max).map((name) => `\`${name}\``);
  return names.length > max ? `${shown.join(", ")} and ${String(names.length - max)} more` : shown.join(", ");
}
