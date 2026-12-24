import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { audit, type AuditOptions } from "./audit.js";
import type { Target } from "./collect.js";
import { renderMarkdown } from "./report.js";
import { rules } from "./rules/index.js";
import { VERSION } from "./version.js";

const INSTRUCTIONS = [
  "mcp-pedant reviews MCP servers. Use `audit_server` on a server you are building or evaluating: it connects as a client,",
  "reads the declared tools, probes error handling, and returns graded findings, each with a fix and a spec reference.",
  "Fix the high and medium findings, then run it again; the result is deterministic, so a finding that is still there was not fixed.",
  "`audit_server` launches the command it is given, so only pass commands the user would run themselves.",
  "`list_rules` and `explain_rule` are reference lookups and start nothing.",
].join(" ");

const severity = z.enum(["high", "medium", "low", "info"]);
const basis = z.enum(["spec-must", "spec-should", "spec", "opinion"]).describe('Where the rule comes from. "opinion" is the author\'s judgment, argued in the rationale.');

const ruleShape = z.object({
  id: z.string(),
  severity,
  basis,
  title: z.string(),
  rationale: z.string(),
  ref: z.string().describe("URL of the spec or SDK section the rule rests on."),
  cites: z
    .array(z.object({ quote: z.string().describe("The sentence, verbatim."), url: z.string() }))
    .optional()
    .describe("The spec sentences the rule relies on. Present on every rule whose basis is spec-must or spec-should."),
  fix: z.string(),
});

const reportShape = z.object({
  tool: z.object({ name: z.string(), version: z.string() }),
  target: z.string(),
  transport: z.enum(["stdio", "http"]),
  fatal: z.string().nullable().describe("Why the audit could not run. Null when it ran."),
  server: z.object({ name: z.string().nullable(), version: z.string().nullable() }),
  grade: z
    .object({
      score: z.number().int().describe("0 to 100."),
      letter: z.enum(["A", "B", "C", "D", "F"]),
      counts: z.object({ high: z.number().int(), medium: z.number().int(), low: z.number().int(), info: z.number().int() }),
    })
    .nullable(),
  findings: z.array(ruleShape.extend({ subject: z.string().nullable().describe("The tool, prompt or resource concerned."), message: z.string() })),
  exercised: z
    .object({
      eras: z.array(z.string()),
      level: z.enum(["static", "safe", "writes"]),
      counts: z.object({ tools: z.number().int(), prompts: z.number().int(), resources: z.number().int() }),
      called: z.array(z.string()),
      unfinished: z.array(z.string()),
      sentInvalid: z.array(z.string()),
      notCalled: z.record(z.string(), z.array(z.string())),
      read: z.array(z.string()).describe("URIs of listed resources that were read."),
      fetched: z.array(z.string()).describe("Names of listed prompts that were fetched with no arguments."),
    })
    .describe("What the audit did and did not call. The grade covers only this."),
  coldStartMs: z.number().nullable(),
  elapsedMs: z.number(),
});

export interface ServerDeps {
  /** Replaceable so the server can be tested without spawning anything. */
  runAudit?: (target: Target, options: AuditOptions) => ReturnType<typeof audit>;
  /** HTTP headers for audited endpoints, from the server's own environment. */
  headers?: Record<string, string>;
}

