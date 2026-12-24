import { collect, type CollectOptions, type Target } from "./collect.js";
import type { Evidence, ProbeLevel } from "./evidence.js";
import { grade, SEVERITY_ORDER, type Grade } from "./grade.js";
import { rules } from "./rules/index.js";
import type { Finding, Severity } from "./rules/types.js";
import { VERSION } from "./version.js";

export interface AuditConfig {
  /** Rule ids to skip. A trailing `/*` disables a whole category. */
  disable?: string[];
  /** Per-rule severity overrides. */
  severity?: Record<string, Severity>;
}

/** What was and was not exercised. Part of every report, because it bounds what the grade means. */
export interface Exercised {
  eras: string[];
  level: ProbeLevel;
  counts: { tools: number; prompts: number; resources: number };
  /** Read-only tools called with `{}`. */
  called: string[];
  /** Read-only tools whose no-argument call was still running at the deadline. */
  unfinished: string[];
  /** Tools sent arguments their schema rejects. */
  sentInvalid: string[];
  /** Tools never called, by reason. */
  notCalled: Record<string, string[]>;
  /** Listed resources that were read. */
  read: string[];
  /** Listed prompts that were fetched with no arguments. */
  fetched: string[];
}

export interface Report {
  tool: { name: "mcp-pedant"; version: string };
  target: string;
  transport: "stdio" | "http";
  /** Set when the audit could not connect. There are no findings and no grade. */
  fatal: string | null;
  server: { name: string | null; version: string | null };
  grade: Grade | null;
  findings: Finding[];
  exercised: Exercised;
  coldStartMs: number | null;
  elapsedMs: number;
}

function isDisabled(id: string, disable: string[]): boolean {
  return disable.some((pattern) => pattern === id || (pattern.endsWith("/*") && id.startsWith(pattern.slice(0, -1))));
}

/** Run every enabled rule over a record. Pure: no I/O. */
export function judge(evidence: Evidence, config: AuditConfig = {}): Finding[] {
  if (evidence.fatal !== null) return [];
  const findings: Finding[] = [];
  for (const rule of rules) {
    if (isDisabled(rule.id, config.disable ?? [])) continue;
    const { check: _check, ...meta } = rule;
    for (const hit of rule.check(evidence)) {
      findings.push({
        ...meta,
        basis: hit.basis ?? rule.basis,
        severity: config.severity?.[rule.id] ?? hit.severity ?? rule.severity,
        subject: hit.subject ?? null,
        message: hit.message,
      });
    }
  }
  return findings.sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
}

export function exercisedOf(evidence: Evidence): Exercised {
  const eras: string[] = [];
  if (evidence.eras.modern.status === "supported") eras.push(evidence.eras.modern.version ?? "modern");
  if (evidence.eras.legacy.status === "supported") eras.push(evidence.eras.legacy.negotiatedVersion ?? "legacy");

  const called: string[] = [];
  const sentInvalid: string[] = [];
  const unfinished: string[] = [];
  const notCalled: Record<string, string[]> = {};
  const skip = (reason: string, name: string): void => {
    (notCalled[reason] ??= []).push(name);
  };
  for (const [name, probe] of Object.entries(evidence.probes.tools)) {
    if (probe.minimal?.outcome.kind === "timeout") unfinished.push(name);
    else if (probe.minimal) called.push(name);
    if (probe.invalid) sentInvalid.push(name);
    if (!probe.minimal && !probe.invalid) skip(probe.invalidSkipped ?? probe.minimalSkipped ?? "skipped", name);
  }
  return {
    eras,
    level: evidence.probes.level,
    counts: {
      tools: evidence.lists.tools.items.length,
      prompts: evidence.lists.prompts.items.length,
      resources: evidence.lists.resources.items.length + evidence.lists.resourceTemplates.items.length,
    },
    called,
    unfinished,
    sentInvalid,
    notCalled,
    read: evidence.probes.resources.map((probe) => probe.subject),
    fetched: evidence.probes.prompts.map((probe) => probe.subject),
  };
}

export function reportOf(evidence: Evidence, config: AuditConfig = {}): Report {
  const findings = judge(evidence, config);
  return {
    tool: { name: "mcp-pedant", version: VERSION },
    target: evidence.target.display,
    transport: evidence.target.kind,
    fatal: evidence.fatal,
    server: { name: evidence.server.name, version: evidence.server.version },
    grade: evidence.fatal === null ? grade(findings) : null,
    findings,
    exercised: exercisedOf(evidence),
    coldStartMs: evidence.stdio?.coldStartMs ?? null,
    elapsedMs: Math.round(evidence.elapsedMs),
  };
}

export interface AuditOptions extends Partial<CollectOptions> {
  config?: AuditConfig;
}

/** Connect to a server, probe it as far as the level allows, and judge what came back. */
export async function audit(target: Target, options: AuditOptions = {}): Promise<{ report: Report; evidence: Evidence }> {
  const { config, ...collectOptions } = options;
  const evidence = await collect(target, collectOptions);
  return { report: reportOf(evidence, config), evidence };
}
