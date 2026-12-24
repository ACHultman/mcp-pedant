import { beforeAll, describe, expect, test } from "vitest";
import { judge } from "../src/audit.js";
import { collect } from "../src/collect.js";
import type { Evidence, Json } from "../src/evidence.js";
import { rules } from "../src/rules/index.js";
import { auditIds, FAST, httpTarget, ruleIds, stdioTarget, type Flags } from "./helpers.js";

/**
 * Every rule is tested the same way: start from a server with nothing wrong,
 * introduce exactly one fault, and require that the audit reports exactly the
 * rule for that fault. "Exactly" does the work of a mutation test in both
 * directions: the rule fires, and nothing else is disturbed by the change.
 */

// ---- Faults in the declared surface: edit a clean record, judge it. --------

type Edit = (evidence: Evidence) => void;

const tool = (evidence: Evidence, name: string): Json => {
  const found = evidence.lists.tools.items.find((item) => item["name"] === name);
  if (!found) throw new Error(`fixture has no tool ${name}`);
  return found;
};
const input = (evidence: Evidence, name: string): Json => tool(evidence, name)["inputSchema"] as Json;
const properties = (evidence: Evidence, name: string): Record<string, Json> => input(evidence, name)["properties"] as Record<string, Json>;

const surfaceFaults: [id: string, edit: Edit, also?: string[]][] = [
  ["tool/name-invalid", (e) => void (tool(e, "get_note")["name"] = "get note!")],
  ["tool/name-duplicate", (e) => void e.lists.tools.items.push(structuredClone(tool(e, "get_note")))],
  ["tool/description-missing", (e) => void delete tool(e, "get_note")["description"]],
  ["tool/description-thin", (e) => void (tool(e, "get_note")["description"] = "Gets a note.")],
  ["tool/description-thin", (e) => void (tool(e, "get_note")["description"] = "Fetch stuff quickly")],
  ["tool/description-no-usage-guidance", (e) => void (tool(e, "get_note")["description"] = "Reads one saved note from the store and returns its text.")],
  ["tool/description-too-long", (e) => void (tool(e, "get_note")["description"] += " Use it well.".repeat(200))],
  ["tool/param-undescribed", (e) => void delete properties(e, "get_note")["id"]?.["description"]],
  ["tool/annotations-missing", (e) => void delete tool(e, "add_note")["annotations"]],
  ["tool/annotations-missing", (e) => void (tool(e, "add_note")["annotations"] = { title: "Add" })],
  ["tool/destructive-by-default", (e) => void (tool(e, "add_note")["annotations"] = { readOnlyHint: false, openWorldHint: false })],
  ["tool/annotations-contradictory", (e) => void (tool(e, "get_note")["annotations"] = { readOnlyHint: true, destructiveHint: true })],
  ["tool/read-only-suspect", (e) => void (tool(e, "get_note")["name"] = "delete_note")],
  ["tool/output-schema-missing", (e) => void delete tool(e, "add_note")["outputSchema"]],
  ["tool/input-schema-invalid", (e) => void (tool(e, "add_note")["inputSchema"] = { type: "string" })],
  ["tool/input-schema-invalid", (e) => void (properties(e, "add_note")["text"] = { type: "strnig", description: "The note.", maxLength: 10 })],
  ["tool/input-schema-invalid", (e) => void delete tool(e, "add_note")["inputSchema"]],
  ["protocol/invalid-result", (e) => void (tool(e, "add_note")["title"] = 42)],
  ["tool/required-undefined", (e) => void (input(e, "add_note")["required"] = ["text", "body"])],
  ["tools/inputs-unbounded", (e) => void delete properties(e, "add_note")["text"]?.["maxLength"]],
  ["tools/inputs-unbounded", (e) => void (properties(e, "add_note")["tags"] = { type: "array", description: "Labels.", items: { type: "string" } })],
  ["tool/secret-argument", (e) => void (properties(e, "add_note")["api_key"] = { type: "string", description: "Your key.", maxLength: 64 })],
  ["tool/x-mcp-header-invalid", (e) => void (properties(e, "add_note")["text"] = { type: "string", description: "The note.", maxLength: 10, "x-mcp-header": "bad header" })],
  ["tool/no-params-open-schema", (e) => void (tool(e, "list_notes")["inputSchema"] = { type: "object" })],
  ["tools/order-unstable", (e) => void (e.toolOrderStable = false)],
  [
    "tools/too-many",
    (e) => {
      for (let n = 0; n < 40; n++) e.lists.tools.items.push({ ...structuredClone(tool(e, "list_notes")), name: `list_notes_${String(n)}` });
    },
  ],
  ["tools/context-cost", (e) => void (tool(e, "get_note")["outputSchema"] = { type: "object", description: "Use when needed. ".repeat(3000) })],
  ["server/instructions-missing", (e) => void (e.server.instructions = null)],
  ["prompt/description-missing", (e) => void e.lists.prompts.items.push({ name: "bare" })],
  ["resource/description-missing", (e) => void e.lists.resources.items.push({ name: "bare", uri: "notes://bare" })],
  ["stdio/slow-start", (e) => void (e.stdio = { coldStartMs: 4200, viaPackageRunner: false, stdoutNoise: [], stdoutNoiseCount: 0, stderrBytes: 0, exitedOnEof: true, exitMs: 5 })],
  ["http/plaintext", (e) => void (e.http = { local: false, secure: false, origin: null, headerMismatch: null })],
  ["era/old-legacy-version", (e) => void (e.eras.legacy.negotiatedVersion = "2024-11-05")],
];

