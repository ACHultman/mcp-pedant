import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import type { AuditResult, FromEngine, ToEngine } from "../shared/protocol.js";

const ENGINE = fileURLToPath(new URL("../../site/assets/engine.js", import.meta.url));

export interface Frame {
  version: string;
  post(message: ToEngine, transfer?: ArrayBuffer[]): void;
  /** Resolves with the next `done`, rejects on `crash`. */
  next(onMessage?: (message: FromEngine) => void): Promise<AuditResult>;
  close(): void;
}

/**
 * Load the built engine script, the file a browser gets, into a bare
 * JavaScript realm that has what an iframe has and nothing of Node's: no
 * `process`, no `require`, no `Buffer`. Then talk to it the way the page
 * does, over a MessagePort.
 */
export function loadFrame(): Promise<Frame> {
  const origin = "https://playground.example";
  const page = {};
  let listener: ((event: unknown) => void) | null = null;
  const context = vm.createContext({
    parent: page,
    location: { origin },
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      if (type === "message") listener = handler;
    },
    // Web platform globals, as a frame has them.
    URL, URLSearchParams, TextEncoder, TextDecoder, btoa, atob, performance, setTimeout, clearTimeout, AbortController, AbortSignal,
    Headers, Response, Request, ReadableStream, DOMException, structuredClone, queueMicrotask, console,
  });
  vm.runInContext(readFileSync(ENGINE, "utf8"), context, { filename: "engine.js" });
  if (!listener) throw new Error("The engine did not listen for its port.");

  const channel = new MessageChannel();
  const port = channel.port1;
  let onDone: ((result: AuditResult) => void) | null = null;
  let onCrash: ((error: Error) => void) | null = null;
  let tap: ((message: FromEngine) => void) | undefined;

  return new Promise<Frame>((resolve) => {
    port.onmessage = (event: MessageEvent<FromEngine>) => {
      const message = event.data;
      if (message.t === "ready") {
        resolve({
          version: message.version,
          post: (toEngine, transfer = []) => {
            port.postMessage(toEngine, transfer);
          },
          next: (onMessage) =>
            new Promise<AuditResult>((done, crash) => {
              tap = onMessage;
              onDone = done;
              onCrash = crash;
            }),
          close: () => {
            port.close();
            channel.port2.close();
          },
        });
        return;
      }
      tap?.(message);
      if (message.t === "done") onDone?.(message.result);
      if (message.t === "crash") onCrash?.(new Error(message.message));
    };
    (listener as (event: unknown) => void)({ ports: [channel.port2], source: page, origin });
  });
}
