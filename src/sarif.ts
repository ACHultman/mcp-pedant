import { createHash } from "node:crypto";
import type { Report } from "./audit.js";
import type { Finding, Severity } from "./rules/types.js";

/**
 * The report as SARIF 2.1.0, for GitHub code scanning.
 *
 * Code scanning attaches every result to a line of a file in the repository.
 * A finding about a running server has no such line, so every result is
 * anchored to line 1 of one file the caller names (`anchor`), by default
 * `package.json`. That is a convention, and the result message says what the
 * finding is actually about.
 */

const LEVEL: Record<Severity, "error" | "warning" | "note"> = { high: "error", medium: "warning", low: "note", info: "note" };
const PROBLEM_SEVERITY: Record<Severity, string> = { high: "error", medium: "warning", low: "recommendation", info: "recommendation" };

const BASIS_TEXT: Record<Finding["basis"], string> = {
  "spec-must": "The specification says MUST.",
  "spec-should": "The specification says SHOULD.",
  spec: "The specification states the fact; that it deserves a finding is the author's call.",
  opinion: "The author's opinion, argued in the rationale.",
};

export interface SarifOptions {
  /** Repository-relative path every result is attached to. */
  anchor?: string;
}

/** Stable across runs for the same rule and subject, so code scanning tracks one alert, not one per run. */
function fingerprint(finding: Finding): string {
  return createHash("sha256").update(`${finding.id}\u0000${finding.subject ?? ""}`).digest("hex").slice(0, 32);
}

function ruleDescriptor(finding: Finding): Record<string, unknown> {
  const quotes = (finding.cites ?? []).map((cite) => `> ${cite.quote}\n>\n> ${cite.url}`).join("\n\n");
  return {
    id: finding.id,
    name: finding.id,
    shortDescription: { text: finding.title },
    fullDescription: { text: finding.rationale },
    helpUri: finding.ref,
    help: {
      text: `${finding.rationale}\n\nFix: ${finding.fix}\n\nReference: ${finding.ref}`,
      markdown: `${finding.rationale}\n\n${quotes ? `${quotes}\n\n` : ""}**Fix:** ${finding.fix}\n\n[Reference](${finding.ref})`,
    },
    properties: { tags: ["mcp", finding.id.split("/")[0] ?? "mcp"] },
  };
}

export function renderSarif(report: Report, options: SarifOptions = {}): string {
  const anchor = (options.anchor ?? "package.json").replace(/\\/g, "/").replace(/^\.\//, "");
  // One descriptor per rule. Severity and basis can differ per finding, so they live on the result.
  const descriptors = new Map<string, Record<string, unknown>>();
  for (const finding of report.findings) if (!descriptors.has(finding.id)) descriptors.set(finding.id, ruleDescriptor(finding));
  const ruleIds = [...descriptors.keys()];

  const results = report.findings.map((finding) => ({
    ruleId: finding.id,
    ruleIndex: ruleIds.indexOf(finding.id),
    level: LEVEL[finding.severity],
    message: { text: `${finding.subject === null ? "" : `${finding.subject}: `}${finding.message} ${BASIS_TEXT[finding.basis]} Fix: ${finding.fix}` },
    locations: [{ physicalLocation: { artifactLocation: { uri: anchor, uriBaseId: "%SRCROOT%" }, region: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 } } }],
    partialFingerprints: { "mcpPedantFinding/v1": fingerprint(finding) },
    properties: { severity: finding.severity, basis: finding.basis, "problem.severity": PROBLEM_SEVERITY[finding.severity], ...(finding.subject === null ? {} : { subject: finding.subject }) },
  }));

  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "mcp-pedant",
            version: report.tool.version,
            semanticVersion: report.tool.version,
            informationUri: "https://github.com/ACHultman/mcp-pedant",
            rules: [...descriptors.values()],
          },
        },
        // A run that could not connect is a failed run, not a clean one.
        invocations: [
          {
            executionSuccessful: report.fatal === null,
            ...(report.fatal === null ? {} : { toolExecutionNotifications: [{ level: "error", message: { text: report.fatal } }] }),
          },
        ],
        automationDetails: { id: `mcp-pedant/${report.transport}/` },
        properties: {
          target: report.target,
          server: report.server,
          ...(report.grade ? { grade: report.grade.letter, score: report.grade.score } : {}),
        },
        results,
      },
    ],
  };
  return `${JSON.stringify(sarif, null, 2)}\n`;
}
