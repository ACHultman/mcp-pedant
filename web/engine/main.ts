/**
 * The engine frame. It is loaded into a sandboxed iframe with an opaque
 * origin and a policy of `default-src 'none'`: it can evaluate code, which
 * Ajv needs to compile a schema, and it can reach nothing. Its only way out
 * is the MessagePort the page hands it.
 */
import { renderMarkdown, reportOf, VERSION, type FetchLike } from "../../src/browser.js";
import type { AuditResult, FromEngine, Reach, ToEngine } from "../shared/protocol.js";
import { auditInBrowser, REDIRECTED } from "./audit.js";
import { viewOf } from "./view.js";

interface Pending {
  resolve(response: Response): void;
  reject(error: Error): void;
  stream: ReadableStreamDefaultController<Uint8Array> | null;
}

/** Statuses the Response constructor will not take a body for. */
const NO_BODY = new Set([204, 205, 304]);

function startEngine(port: MessagePort): void {
  const send = (message: FromEngine, transfer: Transferable[] = []): void => {
    port.postMessage(message, transfer);
  };
  const fetches = new Map<number, Pending>();
  const reaches = new Map<number, (answer: Reach) => void>();
  let nextId = 1;
  let requests = 0;
  let busy = false;

  /** `fetch`, carried out by the page. The URL argument is ignored: the page only ever calls the one it was given by the visitor. */
  const bridgeFetch: FetchLike = (_input, init) =>
    new Promise<Response>((resolve, reject) => {
      const id = nextId++;
      requests += 1;
      const headers: Record<string, string> = {};
      new Headers(init.headers).forEach((value, name) => {
        headers[name] = value;
      });
      fetches.set(id, { resolve, reject, stream: null });
      init.signal?.addEventListener("abort", () => {
        const pending = fetches.get(id);
        if (!pending) return;
        fetches.delete(id);
        send({ t: "abort", id });
        const error = new DOMException("aborted", "AbortError");
        pending.reject(error);
        try {
          pending.stream?.error(error);
        } catch {
          // Already closed.
        }
      });
      send({ t: "fetch", id, verb: init.method ?? "GET", headers, body: typeof init.body === "string" ? init.body : null });
    });

  const reachable = (): Promise<Reach> =>
    new Promise<Reach>((resolve) => {
      const id = nextId++;
      reaches.set(id, resolve);
      send({ t: "reach", id });
    });

  const finish = (result: AuditResult): void => {
    busy = false;
    send({ t: "done", result });
  };

  port.onmessage = (event: MessageEvent<ToEngine>) => {
    const message = event.data;
    switch (message.t) {
      case "audit": {
        if (busy) return;
        busy = true;
        requests = 0;
        auditInBrowser({ url: message.url, fetch: bridgeFetch, reachable, onProgress: (text) => send({ t: "progress", message: text }) })
          .then(({ report, blocked }) => finish({ blocked, view: blocked ? null : viewOf(report), markdown: renderMarkdown(report), report, requests }))
          .catch((error: unknown) => {
            busy = false;
            send({ t: "crash", message: error instanceof Error ? error.message : String(error) });
          });
        return;
      }
      case "judge": {
        try {
          const report = reportOf(message.evidence);
          send({ t: "done", result: { blocked: null, view: viewOf(report), markdown: renderMarkdown(report), report, requests: 0 } });
        } catch (error) {
          send({ t: "crash", message: error instanceof Error ? error.message : String(error) });
        }
        return;
      }
      case "head": {
        const pending = fetches.get(message.id);
        if (!pending) return;
        const body = NO_BODY.has(message.status)
          ? null
          : new ReadableStream<Uint8Array>({
              start(controller) {
                pending.stream = controller;
              },
              cancel() {
                if (fetches.delete(message.id)) send({ t: "abort", id: message.id });
              },
            });
        pending.resolve(new Response(body, { status: message.status, headers: message.headers }));
        if (body === null) fetches.delete(message.id);
        return;
      }
      case "chunk":
        fetches.get(message.id)?.stream?.enqueue(new Uint8Array(message.bytes));
        return;
      case "end": {
        const pending = fetches.get(message.id);
        fetches.delete(message.id);
        try {
          pending?.stream?.close();
        } catch {
          // Cancelled by the reader first.
        }
        return;
      }
      case "fail": {
        const pending = fetches.get(message.id);
        if (!pending) return;
        fetches.delete(message.id);
        const error = new Error(message.why === "redirect" ? REDIRECTED : "network error");
        pending.reject(error);
        try {
          pending.stream?.error(error);
        } catch {
          // Already closed.
        }
        return;
      }
      case "reached": {
        reaches.get(message.id)?.(message.answer);
        reaches.delete(message.id);
        return;
      }
    }
  };
  send({ t: "ready", version: VERSION });
}

let started = false;
addEventListener("message", (event) => {
  // One port, once, from the page that framed this document and from nowhere else.
  const port = event.ports[0];
  if (started || !port || event.source !== parent || event.origin !== location.origin) return;
  started = true;
  startEngine(port);
});
