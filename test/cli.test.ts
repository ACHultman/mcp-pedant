import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { audit, reportOf, type Report } from "../src/audit.js";
import { loadConfig, parseArgs } from "../src/cli.js";
import { collect } from "../src/collect.js";
import { remark, renderMarkdown, renderText } from "../src/report.js";
import { rules } from "../src/rules/index.js";
import { VERSION } from "../src/version.js";
import { FAST, httpTarget, RAW_SERVER } from "./helpers.js";

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** Run the built CLI as a real process and capture everything. */
async function cli(args: string[], cwd = ROOT): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run(process.execPath, [join(ROOT, "dist/cli.js"), ...args], { cwd, env: { ...process.env, NO_COLOR: "1" } });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

const server = (flags: object = {}): string[] => ["--", process.execPath, RAW_SERVER, JSON.stringify(flags)];
const fastFlags = ["--timeout", "1500", "--startup-timeout", "5000"];

describe("argument parsing", () => {
  test("everything after the first bare word belongs to the server", () => {
    const parsed = parseArgs(["--json", "node", "server.js", "--json", "--static"]);
    expect(parsed).toMatchObject({ json: true, level: "safe", target: ["node", "server.js", "--json", "--static"] });
  });
  test("-- separates explicitly", () => {
    expect(parseArgs(["--static", "--", "--weird-binary"]).target).toEqual(["--weird-binary"]);
  });
  test("flags", () => {
    const parsed = parseArgs(["--probe-writes", "--fail-on", "low", "--disable", "tool/*, era/legacy-only", "--header", "Authorization: Bearer x:y", "--env", "A=b=c", "https://x.test/mcp"]);
    expect(parsed).toMatchObject({ level: "writes", failOn: "low", disable: ["tool/*", "era/legacy-only"], headers: { authorization: "Bearer x:y" }, env: { A: "b=c" }, target: ["https://x.test/mcp"] });
  });
  test.each([[["--fail-on", "loud"]], [["--timeout", "soon"]], [["--header", "nocolon"]], [["--frobnicate"]], [["--env"]]])("rejects %j", (args) => {
    expect(() => parseArgs(args)).toThrow();
  });
});

describe("config file", () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-pedant-test-"));
  test("loads disable, severity and failOn", () => {
    const file = join(dir, "ok.json");
    writeFileSync(file, JSON.stringify({ disable: ["tools/inputs-unbounded"], severity: { "era/legacy-only": "info" }, failOn: "medium" }));
    expect(loadConfig(file)).toEqual({ disable: ["tools/inputs-unbounded"], severity: { "era/legacy-only": "info" }, failOn: "medium" });
  });
  test("refuses a rule id that does not exist", () => {
    const file = join(dir, "bad.json");
    writeFileSync(file, JSON.stringify({ severity: { "tool/made-up": "low" } }));
    expect(() => loadConfig(file)).toThrow(/not a rule/);
  });
  test("a missing default config is fine; a missing named one is not", () => {
    expect(() => loadConfig(join(dir, "absent.json"))).toThrow(/not found/);
  });
  test("disabling and re-grading rules changes the report", async () => {
    const evidence = await collect(httpTarget({ eras: "legacy", unknownToolAsResult: true }), FAST);
    expect(reportOf(evidence).findings.map((finding) => finding.id)).toEqual(["era/legacy-only", "call/unknown-tool-not-protocol-error"]);
    expect(reportOf(evidence, { disable: ["call/*"] }).findings.map((finding) => finding.id)).toEqual(["era/legacy-only"]);
    expect(reportOf(evidence, { disable: ["era/legacy-only"], severity: { "call/unknown-tool-not-protocol-error": "high" } }).findings).toMatchObject([{ severity: "high" }]);
  });
});

