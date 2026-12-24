// Writes docs/rules.md from the rule registry, so the documentation cannot
// drift from the code. CI fails if the committed file is stale.
import { mkdirSync, writeFileSync } from "node:fs";
import { rules } from "../dist/index.js";

const BASIS = {
  "spec-must": "The spec says MUST.",
  "spec-should": "The spec says SHOULD.",
  spec: "The spec states the fact; that it deserves a finding is my call.",
  opinion: "My opinion. The rationale is the argument.",
};

const lines = [
  "# Rules",
  "",
  "Generated from `src/rules` by `npm run docs:rules`. Do not edit by hand.",
  "",
  "Rule ids are stable: they are what `--disable` and the config file refer to.",
  "A rule whose basis is the spec's MUST or SHOULD quotes the sentence it relies on. `npm run check:refs` fetches each cited page and fails if a quote is no longer there, or if a reference has gone dead.",
  "A finding can carry a weaker basis than its rule when the server speaks only a revision that predates the sentence. The rule's text says when.",
  "Severity sets the cost to the grade: high 15 points, medium 7, low 3, info 0.",
  "A rule costs its full weight once, a third of it for each further hit, and never more than double.",
  "",
  "| Rule | Severity | Basis |",
  "| --- | --- | --- |",
  ...rules.map((rule) => `| [\`${rule.id}\`](#${rule.id.replace("/", "")}) | ${rule.severity} | ${rule.basis} |`),
  "",
];

for (const rule of rules) {
  lines.push(`## ${rule.id}`, "", `**${rule.title}.** Severity: ${rule.severity}. ${BASIS[rule.basis]}`, "", rule.rationale, "");
  for (const cite of rule.cites ?? []) lines.push(`> ${cite.quote}`, ">", `> <${cite.url}>`, "");
  lines.push(`Fix: ${rule.fix}`, "", `Reference: <${rule.ref}>`, "");
}

mkdirSync("docs", { recursive: true });
writeFileSync("docs/rules.md", `${lines.join("\n").trimEnd()}\n`);
console.log(`docs/rules.md: ${String(rules.length)} rules`);
