import { spawn, type ChildProcess } from "node:child_process";
import { asJsonRpcError, isRecord, type CloseReport, type Outcome, type RequestOptions, type Wire, type WireStats } from "./types.js";

export interface StdioTarget {
  command: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string;
}

const NOISE_LINES_KEPT = 5;
const NOISE_LINE_CHARS = 160;
const STDERR_TAIL_LINES = 8;
const EOF_GRACE_MS = 2000;
const TERM_GRACE_MS = 2000;

/**
 * Every live child, so an interrupted audit never leaves a server running.
 * The handlers are installed once, on first spawn.
 */
const live = new Set<ChildProcess>();
let handlersInstalled = false;

function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  try {
    // The child leads its own process group (see `detached` below), so a
    // negative pid reaches whatever `npx` or a shell wrapper spawned under it.
    if (process.platform === "win32") child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Already gone.
    }
  }
}

function installHandlers(): void {
  if (handlersInstalled) return;
  handlersInstalled = true;
  process.on("exit", () => {
    for (const child of live) killTree(child, "SIGKILL");
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => {
      for (const child of live) killTree(child, "SIGKILL");
      process.exit(signal === "SIGINT" ? 130 : 143);
    });
  }
}

interface Pending {
  resolve: (outcome: Outcome) => void;
  startedAt: number;
  timer: NodeJS.Timeout;
}

export class StdioWire implements Wire {
  readonly kind = "stdio" as const;
  private readonly child: ChildProcess;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private buffer = "";
  private stderrBuffer = "";
  private closedDetail: string | null = null;
  private closing: Promise<CloseReport> | null = null;
  private readonly exited: Promise<void>;
  private readonly wireStats: WireStats = {
    stdoutNoise: [],
    stdoutNoiseCount: 0,
    stderrBytes: 0,
    stderrTail: [],
    serverRequests: [],
    notifications: 0,
  };

  constructor(target: StdioTarget) {
    installHandlers();
    this.child = spawn(target.command, target.args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...target.env },
      cwd: target.cwd,
      shell: false,
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    live.add(this.child);

    this.exited = new Promise<void>((resolve) => {
      this.child.once("error", (error) => {
        this.fail(`could not start: ${error.message}`);
        live.delete(this.child);
        resolve();
      });
      this.child.once("exit", (code, signal) => {
        this.fail(`process exited (${signal ?? `code ${String(code)}`})`);
        resolve();
      });
    });

    this.child.stdout?.setEncoding("utf8");
    this.child.stdout?.on("data", (chunk: string) => {
      this.onStdout(chunk);
    });
    this.child.stderr?.setEncoding("utf8");
    this.child.stderr?.on("data", (chunk: string) => {
      this.wireStats.stderrBytes += Buffer.byteLength(chunk);
      this.stderrBuffer = (this.stderrBuffer + chunk).slice(-4000);
    });
    // A server that has already exited makes writes fail with EPIPE. That is
    // reported through `closed` outcomes, not as an unhandled stream error.
    this.child.stdin?.on("error", () => undefined);
  }

  stats(): WireStats {
    const tail = this.stderrBuffer
      .split("\n")
      .map((line) => line.trimEnd())
      .filter((line) => line.length > 0)
      .slice(-STDERR_TAIL_LINES)
      .map((line) => line.slice(0, 240));
    return { ...this.wireStats, stdoutNoise: [...this.wireStats.stdoutNoise], stderrTail: tail };
  }

  request(method: string, params: Record<string, unknown> | undefined, opts: RequestOptions): Promise<Outcome> {
    const startedAt = performance.now();
    if (this.closedDetail !== null) {
      return Promise.resolve({ kind: "closed", ms: 0, detail: this.closedDetail });
    }
    const id = this.nextId++;
    return new Promise<Outcome>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        // Tell the server we stopped waiting, as the transport requires.
        this.write({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, reason: "timeout" } });
        resolve({ kind: "timeout", ms: performance.now() - startedAt });
      }, opts.timeoutMs);
      this.pending.set(id, { resolve, startedAt, timer });
      this.write(params === undefined ? { jsonrpc: "2.0", id, method } : { jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: Record<string, unknown> | undefined): Promise<void> {
    this.write(params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params });
    return Promise.resolve();
  }

  close(): Promise<CloseReport> {
    this.closing ??= this.shutdown();
    return this.closing;
  }

  /** Shutdown as the stdio transport describes it: close stdin, wait, then escalate. */
  private async shutdown(): Promise<CloseReport> {
    const child = this.child;
    const alreadyGone = child.exitCode !== null || child.signalCode !== null || child.pid === undefined;
    const closedAt = performance.now();
    let exitedOnEof: boolean | null = null;
    let exitMs: number | null = null;

    if (!alreadyGone) {
      child.stdin?.end();
      const graceful = await this.waitForExit(EOF_GRACE_MS);
      exitedOnEof = graceful;
      if (graceful) {
        exitMs = performance.now() - closedAt;
      } else {
        killTree(child, "SIGTERM");
        if (!(await this.waitForExit(TERM_GRACE_MS))) {
          killTree(child, "SIGKILL");
          await this.waitForExit(TERM_GRACE_MS);
        }
      }
    }
    // The server is gone; make sure nothing it spawned outlives it.
    if (child.pid !== undefined && process.platform !== "win32") {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // No group left, which is the point.
      }
    }
    live.delete(child);
    child.stdout?.destroy();
    child.stderr?.destroy();
    return { exitedOnEof, exitMs, exitCode: child.exitCode, signal: child.signalCode };
  }

  private waitForExit(ms: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        resolve(false);
      }, ms);
      void this.exited.then(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  }

  private write(message: Record<string, unknown>): void {
    const stdin = this.child.stdin;
    if (!stdin || stdin.destroyed || stdin.writableEnded) return;
    stdin.write(`${JSON.stringify(message)}\n`);
  }

  private fail(detail: string): void {
    if (this.closedDetail !== null) return;
    this.closedDetail = detail;
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.resolve({ kind: "closed", ms: performance.now() - entry.startedAt, detail });
      this.pending.delete(id);
    }
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk;
    let newline = this.buffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).replace(/\r$/, "");
      this.buffer = this.buffer.slice(newline + 1);
      if (line.trim().length > 0) this.onLine(line);
      newline = this.buffer.indexOf("\n");
    }
  }

  private onLine(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      message = undefined;
    }
    if (!isRecord(message) || message["jsonrpc"] !== "2.0") {
      this.wireStats.stdoutNoiseCount += 1;
      if (this.wireStats.stdoutNoise.length < NOISE_LINES_KEPT) {
        this.wireStats.stdoutNoise.push(line.slice(0, NOISE_LINE_CHARS));
      }
      return;
    }

    const id = message["id"];
    if (typeof message["method"] === "string") {
      if (id === undefined || id === null) {
        this.wireStats.notifications += 1;
        return;
      }
      // A server-to-client request. We declared no capabilities, so decline
      // rather than leave the server waiting.
      this.wireStats.serverRequests.push(message["method"]);
      this.write({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
      return;
    }

    if (typeof id !== "number") return;
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    const ms = performance.now() - entry.startedAt;
    const error = asJsonRpcError(message["error"]);
    if (error) {
      entry.resolve({ kind: "error", error, ms });
    } else if (isRecord(message["result"])) {
      entry.resolve({ kind: "result", result: message["result"], ms });
    } else {
      entry.resolve({ kind: "closed", ms, detail: "response carried neither a result object nor an error" });
    }
  }
}
