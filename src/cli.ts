#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { audit, type AuditConfig } from "./audit.js";
import type { Target } from "./collect.js";
import type { ProbeLevel } from "./evidence.js";
import { atOrAbove, SEVERITY_ORDER } from "./grade.js";
import { renderMarkdown, renderText } from "./report.js";
import { rules } from "./rules/index.js";
import { renderSarif } from "./sarif.js";
import type { Severity } from "./rules/types.js";
import { isRecord } from "./wire/types.js";
import { VERSION } from "./version.js";

const HELP = `mcp-pedant ${VERSION}
A code review for your MCP server from someone who has actually read the spec.

Usage
  mcp-pedant [options] <url>                    audit a Streamable HTTP endpoint
  mcp-pedant [options] -- <command> [args...]   audit a stdio server
  mcp-pedant rules [--json]                     list every rule

  Auditing a stdio server means running its command on this machine, as you.
  Only point this at commands you would run yourself. The command gets a short
  list of environment variables (PATH, HOME and the like), not your whole
  shell: see --pass-env.

What it calls
  By default it lists everything, calls tools declared read-only (with no
  arguments, or with arguments their own schema rejects), and calls nothing else.
  --static          read the declared surface only; call no tool and send no probe
  --probe-writes    also send schema-invalid arguments to tools that are not
                    declared read-only. A server that validates will refuse them.
                    One that does not may act on them.

Output
  --json            print the report as JSON
  --markdown        print the report as markdown
  --sarif           print the report as SARIF 2.1.0, for GitHub code scanning
  --summary-file <path>  also append the markdown report to a file, for example
                    $GITHUB_STEP_SUMMARY
  --sarif-file <path>    also write the SARIF report to a file
  --sarif-anchor <path>  the repository file SARIF results are attached to.
                    Code scanning needs a file and a line; a finding about a
                    running server has neither (default: package.json)
  --evidence        print the raw record the rules ran on, as JSON, for debugging
                    a finding you disagree with
  --fail-on <sev>   exit 1 if any finding is at or above high, medium, low or
                    info; "never" always exits 0 (default: high)
  --quiet           no progress on stderr
  --no-color        plain text

Rules
  --disable <ids>   comma-separated rule ids; "tool/*" disables a category
  --config <file>   JSON with { "disable": [...], "severity": { "<id>": "low" },
                    "failOn": "medium", "passEnv": ["NAME"] or "all" }
                    (default: ./mcp-pedant.config.json)

Connection
  --header "K: V"   HTTP header for every request; repeatable
  --env K=V         set a variable for the stdio command; repeatable
  --pass-env <names>  also hand the command these variables from your
                    environment, comma-separated; repeatable
  --pass-all-env    hand the command your whole environment, secrets included
  --cwd <dir>       working directory for the stdio command
  --timeout <ms>    per-request deadline (default 10000)
  --startup-timeout <ms>  deadline for the first reply (default 30000)

Exit codes: 0 clean, 1 findings at or above --fail-on, 2 could not audit.
`;

interface Parsed {
  command: "audit" | "rules" | "help" | "version";
  target: string[];
  json: boolean;
  markdown: boolean;
  evidence: boolean;
  summaryFile: string | null;
  sarif: boolean;
  sarifFile: string | null;
  sarifAnchor: string | null;
  failOn: Severity | "never" | null;
  level: ProbeLevel;
  quiet: boolean;
  color: boolean;
  disable: string[];
  configPath: string | null;
  headers: Record<string, string>;
  env: Record<string, string>;
  passEnv: string[];
  passAllEnv: boolean;
  cwd: string | null;
  timeoutMs: number | null;
  startupTimeoutMs: number | null;
}

class UsageError extends Error {}

function isSeverity(value: string): value is Severity {
  return (SEVERITY_ORDER as readonly string[]).includes(value);
}

