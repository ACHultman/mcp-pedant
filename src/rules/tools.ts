import { compileSchema, parametersOf, propertiesOf, requiredOf, typesOf, unwrapNullable } from "../schema.js";
import { isRecord } from "../wire/types.js";
import type { Json } from "../evidence.js";
import type { Evidence } from "../evidence.js";
import { annotationsOf, listNames, nameOf, plural, predates, SDK_DOCS, SPEC, textOf, toolsOf, type Hit, type Rule } from "./types.js";

const TOOLS = `${SPEC}/server/tools`;

/** Split `get_weatherData.v2` into lower-case words. */
export function nameTokens(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .map((token) => token.toLowerCase())
    .filter((token) => token.length > 0);
}

function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
}

const FILLER = new Set([
  "a", "an", "the", "this", "that", "of", "for", "to", "from", "in", "on", "by", "with", "and", "or", "as", "at", "is", "are", "it",
  "tool", "function", "api", "endpoint", "method", "data", "information", "info", "given", "specified", "provided", "all", "any",
]);

function stem(word: string): string {
  return word.replace(/(ies|es|s|ing|ed)$/, "");
}

/** True when the description adds at most one word the name did not already say. */
export function restatesName(name: string, description: string): boolean {
  const known = new Set(nameTokens(name).map(stem));
  const added = new Set(
    words(description)
      .filter((word) => !FILLER.has(word))
      .map(stem)
      .filter((word) => !known.has(word)),
  );
  return added.size <= 1;
}

/**
 * The tool-name guidance arrived in 2025-11-25. A server that negotiated
 * something older is being held to my taste, not to its spec.
 */
function nameBasis(evidence: Evidence): Partial<Hit> {
  return predates(evidence, "2025-11-25") ? { basis: "opinion" } : {};
}

/**
 * Phrases that tell a model when to reach for a tool, when not to, or what
 * has to be true first. Deliberately generous: this rule should only fire on
 * a description that is purely a label.
 */
const USAGE_CUES = new RegExp(
  [
    "\\buse (this|it|when|for|to|if|after|before|only|instead)\\b",
    "\\bused (to|for|when)\\b",
    "\\buseful (for|when|if)\\b",
    "\\bwhen(ever)? (the|you|a|an|to|user|users|asked|needed|no|there|it|your|one)\\b",
    "\\bwhen \\w+ing\\b",
    "\\bcall (this|it|when|before|after|first|once)\\b",
    "\\b(before|after) (calling|using|you|any|the)\\b",
    "\\b(prefer|instead of|rather than|unless|otherwise)\\b",
    "\\b(do not|don't|never|avoid)\\b",
    "\\bonly (if|when|for|after|works)\\b",
    "\\bif (the|you|a|an|no|there|it|omitted|unsure|not)\\b",
    "\\b(should|must|requires?|needs?)\\b",
    "\\b(e\\.g\\.|for example|such as|for instance)",
    "\\bto (find|check|look|see|determine|verify|learn|discover|decide|confirm) ",
    "\\b(cannot|can't|won't|does not|doesn't|not) ",
    "\\b(first|next|afterwards?|beforehand)\\b",
    "\\bpass (the|its|this|that|it) ",
  ].join("|"),
  "i",
);

export function hasUsageGuidance(description: string): boolean {
  return USAGE_CUES.test(description);
}

const MUTATING_VERBS = new Set([
  "delete", "remove", "drop", "write", "create", "update", "insert", "edit", "modify", "move", "rename", "deploy", "publish",
  "upload", "push", "merge", "purge", "clear", "reset", "send", "post", "put", "set", "save", "destroy", "overwrite",
]);

const SECRET_WORDS = new Set(["password", "passwd", "passphrase", "secret", "apikey", "credential", "credentials"]);
const TOKEN_QUALIFIERS = new Set(["max", "min", "num", "count", "page", "next", "prev", "previous", "continuation", "cursor", "pagination", "sync", "limit", "total", "budget", "input", "output"]);

/** Does a parameter name look like it carries a credential? */
export function looksLikeSecret(parameter: string): boolean {
  const tokens = nameTokens(parameter);
  for (const [index, token] of tokens.entries()) {
    const previous = tokens[index - 1] ?? "";
    const next = tokens[index + 1] ?? "";
    if (SECRET_WORDS.has(token)) return true;
    if (token === "api" && next === "key") return true;
    if ((token === "private" || token === "access" || token === "secret" || token === "signing") && next === "key") return true;
    if (token === "bearer" || token === "authorization") return true;
    // `token` alone is a credential; `max_tokens`, `page_token` and friends are not.
    if (token === "token" && !TOKEN_QUALIFIERS.has(previous) && next !== "count" && next !== "limit" && next !== "budget") return true;
  }
  return false;
}

