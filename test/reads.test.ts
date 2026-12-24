import { describe, expect, test } from "vitest";
import { audit, judge } from "../src/audit.js";
import { collect } from "../src/collect.js";
import { FAST, httpTarget, SDK_SERVER, stdioTarget } from "./helpers.js";

/**
 * `resources/read` and `prompts/get` are exercised, carefully: a few listed
 * resources by the URIs the server gave, prompts that need no arguments, and
 * one made-up name for each to see how the server says no.
 */
describe("resources/read and prompts/get", () => {
  test("a clean server: what was read and fetched is in the report", async () => {
    const { report, evidence } = await audit(stdioTarget(), FAST);
    expect(report.findings).toEqual([]);
    expect(report.exercised.read).toEqual(["notes://all"]);
    // rewrite_note needs an argument, and the audit does not invent arguments.
    expect(report.exercised.fetched).toEqual(["summarize_notes"]);
    expect(evidence.probes.unknownResource).toMatchObject({ kind: "error", error: { code: -32602 } });
    expect(evidence.probes.unknownPrompt).toMatchObject({ kind: "error", error: { code: -32602 } });
  });

  test("a static audit reads and fetches nothing", async () => {
    const evidence = await collect(stdioTarget({ readFails: true, promptGetFails: true }), { ...FAST, level: "static" });
    expect(evidence.probes).toMatchObject({ resources: [], prompts: [], unknownResource: null, unknownPrompt: null });
    expect(judge(evidence)).toEqual([]);
  });

  test("at most three resources are read, however many are listed", async () => {
    const resources = Array.from({ length: 10 }, (_, n) => ({ uri: `notes://${String(n)}`, name: `note-${String(n)}`, description: "One note." }));
    const evidence = await collect(httpTarget({ resources }), FAST);
    expect(evidence.probes.resources.map((probe) => probe.subject)).toEqual(["notes://0", "notes://1", "notes://2"]);
  });

  test("a server with no resources or prompts is asked nothing about them", async () => {
    const evidence = await collect(httpTarget({ capabilities: { tools: {} } }), FAST);
    expect(evidence.probes).toMatchObject({ resources: [], prompts: [], unknownResource: null, unknownPrompt: null });
    expect(judge(evidence)).toEqual([]);
  });

  test("a legacy server may say -32002, as its revision told it to", async () => {
    const evidence = await collect(httpTarget({ eras: "legacy" }), FAST);
    expect(evidence.probes.unknownResource).toMatchObject({ kind: "error", error: { code: -32002 } });
    expect(judge(evidence).map((finding) => finding.id)).toEqual(["era/legacy-only"]);
  });

  test("an empty result for an unknown URI is the spec's MUST NOT now, and my opinion before", async () => {
    const pick = async (flags: Record<string, unknown>) =>
      judge(await collect(httpTarget(flags), FAST))
        .filter((finding) => finding.id === "resource/unknown-uri-not-error")
        .map(({ basis, severity }) => ({ basis, severity }));
    expect(await pick({ unknownResourceEmpty: true })).toEqual([{ basis: "spec-must", severity: "medium" }]);
    expect(await pick({ unknownResourceEmpty: true, eras: "legacy" })).toEqual([{ basis: "opinion", severity: "low" }]);
  });

  test("the official SDK's resources and prompts come back clean", async () => {
    const { report } = await audit({ kind: "stdio", command: process.execPath, args: [SDK_SERVER] }, FAST);
    expect(report.findings).toEqual([]);
    expect(report.exercised.read).toEqual(["catalog://all"]);
    expect(report.exercised.fetched).toEqual(["describe_catalog"]);
  });
});