export function parseArgs(argv: string[]): Parsed {
  const parsed: Parsed = {
    command: "audit",
    target: [],
    json: false,
    markdown: false,
    evidence: false,
    summaryFile: null,
    sarif: false,
    sarifFile: null,
    sarifAnchor: null,
    failOn: null,
    level: "safe",
    quiet: false,
    color: process.stdout.isTTY && !process.env["NO_COLOR"],
    disable: [],
    configPath: null,
    headers: {},
    env: {},
    passEnv: [],
    passAllEnv: false,
    cwd: null,
    timeoutMs: null,
    startupTimeoutMs: null,
  };

  let index = 0;
  const value = (flag: string): string => {
    const next = argv[++index];
    if (next === undefined) throw new UsageError(`${flag} needs a value.`);
    return next;
  };
  const milliseconds = (flag: string): number => {
    const number = Number(value(flag));
    if (!Number.isFinite(number) || number <= 0) throw new UsageError(`${flag} needs a positive number of milliseconds.`);
    return number;
  };

  for (; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    if (arg === "--") {
      parsed.target = argv.slice(index + 1);
      break;
    }
    if (!arg.startsWith("-")) {
      // The first bare word starts the target; everything after it is the server's.
      parsed.target = argv.slice(index);
      break;
    }
    switch (arg) {
      case "-h":
      case "--help":
        parsed.command = "help";
        break;
      case "-v":
      case "--version":
        parsed.command = "version";
        break;
      case "--json":
        parsed.json = true;
        break;
      case "--markdown":
        parsed.markdown = true;
        break;
      case "--evidence":
        parsed.evidence = true;
        break;
      case "--sarif":
        parsed.sarif = true;
        break;
      case "--sarif-file":
        parsed.sarifFile = value(arg);
        break;
      case "--sarif-anchor":
        parsed.sarifAnchor = value(arg);
        break;
      case "--static":
        parsed.level = "static";
        break;
      case "--probe-writes":
        parsed.level = "writes";
        break;
      case "--quiet":
        parsed.quiet = true;
        break;
      case "--no-color":
        parsed.color = false;
        break;
      case "--fail-on": {
        const level = value(arg);
        if (level !== "never" && !isSeverity(level)) throw new UsageError(`--fail-on takes high, medium, low, info or never, not "${level}".`);
        parsed.failOn = level;
        break;
      }
      case "--disable":
        parsed.disable.push(...value(arg).split(",").map((id) => id.trim()).filter(Boolean));
        break;
      case "--summary-file":
        parsed.summaryFile = value(arg);
        break;
      case "--config":
        parsed.configPath = value(arg);
        break;
      case "--header": {
        const header = value(arg);
        const colon = header.indexOf(":");
        if (colon <= 0) throw new UsageError(`--header takes "Name: value", not "${header}".`);
        parsed.headers[header.slice(0, colon).trim().toLowerCase()] = header.slice(colon + 1).trim();
        break;
      }
      case "--env": {
        const pair = value(arg);
        const equals = pair.indexOf("=");
        if (equals <= 0) throw new UsageError(`--env takes NAME=value, not "${pair}".`);
        parsed.env[pair.slice(0, equals)] = pair.slice(equals + 1);
        break;
      }
      case "--pass-env":
        parsed.passEnv.push(...value(arg).split(",").map((name) => name.trim()).filter(Boolean));
        break;
      case "--pass-all-env":
        parsed.passAllEnv = true;
        break;
      case "--cwd":
        parsed.cwd = value(arg);
        break;
      case "--timeout":
        parsed.timeoutMs = milliseconds(arg);
        break;
      case "--startup-timeout":
        parsed.startupTimeoutMs = milliseconds(arg);
        break;
      default:
        throw new UsageError(`Unknown option ${arg}. Put the server command after "--" if that was meant for it.`);
    }
  }

  if (parsed.command === "audit" && parsed.target[0] === "rules") parsed.command = "rules";
  return parsed;
}

interface FileConfig extends AuditConfig {
  failOn?: Severity | "never";
  /** Names of environment variables to hand a stdio server, or "all". */
  passEnv?: string[] | "all";
}

