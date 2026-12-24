import { describe, expect, test } from "vitest";
import { atOrAbove, grade } from "../src/grade.js";
import { hasUsageGuidance, looksLikeSecret, nameTokens, restatesName, unboundedParameters } from "../src/rules/tools.js";
import type { Finding, Severity } from "../src/rules/types.js";
import { acceptsEmptyObject, buildInvalidArgs, compileSchema } from "../src/schema.js";

describe("looksLikeSecret", () => {
  test.each(["api_key", "apiKey", "password", "access_token", "token", "auth_token", "client_secret", "privateKey", "bearer", "github_token", "Authorization"])("%s is a credential", (name) => {
    expect(looksLikeSecret(name)).toBe(true);
  });
  // The names a keyword match gets wrong. Each of these is a real parameter on a real server.
  test.each(["max_tokens", "maxTokens", "page_token", "next_page_token", "nextToken", "token_count", "token_limit", "cursor_token", "key", "primary_key", "sort_key", "secretary", "author", "passage", "keyword"])(
    "%s is not",
    (name) => {
      expect(looksLikeSecret(name)).toBe(false);
    },
  );
});

describe("description heuristics", () => {
  test("nameTokens splits snake, kebab, dot and camel case", () => {
    expect(nameTokens("get_weatherData.v2-beta")).toEqual(["get", "weather", "data", "v2", "beta"]);
  });

  test.each([
    ["get_weather", "Get weather"],
    ["get_weather", "Gets the weather data."],
    ["list_users", "List all users"],
    ["create_issue", "Creates an issue for the given info"],
  ])("%s: %j restates the name", (name, description) => {
    expect(restatesName(name, description)).toBe(true);
  });

  test.each([
    ["get_weather", "Current conditions and a three-day forecast for a city."],
    ["search", "Full-text search over the product catalog."],
  ])("%s: %j says something new", (name, description) => {
    expect(restatesName(name, description)).toBe(false);
  });

  test.each([
    "Use when the user asks about the weather.",
    "Returns the forecast. Do not use for historical data.",
    "Lists ids. Call this before get_note.",
    "Searches the catalog; prefer this over list_all for large catalogs.",
    "Reads a file. Only works within allowed directories.",
    "Looks up a domain. Pass the result to draft_report next.",
    "Fails if the path does not exist.",
    "Deletes a branch. Requires admin permission.",
  ])("%j has usage guidance", (description) => {
    expect(hasUsageGuidance(description)).toBe(true);
  });

  test.each(["Echoes back the input string.", "Returns the sum of two numbers.", "Get current weather information for a location."])("%j is only a label", (description) => {
    expect(hasUsageGuidance(description)).toBe(false);
  });
});

describe("unboundedParameters", () => {
  const schema = (properties: Record<string, object>): object => ({ type: "object", properties });
  test("free-text strings and arrays without a limit", () => {
    expect(unboundedParameters(schema({ query: { type: "string" }, file_content: { type: "string" }, tags: { type: "array" } }))).toEqual(["query", "file_content", "tags"]);
  });
  test("a string whose description asks for prose counts as free text", () => {
    expect(unboundedParameters(schema({ claim: { type: "string", description: "The forecast as one falsifiable sentence." }, slug: { type: "string", description: "Short identifier." } }))).toEqual(["claim"]);
  });
  test("identifiers, paths, bounded strings and union types are left alone", () => {
    const quiet = { path: { type: "string" }, timezone: { type: "string" }, id: { type: "string" }, query: { type: "string", maxLength: 200 }, mode: { type: "string", enum: ["a"] }, flag: { type: ["boolean", "string"] }, tags: { type: "array", maxItems: 5 } };
    expect(unboundedParameters(schema(quiet))).toEqual([]);
  });
});

