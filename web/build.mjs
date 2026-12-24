// Builds the playground into site/. Run after `npm run build`: the rules page
// is generated from the compiled registry, the same one docs/rules.md comes
// from, so the two cannot disagree.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { rules, VERSION } from "../dist/index.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const web = (path) => fileURLToPath(new URL(path, import.meta.url));
const out = (path) => `${root}site/${path}`;

function commit() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "main";
  }
}
const COMMIT = commit();

// The page: scripts and styles from here, requests to any https origin
// (the server the visitor names), one frame from here, and nothing else.
// Trusted Types are required and no policy is allowed, so no code path can
// turn a server's string into markup.
const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src https:",
  "frame-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join("; ");
// The rules page needs no network and no frame.
const RULES_CSP = PAGE_CSP.split("; ").filter((part) => !part.startsWith("connect-src") && !part.startsWith("frame-src")).join("; ");
// The engine frame: its own script, `eval` for Ajv, and no way to load,
// connect to or embed anything.
const ENGINE_CSP = ["default-src 'none'", "script-src 'self' 'unsafe-eval'", "base-uri 'none'", "form-action 'none'"].join("; ");

const escapeHtml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Escaped text with `backticked` spans as <code>. */
const prose = (text) =>
  text
    .split("`")
    .map((part, index) => (index % 2 === 1 ? `<code>${escapeHtml(part)}</code>` : escapeHtml(part)))
    .join("");
const hash = (...buffers) => {
  const digest = createHash("sha256");
  for (const buffer of buffers) digest.update(buffer);
  return digest.digest("hex").slice(0, 10);
};
const gz = (buffer) => gzipSync(buffer, { level: 9 }).length;
const kb = (bytes) => `${(bytes / 1000).toFixed(bytes < 100_000 ? 1 : 0)} kB`;

rmSync(out(""), { recursive: true, force: true });
mkdirSync(out("assets"), { recursive: true });
mkdirSync(out("rules"), { recursive: true });

const common = { bundle: true, minify: true, format: "iife", platform: "browser", target: ["es2022"], legalComments: "none", logLevel: "warning" };

// The engine first: the page needs to know its address.
await build({ ...common, entryPoints: [web("engine/main.ts")], outfile: out("assets/engine.js"), metafile: false });
const engineJs = readFileSync(out("assets/engine.js"));
const engineV = hash(engineJs, ENGINE_CSP);
writeFileSync(out("engine.html"), readFileSync(web("engine.html"), "utf8").replaceAll("%ENGINE_CSP%", ENGINE_CSP).replaceAll("%ASSET_V%", engineV));

await build({
  ...common,
  entryPoints: [web("page/main.ts")],
  outfile: out("assets/main.js"),
  define: { __VERSION__: JSON.stringify(VERSION), __ENGINE_SRC__: JSON.stringify(`engine.html?v=${engineV}`) },
});
await build({ ...common, entryPoints: [web("page/rules.ts")], outfile: out("assets/rules.js") });
await build({ entryPoints: [web("site.css")], outfile: out("assets/site.css"), minify: true, logLevel: "warning" });
copyFileSync(web("icon.svg"), out("assets/icon.svg"));
writeFileSync(out(".nojekyll"), "");

const mainJs = readFileSync(out("assets/main.js"));
const rulesJs = readFileSync(out("assets/rules.js"));
const css = readFileSync(out("assets/site.css"));
const assetV = hash(mainJs, rulesJs, css, engineV);

const examples = JSON.parse(readFileSync(web("examples.json"), "utf8"));
const exampleItems = examples
  .map((example) => `        <li><button type="button" class="link" data-example="${escapeHtml(example.url)}">${escapeHtml(example.label)}</button> <span>${escapeHtml(example.note)}</span></li>`)
  .join("\n");

const fill = (template, extra = {}) => {
  let html = template;
  for (const [key, value] of Object.entries({ VERSION, COMMIT, COMMIT_SHORT: COMMIT.slice(0, 7), ASSET_V: assetV, ...extra })) html = html.replaceAll(`%${key}%`, value);
  const left = html.match(/%[A-Z_]+%/);
  if (left) throw new Error(`Unfilled placeholder ${left[0]}`);
  return html;
};

const indexTemplate = readFileSync(web("index.html"), "utf8");
const draft = fill(indexTemplate, { CSP: PAGE_CSP, EXAMPLES: exampleItems, SIZES: "" });
const pageBytes = gz(Buffer.from(draft)) + gz(mainJs) + gz(css);
const engineBytes = gz(engineJs) + gz(readFileSync(out("engine.html")));
const sizes = `This page is ${kb(pageBytes)} gzipped: HTML, styles and script. The audit engine, fetched when you press Audit, is ${kb(engineBytes)}: the CLI's collector and all ${String(rules.length)} rules, with the JSON Schema validator and the protocol schemas they rely on.`;
writeFileSync(out("index.html"), fill(indexTemplate, { CSP: PAGE_CSP, EXAMPLES: exampleItems, SIZES: sizes }));

// --- The rules page, from the registry. ---

