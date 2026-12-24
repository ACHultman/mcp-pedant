import { Ajv, type ValidateFunction } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import { isRecord } from "./wire/types.js";
import type { Json } from "./evidence.js";

export type Compiled =
  | { ok: true; validate: (value: unknown) => boolean; errors: () => string }
  | { ok: false; reason: string };

const cache = new WeakMap<object, Compiled>();

function describe(validate: ValidateFunction): string {
  return (validate.errors ?? [])
    .slice(0, 3)
    .map((error) => `${error.instancePath || "(root)"} ${error.message ?? "is invalid"}`)
    .join("; ");
}

/**
 * Compile a JSON Schema in its declared dialect, defaulting to 2020-12 as the
 * spec does. Remote `$ref`s are never fetched: Ajv fails to compile them, which
 * is the behaviour the spec asks for.
 */
export function compileSchema(schema: unknown): Compiled {
  if (!isRecord(schema)) return { ok: false, reason: "schema is not an object" };
  const cached = cache.get(schema);
  if (cached) return cached;

  const dialect = typeof schema["$schema"] === "string" ? schema["$schema"] : "";
  const options = { strict: false, validateFormats: false, logger: false as const, allErrors: false };
  let compiled: Compiled;
  try {
    const isDraft7 = /draft-0[467]/.test(dialect);
    const ajv = isDraft7 ? new Ajv(options) : new Ajv2020(options);
    const validate = ajv.compile(schema);
    compiled = { ok: true, validate: (value) => validate(value), errors: () => describe(validate) };
  } catch (error) {
    compiled = { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  cache.set(schema, compiled);
  return compiled;
}

export function propertiesOf(schema: unknown): Record<string, Json> {
  if (!isRecord(schema) || !isRecord(schema["properties"])) return {};
  const out: Record<string, Json> = {};
  for (const [name, value] of Object.entries(schema["properties"])) {
    if (isRecord(value)) out[name] = value;
  }
  return out;
}

export function requiredOf(schema: unknown): string[] {
  if (!isRecord(schema) || !Array.isArray(schema["required"])) return [];
  return schema["required"].filter((name): name is string => typeof name === "string");
}

/** The declared JSON types of a property schema, flattened. */
export function typesOf(schema: Json): string[] {
  const type = schema["type"];
  if (typeof type === "string") return [type];
  if (Array.isArray(type)) return type.filter((entry): entry is string => typeof entry === "string");
  return [];
}

const COMPOSITION = ["anyOf", "oneOf", "allOf"] as const;
const MAX_DEPTH = 8;

function isNullSchema(schema: unknown): boolean {
  return isRecord(schema) && (schema["type"] === "null" || schema["const"] === null);
}

/** Follow a `$ref` that points inside the same document. Remote refs are never fetched. */
function deref(schema: Json, root: unknown, seen: Set<string>): Json | null {
  const ref = schema["$ref"];
  if (typeof ref !== "string") return schema;
  if (!ref.startsWith("#/") || seen.has(ref)) return null;
  seen.add(ref);
  let node: unknown = root;
  for (const segment of ref.slice(2).split("/")) {
    if (!isRecord(node)) return null;
    node = node[segment.replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  return isRecord(node) ? deref(node, root, seen) : null;
}

/**
 * A property schema with the "or null" wrapper removed: `anyOf: [T, null]`,
 * which is how Pydantic and Zod spell an optional value, reads as `T` with the
 * wrapper's own keywords (its description, say) kept on top.
 */
export function unwrapNullable(schema: Json): Json {
  for (const keyword of ["anyOf", "oneOf"] as const) {
    const branches = schema[keyword];
    if (!Array.isArray(branches)) continue;
    const real = branches.filter((branch) => !isNullSchema(branch));
    if (real.length === 1 && real.length < branches.length && isRecord(real[0])) {
      const { [keyword]: _dropped, ...rest } = schema;
      return { ...real[0], ...rest };
    }
  }
  const type = schema["type"];
  if (Array.isArray(type) && type.includes("null") && type.length === 2) return { ...schema, type: type.find((entry) => entry !== "null") };
  return schema;
}

export interface Parameter {
  /** Dotted path from the root, with `[]` for "each item of": `edits[].oldText`. */
  path: string;
  name: string;
  schema: Json;
  depth: number;
}

/**
 * Every named property a caller can set, at any depth: through nested
 * objects, array items, local `$ref`s and the branches of `anyOf`, `oneOf`
 * and `allOf`. A model fills in `edits[].newText` exactly as it fills in
 * `path`, so the rules that read parameters read all of them.
 */
export function parametersOf(inputSchema: unknown): Parameter[] {
  const out: Parameter[] = [];
  const seenPaths = new Set<string>();
  const visit = (node: unknown, prefix: string, depth: number, refs: Set<string>): void => {
    if (!isRecord(node) || depth > MAX_DEPTH) return;
    const schema = deref(node, inputSchema, refs);
    if (!schema) return;
    for (const [name, raw] of Object.entries(propertiesOf(schema))) {
      const path = prefix ? `${prefix}.${name}` : name;
      if (seenPaths.has(path)) continue;
      seenPaths.add(path);
      const resolved = deref(raw, inputSchema, new Set(refs));
      // The description may sit beside the `$ref` or on its target.
      const property = resolved && resolved !== raw ? { ...resolved, ...raw } : raw;
      out.push({ path, name, schema: property, depth });
      visit(property, path, depth + 1, new Set(refs));
    }
    if (isRecord(schema["items"])) visit(schema["items"], `${prefix}[]`, depth + 1, new Set(refs));
    if (isRecord(schema["additionalProperties"])) visit(schema["additionalProperties"], `${prefix}.*`, depth + 1, new Set(refs));
    for (const keyword of COMPOSITION) {
      const branches = schema[keyword];
      if (Array.isArray(branches)) for (const branch of branches) visit(branch, prefix, depth + 1, new Set(refs));
    }
  };
  visit(inputSchema, "", 0, new Set());
  return out;
}

const PROBE_MARKER = "mcp-pedant-probe";

/** Why the last-resort probe is invalid. A rule reads this to tell it from the others. */
export const EXTRA_PROPERTY = "sends a property the schema does not allow";

/** A value no reasonable coercion turns into the declared type. */
function wrongValueFor(type: string): unknown {
  switch (type) {
    case "number":
    case "integer":
    case "boolean":
    case "string":
      return { [PROBE_MARKER]: true };
    case "array":
      return PROBE_MARKER;
    case "object":
      return 7;
    default:
      return undefined;
  }
}

// Strings last: `String(anything)` succeeds, so a coercing server accepts
// whatever is sent and the probe would say more about the probe than the tool.
const TYPE_PREFERENCE = ["integer", "number", "boolean", "array", "object", "string"];

/**
 * Build arguments that the tool's own inputSchema rejects. The result is
 * checked against the compiled schema before it is returned, so a probe is
 * only ever sent when the server's declaration says it is invalid.
 */
export function buildInvalidArgs(inputSchema: unknown): { args: Json; why: string } | null {
  const compiled = compileSchema(inputSchema);
  if (!compiled.ok) return null;
  const candidates: { args: Json; why: string }[] = [];

  const required = requiredOf(inputSchema);
  if (required.length > 0) {
    candidates.push({ args: {}, why: `omits required ${required.map((name) => `\`${name}\``).join(", ")}` });
  }

  const properties = Object.entries(propertiesOf(inputSchema))
    .map(([name, schema]) => ({ name, types: typesOf(schema) }))
    .filter((entry) => entry.types.length === 1)
    .sort((a, b) => TYPE_PREFERENCE.indexOf(a.types[0] ?? "") - TYPE_PREFERENCE.indexOf(b.types[0] ?? ""));
  for (const { name, types } of properties) {
    const type = types[0] ?? "";
    const wrong = wrongValueFor(type);
    if (wrong === undefined) continue;
    candidates.push({ args: { [name]: wrong }, why: `sends ${JSON.stringify(wrong)} for \`${name}\`, declared ${type}` });
  }

  if (isRecord(inputSchema) && inputSchema["additionalProperties"] === false) {
    candidates.push({ args: { [PROBE_MARKER]: true }, why: EXTRA_PROPERTY });
  }

  return candidates.find((candidate) => !compiled.validate(candidate.args)) ?? null;
}

/** True when `{}` satisfies the schema, so a no-argument call is a valid one. */
export function acceptsEmptyObject(inputSchema: unknown): boolean {
  const compiled = compileSchema(inputSchema);
  return compiled.ok && compiled.validate({});
}
