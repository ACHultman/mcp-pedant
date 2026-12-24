import { compileSchema } from "../schema.js";
import type { Evidence, Json, ToolProbe } from "../evidence.js";
import { isRecord, type Outcome } from "../wire/types.js";
import { SDK_DOCS, SPEC, toolsOf, nameOf, type Hit, type Rule } from "./types.js";

const TOOLS = `${SPEC}/server/tools`;
const STDIO = `${SPEC}/basic/transports/stdio`;
const HTTP = `${SPEC}/basic/transports/streamable-http`;

function eachProbe(check: (probe: ToolProbe, tool: Json) => Hit | null): Rule["check"] {
  return (evidence) => {
    const hits: Hit[] = [];
    const tools = new Map(toolsOf(evidence).map((tool) => [nameOf(tool), tool]));
    for (const [name, probe] of Object.entries(evidence.probes.tools)) {
      const hit = check(probe, tools.get(name) ?? {});
      if (hit) hits.push({ subject: name, ...hit });
    }
    return hits;
  };
}

function resultsOf(probe: ToolProbe): Json[] {
  return [probe.invalid?.outcome, probe.minimal?.outcome].filter((outcome): outcome is Extract<Outcome, { kind: "result" }> => outcome?.kind === "result").map((outcome) => outcome.result).filter(isComplete);
}

/** An `input_required` result is a question back to the client, not the tool's answer. */
export function isComplete(result: Json): boolean {
  return result["resultType"] !== "input_required";
}

function textBlocks(result: Json): string[] {
  const content = Array.isArray(result["content"]) ? result["content"] : [];
  return content.filter(isRecord).filter((block) => block["type"] === "text" && typeof block["text"] === "string").map((block) => String(block["text"]));
}

function wasRejectedAsForbidden(outcome: Outcome | null): boolean {
  return outcome !== null && "http" in outcome && outcome.http?.status === 403;
}