function fail(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

export function createServer(deps: ServerDeps = {}): McpServer {
  const runAudit = deps.runAudit ?? audit;
  const server = new McpServer({ name: "mcp-pedant", title: "mcp-pedant", version: VERSION }, { instructions: INSTRUCTIONS });

  server.registerTool(
    "audit_server",
    {
      title: "Audit an MCP server",
      description: [
        "Review an MCP server the way a careful client would. Use when you have built or changed an MCP server and want to know what is wrong with it before a host or a model finds out, or when deciding whether a third-party server is well made.",
        "Give either `command` (a stdio server; it is launched on this machine and can do anything the user can, with a short default environment) or `url` (a Streamable HTTP endpoint), never both.",
        "It lists tools, prompts and resources, checks them against the MCP spec, and probes error handling. It reads a few listed resources, fetches prompts that need no arguments, and only calls tools the server declares read-only; set `level` to change that.",
        "Returns a grade and findings with a fix and a reference for each. Do not use it to test what a tool does: it checks the server's contract, not its behaviour on real input.",
      ].join(" "),
      inputSchema: z.object({
        command: z.string().min(1).max(1024).optional().describe('Executable that starts a stdio server, for example "node". Not a shell line: arguments go in `args`.'),
        args: z.array(z.string().max(4096)).max(64).optional().describe('Arguments for `command`, for example ["dist/index.js"].'),
        cwd: z.string().max(4096).optional().describe("Working directory for `command`. Defaults to this server's."),
        pass_env: z
          .array(z.string().min(1).max(128))
          .max(32)
          .optional()
          .describe('Names of environment variables to hand `command`, for example ["DATABASE_URL"]. Names only: the values are read from this server\'s own environment. By default the command gets PATH, HOME and little else.'),
        url: z.string().url().max(2048).optional().describe("Streamable HTTP endpoint, for example http://localhost:3000/mcp."),
        level: z
          .enum(["static", "safe", "writes"])
          .optional()
          .describe('"static" reads declarations only. "safe" (default) also calls read-only tools and sends them invalid arguments. "writes" sends invalid arguments to every tool, which a server that does not validate may act on; ask the user first.'),
        disable: z.array(z.string().max(80)).max(64).optional().describe('Rule ids to skip, for example ["tools/inputs-unbounded"]. See `list_rules`.'),
      }),
      outputSchema: reportShape,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async ({ command, args, cwd, pass_env, url, level, disable }) => {
      if ((command === undefined) === (url === undefined)) return fail("Give exactly one of `command` or `url`.");
      const known = new Set(rules.map((rule) => rule.id));
      const unknown = (disable ?? []).filter((id) => !known.has(id) && !id.endsWith("/*"));
      if (unknown.length > 0) return fail(`Not a rule: ${unknown.join(", ")}. Call \`list_rules\` for the ids.`);

      const target: Target =
        command !== undefined
          ? { kind: "stdio", command, args: args ?? [], inheritEnv: pass_env !== undefined && pass_env.length > 0 ? pass_env : "default", ...(cwd !== undefined ? { cwd } : {}) }
          : { kind: "http", url: url ?? "", ...(deps.headers ? { headers: deps.headers } : {}) };
      const { report } = await runAudit(target, { level: level ?? "safe", config: { disable: disable ?? [] } });
      return { content: [{ type: "text", text: renderMarkdown(report) }], structuredContent: report };
    },
  );

  server.registerTool(
    "list_rules",
    {
      title: "List audit rules",
      description:
        "List every rule `audit_server` applies, with its severity and where its authority comes from. Use to see what is checked before running an audit, or to find the id of a rule to disable. For the full reasoning behind one rule, call `explain_rule` instead.",
      inputSchema: z.object({
        severity: severity.optional().describe("Only rules of this severity."),
      }),
      outputSchema: z.object({ rules: z.array(ruleShape.pick({ id: true, severity: true, basis: true, title: true })) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ severity: only }) => {
      const listed = rules.filter((rule) => only === undefined || rule.severity === only).map(({ id, severity: level, basis: source, title }) => ({ id, severity: level, basis: source, title }));
      const text = listed.map((rule) => `${rule.id} (${rule.severity}, ${rule.basis}): ${rule.title}`).join("\n");
      return { content: [{ type: "text", text: text || "No rules at that severity." }], structuredContent: { rules: listed } };
    },
  );

  server.registerTool(
    "explain_rule",
    {
      title: "Explain an audit rule",
      description:
        "Explain one rule: why it exists, the spec or SDK section behind it, and how to fix a finding. Use when an `audit_server` finding needs more context than its one-line message, or before deciding that a rule does not apply. Needs a rule id from a finding or from `list_rules`.",
      inputSchema: z.object({
        id: z.string().min(1).max(80).describe('A rule id, for example "tool/annotations-missing".'),
      }),
      outputSchema: ruleShape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ id }) => {
      const rule = rules.find((candidate) => candidate.id === id);
      if (!rule) {
        const near = rules.filter((candidate) => candidate.id.startsWith(`${id.split("/")[0] ?? ""}/`)).map((candidate) => candidate.id);
        return fail(`No rule "${id}". ${near.length > 0 ? `Rules in that category: ${near.join(", ")}.` : "Call `list_rules` for the ids."}`);
      }
      const { check: _check, ...meta } = rule;
      const text = `${meta.id} (${meta.severity}, ${meta.basis})\n${meta.title}\n\nWhy: ${meta.rationale}\nFix: ${meta.fix}\nReference: ${meta.ref}`;
      return { content: [{ type: "text", text }], structuredContent: meta };
    },
  );

  return server;
}
