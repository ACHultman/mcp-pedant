import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { audit, type Report } from "../src/audit.js";
import { rules } from "../src/rules/index.js";
import { FAST, RAW_SERVER } from "./helpers.js";

const SERVER = fileURLToPath(new URL("../dist/server-main.js", import.meta.url));

/** The server mode, driven by the official SDK client in each protocol era. */
describe.each([
  ["2026-07-28", { versionNegotiation: { mode: "auto" as const } }, "modern"],
  ["2025-11-25", {}, "legacy"],
])("MCP server mode, %s", (_label, options, era) => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ name: "mcp-pedant-tests", version: "0.0.0" }, options);
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], stderr: "ignore" }));
  });
  afterAll(async () => {
    await client.close();
  });

  test("connects in the expected era and lists three tools", async () => {
    expect(client.getProtocolEra()).toBe(era);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["audit_server", "list_rules", "explain_rule"]);
    expect(client.getInstructions()).toContain("audit_server");
  });

  test("list_rules returns every rule, structured", async () => {
    const result = await client.callTool({ name: "list_rules", arguments: {} });
    const listed = (result.structuredContent as { rules: { id: string }[] }).rules;
    expect(listed.map((rule) => rule.id)).toEqual(rules.map((rule) => rule.id));
    const high = await client.callTool({ name: "list_rules", arguments: { severity: "high" } });
    expect((high.structuredContent as { rules: { severity: string }[] }).rules.every((rule) => rule.severity === "high")).toBe(true);
  });

  test("explain_rule explains, and an unknown id is a tool error that says what would work", async () => {
    const result = await client.callTool({ name: "explain_rule", arguments: { id: "tool/annotations-missing" } });
    expect(result.structuredContent).toMatchObject({ id: "tool/annotations-missing", basis: "spec" });
    const missing = await client.callTool({ name: "explain_rule", arguments: { id: "tool/nope" } });
    expect(missing.isError).toBe(true);
    expect(JSON.stringify(missing.content)).toContain("tool/annotations-missing");
  });

  test("audit_server audits a real child process and returns the report both ways", async () => {
    const result = await client.callTool({ name: "audit_server", arguments: { command: process.execPath, args: [RAW_SERVER, JSON.stringify({ validationAsProtocolError: true })] } });
    const report = result.structuredContent as Report;
    expect(report.grade?.letter).toBe("A");
    expect([...new Set(report.findings.map((finding) => finding.id))]).toEqual(["call/validation-as-protocol-error"]);
    expect(JSON.stringify(result.content)).toContain("call/validation-as-protocol-error");
  });

  test("audit_server refuses ambiguous or unknown input as a tool error", async () => {
    const both = await client.callTool({ name: "audit_server", arguments: { command: "node", url: "http://localhost:1/mcp" } });
    expect(both.isError).toBe(true);
    const neither = await client.callTool({ name: "audit_server", arguments: {} });
    expect(neither.isError).toBe(true);
    const typo = await client.callTool({ name: "audit_server", arguments: { command: "node", disable: ["tool/nope"] } });
    expect(JSON.stringify(typo.content)).toContain("Not a rule");
  });

  test("a server that cannot be started is a report, not an exception", async () => {
    const result = await client.callTool({ name: "audit_server", arguments: { command: "mcp-pedant-no-such-binary" } });
    expect((result.structuredContent as Report).fatal).toContain("could not start");
  });
});

test("the server mode passes its own audit with nothing above info", async () => {
  const { report } = await audit({ kind: "stdio", command: process.execPath, args: [SERVER] }, FAST);
  expect(report.findings.filter((finding) => finding.severity !== "info")).toEqual([]);
  // It audits itself without starting anything: the tool that launches commands is not read-only.
  expect(report.exercised.notCalled).toEqual({ "not declared read-only": ["audit_server"] });
});
