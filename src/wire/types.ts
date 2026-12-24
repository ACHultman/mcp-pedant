/**
 * The wire layer speaks raw JSON-RPC and reports exactly what came back.
 *
 * A linter cannot sit on top of a forgiving client: the SDK's `Client`
 * normalizes results, retries versions and hides the difference between "the
 * server said no" and "the server said nothing". Everything above this layer
 * reasons about `Outcome` values, which keep that difference.
 */

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

/** What the HTTP layer saw, for outcomes that travelled over Streamable HTTP. */
export interface HttpMeta {
  status: number;
  contentType: string | null;
  /** Lower-cased response header names worth keeping for rules. */
  headers: Record<string, string>;
}

export type Outcome =
  | { kind: "result"; result: Record<string, unknown>; ms: number; http?: HttpMeta }
  | { kind: "error"; error: JsonRpcError; ms: number; http?: HttpMeta }
  /** No reply within the deadline. */
  | { kind: "timeout"; ms: number }
  /** The process exited or the connection dropped before a reply arrived. */
  | { kind: "closed"; ms: number; detail: string }
  /** An HTTP reply that did not carry a JSON-RPC response for this request. */
  | { kind: "http"; ms: number; http: HttpMeta; body: string };

export interface RequestOptions {
  timeoutMs: number;
  /** Extra HTTP headers. Ignored on stdio. */
  headers?: Record<string, string>;
}

export interface CloseReport {
  /** stdio only: did the process exit after stdin closed, without a signal? */
  exitedOnEof: boolean | null;
  /** stdio only: milliseconds from closing stdin to process exit. */
  exitMs: number | null;
  exitCode: number | null;
  signal: string | null;
}

export interface WireStats {
  /** stdout lines that were not JSON-RPC messages. Truncated, capped. */
  stdoutNoise: string[];
  stdoutNoiseCount: number;
  stderrBytes: number;
  /** Last few lines of stderr, for diagnosing a server that failed to start. */
  stderrTail: string[];
  /** JSON-RPC requests the server sent to us. */
  serverRequests: string[];
  notifications: number;
}

export interface Wire {
  readonly kind: "stdio" | "http";
  request(method: string, params: Record<string, unknown> | undefined, opts: RequestOptions): Promise<Outcome>;
  notify(method: string, params: Record<string, unknown> | undefined, opts?: { headers?: Record<string, string> }): Promise<void>;
  stats(): WireStats;
  close(): Promise<CloseReport>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asJsonRpcError(value: unknown): JsonRpcError | null {
  if (!isRecord(value)) return null;
  const { code, message, data } = value;
  if (typeof code !== "number") return null;
  const error: JsonRpcError = { code, message: typeof message === "string" ? message : "" };
  if (data !== undefined) error.data = data;
  return error;
}