describe("declared surface: one fault, one rule", () => {
  let clean: Evidence;
  beforeAll(async () => {
    clean = await collect(httpTarget({}, "https://fixture.example/mcp"), FAST);
  });

  test("the unedited record is clean", () => {
    expect(ruleIds(clean)).toEqual([]);
  });

  test.each(surfaceFaults)("%s", (id, edit, also = []) => {
    const evidence = structuredClone(clean);
    edit(evidence);
    expect(ruleIds(evidence)).toEqual([id, ...also].sort());
  });
});

// ---- Faults in behaviour: run the audit against a server that misbehaves. --

const wireFaults: [id: string, flags: Flags, transport: "stdio" | "http" | "both", also?: string[]][] = [
  ["era/legacy-only", { eras: "legacy" }, "both"],
  ["era/modern-only", { eras: "modern" }, "both"],
  ["era/initialize-rejection-unhelpful", { eras: "modern", rudeInitialize: true }, "both", ["era/modern-only"]],
  ["era/old-legacy-version", { eras: "legacy", legacyVersion: "2024-11-05" }, "stdio", ["era/legacy-only"]],
  ["era/surface-drift", { eraDrift: true }, "both"],
  ["discover/invalid-result", { discoverInvalid: true }, "both"],
  ["discover/server-info-missing", { noServerInfo: true }, "both"],
  ["protocol/result-type-missing", { noResultType: true }, "both"],
  ["protocol/cache-hints-missing", { noCacheHints: true }, "both"],
  ["protocol/invalid-result", { malformedResult: true }, "both"],
  ["protocol/list-failed", { listFails: true }, "both"],
  ["protocol/unsupported-version-accepted", { acceptAnyVersion: true }, "both"],
  ["protocol/unknown-method", { unknownMethodCode: -32000 }, "both"],
  ["protocol/reserved-error-code", { reservedCode: true }, "both"],
  ["server/instructions-missing", { noInstructions: true }, "both"],
  ["resource/read-failed", { readFails: true }, "both"],
  ["protocol/invalid-result", { readMalformed: true }, "both"],
  ["resource/unknown-uri-not-error", { unknownResourceEmpty: true }, "both"],
  ["resource/unknown-uri-not-error", { unknownResourceCode: -32002 }, "both"],
  ["prompt/get-failed", { promptGetFails: true }, "both"],
  ["prompt/unknown-name-not-error", { unknownPromptAsResult: true }, "both"],
  ["prompt/unknown-name-not-error", { unknownPromptCode: -32601 }, "both"],
  ["call/unknown-tool-not-protocol-error", { unknownToolAsResult: true }, "both"],
  ["call/validation-as-protocol-error", { validationAsProtocolError: true }, "both"],
  ["call/invalid-input-accepted", { acceptInvalid: true }, "both"],
  ["call/no-reply", { hangOnInvalid: true }, "both"],
  ["call/error-without-message", { silentError: true }, "both"],
  ["call/output-schema-violation", { outputViolation: true }, "both"],
  ["call/output-schema-violation", { noStructured: true }, "both"],
  ["call/structured-without-text", { structuredNoText: true }, "both"],
  ["call/json-as-text", { jsonAsText: true }, "both", ["tool/output-schema-missing"]],
  ["call/oversized-result", { bigResult: true }, "both"],
  ["tools/order-unstable", { unstableOrder: true }, "both"],
  ["stdio/stdout-noise", { stdoutNoise: true }, "stdio"],
  ["stdio/no-exit-on-eof", { ignoreEof: true }, "stdio"],
  ["stdio/slow-start", { slowStartMs: 3200 }, "stdio"],
  ["http/origin-not-validated", { noOriginCheck: true }, "http"],
  ["http/header-mismatch-accepted", { noHeaderCheck: true }, "http"],
  ["protocol/unknown-method", { wrongStatus: true }, "http", ["protocol/unsupported-version-accepted"]],
];

