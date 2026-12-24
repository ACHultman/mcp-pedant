import { describe, expect, test } from "vitest";
import { judge } from "../src/audit.js";
import { collect } from "../src/collect.js";
import type { Evidence, Json } from "../src/evidence.js";
import { rules } from "../src/rules/index.js";
import { FAST, httpTarget, stdioTarget, type Flags } from "./helpers.js";

/**
 * A rule's basis is a claim about the specification. These tests hold the
 * claim to account: a rule that says MUST or SHOULD quotes the sentence, and a
 * server that only speaks a revision older than the sentence is not told the
 * spec said so.
 */

describe("every claim on the spec's authority shows the words", () => {
  test.each(rules.filter((rule) => rule.basis === "spec-must" || rule.basis === "spec-should").map((rule) => [rule.id, rule] as const))("%s quotes the spec", (_id, rule) => {
    expect(rule.cites?.length ?? 0).toBeGreaterThan(0);
    const keyword = rule.basis === "spec-must" ? /\bMUST\b/ : /\bSHOULD\b/;
    expect((rule.cites ?? []).some((cite) => keyword.test(cite.quote))).toBe(true);
  });

  test("quotes are sentences from the spec site, not paraphrase", () => {
    for (const rule of rules) {
      for (const cite of rule.cites ?? []) {
        expect(cite.url).toMatch(/^https:\/\/modelcontextprotocol\.io\/specification\/20\d\d-\d\d-\d\d(\/|$)/);
        expect(cite.url).not.toContain("#");
        expect(cite.quote.length).toBeGreaterThan(20);
        expect(cite.quote).not.toMatch(/\*\*|`/);
      }
    }
  });

  test("the one MUST that is a four-word list item says so", () => {
    const rule = rules.find((candidate) => candidate.id === "call/invalid-input-accepted");
    expect(rule?.cites).toEqual([{ quote: "Servers MUST: Validate all tool inputs", url: "https://modelcontextprotocol.io/specification/2026-07-28/server/tools" }]);
    expect(rule?.rationale).toContain("does not name the schema");
  });
});

const only = async (flags: Flags, id: string, via: "http" | "stdio" = "http"): Promise<{ basis: string; severity: string }[]> => {
  const evidence = await collect(via === "http" ? httpTarget(flags) : stdioTarget(flags), FAST);
  return judge(evidence)
    .filter((finding) => finding.id === id)
    .map(({ basis, severity }) => ({ basis, severity }));
};

describe("a finding does not claim more authority than the revision the server speaks", () => {
  test("exit on EOF is a SHOULD from 2026-07-28 on, and only a described behaviour before", async () => {
    expect(await only({ ignoreEof: true }, "stdio/no-exit-on-eof", "stdio")).toEqual([{ basis: "spec-should", severity: "low" }]);
    expect(await only({ ignoreEof: true, eras: "legacy" }, "stdio/no-exit-on-eof", "stdio")).toEqual([{ basis: "spec", severity: "low" }]);
  });

  test("deterministic tool order", async () => {
    expect(await only({ unstableOrder: true }, "tools/order-unstable")).toEqual([{ basis: "spec-should", severity: "low" }]);
    expect(await only({ unstableOrder: true, eras: "legacy" }, "tools/order-unstable")).toEqual([{ basis: "opinion", severity: "low" }]);
  });

  test("a failed list is a MUST in 2026-07-28 and a broken promise before", async () => {
    expect(await only({ listFails: true }, "protocol/list-failed")).toEqual([{ basis: "spec-must", severity: "high" }]);
    expect(await only({ listFails: true, eras: "legacy" }, "protocol/list-failed")).toEqual([{ basis: "spec", severity: "high" }]);
  });

  test("the reserved error range binds servers that speak the revision that reserved it", async () => {
    expect(await only({ reservedCode: true }, "protocol/reserved-error-code")).toEqual([{ basis: "spec-must", severity: "medium" }]);
    expect(await only({ reservedCode: true, eras: "legacy" }, "protocol/reserved-error-code")).toEqual([{ basis: "spec", severity: "low" }]);
  });

  test("validation as a protocol error was allowed before 2025-11-25", async () => {
    expect(await only({ validationAsProtocolError: true, eras: "legacy" }, "call/validation-as-protocol-error")).toEqual([
      { basis: "spec", severity: "medium" },
      { basis: "spec", severity: "medium" },
    ]);
    expect(await only({ validationAsProtocolError: true, eras: "legacy", legacyVersion: "2025-06-18" }, "call/validation-as-protocol-error")).toEqual([
      { basis: "opinion", severity: "low" },
      { basis: "opinion", severity: "low" },
    ]);
  });

  test("annotations did not exist before 2025-03-26", async () => {
    const bare = (evidence: Evidence): Evidence => {
      const edited = structuredClone(evidence);
      delete (edited.lists.tools.items[2] as Json)["annotations"];
      return edited;
    };
    const current = bare(await collect(httpTarget({ eras: "legacy" }), FAST));
    const old = bare(await collect(httpTarget({ eras: "legacy", legacyVersion: "2024-11-05" }), FAST));
    expect(judge(current).find((finding) => finding.id === "tool/annotations-missing")?.basis).toBe("spec");
    expect(judge(old).find((finding) => finding.id === "tool/annotations-missing")?.basis).toBe("opinion");
  });

  test("tool-name guidance dates from 2025-11-25", async () => {
    const named = (evidence: Evidence): Evidence => {
      const edited = structuredClone(evidence);
      (edited.lists.tools.items[0] as Json)["name"] = "get note!";
      return edited;
    };
    const current = named(await collect(httpTarget({ eras: "legacy" }), FAST));
    const old = named(await collect(httpTarget({ eras: "legacy", legacyVersion: "2025-06-18" }), FAST));
    expect(judge(current).find((finding) => finding.id === "tool/name-invalid")?.basis).toBe("spec-should");
    expect(judge(old).find((finding) => finding.id === "tool/name-invalid")?.basis).toBe("opinion");
  });
});

describe("one rule, two strengths of claim", () => {
  test("an empty supportedVersions passes the schema, so the finding is mine", async () => {
    const evidence = await collect(httpTarget({ discoverInvalid: true }), FAST);
    expect(judge(evidence).find((finding) => finding.id === "discover/invalid-result")).toMatchObject({ basis: "spec", severity: "high" });
    const missing = structuredClone(evidence);
    const outcome = missing.eras.modern.outcome;
    if (outcome?.kind !== "result") throw new Error("fixture did not answer server/discover");
    delete outcome.result["supportedVersions"];
    expect(judge(missing).find((finding) => finding.id === "discover/invalid-result")).toMatchObject({ basis: "spec-must" });
  });

  test("a forbidden extra property that is ignored costs less than a wrong type that is accepted", async () => {
    const findings = judge(await collect(httpTarget({ acceptInvalid: true }), FAST)).filter((finding) => finding.id === "call/invalid-input-accepted");
    expect(findings.map(({ subject, basis, severity }) => ({ subject, basis, severity }))).toEqual([
      { subject: "get_note", basis: "spec-must", severity: "medium" },
      { subject: "list_notes", basis: "spec", severity: "low" },
    ]);
  });

  test("a credential mirrored into a header is the spec's SHOULD NOT, not its MUST", async () => {
    const clean = await collect(httpTarget(), FAST);
    const withHeader = (property: Json): Evidence => {
      const edited = structuredClone(clean);
      const tool = edited.lists.tools.items.find((item) => item["name"] === "add_note") as Json;
      ((tool["inputSchema"] as Json)["properties"] as Json)["region"] = property;
      return edited;
    };
    const fine = withHeader({ type: "string", description: "Region to store the note in.", maxLength: 20, "x-mcp-header": "Region" });
    expect(judge(fine)).toEqual([]);
    const malformed = withHeader({ type: "number", description: "Region to store the note in.", "x-mcp-header": "Region" });
    expect(judge(malformed).map(({ id, basis, severity }) => ({ id, basis, severity }))).toEqual([{ id: "tool/x-mcp-header-invalid", basis: "spec-must", severity: "medium" }]);
    const secret = structuredClone(clean);
    const tool = secret.lists.tools.items.find((item) => item["name"] === "add_note") as Json;
    ((tool["inputSchema"] as Json)["properties"] as Json)["api_key"] = { type: "string", description: "Key.", maxLength: 64, "x-mcp-header": "Key" };
    expect(judge(secret).map(({ id, basis, severity }) => ({ id, basis, severity }))).toEqual([
      { id: "tool/secret-argument", basis: "opinion", severity: "medium" },
      { id: "tool/x-mcp-header-invalid", basis: "spec-should", severity: "low" },
    ]);
  });
});