describe("the command itself", () => {
  test("exit 0 and a report on a clean server", async () => {
    const result = await cli([...fastFlags, ...server()]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Grade A  100/100");
    expect(result.stdout).toContain("Did not call (not declared read-only): add_note.");
    // Running someone's command is said out loud, on stderr, before it happens.
    expect(result.stderr).toContain("on this machine");
  });

  test("exit 1 when a finding reaches --fail-on, 0 when it does not", async () => {
    const flags = { validationAsProtocolError: true };
    expect((await cli([...fastFlags, "--quiet", ...server(flags)])).code).toBe(0);
    expect((await cli([...fastFlags, "--quiet", "--fail-on", "medium", ...server(flags)])).code).toBe(1);
    expect((await cli([...fastFlags, "--quiet", "--fail-on", "never", ...server({ stdoutNoise: true })])).code).toBe(0);
    expect((await cli([...fastFlags, "--quiet", ...server({ stdoutNoise: true })])).code).toBe(1);
  });

  test("--json prints only the report, and it parses", async () => {
    const result = await cli([...fastFlags, "--json", "--quiet", ...server({ noCacheHints: true })]);
    const report = JSON.parse(result.stdout) as Report;
    expect(report.tool).toEqual({ name: "mcp-pedant", version: VERSION });
    expect(report.findings.map((finding) => finding.id)).toEqual(["protocol/cache-hints-missing"]);
    expect(report.findings[0]).toHaveProperty("ref");
    expect(report.findings[0]).toHaveProperty("fix");
    expect(result.stderr).toBe("");
  });

  test("--disable removes a rule, and an unknown id is a usage error", async () => {
    const off = await cli([...fastFlags, "--quiet", "--fail-on", "low", "--disable", "protocol/cache-hints-missing", ...server({ noCacheHints: true })]);
    expect(off.code).toBe(0);
    const typo = await cli(["--disable", "protocol/cache-hint", ...server()]);
    expect(typo.code).toBe(2);
    expect(typo.stderr).toContain("is not a rule");
  });

  test("exit 2 when there is nothing to audit or it cannot connect", async () => {
    expect((await cli([])).code).toBe(2);
    const dead = await cli([...fastFlags, "--quiet", "--", "mcp-pedant-no-such-binary"]);
    expect(dead.code).toBe(2);
    expect(dead.stdout).toContain("No audit.");
  });

  test("rules lists every rule", async () => {
    const text = await cli(["rules"]);
    for (const rule of rules) expect(text.stdout).toContain(rule.id);
    const json = JSON.parse((await cli(["rules", "--json"])).stdout) as { id: string }[];
    expect(json.map((rule) => rule.id)).toEqual(rules.map((rule) => rule.id));
  });

  test("--version matches package.json", async () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string };
    expect((await cli(["--version"])).stdout.trim()).toBe(pkg.version);
    expect(VERSION).toBe(pkg.version);
  });
});

describe("rendering", () => {
  test("text and markdown carry every finding, its fix and its reference", async () => {
    const { report } = await audit(httpTarget({ validationAsProtocolError: true, noCacheHints: true }), FAST);
    for (const rendered of [renderText(report), renderMarkdown(report)]) {
      for (const finding of report.findings) {
        expect(rendered).toContain(finding.id);
        expect(rendered).toContain(finding.ref);
      }
      expect(rendered).toContain("What I did");
    }
  });

  test("findings that say the same thing are merged into one line", async () => {
    const { report } = await audit(httpTarget({ validationAsProtocolError: true }), FAST);
    expect(report.findings).toHaveLength(2);
    expect(renderText(report).match(/got JSON-RPC error/g)).toHaveLength(2);
    const { report: silent } = await audit(httpTarget({ silentError: true }), FAST);
    expect(renderText(silent)).toContain("get_note, list_notes: `isError: true` with no text content.");
  });

  test("exactly one remark, and it depends only on the outcome", async () => {
    const clean = (await audit(httpTarget(), FAST)).report;
    const broken = (await audit(httpTarget({ outputViolation: true }), FAST)).report;
    expect(remark(clean)).not.toBe(remark(broken));
    expect(remark(clean)).toBe(remark((await audit(httpTarget(), FAST)).report));
    expect(renderText(clean).trimEnd().split("\n").at(-1)).toBe(remark(clean));
  });

  test("no colour codes unless asked", async () => {
    const { report } = await audit(httpTarget({ noCacheHints: true }), FAST);
    expect(renderText(report)).not.toContain("\u001b[");
    expect(renderText(report, { color: true })).toContain("\u001b[");
  });

  test("a failed audit renders as a failure, with no grade", async () => {
    const { report } = await audit(httpTarget({ requireAuth: true }), FAST);
    expect(renderText(report)).toContain("No audit.");
    expect(renderText(report)).not.toContain("Grade");
    expect(renderMarkdown(report)).toContain("No audit.");
  });
});
