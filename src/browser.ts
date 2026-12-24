/**
 * The part of mcp-pedant that runs where there is no Node: HTTP collection,
 * every rule, grading and rendering. Nothing reachable from here imports a
 * Node built-in, and a test bundles this file for a browser to keep it so.
 *
 * It is what the web playground runs. The stdio transport is absent, not
 * stubbed: a page cannot start a process.
 */
import { collectWith, type CollectOptions, type Target } from "./collect-core.js";
import type { Evidence } from "./evidence.js";
import { HttpWire } from "./wire/http.js";

export { DEFAULT_OPTIONS, type CollectOptions, type Target } from "./collect-core.js";
export type { Evidence, ProbeLevel } from "./evidence.js";
export { grade, type Grade } from "./grade.js";
export { exercisedOf, judge, reportOf, type AuditConfig, type Exercised, type Report } from "./judge.js";
export { BASIS_LABEL, exercisedLines, grouped, lines, NOT_OBSERVED_TITLE, remark, renderMarkdown, renderText, summaryLine } from "./report.js";
export { rules, ruleById, type Basis, type Finding, type Rule, type Severity } from "./rules/index.js";
export { VERSION } from "./version.js";
export type { FetchLike } from "./wire/http.js";
export type { Outcome } from "./wire/types.js";

export type HttpOnlyTarget = Extract<Target, { kind: "http" }>;

/** `collect` for a Streamable HTTP endpoint, and only that. */
export function collectHttp(target: HttpOnlyTarget, overrides: Partial<CollectOptions> = {}): Promise<Evidence> {
  return collectWith(
    (wanted) => {
      if (wanted.kind !== "http") throw new Error("Only HTTP targets can be audited here.");
      return new HttpWire(wanted);
    },
    target,
    overrides,
  );
}