describe("behaviour: one fault, one rule", () => {
  const cases = wireFaults.flatMap(([id, flags, transport, also]) =>
    (transport === "both" ? (["stdio", "http"] as const) : [transport]).map((via) => ({ id, flags, via, also: also ?? [], label: `${id} via ${via} ${JSON.stringify(flags)}` })),
  );

  test.concurrent.each(cases)("$label", async ({ id, flags, via, also }) => {
    const target = via === "stdio" ? stdioTarget(flags) : httpTarget(flags);
    expect(await auditIds(target)).toEqual([id, ...also].sort());
  });
});

describe("severity and wording that depend on what was observed", () => {
  let clean: Evidence;
  beforeAll(async () => {
    clean = await collect(httpTarget({}, "https://fixture.example/mcp"), FAST);
  });
  const stdio = (coldStartMs: number, viaPackageRunner: boolean): Evidence => ({
    ...structuredClone(clean),
    stdio: { coldStartMs, viaPackageRunner, stdoutNoise: [], stdoutNoiseCount: 0, stderrBytes: 0, exitedOnEof: true, exitMs: 5 },
  });

  test.each([
    [2900, false, []],
    [3100, false, ["low"]],
    [10_500, false, ["medium"]],
    [10_500, true, ["info"]],
  ])("a %i ms cold start (package runner: %s) is %j", (ms, runner, expected) => {
    expect(judge(stdio(ms, runner)).map((finding) => finding.severity)).toEqual(expected);
  });

  test("the unknown-tool finding reports the isError flag it saw", async () => {
    const evidence = await collect(httpTarget({ unknownToolAsResult: true }), FAST);
    expect(judge(evidence)[0]?.message).toContain("`isError: true`");
  });
});

test("every rule has a fault that triggers it", () => {
  const covered = new Set([...surfaceFaults.map(([id]) => id), ...wireFaults.map(([id]) => id)]);
  expect(rules.map((rule) => rule.id).filter((id) => !covered.has(id))).toEqual([]);
});

test("rule ids are unique, categorized and fully documented", () => {
  const ids = rules.map((rule) => rule.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const rule of rules) {
    expect(rule.id).toMatch(/^[a-z]+\/[a-z0-9-]+$/);
    expect(rule.title.length).toBeGreaterThan(5);
    expect(rule.rationale.length).toBeGreaterThan(40);
    expect(rule.fix.length).toBeGreaterThan(10);
    expect(rule.ref).toMatch(/^https:\/\/(modelcontextprotocol\.io|ts\.sdk\.modelcontextprotocol\.io)\//);
  }
});
