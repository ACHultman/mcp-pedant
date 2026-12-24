import type { Report } from "./judge.js";
import { SEVERITY_ORDER } from "./grade.js";
import type { Basis, Finding, Severity } from "./rules/types.js";

export const BASIS_LABEL: Record<Basis, string> = {
  "spec-must": "spec: MUST",
  "spec-should": "spec: SHOULD",
  spec: "spec",
  opinion: "opinion",
};

/** Heading for what was out of reach. Only a browser audit has anything to put under it. */
export const NOT_OBSERVED_TITLE = "What I did not look at";

interface Paint {
  bold(text: string): string;
  dim(text: string): string;
  severity(severity: Severity, text: string): string;
}

const SEVERITY_COLOR: Record<Severity, number> = { high: 31, medium: 33, low: 36, info: 90 };

function painter(color: boolean): Paint {
  const wrap = (code: number, text: string): string => (color ? `\u001b[${String(code)}m${text}\u001b[0m` : text);
  return {
    bold: (text) => wrap(1, text),
    dim: (text) => wrap(2, text),
    severity: (severity, text) => wrap(SEVERITY_COLOR[severity], text),
  };
}

function wrapText(text: string, width: number, indent: string): string {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line.length > 0 && line.length + word.length + 1 > width) {
      lines.push(line);
      line = word;
    } else {
      line = line.length > 0 ? `${line} ${word}` : word;
    }
  }
  if (line.length > 0) lines.push(line);
  return lines.join(`\n${indent}`);
}

export interface Group {
  head: Finding;
  findings: Finding[];
}

/** Findings of one rule at one severity, in report order. */
export function grouped(findings: Finding[]): Group[] {
  const groups = new Map<string, Group>();
  for (const finding of findings) {
    const key = `${finding.severity}\u0000${finding.id}`;
    const group = groups.get(key);
    if (group) group.findings.push(finding);
    else groups.set(key, { head: finding, findings: [finding] });
  }
  return [...groups.values()];
}

/** Hits of one rule that say the same thing about different subjects, merged. */
export function lines(group: Group): { subjects: string[]; message: string }[] {
  const merged = new Map<string, string[]>();
  for (const finding of group.findings) {
    const subjects = merged.get(finding.message) ?? [];
    if (finding.subject !== null) subjects.push(finding.subject);
    merged.set(finding.message, subjects);
  }
  return [...merged].map(([message, subjects]) => ({ subjects, message }));
}

/**
 * One dry line, chosen by outcome, never by chance: the same server gets the
 * same remark until it changes.
 */
export function remark(report: Report): string {
  const grade = report.grade;
  if (!grade) return "";
  const { high, medium, low } = grade.counts;
  if (high + medium + low === 0) return "Nothing to fix. I looked twice, which for a deterministic tool was a waste of both our time.";
  if (high > 0 && grade.letter === "F") return "It answers. The rest is a to-do list.";
  if (high > 0) return "Fix the high ones first. The rest will still be here.";
  if (grade.letter === "A") return "Solid. What is left is the kind of thing that gets fixed on a Friday.";
  if (grade.letter === "B") return "Careful work with a few loose threads. None of them will page anyone.";
  return "Nothing here is broken. A fair amount of it is unfinished.";
}

function count(n: number, noun: string): string {
  return `${String(n)} ${noun}${n === 1 ? "" : "s"}`;
}

export function summaryLine(report: Report): string {
  const counts = report.grade?.counts ?? { high: 0, medium: 0, low: 0, info: 0 };
  return SEVERITY_ORDER.map((severity) => `${String(counts[severity])} ${severity}`).join(", ");
}

export function exercisedLines(report: Report): string[] {
  const { exercised } = report;
  const lines: string[] = [];
  const eras = exercised.eras.length > 0 ? exercised.eras.join(" and ") : "no protocol version";
  const cold = report.coldStartMs === null ? "" : `, first reply after ${String(Math.round(report.coldStartMs))} ms`;
  lines.push(`Connected over ${report.transport} speaking ${eras}${cold}.`);
  const { tools, prompts, resources } = exercised.counts;
  lines.push(`Read ${count(tools, "tool")}, ${count(prompts, "prompt")} and ${count(resources, "resource")}.`);
  if (exercised.level === "static") {
    lines.push("Static audit: no tool was called and no probe was sent, so nothing about behaviour was checked.");
    return lines;
  }
  if (exercised.called.length > 0) lines.push(`Called with no arguments, because they are declared read-only: ${exercised.called.join(", ")}.`);
  else if (exercised.counts.tools > 0 && exercised.unfinished.length === 0) lines.push("No tool was called with valid arguments, so no result was compared with its output schema.");
  if (exercised.unfinished.length > 0) lines.push(`Called with no arguments and gave up waiting: ${exercised.unfinished.join(", ")}. Not held against it.`);
  if (exercised.sentInvalid.length > 0) lines.push(`Sent arguments their own schema rejects: ${exercised.sentInvalid.join(", ")}.`);
  if (exercised.read.length > 0) lines.push(`Read ${exercised.read.length === 1 ? "this resource" : "these resources"}: ${exercised.read.join(", ")}.`);
  if (exercised.fetched.length > 0) lines.push(`Fetched ${exercised.fetched.length === 1 ? "this prompt" : "these prompts"} with no arguments: ${exercised.fetched.join(", ")}.`);
  for (const [reason, names] of Object.entries(exercised.notCalled)) {
    lines.push(`Did not call (${reason}): ${names.join(", ")}.`);
  }
  if ("not declared read-only" in exercised.notCalled) {
    lines.push("Nothing was called that could change state. --probe-writes sends those tools invalid arguments too.");
  }
  return lines;
}