export function loadConfig(path: string | null): FileConfig {
  const file = resolve(path ?? "mcp-pedant.config.json");
  if (!existsSync(file)) {
    if (path !== null) throw new UsageError(`Config file not found: ${file}`);
    return {};
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new UsageError(`${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(raw)) throw new UsageError(`${file} must contain a JSON object.`);

  const config: FileConfig = {};
  const known = new Set(rules.map((rule) => rule.id));
  if (Array.isArray(raw["disable"])) config.disable = raw["disable"].filter((id): id is string => typeof id === "string");
  if (isRecord(raw["severity"])) {
    config.severity = {};
    for (const [id, severity] of Object.entries(raw["severity"])) {
      if (!known.has(id)) throw new UsageError(`${file}: "${id}" is not a rule. Run "mcp-pedant rules" for the list.`);
      if (typeof severity !== "string" || !isSeverity(severity)) throw new UsageError(`${file}: severity for "${id}" must be high, medium, low or info.`);
      config.severity[id] = severity;
    }
  }
  const failOn = raw["failOn"];
  if (typeof failOn === "string" && (failOn === "never" || isSeverity(failOn))) config.failOn = failOn;
  const passEnv = raw["passEnv"];
  if (passEnv === "all") config.passEnv = "all";
  else if (Array.isArray(passEnv) && passEnv.every((name): name is string => typeof name === "string")) config.passEnv = passEnv;
  else if (passEnv !== undefined) throw new UsageError(`${file}: "passEnv" must be a list of variable names or "all".`);
  return config;
}

function checkDisabled(ids: string[]): void {
  const known = new Set(rules.map((rule) => rule.id));
  const categories = new Set(rules.map((rule) => `${rule.id.split("/")[0] ?? ""}/*`));
  for (const id of ids) {
    if (!known.has(id) && !categories.has(id)) throw new UsageError(`"${id}" is not a rule. Run "mcp-pedant rules" for the list.`);
  }
}

function targetOf(parsed: Parsed, fileConfig: FileConfig = {}): Target {
  const [first, ...rest] = parsed.target;
  if (first === undefined) throw new UsageError("Nothing to audit. Give a URL, or a command after \"--\".");
  if (/^https?:\/\//i.test(first)) {
    if (rest.length > 0) throw new UsageError("A URL takes no further arguments.");
    return { kind: "http", url: first, headers: parsed.headers };
  }
  const all = parsed.passAllEnv || fileConfig.passEnv === "all";
  const names = [...(Array.isArray(fileConfig.passEnv) ? fileConfig.passEnv : []), ...parsed.passEnv];
  const inheritEnv = all ? ("all" as const) : names.length > 0 ? names : ("default" as const);
  return { kind: "stdio", command: first, args: rest, env: parsed.env, inheritEnv, ...(parsed.cwd !== null ? { cwd: parsed.cwd } : {}) };
}

function printRules(json: boolean): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(rules.map(({ check: _check, ...meta }) => meta), null, 2)}\n`);
    return;
  }
  const width = Math.max(...rules.map((rule) => rule.id.length));
  for (const rule of rules) {
    process.stdout.write(`${rule.id.padEnd(width)}  ${rule.severity.padEnd(6)}  ${rule.basis.padEnd(11)}  ${rule.title}\n`);
  }
}

export async function main(argv: string[]): Promise<number> {
  let parsed: Parsed;
  try {
    parsed = parseArgs(argv);
    if (parsed.command === "help") {
      process.stdout.write(HELP);
      return 0;
    }
    if (parsed.command === "version") {
      process.stdout.write(`${VERSION}\n`);
      return 0;
    }
    if (parsed.command === "rules") {
      printRules(parsed.json || parsed.target.includes("--json"));
      return 0;
    }

    const fileConfig = loadConfig(parsed.configPath);
    const disable = [...(fileConfig.disable ?? []), ...parsed.disable];
    checkDisabled(disable);
    const target = targetOf(parsed, fileConfig);
    const failOn = parsed.failOn ?? fileConfig.failOn ?? "high";
    const say = (message: string): void => {
      if (!parsed.quiet) process.stderr.write(`${message}\n`);
    };

    if (target.kind === "stdio") {
      const inherit = target.inheritEnv ?? "default";
      const environment =
        inherit === "all"
          ? "It gets your whole environment, secrets included, because you asked for that."
          : `It gets a short list of environment variables (PATH, HOME and the like)${inherit === "default" ? "" : `, plus ${inherit.join(", ")}`}, not your whole shell.`;
      say(`Running \`${[target.command, ...target.args].join(" ")}\` on this machine. It can do anything you can. ${environment}`);
    }
    const { report, evidence } = await audit(target, {
      level: parsed.level,
      ...(parsed.timeoutMs !== null ? { timeoutMs: parsed.timeoutMs } : {}),
      ...(parsed.startupTimeoutMs !== null ? { startupTimeoutMs: parsed.startupTimeoutMs } : {}),
      config: { disable, ...(fileConfig.severity ? { severity: fileConfig.severity } : {}) },
      onProgress: (message) => {
        say(`  ${message}`);
      },
    });

    const sarifOptions = parsed.sarifAnchor !== null ? { anchor: parsed.sarifAnchor } : {};
    if (parsed.evidence) process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
    else if (parsed.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    else if (parsed.sarif) process.stdout.write(renderSarif(report, sarifOptions));
    else if (parsed.markdown) process.stdout.write(renderMarkdown(report));
    else process.stdout.write(`${parsed.quiet ? "" : "\n"}${renderText(report, { color: parsed.color })}`);

    if (parsed.summaryFile !== null) appendFileSync(parsed.summaryFile, renderMarkdown(report));
    if (parsed.sarifFile !== null) writeFileSync(parsed.sarifFile, renderSarif(report, sarifOptions));

    if (report.fatal !== null) return 2;
    if (failOn === "never") return 0;
    return report.findings.some((finding) => atOrAbove(finding.severity, failOn)) ? 1 : 0;
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`mcp-pedant: ${error.message}\nRun "mcp-pedant --help" for usage.\n`);
      return 2;
    }
    process.stderr.write(`mcp-pedant: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    return 2;
  }
}

// Run only as the entry point, so tests can import `main`.
const invoked = process.argv[1] !== undefined && /(^|[\\/])(cli\.js|mcp-pedant)$/.test(process.argv[1]);
if (invoked) {
  void main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
