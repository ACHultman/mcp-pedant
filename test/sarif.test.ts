import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { audit } from "../src/audit.js";
import { renderSarif } from "../src/sarif.js";
import { FAST, httpTarget, RAW_SERVER } from "./helpers.js";

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL("..", import.meta.url));

interface Sarif {
  version: string;
  runs: {
    tool: { driver: { name: string; version: string; rules: { id: string; shortDescription: { text: string }; fullDescription: { text: string }; help: { text: string; markdown: string }; helpUri: string }[] } };
    invocations: { executionSuccessful: boolean }[];
    results: {
      ruleId: string;
      ruleIndex: number;
      level: string;
      message: { text: string };
      locations: { physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number; startColumn: number; endLine: number; endColumn: number } } }[];
      partialFingerprints: Record<string, string>;
      properties: { basis: string; severity: string };
    }[];
  }[];
}

describe("SARIF", () => {
  test("carries every property GitHub code scanning lists as required", async () => {
    const { report } = await audit(httpTarget({ validationAsProtocolError: true, outputViolation: true, noCacheHints: true }), FAST);
    const sarif = JSON.parse(renderSarif(report)) as Sarif;
    expect(sarif.version).toBe("2.1.0");
    const run = sarif.runs[0];
    if (!run) throw new Error("no run");
    expect(run.tool.driver).toMatchObject({ name: "mcp-pedant", version: report.tool.version });
    expect(run.invocations[0]?.executionSuccessful).toBe(true);
    expect(run.results).toHaveLength(report.findings.length);
    expect(new Set(run.tool.driver.rules.map((rule) => rule.id))).toEqual(new Set(report.findings.map((finding) => finding.id)));

    for (const rule of run.tool.driver.rules) {
      for (const text of [rule.id, rule.shortDescription.text, rule.fullDescription.text, rule.help.text, rule.helpUri]) expect(text.length).toBeGreaterThan(0);
    }
    for (const result of run.results) {
      expect(run.tool.driver.rules[result.ruleIndex]?.id).toBe(result.ruleId);
      expect(result.message.text.length).toBeGreaterThan(0);
      const location = result.locations[0]?.physicalLocation;
      expect(location?.artifactLocation.uri).toBe("package.json");
      expect(location?.region).toEqual({ startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 });
      expect(Object.values(result.partialFingerprints)[0]).toMatch(/^[0-9a-f]{32}$/);
    }
  });

  test("severity maps to level, and the basis travels with the result", async () => {
    const { report } = await audit(httpTarget({ outputViolation: true, noInstructions: true, unknownToolAsResult: true, noCacheHints: true }), FAST);
    const results = (JSON.parse(renderSarif(report)) as Sarif).runs[0]?.results ?? [];
    const level = (id: string): unknown => results.find((result) => result.ruleId === id)?.level;
    expect(level("call/output-schema-violation")).toBe("error");
    expect(level("protocol/cache-hints-missing")).toBe("warning");
    expect(level("call/unknown-tool-not-protocol-error")).toBe("note");
    expect(level("server/instructions-missing")).toBe("note");
    expect(results.find((result) => result.ruleId === "call/output-schema-violation")?.properties).toMatchObject({ basis: "spec-must", severity: "high" });
    expect(results.find((result) => result.ruleId === "call/output-schema-violation")?.message.text).toContain("The specification says MUST.");
  });

  test("the same finding has the same fingerprint on the next run, and different findings differ", async () => {
    const once = JSON.parse(renderSarif((await audit(httpTarget({ silentError: true }), FAST)).report)) as Sarif;
    const twice = JSON.parse(renderSarif((await audit(httpTarget({ silentError: true }), FAST)).report)) as Sarif;
    const prints = (sarif: Sarif): string[] => (sarif.runs[0]?.results ?? []).map((result) => Object.values(result.partialFingerprints)[0] ?? "");
    expect(prints(once)).toEqual(prints(twice));
    expect(new Set(prints(once)).size).toBe(prints(once).length);
    expect(prints(once).length).toBe(2);
  });

  test("a clean server is an empty, successful run; a failed audit is an unsuccessful one", async () => {
    const clean = JSON.parse(renderSarif((await audit(httpTarget(), FAST)).report)) as Sarif;
    expect(clean.runs[0]).toMatchObject({ results: [], invocations: [{ executionSuccessful: true }] });
    const failed = JSON.parse(renderSarif((await audit(httpTarget({ requireAuth: true }), FAST)).report)) as Sarif;
    expect(failed.runs[0]).toMatchObject({ results: [], invocations: [{ executionSuccessful: false }] });
  });

  test("the anchor is a repository-relative path with forward slashes", async () => {
    const { report } = await audit(httpTarget({ noInstructions: true }), FAST);
    const sarif = JSON.parse(renderSarif(report, { anchor: ".\\src\\server.ts" })) as Sarif;
    expect(sarif.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri).toBe("src/server.ts");
  });
});

describe("files the CLI writes for CI", () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-pedant-ci-"));
  const cli = (args: string[]) =>
    run(process.execPath, [join(ROOT, "dist/cli.js"), "--quiet", "--timeout", "1500", "--fail-on", "never", ...args, "--", process.execPath, RAW_SERVER, JSON.stringify({ noCacheHints: true })], { cwd: ROOT });

  test("--sarif-file and --summary-file are written alongside the normal report", async () => {
    const sarifFile = join(dir, "out.sarif");
    const summaryFile = join(dir, "summary.md");
    const { stdout } = await cli(["--sarif-file", sarifFile, "--sarif-anchor", "src/index.ts", "--summary-file", summaryFile]);
    expect(stdout).toContain("Grade");
    const sarif = JSON.parse(readFileSync(sarifFile, "utf8")) as Sarif;
    expect(sarif.runs[0]?.results.map((result) => result.ruleId)).toEqual(["protocol/cache-hints-missing"]);
    expect(sarif.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri).toBe("src/index.ts");
    const summary = readFileSync(summaryFile, "utf8");
    expect(summary).toContain("## mcp-pedant");
    expect(summary).toContain("`protocol/cache-hints-missing` (spec: MUST)");
    expect(summary).toContain("### What I did");
  });

  test("the summary file is appended to, as $GITHUB_STEP_SUMMARY expects; the SARIF file is replaced", async () => {
    const sarifFile = join(dir, "twice.sarif");
    const summaryFile = join(dir, "twice.md");
    await cli(["--sarif-file", sarifFile, "--summary-file", summaryFile]);
    await cli(["--sarif-file", sarifFile, "--summary-file", summaryFile]);
    expect(readFileSync(summaryFile, "utf8").match(/## mcp-pedant/g)).toHaveLength(2);
    expect(() => JSON.parse(readFileSync(sarifFile, "utf8")) as unknown).not.toThrow();
  });

  test("--sarif prints SARIF and nothing else", async () => {
    const { stdout } = await cli(["--sarif"]);
    expect((JSON.parse(stdout) as Sarif).version).toBe("2.1.0");
  });
});
