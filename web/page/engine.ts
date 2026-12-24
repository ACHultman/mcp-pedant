/**
 * The page's side of the engine frame: start it, and be its network.
 *
 * Every request the engine asks for goes to the one URL the visitor typed.
 * The engine chooses the method and a short list of MCP headers and nothing
 * else. A header the visitor supplied is added here and never crosses into
 * the frame.
 */
import { ENGINE_HEADERS, ENGINE_VERBS, type AuditResult, type FromEngine, type Reach, type ToEngine } from "../shared/protocol.js";

export interface Progress {
  message: string;
  requests: number;
}

export interface AuditRequest {
  url: string;
  header: { name: string; value: string } | null;
  onProgress(progress: Progress): void;
}

export interface Engine {
  version: string;
  audit(request: AuditRequest): Promise<AuditResult>;
  /** Stop everything: abort requests in flight and remove the frame. */
  dispose(): void;
}

const LOAD_TIMEOUT_MS = 20_000;
const REACH_TIMEOUT_MS = 8000;

export function loadEngine(src: string): Promise<Engine> {
  return new Promise<Engine>((resolveEngine, rejectEngine) => {
    const frame = document.createElement("iframe");
    // No allow-same-origin: the frame gets an opaque origin, so no storage, no cookies and no way to reach into this page.
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("title", "Audit engine");
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("tabindex", "-1");
    frame.hidden = true;
    frame.src = src;

    const channel = new MessageChannel();
    const port = channel.port1;
    const send = (message: ToEngine, transfer: Transferable[] = []): void => {
      port.postMessage(message, transfer);
    };
    const inFlight = new Map<number, AbortController>();
    let current: (AuditRequest & { resolve(result: AuditResult): void; reject(error: Error): void; requests: number; last: string }) | null = null;
    let disposed = false;

    const loadTimer = setTimeout(() => {
      rejectEngine(new Error("The audit engine did not load."));
      dispose();
    }, LOAD_TIMEOUT_MS);

    function dispose(): void {
      if (disposed) return;
      disposed = true;
      clearTimeout(loadTimer);
      for (const controller of inFlight.values()) controller.abort();
      inFlight.clear();
      port.close();
      frame.remove();
      current?.reject(new Error("cancelled"));
      current = null;
    }

    async function serve(message: Extract<FromEngine, { t: "fetch" }>): Promise<void> {
      const job = current;
      const lawful = ENGINE_VERBS.includes(message.verb) && Object.keys(message.headers).every((name) => ENGINE_HEADERS.includes(name.toLowerCase()));
      if (!job || !lawful) {
        send({ t: "fail", id: message.id, why: "network" });
        return;
      }
      const controller = new AbortController();
      inFlight.set(message.id, controller);
      job.requests += 1;
      job.onProgress({ message: job.last, requests: job.requests });
      try {
        const response = await fetch(job.url, {
          method: message.verb,
          headers: { ...message.headers, ...(job.header ? { [job.header.name]: job.header.value } : {}) },
          body: message.body,
          signal: controller.signal,
          mode: "cors",
          // No cookies, no cache, no Referer: the server learns this page's origin from the browser and nothing else from me.
          credentials: "omit",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          redirect: "manual",
        });
        if (response.type === "opaqueredirect") {
          send({ t: "fail", id: message.id, why: "redirect" });
          return;
        }
        const headers: Record<string, string> = {};
        response.headers.forEach((value, name) => {
          headers[name] = value;
        });
        send({ t: "head", id: message.id, status: response.status, headers });
        if (response.body) {
          const reader = response.body.getReader();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            const bytes = value.slice().buffer;
            send({ t: "chunk", id: message.id, bytes }, [bytes]);
          }
        }
        send({ t: "end", id: message.id });
      } catch {
        // An abort the engine asked for needs no reply: it has already moved on.
        if (!controller.signal.aborted) send({ t: "fail", id: message.id, why: "network" });
      } finally {
        inFlight.delete(message.id);
      }
    }

    /** Is anything there at all? A no-cors request resolves for any answer and shows the page nothing of it. */
    async function reach(id: number): Promise<void> {
      const job = current;
      if (!job) return;
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, REACH_TIMEOUT_MS);
      let answer: Reach;
      try {
        await fetch(job.url, { method: "GET", mode: "no-cors", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: controller.signal });
        answer = "answered";
      } catch {
        answer = "silent";
      } finally {
        clearTimeout(timer);
        controller.abort();
      }
      send({ t: "reached", id, answer });
    }

    port.onmessage = (event: MessageEvent<FromEngine>) => {
      const message = event.data;
      switch (message.t) {
        case "ready":
          clearTimeout(loadTimer);
          resolveEngine({
            version: message.version,
            audit: (request) =>
              new Promise<AuditResult>((resolve, reject) => {
                if (disposed || current) {
                  reject(new Error(disposed ? "cancelled" : "An audit is already running."));
                  return;
                }
                current = { ...request, resolve, reject, requests: 0, last: "starting" };
                send({ t: "audit", url: request.url });
              }),
            dispose,
          });
          return;
        case "progress":
          if (current) {
            current.last = message.message;
            current.onProgress({ message: message.message, requests: current.requests });
          }
          return;
        case "fetch":
          void serve(message);
          return;
        case "abort":
          inFlight.get(message.id)?.abort();
          return;
        case "reach":
          void reach(message.id);
          return;
        case "done": {
          const job = current;
          current = null;
          job?.resolve({ ...message.result, requests: job.requests });
          return;
        }
        case "crash": {
          const job = current;
          current = null;
          job?.reject(new Error(message.message));
          return;
        }
      }
    };

    frame.addEventListener("load", () => {
      // The frame's origin is opaque, so there is no origin to name. The port is the capability.
      frame.contentWindow?.postMessage("mcp-pedant", "*", [channel.port2]);
    });
    document.body.append(frame);
  });
}