const BASIS = {
  "spec-must": ["spec: MUST", "The spec says MUST."],
  "spec-should": ["spec: SHOULD", "The spec says SHOULD."],
  spec: ["spec", "The spec states the fact; that it deserves a finding is my call."],
  opinion: ["opinion", "My opinion. The rationale is the argument."],
};
const link = (url) => `<a href="${escapeHtml(url)}" rel="noopener noreferrer">${escapeHtml(url.replace(/^https:\/\//, ""))}</a>`;

const ruleHtml = (rule) => `
  <article class="rule" id="${escapeHtml(rule.id)}" data-basis="${rule.basis}">
    <h2><a href="#${escapeHtml(rule.id)}">${escapeHtml(rule.id)}</a></h2>
    <p class="title">${prose(rule.title)}</p>
    <p class="meta"><span class="sev sev-${rule.severity}">${rule.severity}</span> <span class="basis">${BASIS[rule.basis][0]}</span> ${BASIS[rule.basis][1]}</p>
    <p>${prose(rule.rationale)}</p>
${(rule.cites ?? []).map((cite) => `    <blockquote cite="${escapeHtml(cite.url)}"><p>${escapeHtml(cite.quote)}</p><footer>${link(cite.url)}</footer></blockquote>`).join("\n")}
    <p><strong>Fix.</strong> ${prose(rule.fix)}</p>
    <p class="small">Reference: ${link(rule.ref)}</p>
  </article>`;

const counts = Object.fromEntries(Object.keys(BASIS).map((basis) => [basis, rules.filter((rule) => rule.basis === basis).length]));
const rulesPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${RULES_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>Rules: mcp-pedant</title>
<meta name="description" content="Every rule mcp-pedant applies to an MCP server: its basis, the sentence of the specification it quotes, why it matters and how to fix it.">
<link rel="icon" href="../assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="../assets/site.css?v=${assetV}">
</head>
<body>
<a class="skip" href="#main">Skip to the rules</a>
<header class="top">
  <a class="wordmark" href="../">mcp-pedant</a>
  <nav aria-label="Site">
    <a href="./" aria-current="page">Rules</a>
    <a href="https://github.com/ACHultman/mcp-pedant">Source</a>
  </nav>
</header>
<main id="main">
  <h1>The rules</h1>
  <p class="lede">${String(rules.length)} rules, generated from the registry the tool runs. A rule that claims the spec's MUST or SHOULD quotes the sentence it rests on. The rest are labelled as what they are.</p>
  <p>Severity sets the cost to the grade: high 15 points, medium 7, low 3, info 0. A rule costs its full weight once, a third of it for each further hit, and never more than double. Rule ids are stable, and each has its own link.</p>
  <div class="filter" role="search">
    <label for="q">Filter</label>
    <input id="q" type="search" autocomplete="off" spellcheck="false" aria-describedby="count">
    <fieldset>
      <legend>Basis</legend>
${Object.entries(BASIS).map(([basis, [label]]) => `      <label><input type="checkbox" name="basis" value="${basis}" checked> ${label} (${String(counts[basis])})</label>`).join("\n")}
    </fieldset>
    <p id="count" class="small" role="status"></p>
  </div>
  <nav aria-label="Rules">
    <ul class="toc">
${rules.map((rule) => `      <li data-rule="${escapeHtml(rule.id)}"><a href="#${escapeHtml(rule.id)}">${escapeHtml(rule.id)}</a></li>`).join("\n")}
    </ul>
  </nav>
${rules.map(ruleHtml).join("\n")}
</main>
<footer class="bottom">
  <p>mcp-pedant ${VERSION}, built from <a href="https://github.com/ACHultman/mcp-pedant/commit/${COMMIT}">${COMMIT.slice(0, 7)}</a>. The same text as <a href="https://github.com/ACHultman/mcp-pedant/blob/main/docs/rules.md">docs/rules.md</a>, from the same source.</p>
</footer>
<script src="../assets/rules.js?v=${assetV}"></script>
</body>
</html>
`;
writeFileSync(out("rules/index.html"), rulesPage);

const report = {
  version: VERSION,
  commit: COMMIT,
  rules: rules.length,
  csp: { page: PAGE_CSP, rules: RULES_CSP, engine: ENGINE_CSP },
  bytes: {
    "index.html": { raw: readFileSync(out("index.html")).length, gzip: gz(readFileSync(out("index.html"))) },
    "assets/main.js": { raw: mainJs.length, gzip: gz(mainJs) },
    "assets/site.css": { raw: css.length, gzip: gz(css) },
    "assets/engine.js": { raw: engineJs.length, gzip: gz(engineJs) },
    "assets/rules.js": { raw: rulesJs.length, gzip: gz(rulesJs) },
    "rules/index.html": { raw: Buffer.byteLength(rulesPage), gzip: gz(Buffer.from(rulesPage)) },
  },
  firstLoadGzip: pageBytes,
  engineGzip: engineBytes,
};
writeFileSync(out("build.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(`site/: mcp-pedant ${VERSION} @ ${COMMIT.slice(0, 7)}`);
for (const [name, size] of Object.entries(report.bytes)) console.log(`  ${name.padEnd(18)} ${String(size.raw).padStart(7)} B  ${String(size.gzip).padStart(7)} B gzip`);
console.log(`  first load ${kb(pageBytes)} gzip; engine on demand ${kb(engineBytes)} gzip`);
