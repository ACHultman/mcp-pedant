// Checks that the documentation this project leans on is still there.
//
//   1. Every URL in a rule (`ref` and `cites`) and in the markdown docs answers.
//   2. Every #fragment on the spec and SDK sites names a real anchor.
//   3. Every quoted sentence still appears, word for word, on the page it cites.
//
// It needs the network, so it is not part of `npm test`. CI runs it on a
// schedule and on changes to the rules: `npm run check:refs`.
import { readdirSync, readFileSync } from "node:fs";
import { rules } from "../dist/index.js";

const ANCHOR_HOSTS = new Set(["modelcontextprotocol.io", "ts.sdk.modelcontextprotocol.io"]);
const SKIP = [/^https?:\/\/(localhost|127\.0\.0\.1|example\.com|[a-z.]*example\.[a-z]+|x\.test|mcp-pedant\.invalid)/, /\$\{?[A-Za-z_]/, /^https:\/\/github\.com\/ACHultman\/mcp-pedant\/(compare|releases\/tag)\//];
const DOCS = ["README.md", "SECURITY.md", "CONTRIBUTING.md", "CHANGELOG.md", ...readdirSync("docs").filter((name) => name.endsWith(".md")).map((name) => `docs/${name}`)];

/** url without fragment -> { fragments, sources } */
const pages = new Map();
const note = (url, source) => {
  if (SKIP.some((pattern) => pattern.test(url))) return;
  const [page, fragment] = url.split("#");
  const entry = pages.get(page) ?? { fragments: new Map(), sources: new Set() };
  entry.sources.add(source);
  if (fragment) entry.fragments.set(fragment, source);
  pages.set(page, entry);
};

for (const rule of rules) {
  note(rule.ref, rule.id);
  for (const cite of rule.cites ?? []) note(cite.url, rule.id);
}
for (const file of DOCS) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  for (const match of text.matchAll(/https?:\/\/[^\s<>()`"'\]]+/g)) note(match[0].replace(/[.,;:]+$/, ""), file);
}

const HEADERS = { "user-agent": "mcp-pedant-check-refs (+https://github.com/ACHultman/mcp-pedant)", accept: "text/html,text/markdown,*/*" };

async function get(url, attempt = 0) {
  try {
    const response = await fetch(url, { headers: HEADERS, redirect: "follow", signal: AbortSignal.timeout(30_000) });
    if ((response.status === 429 || response.status >= 500) && attempt < 3) throw new Error(`HTTP ${String(response.status)}`);
    return { status: response.status, text: await response.text() };
  } catch (error) {
    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      return get(url, attempt + 1);
    }
    return { status: 0, text: String(error) };
  }
}

const unescapeHtml = (text) => text.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'");

/** Markdown to the plain words a reader sees, so a quote can be compared with its page. */
export function plain(markdown) {
  return unescapeHtml(markdown)
    .replace(/^\s*>\s?/gm, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/[*`]/g, "")
    .replace(/\\([_$[\]])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

const failures = [];
const queue = [...pages.entries()];
let checked = 0;

async function worker() {
  for (;;) {
    const next = queue.shift();
    if (!next) return;
    const [page, { fragments, sources }] = next;
    const { status, text } = await get(page);
    checked += 1;
    if (status === 0 || status >= 400) {
      failures.push(`${page}: HTTP ${String(status)} (used by ${[...sources].join(", ")})`);
      continue;
    }
    if (!ANCHOR_HOSTS.has(new URL(page).hostname)) continue;
    const ids = new Set([...text.matchAll(/\sid="([^"]+)"/g)].map((match) => unescapeHtml(match[1])));
    for (const [fragment, source] of fragments) {
      if (!ids.has(decodeURIComponent(fragment))) failures.push(`${page}#${fragment}: no such anchor (used by ${source})`);
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));

const markdownCache = new Map();
async function markdownOf(url) {
  if (!markdownCache.has(url)) {
    let page = await get(`${url}.md`);
    if (page.status !== 200 || /^\s*<!doctype html/i.test(page.text)) page = await get(`${url}/index.md`);
    markdownCache.set(url, page.status === 200 ? plain(page.text) : null);
  }
  return markdownCache.get(url);
}

let quotes = 0;
for (const rule of rules) {
  if ((rule.basis === "spec-must" || rule.basis === "spec-should") && !(rule.cites?.length > 0)) failures.push(`${rule.id}: claims ${rule.basis} and quotes nothing`);
  for (const cite of rule.cites ?? []) {
    quotes += 1;
    const text = await markdownOf(cite.url);
    if (text === null) failures.push(`${rule.id}: could not read ${cite.url} as markdown`);
    else if (!text.includes(plain(cite.quote))) failures.push(`${rule.id}: quote not found on ${cite.url}: "${cite.quote.slice(0, 90)}..."`);
  }
}

console.log(`${String(checked)} pages, ${String([...pages.values()].reduce((sum, page) => sum + page.fragments.size, 0))} anchors, ${String(quotes)} quotes checked.`);
if (failures.length > 0) {
  console.error(failures.map((failure) => `  FAIL ${failure}`).join("\n"));
  process.exit(1);
}
console.log("All references resolve and every quote is on its page.");