export function renderText(report: Report, options: { color?: boolean; width?: number } = {}): string {
  const paint = painter(options.color ?? false);
  const width = options.width ?? 96;
  const out: string[] = [];
  out.push(`${paint.bold("mcp-pedant")} ${report.tool.version}  ${paint.dim(report.target)}`);
  out.push("");

  if (report.fatal !== null || !report.grade) {
    out.push(paint.bold("No audit."));
    out.push(report.fatal ?? "The audit did not run.");
    return `${out.join("\n")}\n`;
  }

  const identity = [report.server.name ?? "(unnamed server)", report.server.version].filter(Boolean).join(" ");
  out.push(`${paint.bold(identity)}  ${paint.dim(`${report.transport}, ${report.exercised.eras.join(" + ")}`)}`);
  out.push(`${paint.bold(`Grade ${report.grade.letter}`)}  ${String(report.grade.score)}/100  ${paint.dim(summaryLine(report))}`);

  for (const group of grouped(report.findings)) {
    const { head } = group;
    out.push("");
    out.push(`${paint.severity(head.severity, head.severity.toUpperCase().padEnd(6))} ${paint.bold(head.title)}  ${paint.dim(`${head.id} [${BASIS_LABEL[head.basis]}]`)}`);
    for (const { subjects, message } of lines(group)) {
      const subject = subjects.length === 0 ? "" : `${subjects.join(", ")}: `;
      out.push(`  - ${wrapText(`${subject}${message}`, width - 4, "    ")}`);
    }
    out.push(`  ${paint.dim("why")}  ${wrapText(head.rationale, width - 7, "       ")}`);
    out.push(`  ${paint.dim("fix")}  ${wrapText(head.fix, width - 7, "       ")}`);
    out.push(`  ${paint.dim("ref")}  ${head.ref}`);
  }

  out.push("");
  out.push(paint.bold("What I did"));
  for (const line of exercisedLines(report)) out.push(`  ${wrapText(line, width - 2, "  ")}`);
  const notObserved = report.exercised.notObserved ?? [];
  if (notObserved.length > 0) {
    out.push("");
    out.push(paint.bold(NOT_OBSERVED_TITLE));
    for (const line of notObserved) out.push(`  ${wrapText(line, width - 2, "  ")}`);
  }
  out.push("");
  out.push(remark(report));
  return `${out.join("\n")}\n`;
}

/** The same report as GitHub-flavoured markdown, for a job summary or a PR comment. */
export function renderMarkdown(report: Report): string {
  const out: string[] = [];
  out.push(`## mcp-pedant: \`${report.target}\``);
  out.push("");
  if (report.fatal !== null || !report.grade) {
    out.push("**No audit.**", "", "```", report.fatal ?? "The audit did not run.", "```");
    return `${out.join("\n")}\n`;
  }
  const identity = [report.server.name ?? "(unnamed server)", report.server.version].filter(Boolean).join(" ");
  out.push(`**${identity}**: grade **${report.grade.letter}** (${String(report.grade.score)}/100). ${summaryLine(report)}.`);
  for (const group of grouped(report.findings)) {
    const { head } = group;
    out.push("");
    out.push(`### ${head.severity.toUpperCase()}: ${head.title}`);
    out.push(`\`${head.id}\` (${BASIS_LABEL[head.basis]})`);
    out.push("");
    for (const { subjects, message } of lines(group)) {
      out.push(`- ${subjects.length === 0 ? "" : `${subjects.map((subject) => `\`${subject}\``).join(", ")}: `}${message}`);
    }
    out.push("");
    out.push(`Why: ${head.rationale}`);
    out.push("");
    out.push(`Fix: ${head.fix} ([reference](${head.ref}))`);
  }
  out.push("", "### What I did", "");
  for (const line of exercisedLines(report)) out.push(`- ${line}`);
  const notObserved = report.exercised.notObserved ?? [];
  if (notObserved.length > 0) {
    out.push("", `### ${NOT_OBSERVED_TITLE}`, "");
    for (const line of notObserved) out.push(`- ${line}`);
  }
  out.push("", remark(report));
  return `${out.join("\n")}\n`;
}