const BOUNDING_KEYWORDS = ["maxLength", "enum", "const", "pattern", "format"];

// Names that mean "the model writes prose or pastes a document here". A
// `timezone` or `path` with no maxLength is not worth anyone's attention.
const FREE_TEXT = new Set([
  "text", "content", "contents", "body", "message", "prompt", "query", "question", "description", "summary", "note", "notes",
  "comment", "code", "script", "sql", "html", "markdown", "input", "data", "payload", "thought", "instructions", "document",
]);

/** Or the parameter's own description says a person would write it. */
const FREE_TEXT_DESCRIPTION = /\b(sentences?|paragraphs?|free[- ]?(text|form)|prose|plain text|markdown|full text|verbatim)\b/i;

export function unboundedParameters(inputSchema: unknown): string[] {
  const out: string[] = [];
  for (const { path, name, schema: raw } of parametersOf(inputSchema)) {
    const schema = unwrapNullable(raw);
    const types = typesOf(schema);
    if (types.length !== 1) continue;
    const freeText = nameTokens(name).some((token) => FREE_TEXT.has(token)) || FREE_TEXT_DESCRIPTION.test(textOf(schema["description"]));
    if (types[0] === "string" && freeText && !BOUNDING_KEYWORDS.some((keyword) => keyword in schema)) out.push(path);
    else if (types[0] === "array" && !("maxItems" in schema)) out.push(path);
  }
  return out;
}

const CREDENTIAL_IN_HEADER = "a credential should not be mirrored into a header";
const TCHAR = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function headerProblems(inputSchema: unknown): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  const walk = (schema: unknown, path: string, reachable: boolean): void => {
    if (Array.isArray(schema)) {
      for (const entry of schema) walk(entry, path, false);
      return;
    }
    if (!isRecord(schema)) return;
    if ("x-mcp-header" in schema) {
      const value = schema["x-mcp-header"];
      const where = path || "(root)";
      if (typeof value !== "string" || value.length === 0) problems.push(`${where}: the header name is empty or not a string`);
      else {
        if (!TCHAR.test(value)) problems.push(`${where}: "${value}" is not a valid HTTP field-name token`);
        const earlier = seen.get(value.toLowerCase());
        if (earlier !== undefined) problems.push(`${where}: "${value}" repeats the header already used by ${earlier}`);
        seen.set(value.toLowerCase(), where);
        if (looksLikeSecret(path.split(".").at(-1) ?? "")) problems.push(`${where}: ${CREDENTIAL_IN_HEADER}`);
      }
      if (!reachable) problems.push(`${where}: only reachable through array, composition or $ref keywords`);
      const types = typesOf(schema);
      if (types.length !== 1 || !["string", "integer", "boolean"].includes(types[0] ?? "")) {
        problems.push(`${where}: type must be string, integer or boolean`);
      }
    }
    for (const [key, value] of Object.entries(schema)) {
      if (key === "properties" && isRecord(value)) {
        for (const [name, child] of Object.entries(value)) walk(child, path ? `${path}.${name}` : name, reachable);
      } else if (isRecord(value) || Array.isArray(value)) {
        walk(value, path, false);
      }
    }
  };
  walk(inputSchema, "", true);
  return problems;
}

function eachTool(check: (tool: Json, name: string, evidence: Evidence) => Hit | null): Rule["check"] {
  return (evidence) => {
    const hits: Hit[] = [];
    for (const tool of toolsOf(evidence)) {
      const hit = check(tool, nameOf(tool), evidence);
      if (hit) hits.push({ subject: nameOf(tool), ...hit });
    }
    return hits;
  };
}

