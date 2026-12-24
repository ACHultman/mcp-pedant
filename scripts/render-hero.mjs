// Redraws the picture at the top of the README from a real audit.
//
//   npm run build && npm run hero
//
// It runs the built CLI against the official filesystem reference server, the
// same audit the README quotes in full, and asks for the report as JSON. The
// text is then produced by this package's own renderText with colour on, which
// is the function the CLI calls when it prints to a terminal, so the colours
// in the picture are the ones mcp-pedant uses and not ones chosen here. The
// phone-width picture is the same report from the same function at 56 columns;
// the wide one is at the CLI's own 96.
//
// What is cut is marked with a "..." line: the detail under every finding
// after the first, and the tail of "What I did". Nothing is reworded.
//
// Not checked in CI. The audit needs the network (npx fetches the server), and
// the report includes how many milliseconds the first reply took. Run it by
// hand when the rules or the report format change, look at the result, and
// commit it.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { renderText } from "../dist/index.js";
import { BLANK, ELLIPSIS, fromAnsi, prompt, writeHero } from "./lib/terminal-svg.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const target = ["npx", "-y", "@modelcontextprotocol/server-filesystem@2.5.0", "."];

const run = spawnSync(process.execPath, ["dist/cli.js", "--quiet", "--json", "--fail-on", "never", "--", ...target], { cwd: root, encoding: "utf8" });
if (run.status !== 0) {
  console.error(run.stderr || run.stdout);
  process.exit(1);
}
const report = JSON.parse(run.stdout);
if (report.fatal !== null) {
  console.error(report.fatal);
  process.exit(1);
}

const isBlank = (line) => line.every((span) => span.text.trim() === "");

/** The report as the CLI prints it, cut down to what fits in a picture. */
function build(cols) {
  // Blank lines separate the header, the grade, each finding, "What I did" and the closing remark.
  const sections = [[]];
  for (const line of fromAnsi(renderText(report, { color: true, width: Math.min(cols, 96) }).trimEnd())) {
    if (isBlank(line)) sections.push([]);
    else sections.at(-1).push(line);
  }
  const findings = sections.slice(2, -2);
  const did = sections.at(-2);
  const kept = [
    sections[0],
    sections[1],
    ...findings.map((finding, i) => (i === 0 ? finding : [finding[0], ELLIPSIS])),
    did.length > 4 ? [...did.slice(0, 4), ELLIPSIS] : did,
    sections.at(-1),
  ];
  return [prompt("$", "mcp-pedant", `-- ${target.join(" ")}`), ...kept.flatMap((section) => [BLANK, ...section])];
}

const { name, version } = report.server;
const { letter, score, counts } = report.grade;
const ok = await writeHero({
  dir: fileURLToPath(new URL("../.github/readme", import.meta.url)),
  title: "mcp-pedant",
  label: `Terminal output of mcp-pedant auditing ${name} ${version}: grade ${letter}, ${score} out of 100, with ${counts.low} low and ${counts.info} info findings. The first finding is shown in full with its reason, its fix and a link to the spec, followed by the list of what the audit did.`,
  build,
});
process.exit(ok ? 0 : 1);
