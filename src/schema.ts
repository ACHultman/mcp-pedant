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

const PROBE_MARKER = "mcp-pedant-probe";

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
    candidates.push({ args: { [PROBE_MARKER]: true }, why: "sends a property the schema does not allow" });
  }

  return candidates.find((candidate) => !compiled.validate(candidate.args)) ?? null;
}

/** True when `{}` satisfies the schema, so a no-argument call is a valid one. */
export function acceptsEmptyObject(inputSchema: unknown): boolean {
  const compiled = compileSchema(inputSchema);
  return compiled.ok && compiled.validate({});
}
