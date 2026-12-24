import type { FetchLike } from "../../src/browser.js";
import type { Reach } from "../shared/protocol.js";

const SAFE_RESPONSE_HEADERS = new Set(["cache-control", "content-language", "content-length", "content-type", "expires", "last-modified", "pragma"]);
const SAFE_REQUEST_HEADERS = new Set(["accept", "accept-language", "content-language"]);

function listOf(value: string | null): string[] {
  return (value ?? "").split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
}

/**
 * `fetch` with the CORS protocol applied the way a browser applies it, for
 * tests that run in Node, where `fetch` has no such rules. It sends the
 * preflight, checks the answer, hides the response headers a page would not
 * be shown, and fails with the same uninformative `TypeError` a browser gives.
 *
 * It is a model. The Playwright tests run the same fixtures in real browsers.
 */
export function browserLikeFetch(origin: string, calls: string[] = []): FetchLike {
  const blocked = (): never => {
    throw new TypeError("Failed to fetch");
  };
  return async (input, init) => {
    const headers = new Headers(init.headers);
    const method = init.method ?? "GET";
    const unsafe = [...headers.keys()].filter((name) => !SAFE_REQUEST_HEADERS.has(name) && !(name === "content-type" && /^(text\/plain|multipart\/form-data|application\/x-www-form-urlencoded)/.test(headers.get(name) ?? "")));
    const signal = init.signal ?? null;

    if (unsafe.length > 0 || !["GET", "HEAD", "POST"].includes(method)) {
      calls.push(`OPTIONS for ${method}`);
      let preflight: Response;
      try {
        preflight = await fetch(input, { method: "OPTIONS", redirect: "manual", headers: { origin, "access-control-request-method": method, "access-control-request-headers": unsafe.sort().join(",") }, signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        return blocked();
      }
      await preflight.arrayBuffer();
      // A preflight may not be redirected. The page is told only that the request failed.
      if (preflight.redirected || (preflight.status >= 300 && preflight.status < 400)) return blocked();
      const allowOrigin = preflight.headers.get("access-control-allow-origin");
      const allowHeaders = listOf(preflight.headers.get("access-control-allow-headers"));
      const allowMethods = listOf(preflight.headers.get("access-control-allow-methods"));
      if (!preflight.ok || (allowOrigin !== "*" && allowOrigin !== origin)) return blocked();
      if (!allowHeaders.includes("*") && unsafe.some((name) => !allowHeaders.includes(name))) return blocked();
      if (!["GET", "HEAD", "POST"].includes(method) && !allowMethods.includes("*") && !allowMethods.includes(method.toLowerCase())) return blocked();
    }

    calls.push(method);
    headers.set("origin", origin);
    let response: Response;
    try {
      response = await fetch(input, { method, headers, body: init.body ?? null, signal, redirect: "manual" });
    } catch (error) {
      if (signal?.aborted) throw error;
      return blocked();
    }
    if (response.status >= 300 && response.status < 400) {
      await response.arrayBuffer();
      // What a page gets for `redirect: "manual"`: a response it can learn nothing from.
      return { type: "opaqueredirect", status: 0, headers: new Headers() } as Response;
    }
    const allowOrigin = response.headers.get("access-control-allow-origin");
    if (allowOrigin !== "*" && allowOrigin !== origin) {
      await response.body?.cancel();
      return blocked();
    }
    const exposed = listOf(response.headers.get("access-control-expose-headers"));
    const visible = new Headers();
    response.headers.forEach((value, name) => {
      if (SAFE_RESPONSE_HEADERS.has(name) || exposed.includes(name) || exposed.includes("*")) visible.set(name, value);
    });
    return new Response([204, 205, 304].includes(response.status) ? null : response.body, { status: response.status, headers: visible });
  };
}

/** What the page's no-cors probe learns: did anything answer. It follows redirects and is told nothing about them. */
export function reachable(url: string): () => Promise<Reach> {
  return async () => {
    try {
      const response = await fetch(url, { method: "GET" });
      await response.body?.cancel();
      return "answered";
    } catch {
      return "silent";
    }
  };
}
