import { asJsonRpcError, isRecord, type CloseReport, type HttpMeta, type Outcome, type RequestOptions, type Wire, type WireStats } from "./types.js";

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface HttpTarget {
  url: string;
  /** Headers sent on every request, for example `Authorization`. */
  headers?: Record<string, string>;
  /** Replaceable so tests can drive a handler in process. */
  fetch?: FetchLike;
}

const KEPT_HEADERS = ["content-type", "mcp-session-id", "www-authenticate", "allow", "access-control-allow-origin"];
const BODY_CHARS_KEPT = 2000;

function metaOf(response: Response): HttpMeta {
  const headers: Record<string, string> = {};
  for (const name of KEPT_HEADERS) {
    const value = response.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  return { status: response.status, contentType: response.headers.get("content-type"), headers };
}

/**
 * Streamable HTTP, one POST per message. This wire adds no protocol headers of
 * its own beyond `Content-Type` and `Accept`: the session layer decides which
 * era's headers a request carries, and probes need to send wrong ones.
 */
export class HttpWire implements Wire {
  readonly kind = "http" as const;
  private nextId = 1;
  private readonly doFetch: FetchLike;
  private readonly inFlight = new Set<AbortController>();

  constructor(private readonly target: HttpTarget) {
    this.doFetch = target.fetch ?? ((input, init) => fetch(input, init));
  }

  stats(): WireStats {
    return { stdoutNoise: [], stdoutNoiseCount: 0, stderrBytes: 0, stderrTail: [], serverRequests: [], notifications: 0 };
  }

  async request(method: string, params: Record<string, unknown> | undefined, opts: RequestOptions): Promise<Outcome> {
    const id = this.nextId++;
    const body = params === undefined ? { jsonrpc: "2.0", id, method } : { jsonrpc: "2.0", id, method, params };
    return this.post(body, id, opts);
  }

  async notify(method: string, params: Record<string, unknown> | undefined, opts?: { headers?: Record<string, string> }): Promise<void> {
    const body = params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params };
    await this.post(body, null, { timeoutMs: 5000, ...(opts?.headers ? { headers: opts.headers } : {}) });
  }

  /** A bare request with an arbitrary verb, for transport-level probes. */
  async raw(verb: string, opts: RequestOptions): Promise<Outcome> {
    return this.send({ method: verb, headers: { ...this.target.headers, ...opts.headers } }, null, opts.timeoutMs);
  }

  close(): Promise<CloseReport> {
    for (const controller of this.inFlight) controller.abort();
    return Promise.resolve({ exitedOnEof: null, exitMs: null, exitCode: null, signal: null });
  }

  private post(body: Record<string, unknown>, id: number | null, opts: RequestOptions): Promise<Outcome> {
    return this.send(
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...this.target.headers,
          ...opts.headers,
        },
        body: JSON.stringify(body),
      },
      id,
      opts.timeoutMs,
    );
  }

  private async send(init: RequestInit, id: number | null, timeoutMs: number): Promise<Outcome> {
    const startedAt = performance.now();
    const elapsed = (): number => performance.now() - startedAt;
    const controller = new AbortController();
    this.inFlight.add(controller);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      // Raced against the abort as well as passed to it: a fetch replacement
      // that ignores the signal must not be able to hold the audit open.
      const aborted = new Promise<never>((_resolve, reject) => {
        controller.signal.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
      const response = await Promise.race([this.doFetch(this.target.url, { ...init, signal: controller.signal, redirect: "manual" }), aborted]);
      const http = metaOf(response);
      const contentType = (http.contentType ?? "").toLowerCase();

      if (contentType.includes("text/event-stream") && response.body) {
        const message = await Promise.race([readSseResponse(response.body, id), aborted]);
        if (message) return toOutcome(message, elapsed(), http);
        return { kind: "http", ms: elapsed(), http, body: "(event stream ended without a response)" };
      }

      const text = await Promise.race([response.text(), aborted]);
      if (contentType.includes("json")) {
        try {
          const parsed: unknown = JSON.parse(text);
          if (isRecord(parsed) && parsed["jsonrpc"] === "2.0" && ("result" in parsed || "error" in parsed)) {
            return toOutcome(parsed, elapsed(), http);
          }
        } catch {
          // Falls through to a plain HTTP outcome.
        }
      }
      return { kind: "http", ms: elapsed(), http, body: text.slice(0, BODY_CHARS_KEPT) };
    } catch (error) {
      if (timedOut) return { kind: "timeout", ms: elapsed() };
      const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : "";
      return { kind: "closed", ms: elapsed(), detail: `${error instanceof Error ? error.message : String(error)}${cause}` };
    } finally {
      clearTimeout(timer);
      this.inFlight.delete(controller);
    }
  }
}

function toOutcome(message: Record<string, unknown>, ms: number, http: HttpMeta): Outcome {
  const error = asJsonRpcError(message["error"]);
  if (error) return { kind: "error", error, ms, http };
  if (isRecord(message["result"])) return { kind: "result", result: message["result"], ms, http };
  return { kind: "http", ms, http, body: JSON.stringify(message).slice(0, BODY_CHARS_KEPT) };
}

/**
 * Read an SSE body until the JSON-RPC response for `id` arrives. Notifications
 * that precede it are skipped: they relate to this request and carry nothing a
 * rule needs.
 */
async function readSseResponse(body: ReadableStream<Uint8Array>, id: number | null): Promise<Record<string, unknown> | null> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        const event = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = event
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).replace(/^ /, ""))
          .join("\n");
        if (data.length > 0) {
          try {
            const parsed: unknown = JSON.parse(data);
            if (isRecord(parsed) && ("result" in parsed || "error" in parsed) && (id === null || parsed["id"] === id || parsed["id"] === null)) {
              return parsed;
            }
          } catch {
            // Not JSON; not ours.
          }
        }
        boundary = buffer.indexOf("\n\n");
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}