export const behaviourRules: Rule[] = [
  {
    id: "call/unknown-tool-not-protocol-error",
    severity: "low",
    basis: "spec",
    title: "Unknown tool answered with a result instead of a protocol error",
    rationale: "The spec files an unknown tool under protocol errors: a JSON-RPC error, as in its -32602 example. A result, even with `isError`, tells the client the call was dispatched.",
    ref: `${TOOLS}#error-handling`,
    fix: "Return a JSON-RPC error (-32602) when the tool name is not registered.",
    check: (evidence) => {
      const outcome = evidence.probes.unknownTool;
      if (outcome?.kind !== "result") return [];
      return [{ message: `Calling a tool that does not exist returned a result with \`isError: ${String(outcome.result["isError"] === true)}\`.` }];
    },
  },
  {
    id: "call/validation-as-protocol-error",
    severity: "medium",
    basis: "spec",
    title: "Invalid arguments rejected with a protocol error",
    rationale: "Input validation failures are tool execution errors: a result with `isError: true` and a message the model can act on. A JSON-RPC error goes to the host, and the model never learns what it got wrong.",
    ref: `${TOOLS}#error-handling`,
    fix: "Return `{ isError: true, content: [{ type: \"text\", text: \"what was wrong and what would be right\" }] }`.",
    check: eachProbe((probe) => {
      const invalid = probe.invalid;
      if (invalid?.outcome.kind !== "error") return null;
      return { message: `A call that ${invalid.why} got JSON-RPC error ${String(invalid.outcome.error.code)}, not an \`isError\` result.` };
    }),
  },
  {
    id: "call/invalid-input-accepted",
    severity: "medium",
    basis: "spec-must",
    title: "Arguments the schema forbids were accepted",
    rationale: "Servers must validate all tool inputs. The arguments I sent fail the tool's own `inputSchema`, and the call succeeded anyway.",
    ref: `${TOOLS}#security-considerations`,
    fix: "Validate arguments against the declared schema before the handler runs. The SDK does this when the tool is registered with a schema.",
    check: eachProbe((probe) => {
      const invalid = probe.invalid;
      if (invalid?.outcome.kind !== "result" || invalid.outcome.result["isError"] === true) return null;
      return { message: `A call that ${invalid.why} came back as a success.` };
    }),
  },
  {
    id: "call/no-reply",
    severity: "medium",
    basis: "opinion",
    title: "A probe call got no answer",
    rationale: "A tool that hangs or drops the connection on bad input takes the model's whole turn with it. Any answer is better than none.",
    ref: `${TOOLS}#error-handling`,
    fix: "Make sure every `tools/call` produces a result or an error, including for input the handler did not expect.",
    check: eachProbe((probe) => {
      // A valid call that runs long is the tool doing its job. Only silence
      // in response to arguments it should have refused at once counts.
      const invalid = probe.invalid?.outcome;
      if (invalid?.kind === "timeout") return { message: `Sent invalid arguments, got no reply within ${String(Math.round(invalid.ms))} ms.` };
      for (const outcome of [invalid, probe.minimal?.outcome]) {
        if (outcome?.kind === "closed") return { message: `The connection closed: ${outcome.detail}.` };
      }
      return null;
    }),
  },
  {
    id: "call/error-without-message",
    severity: "low",
    basis: "opinion",
    title: "Error result with nothing to read",
    rationale: "The text of an `isError` result is the only thing the model has to recover with.",
    ref: `${SDK_DOCS}/servers/errors`,
    fix: "Put the cause and the fix in a text block.",
    check: eachProbe((probe) => {
      const silent = resultsOf(probe).some((result) => result["isError"] === true && textBlocks(result).join("").trim().length === 0);
      return silent ? { message: "`isError: true` with no text content." } : null;
    }),
  },
  {
    id: "call/output-schema-violation",
    severity: "high",
    basis: "spec-must",
    title: "Result does not conform to the declared output schema",
    rationale: "A tool with an `outputSchema` must return structured results that conform to it. Clients validate; a mismatch is a failed call on their side.",
    ref: `${TOOLS}#output-schema`,
    fix: "Return `structuredContent` that validates against `outputSchema`, or correct the schema.",
    check: eachProbe((probe, tool) => {
      const outcome = probe.minimal?.outcome;
      if (outcome?.kind !== "result" || !isComplete(outcome.result) || outcome.result["isError"] === true || !isRecord(tool["outputSchema"])) return null;
      if (!("structuredContent" in outcome.result)) return { message: "Declares `outputSchema`, returned no `structuredContent`." };
      const compiled = compileSchema(tool["outputSchema"]);
      if (!compiled.ok) return { message: `\`outputSchema\` does not compile: ${compiled.reason.slice(0, 120)}` };
      return compiled.validate(outcome.result["structuredContent"]) ? null : { message: `\`structuredContent\` fails the schema: ${compiled.errors()}.` };
    }),
  },
  {
    id: "call/structured-without-text",
    severity: "low",
    basis: "spec-should",
    title: "Structured content with no text fallback",
    rationale: "For backwards compatibility a tool that returns `structuredContent` should also return the serialized JSON in a text block. Clients that predate structured output show the user nothing otherwise.",
    ref: `${TOOLS}#structured-content`,
    fix: "Add a text block containing the JSON, or a readable summary of it.",
    check: eachProbe((probe) => {
      const bare = resultsOf(probe).some((result) => "structuredContent" in result && result["structuredContent"] !== undefined && textBlocks(result).length === 0);
      return bare ? { message: "Returned `structuredContent` and no text block." } : null;
    }),
  },
  {
    id: "call/json-as-text",
    severity: "low",
    basis: "opinion",
    title: "Returns JSON as text, with no structured content",
    rationale: "The tool already produces structured data and then hides it in a string. Declaring it costs a schema; not declaring it means every client parses text and hopes.",
    ref: `${TOOLS}#structured-content`,
    fix: "Declare `outputSchema` and return the object as `structuredContent`. Keep the text block for older clients.",
    check: eachProbe((probe, tool) => {
      const outcome = probe.minimal?.outcome;
      // With an output schema declared, the missing structure is a violation and reported as one.
      if (isRecord(tool["outputSchema"])) return null;
      if (outcome?.kind !== "result" || !isComplete(outcome.result) || outcome.result["isError"] === true || "structuredContent" in outcome.result) return null;
      const isJson = textBlocks(outcome.result).some((text) => {
        const trimmed = text.trim();
        if (!/^[[{]/.test(trimmed)) return false;
        try {
          return typeof JSON.parse(trimmed) === "object";
        } catch {
          return false;
        }
      });
      return isJson ? { message: "A call with no arguments returned a JSON document in a text block." } : null;
    }),
  },
  {
    id: "call/oversized-result",
    severity: "info",
    basis: "opinion",
    title: "A no-argument call returns a very large result",
    rationale: "Hosts truncate or reject large tool results, and whatever survives is paid for in context. A call with no arguments is the one a model makes when it is exploring.",
    ref: `${SPEC}/server/utilities/pagination`,
    fix: "Paginate, summarize by default, or return a resource link.",
    check: eachProbe((probe) => {
      const outcome = probe.minimal?.outcome;
      if (outcome?.kind !== "result") return null;
      const size = JSON.stringify(outcome.result).length;
      return size > 100_000 ? { message: `About ${String(Math.round(size / 1000))} kB, roughly ${String(Math.round(size / 4000))}k tokens.` } : null;
    }),
  },
  {
    id: "stdio/stdout-noise",
    severity: "high",
    basis: "spec-must",
    title: "Writes non-protocol output to stdout",
    rationale: "On stdio, stdout is the protocol channel and nothing else may be written to it. One stray log line is a parse error in a strict client and a mystery in a lenient one.",
    ref: STDIO,
    fix: "Send logs to stderr. In Node that is `console.error`; `console.log` is the usual culprit.",
    check: (evidence: Evidence) => {
      const stdio = evidence.stdio;
      if (!stdio || stdio.stdoutNoiseCount === 0) return [];
      return [{ message: `${String(stdio.stdoutNoiseCount)} line(s) on stdout that are not JSON-RPC, starting with: ${JSON.stringify(stdio.stdoutNoise[0] ?? "")}` }];
    },
  },
  {
    id: "stdio/no-exit-on-eof",
    severity: "low",
    basis: "spec-should",
    title: "Does not exit when stdin closes",
    rationale: "Closing stdin is the transport's shutdown signal and the only portable one. A server that ignores it has to be killed, and anything it was flushing is lost.",
    ref: `${STDIO}#shutdown`,
    fix: "Exit on stdin end-of-file. If a timer, pool or watcher keeps the event loop alive, release it when the connection closes.",
    check: (evidence) => (evidence.stdio?.exitedOnEof === false ? [{ message: "Still running 2 seconds after stdin closed. I sent SIGTERM." }] : []),
  },
  {
    id: "stdio/slow-start",
    severity: "low",
    basis: "opinion",
    title: "Slow to answer its first request",
    rationale: "A host starts every configured server before the user can do anything, and most give up on one that takes too long. The time is from spawn to the first reply.",
    ref: `${STDIO}`,
    fix: "Defer expensive setup until a tool needs it, and answer the opening request first.",
    check: (evidence) => {
      const stdio = evidence.stdio;
      if (!stdio || stdio.coldStartMs === null || stdio.coldStartMs <= 3000) return [];
      const seconds = (stdio.coldStartMs / 1000).toFixed(1);
      if (stdio.viaPackageRunner) {
        return [{ message: `${seconds} s to the first reply. The command is a package runner, so this includes resolving the package.`, severity: "info" }];
      }
      return [{ message: `${seconds} s to the first reply.`, severity: stdio.coldStartMs > 10_000 ? "medium" : "low" }];
    },
  },
  {
    id: "http/origin-not-validated",
    severity: "high",
    basis: "spec-must",
    title: "Accepts requests from an unknown Origin",
    rationale: "Servers must validate the `Origin` header and answer 403 to one they do not recognise. On a local server this is the whole defence against DNS rebinding: any web page the user visits can otherwise drive it.",
    ref: `${HTTP}#security-%26-endpoint`,
    fix: "Reject unrecognised origins with 403. The SDK's framework adapters do this for localhost binds; on a bare handler use `originValidationResponse` or `localhostOriginValidation`.",
    check: (evidence) => {
      const http = evidence.http;
      if (!http?.origin || wasRejectedAsForbidden(http.origin) || http.origin.kind !== "result") return [];
      return http.local
        ? [{ message: "A request with `Origin: https://mcp-pedant.invalid` was served normally." }]
        : [{ message: "A request with `Origin: https://mcp-pedant.invalid` was served normally. On a remote server behind real authentication this matters less; the requirement stands.", severity: "low" }];
    },
  },
  {
    id: "http/header-mismatch-accepted",
    severity: "medium",
    basis: "spec-must",
    title: "Header and body disagree, and the request is served",
    rationale: "Modern Streamable HTTP mirrors the method into `Mcp-Method` so gateways can route and police on it. A server must reject a mismatch with 400 and -32020, or the gateway and the server are enforcing different requests.",
    ref: `${HTTP}#server-validation`,
    fix: "Compare `Mcp-Method`, `Mcp-Name` and `MCP-Protocol-Version` with the body and reject mismatches with HTTP 400 and error -32020.",
    check: (evidence) =>
      evidence.http?.headerMismatch?.kind === "result" ? [{ message: "A `tools/list` body sent with `Mcp-Method: prompts/list` was served." }] : [],
  },
  {
    id: "http/plaintext",
    severity: "medium",
    basis: "opinion",
    title: "Remote endpoint served over plain HTTP",
    rationale: "Tool arguments, results and any bearer token cross the network readable. The authorization spec requires HTTPS for everything it touches.",
    ref: `${SPEC}/basic/authorization`,
    fix: "Serve the endpoint over HTTPS.",
    check: (evidence) => (evidence.http && !evidence.http.secure && !evidence.http.local ? [{ message: "The URL is http:// and the host is not local." }] : []),
  },
];