describe("schema helpers", () => {
  test("compiles 2020-12 by default and draft-07 on request", () => {
    expect(compileSchema({ type: "object", $defs: { a: { type: "string" } }, properties: { a: { $ref: "#/$defs/a" } } }).ok).toBe(true);
    expect(compileSchema({ $schema: "http://json-schema.org/draft-07/schema#", type: "object" }).ok).toBe(true);
    expect(compileSchema({ type: "nonsense" }).ok).toBe(false);
    expect(compileSchema("nope").ok).toBe(false);
  });

  test("never resolves a remote $ref", () => {
    expect(compileSchema({ type: "object", properties: { a: { $ref: "https://example.com/schema.json" } } }).ok).toBe(false);
  });

  test("invalid arguments prefer a missing required field", () => {
    expect(buildInvalidArgs({ type: "object", properties: { id: { type: "string" } }, required: ["id"] })?.args).toEqual({});
  });

  test("with nothing required, a non-string property is given a value of the wrong type", () => {
    const built = buildInvalidArgs({ type: "object", properties: { query: { type: "string" }, limit: { type: "integer" } } });
    expect(built?.args).toEqual({ limit: { "mcp-pedant-probe": true } });
  });

  test("a closed empty schema is probed with an extra property", () => {
    expect(buildInvalidArgs({ type: "object", additionalProperties: false })?.args).toEqual({ "mcp-pedant-probe": true });
  });

  test("a schema that accepts anything yields no probe", () => {
    expect(buildInvalidArgs({ type: "object" })).toBeNull();
    expect(buildInvalidArgs({ type: "object", properties: { anything: {} } })).toBeNull();
  });

  test("every probe built is one the schema itself rejects", () => {
    const schemas = [
      { type: "object", properties: { a: { type: "string" } }, required: ["a"] },
      { type: "object", properties: { a: { type: "boolean" } } },
      { type: "object", properties: { a: { type: "array", items: { type: "string" } } } },
      { type: "object", properties: { a: { type: "object" } }, additionalProperties: false },
    ];
    for (const schema of schemas) {
      const built = buildInvalidArgs(schema);
      const compiled = compileSchema(schema);
      expect(built).not.toBeNull();
      expect(compiled.ok && compiled.validate(built?.args)).toBe(false);
    }
  });

  test("acceptsEmptyObject", () => {
    expect(acceptsEmptyObject({ type: "object" })).toBe(true);
    expect(acceptsEmptyObject({ type: "object", required: ["a"] })).toBe(false);
    expect(acceptsEmptyObject({ type: "object", minProperties: 1 })).toBe(false);
  });
});

describe("grade", () => {
  const finding = (id: string, severity: Severity): Finding => ({ id, severity, basis: "opinion", title: "", rationale: "", ref: "", fix: "", subject: null, message: "" });

  test("no findings is 100", () => {
    expect(grade([])).toMatchObject({ score: 100, letter: "A" });
  });
  test("info is free", () => {
    expect(grade([finding("a/x", "info"), finding("a/y", "info")]).score).toBe(100);
  });
  test("one of each severity", () => {
    expect(grade([finding("a/h", "high"), finding("a/m", "medium"), finding("a/l", "low")]).score).toBe(100 - 15 - 7 - 3);
  });
  test("repeats of one rule cost less and are capped at double", () => {
    expect(grade(Array.from({ length: 2 }, () => finding("a/l", "low"))).score).toBe(96);
    expect(grade(Array.from({ length: 30 }, () => finding("a/l", "low"))).score).toBe(94);
  });
  test("a good server can still lose points, and a bad one bottoms out at zero", () => {
    expect(grade([finding("a/l", "low")]).score).toBeLessThan(100);
    expect(grade(Array.from({ length: 10 }, (_, n) => finding(`a/${String(n)}`, "high")))).toMatchObject({ score: 0, letter: "F" });
  });
  test("atOrAbove orders severities for --fail-on", () => {
    expect(atOrAbove("high", "medium")).toBe(true);
    expect(atOrAbove("medium", "medium")).toBe(true);
    expect(atOrAbove("low", "medium")).toBe(false);
    expect(atOrAbove("info", "info")).toBe(true);
  });
  test("letters", () => {
    expect(grade([finding("a/h", "high")]).letter).toBe("B");
    expect(grade([finding("a/h", "high"), finding("b/h", "high")]).letter).toBe("C");
    expect(grade([finding("a/h", "high"), finding("b/h", "high"), finding("c/h", "high")]).letter).toBe("D");
  });
});
