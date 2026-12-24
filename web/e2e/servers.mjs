// What the Playwright tests talk to: the built site over HTTP, under the
// path GitHub Pages serves it from, and the fixture servers over HTTPS with a
// throwaway certificate. HTTPS because the page's own policy allows it to
// connect to nothing else, and the tests run with that policy in force.
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import selfsigned from "selfsigned";
import { createRouter, listen } from "../fixtures/cors-server.mjs";

const SITE = fileURLToPath(new URL("../../site/", import.meta.url));
const BASE = "/mcp-pedant/";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json" };

async function staticSite(request) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith(BASE)) return new Response("Not found", { status: 404 });
  let relative = normalize(decodeURIComponent(pathname.slice(BASE.length)));
  if (relative === "." || relative.endsWith("/")) relative = join(relative, "index.html");
  if (relative.startsWith("..")) return new Response("Not found", { status: 404 });
  try {
    const body = await readFile(join(SITE, relative));
    return new Response(body, { status: 200, headers: { "content-type": TYPES[extname(relative)] ?? "application/octet-stream", "cache-control": "no-store" } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

const pems = await selfsigned.generate([{ name: "commonName", value: "127.0.0.1" }], { keySize: 2048, algorithm: "sha256" });
const site = await listen(staticSite, { port: Number(process.env.PEDANT_SITE_PORT ?? 47311) });
const fixtures = await listen(createRouter(), { port: Number(process.env.PEDANT_FIXTURE_PORT ?? 47312), tls: { key: pems.private, cert: pems.cert } });
console.log(`site ${site.origin}${BASE}  fixtures ${fixtures.origin}`);
