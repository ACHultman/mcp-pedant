import { describe, expect, test } from "vitest";
import { parametersOf, unwrapNullable } from "../src/schema.js";
import { auditIds, httpTarget } from "./helpers.js";
// @ts-expect-error Plain JavaScript fixture.
import { CLEAN_TOOLS } from "./fixtures/raw-server.mjs";

/**
 * Rules that read parameters read them at every depth. Each case below is a
 * whole server: one that nests carefully and must come back clean, and one
 * that commits a single nested fault.
 */

type Schema = Record<string, unknown>;
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

function serverWith(inputSchema: Schema): { tools: unknown[] } {
  return {
    tools: [
      ...(CLEAN_TOOLS as unknown[]),
      {
        name: "find_notes",
        description: "Find notes that match a filter. Use when the user describes a note instead of naming it.",
        inputSchema,
        outputSchema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"] },
        annotations: READ_ONLY,
      },
    ],
  };
}

const careful: Schema = {
  type: "object",
  properties: {
    filter: {
      type: "object",
      description: "What to match.",
      properties: {
        query: { type: "string", description: "Words to look for.", maxLength: 200 },
        tags: { type: "array", description: "Labels, all of which must be present.", maxItems: 10, items: { type: "string", maxLength: 40 } },
      },
      required: ["query"],
      additionalProperties: false,
    },
    edits: {
      type: "array",
      description: "Replacements to preview against each match.",
      maxItems: 20,
      items: {
        type: "object",
        properties: {
          oldText: { anyOf: [{ type: "string", maxLength: 500 }, { type: "null" }], description: "Text to find, or null for the whole note." },
          newText: { $ref: "#/$defs/replacement", description: "Text to put in its place." },
        },
        required: ["newText"],
      },
    },
  },
  required: ["filter"],
  additionalProperties: false,
  $defs: { replacement: { type: "string", maxLength: 500 } },
};

/** The object at a dotted path inside a copy of the careful schema, for a test to damage. */
function edited(path: string, change: (node: Schema) => void): Schema {
  const copy = structuredClone(careful);
  let node: Schema = copy;
  for (const key of path.split(".")) node = node[key] as Schema;
  change(node);
  return copy;
}

const QUERY = "properties.filter.properties.query";
const OLD_TEXT = "properties.edits.items.properties.oldText";

describe("nested parameters", () => {
  test("the walker reaches objects, array items, nullable wrappers and local $refs", () => {
    expect(parametersOf(careful).map((parameter) => parameter.path)).toEqual(["filter", "filter.query", "filter.tags", "edits", "edits[].oldText", "edits[].newText"]);
    const byPath = Object.fromEntries(parametersOf(careful).map((parameter) => [parameter.path, parameter.schema]));
    expect(unwrapNullable(byPath["edits[].oldText"] ?? {})).toMatchObject({ type: "string", maxLength: 500 });
    expect(byPath["edits[].newText"]).toMatchObject({ type: "string", maxLength: 500, description: "Text to put in its place." });
  });

  test("a schema that refers to itself ends", () => {
    const tree = { type: "object", properties: { node: { $ref: "#/$defs/node" } }, $defs: { node: { type: "object", properties: { label: { type: "string" }, children: { type: "array", items: { $ref: "#/$defs/node" } } } } } };
    const paths = parametersOf(tree).map((parameter) => parameter.path);
    expect(paths).toContain("node.children");
    expect(paths.length).toBeLessThan(20);
  });

  test("a server that nests carefully has no findings", async () => {
    expect(await auditIds(httpTarget(serverWith(careful)))).toEqual([]);
  });

  test.each([
    ["tool/param-undescribed", edited(QUERY, (node) => delete node["description"])],
    ["tool/param-undescribed", edited(OLD_TEXT, (node) => delete node["description"])],
    ["tools/inputs-unbounded", edited(QUERY, (node) => delete node["maxLength"])],
    ["tools/inputs-unbounded", edited("properties.filter.properties.tags", (node) => delete node["maxItems"])],
    ["tools/inputs-unbounded", edited(OLD_TEXT, (node) => Object.assign(node, { anyOf: [{ type: "string" }, { type: "null" }], description: "Verbatim text to find." }))],
    ["tool/secret-argument", edited("properties.filter.properties", (node) => (node["api_key"] = { type: "string", description: "Key for the index.", maxLength: 64 }))],
  ])("%s fires on a nested fault, and nothing else does", async (id, schema) => {
    expect(await auditIds(httpTarget(serverWith(schema)))).toEqual([id]);
  });

  test("the finding names the path, not just the leaf", async () => {
    const { judge } = await import("../src/audit.js");
    const { collect } = await import("../src/collect.js");
    const evidence = await collect(httpTarget(serverWith(edited(OLD_TEXT, (node) => delete node["description"]))));
    expect(judge(evidence)[0]?.message).toContain("`edits[].oldText`");
  });
});