export const toolRules: Rule[] = [
  {
    id: "tool/name-invalid",
    severity: "medium",
    basis: "spec-should",
    title: "Tool name outside the recommended character set",
    rationale: "Names should be 1 to 128 characters from A-Z, a-z, 0-9, underscore, hyphen and dot. Hosts build identifiers and HTTP headers out of them. The guidance dates from 2025-11-25; on a server that speaks only an older revision this is labelled opinion.",
    ref: `${TOOLS}#tool-names`,
    cites: [
      { quote: "Tool names SHOULD be between 1 and 128 characters in length (inclusive).", url: TOOLS },
      { quote: "The following SHOULD be the only allowed characters: uppercase and lowercase ASCII letters (A-Z, a-z), digits (0-9), underscore (_), hyphen (-), and dot (.)", url: TOOLS },
    ],
    fix: "Rename the tool using only letters, digits, `_`, `-` and `.`.",
    check: eachTool((tool, _name, evidence) => {
      const name = typeof tool["name"] === "string" ? tool["name"] : "";
      if (/^[A-Za-z0-9_.-]{1,128}$/.test(name)) return null;
      return { ...nameBasis(evidence), message: name.length > 128 ? `The name is ${String(name.length)} characters long.` : `\`${name}\` contains characters outside A-Z, a-z, 0-9, _ - and .` };
    }),
  },
  {
    id: "tool/name-duplicate",
    severity: "high",
    basis: "spec-should",
    title: "Two tools share a name",
    rationale: "The name is the only thing `tools/call` has to go on. With a duplicate, one of the two can never be called.",
    ref: `${TOOLS}#tool-names`,
    cites: [{ quote: "Tool names SHOULD be unique within a server.", url: TOOLS }],
    fix: "Give every tool a unique name.",
    check: (evidence) => {
      const counts = new Map<string, number>();
      for (const tool of toolsOf(evidence)) counts.set(nameOf(tool), (counts.get(nameOf(tool)) ?? 0) + 1);
      return [...counts].filter(([, count]) => count > 1).map(([name, count]) => ({ ...nameBasis(evidence), subject: name, message: `Listed ${String(count)} times.` }));
    },
  },
  {
    id: "tool/description-missing",
    severity: "medium",
    basis: "opinion",
    title: "Tool has no description",
    rationale: "The spec makes `description` optional and calls it a hint to the model. Without it the model chooses from a name and a schema, which is how tools get called for the wrong job.",
    ref: `${SPEC}/schema#tool`,
    fix: "Describe what the tool does, when to call it and what it returns.",
    check: eachTool((tool) => (textOf(tool["description"]).length === 0 ? { message: "No description." } : null)),
  },
  {
    id: "tool/description-thin",
    severity: "low",
    basis: "opinion",
    title: "Description says little more than the name",
    rationale: "A description that restates the name costs tokens and tells the model nothing it had not already read.",
    ref: `${SPEC}/schema#tool`,
    fix: "Say what the tool actually does, what it needs and what comes back.",
    check: eachTool((tool, name) => {
      const description = textOf(tool["description"]);
      if (description.length === 0) return null;
      if (restatesName(name, description)) return { message: `"${description.slice(0, 80)}" adds nothing to the name.` };
      const count = words(description).length;
      return count < 5 ? { message: `The whole description is ${plural(count, "word")}: "${description}".` } : null;
    }),
  },
  {
    id: "tool/description-no-usage-guidance",
    severity: "low",
    basis: "opinion",
    title: "Description says what the tool does, not when to call it",
    rationale: "Tools are model-controlled: the model decides to call one from its description alone. A label gets a tool called at the wrong time, or never. I look for any phrasing about when, when not, or what must be true first, and only complain when there is none.",
    ref: `${TOOLS}#user-interaction-model`,
    fix: 'Add a sentence that starts "Use when" or "Do not use for", or name what to call instead.',
    check: eachTool((tool, name) => {
      const description = textOf(tool["description"]);
      if (description.length === 0 || restatesName(name, description) || words(description).length < 5) return null;
      return hasUsageGuidance(description) ? null : { message: "Nothing about when to use it, when not to, or what it depends on." };
    }),
  },
  {
    id: "tool/description-too-long",
    severity: "info",
    basis: "opinion",
    title: "Description is very long",
    rationale: "Every tool description is paid for in every conversation the server is attached to, whether or not the tool is called.",
    ref: `${SPEC}/schema#tool`,
    fix: "Move reference material into a resource or the tool's error messages, and keep the description to what a model needs to choose correctly.",
    check: eachTool((tool) => {
      const length = textOf(tool["description"]).length;
      return length > 2000 ? { message: `${String(length)} characters.` } : null;
    }),
  },
  {
    id: "tool/param-undescribed",
    severity: "low",
    basis: "opinion",
    title: "Parameters without descriptions",
    rationale: "A property's `description` is the only documentation the model gets for that argument. The SDK docs say as much. Nested properties count: the model writes `edits[].newText` with the same care, or lack of it, as `path`.",
    ref: `${SDK_DOCS}/servers/tools`,
    fix: "Describe each parameter: format, units, an example. With Zod, `.describe()` carries through to the schema.",
    check: eachTool((tool) => {
      const properties = parametersOf(tool["inputSchema"]);
      const bare = properties.filter(({ schema }) => textOf(schema["description"]).length === 0).map(({ path }) => path);
      if (bare.length === 0) return null;
      return { message: `${String(bare.length)} of ${plural(properties.length, "parameter")} undescribed: ${listNames(bare)}.` };
    }),
  },
  {
    id: "tool/annotations-missing",
    severity: "medium",
    basis: "spec",
    title: "Tool declares no behaviour hints",
    rationale: "With no annotations a client must assume the defaults: not read-only, destructive, open-world. A careful host will ask the user to confirm every call, and a careless one cannot tell your search tool from your delete tool. Annotations arrived in 2025-03-26. A server that negotiated something older could not have declared them, so there the label is opinion: today's hosts still assume the worst.",
    ref: `${SPEC}/schema#toolannotations`,
    fix: "Set `readOnlyHint` on tools that change nothing; on the rest set `destructiveHint`, `idempotentHint` and `openWorldHint` to what is true.",
    check: eachTool((tool, _name, evidence) => {
      const annotations = annotationsOf(tool);
      const hinted = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"].some((key) => typeof annotations[key] === "boolean");
      if (hinted) return null;
      return { message: "No `readOnlyHint`, `destructiveHint`, `idempotentHint` or `openWorldHint`.", ...(predates(evidence, "2025-03-26") ? { basis: "opinion" as const } : {}) };
    }),
  },
  {
    id: "tool/destructive-by-default",
    severity: "low",
    basis: "spec",
    title: "Writing tool leaves `destructiveHint` unset",
    rationale: "`destructiveHint` defaults to true. A tool that only adds things, and does not say so, is presented to the user as one that may destroy them.",
    ref: `${SPEC}/schema#toolannotations`,
    fix: "Set `destructiveHint: false` if the tool only adds or appends, or `true` if it really can overwrite or delete.",
    check: eachTool((tool) => {
      const annotations = annotationsOf(tool);
      const hinted = ["readOnlyHint", "idempotentHint", "openWorldHint"].some((key) => typeof annotations[key] === "boolean");
      if (!hinted || annotations["readOnlyHint"] === true || typeof annotations["destructiveHint"] === "boolean") return null;
      return { message: "Not read-only, and `destructiveHint` is unset, so it counts as destructive." };
    }),
  },
  {
    id: "tool/annotations-contradictory",
    severity: "medium",
    basis: "spec",
    title: "Annotations contradict each other",
    rationale: "`destructiveHint` is only meaningful when `readOnlyHint` is false. A tool cannot both change nothing and destroy something.",
    ref: `${SPEC}/schema#toolannotations`,
    fix: "Decide which it is. A read-only tool should set `destructiveHint: false` or leave it out.",
    check: eachTool((tool) => {
      const annotations = annotationsOf(tool);
      return annotations["readOnlyHint"] === true && annotations["destructiveHint"] === true
        ? { message: "`readOnlyHint: true` and `destructiveHint: true`." }
        : null;
    }),
  },
  {
    id: "tool/read-only-suspect",
    severity: "medium",
    basis: "opinion",
    title: "Declared read-only, named like a write",
    rationale: "Hosts may run read-only tools without asking. If the name is honest and the hint is not, that is a write nobody approved. This is a guess from the name; I did not watch it write anything.",
    ref: `${SPEC}/schema#toolannotations`,
    fix: "If the tool changes state, drop `readOnlyHint`. If it does not, the name is misleading.",
    check: eachTool((tool, name) => {
      const verb = nameTokens(name)[0] ?? "";
      return annotationsOf(tool)["readOnlyHint"] === true && MUTATING_VERBS.has(verb)
        ? { message: `\`readOnlyHint: true\` on a tool whose name starts with "${verb}".` }
        : null;
    }),
  },
  {
    id: "tool/output-schema-missing",
    severity: "info",
    basis: "opinion",
    title: "No output schema",
    rationale: "Without `outputSchema` and `structuredContent` every caller, model or program, has to parse prose. The spec lists what a schema buys: validation, types, and a model that knows the shape before it calls. Advice only: a tool that returns a sentence does not need one.",
    ref: `${TOOLS}#output-schema`,
    fix: "Declare `outputSchema` and return the same data as `structuredContent` alongside the text.",
    check: eachTool((tool) => (isRecord(tool["outputSchema"]) ? null : { message: "Returns unstructured content only." })),
  },
  {
    id: "tool/input-schema-invalid",
    severity: "high",
    basis: "spec-must",
    title: "Input schema is not a valid JSON Schema object",
    rationale: "`inputSchema` must be a valid JSON Schema, and the `Tool` type in the schema fixes its `type` to `\"object\"`. Clients that validate arguments will refuse the tool, and the ones that do not will send it anything.",
    ref: `${TOOLS}#tool`,
    cites: [
      { quote: "MUST be a valid JSON Schema object (not null)", url: TOOLS },
      { quote: "Schemas MUST be valid according to their declared or default dialect", url: `${SPEC}/basic` },
    ],
    fix: 'Make `inputSchema` a valid schema with `"type": "object"`. For no parameters: `{ "type": "object", "additionalProperties": false }`.',
    check: eachTool((tool) => {
      const schema = tool["inputSchema"];
      if (!isRecord(schema)) return { message: "`inputSchema` is missing or not an object." };
      if (schema["type"] !== "object") return { message: `\`inputSchema.type\` is ${JSON.stringify(schema["type"])}, not "object".` };
      const compiled = compileSchema(schema);
      return compiled.ok ? null : { message: `Does not compile: ${compiled.reason.slice(0, 160)}` };
    }),
  },
  {
    id: "tool/required-undefined",
    severity: "medium",
    basis: "opinion",
    title: "`required` names a property the schema does not define",
    rationale: "The model is told an argument is mandatory and given no type, description or name to find it by. This is nearly always a rename that missed a line.",
    ref: `${TOOLS}#tool`,
    fix: "Define the property, or remove it from `required`.",
    check: eachTool((tool) => {
      const schema = tool["inputSchema"];
      if (!isRecord(schema) || !isRecord(schema["properties"])) return null;
      const known = new Set(Object.keys(schema["properties"]));
      const ghosts = requiredOf(schema).filter((name) => !known.has(name));
      return ghosts.length > 0 ? { message: `Required but undefined: ${listNames(ghosts)}.` } : null;
    }),
  },
  {
    id: "tools/inputs-unbounded",
    severity: "low",
    basis: "opinion",
    title: "Free-text and array inputs with no declared bounds",
    rationale: "The spec says servers must validate tool input; it does not say the limits have to be declared, and that part is mine. A limit that exists only in the handler is one the model discovers by hitting it; a limit that exists nowhere is a model pasting a whole file into `query`. I only look at arrays and at strings whose name or description says free text (`query`, `content`, a description asking for a sentence), at any depth the schema nests them, and report once per server: it is a habit, not a list of bugs.",
    ref: `${TOOLS}#security-considerations`,
    fix: "Declare `maxLength` on the strings and `maxItems` on the arrays, with the limits the handler already enforces.",
    check: (evidence) => {
      const open = toolsOf(evidence).flatMap((tool) => unboundedParameters(tool["inputSchema"]).map((parameter) => `${nameOf(tool)}.${parameter}`));
      return open.length > 0 ? [{ message: `${plural(open.length, "parameter")} with no limit: ${listNames(open, 8)}.` }] : [];
    },
  },
  {
    id: "tool/secret-argument",
    severity: "medium",
    basis: "opinion",
    title: "Tool takes a credential as an argument",
    rationale: "Tool arguments are written by the model. A secret passed this way has been through the model's context, the transcript and whatever logs the host keeps before the server sees it.",
    ref: "https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices",
    fix: "Take credentials from the server's environment or configuration, or through the transport's authorization, never from tool arguments.",
    check: eachTool((tool) => {
      const secrets = parametersOf(tool["inputSchema"]).filter(({ name }) => looksLikeSecret(name)).map(({ path }) => path);
      return secrets.length > 0 ? { message: `Parameter ${listNames(secrets)} looks like a credential.` } : null;
    }),
  },
  {
    id: "tool/x-mcp-header-invalid",
    severity: "medium",
    basis: "spec-must",
    title: "`x-mcp-header` annotation breaks its constraints",
    rationale: "Clients on Streamable HTTP must reject a tool whose `x-mcp-header` is malformed. The tool disappears from `tools/list` for them and nobody is told why. Mirroring a credential into a header is a SHOULD NOT, and is reported as low on that basis when it is the only problem.",
    ref: `${TOOLS}#x-mcp-header`,
    cites: [
      { quote: "MUST match HTTP field-name token syntax (1*tchar, RFC 9110 Section 5.1)", url: TOOLS },
      { quote: "MUST be case-insensitively unique among all x-mcp-header values in the inputSchema", url: TOOLS },
      { quote: "MUST only be applied to parameters with primitive types (integer, string, boolean). Parameters with type number are not permitted.", url: TOOLS },
      { quote: "Clients using the Streamable HTTP transport MUST reject tool definitions where any x-mcp-header value violates these constraints.", url: TOOLS },
      { quote: "Server developers SHOULD NOT mark sensitive parameters (passwords, API keys, tokens, PII) with x-mcp-header, as header values are visible to network intermediaries.", url: TOOLS },
    ],
    fix: "Use a unique, valid header token on a string, integer or boolean property reachable only through `properties`.",
    check: eachTool((tool) => {
      const problems = headerProblems(tool["inputSchema"]);
      if (problems.length === 0) return null;
      const message = problems.slice(0, 3).join("; ");
      return problems.every((problem) => problem.endsWith(CREDENTIAL_IN_HEADER)) ? { message, severity: "low", basis: "spec-should" } : { message };
    }),
  },
  {
    id: "tool/no-params-open-schema",
    severity: "info",
    basis: "spec",
    title: "Parameterless tool accepts any object",
    rationale: "For a tool with no parameters the spec recommends `additionalProperties: false`, so arguments sent by mistake are rejected instead of ignored.",
    ref: `${TOOLS}#tool`,
    cites: [{ quote: "{ \"type\": \"object\", \"additionalProperties\": false } - Recommended: explicitly accepts only empty objects", url: TOOLS }],
    fix: 'Use `{ "type": "object", "additionalProperties": false }`.',
    check: eachTool((tool) => {
      const schema = tool["inputSchema"];
      if (!isRecord(schema) || schema["type"] !== "object") return null;
      if (Object.keys(propertiesOf(schema)).length > 0 || schema["additionalProperties"] === false) return null;
      const composed = ["anyOf", "oneOf", "allOf", "$ref", "patternProperties"].some((key) => key in schema);
      return composed ? null : { message: "No properties, and `additionalProperties` is not false." };
    }),
  },
  {
    id: "tools/order-unstable",
    severity: "low",
    basis: "spec-should",
    title: "`tools/list` order changes between calls",
    rationale: "Servers should return tools in a deterministic order. Tool definitions sit at the front of the model's context, and a reshuffle invalidates the prompt cache for everything after them. The sentence was added in 2026-07-28; on a server that speaks only an older revision the argument is the same and the label is opinion.",
    ref: `${TOOLS}#capabilities`,
    cites: [
      {
        quote: "Servers SHOULD return tools in a deterministic order (i.e., the same ordering across requests when the underlying set of tools has not changed).",
        url: TOOLS,
      },
    ],
    fix: "Sort the list, or keep registration order stable.",
    check: (evidence) =>
      evidence.toolOrderStable === false
        ? [{ message: "Two consecutive `tools/list` calls returned different orders.", ...(predates(evidence, "2026-07-28") ? { basis: "opinion" as const } : {}) }]
        : [],
  },
  {
    id: "tools/too-many",
    severity: "info",
    basis: "opinion",
    title: "A lot of tools",
    rationale: "Every tool is a choice the model has to get right and a definition it has to carry. Past a few dozen, selection accuracy and context both suffer.",
    ref: `${TOOLS}#user-interaction-model`,
    fix: "Merge near-duplicates, split the server by job, or put rarely used operations behind one tool with an `action` parameter.",
    check: (evidence) => {
      const count = toolsOf(evidence).length;
      return count > 40 ? [{ message: `${String(count)} tools.` }] : [];
    },
  },
  {
    id: "tools/context-cost",
    severity: "info",
    basis: "opinion",
    title: "Tool definitions are expensive to carry",
    rationale: "The full `tools/list` result goes into the model's context on every turn. The estimate is characters divided by four, which is crude and close enough.",
    ref: `${TOOLS}#listing-tools`,
    fix: "Shorten descriptions, drop redundant schema detail, or expose fewer tools.",
    check: (evidence) => {
      const tokens = Math.round(JSON.stringify(toolsOf(evidence)).length / 4);
      return tokens > 10_000 ? [{ message: `Roughly ${String(tokens)} tokens of tool definitions.` }] : [];
    },
  },
];
