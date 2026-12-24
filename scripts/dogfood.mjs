// Runs the audit against real servers built by other people, on both official
// SDKs, to catch the worst bug this project can have: a rule that is wrong.
//
// It does not grade them and prints no report. It asserts three things about
// each run: the audit completed, nothing was rated high, and nothing claimed
// the spec's MUST. These servers are reference implementations; if one of them
// trips a MUST rule, the first suspect is the rule. A failure here means
// "investigate mcp-pedant", not "this server is bad".
//
//   npm run build && node scripts/dogfood.mjs
//
// Needs npx and uvx on PATH, and the network. Versions are pinned so a run
// means the same thing next month.
import { audit } from "../dist/index.js";

const SERVERS = [
  // TypeScript SDK
  ["npx", ["-y", "@modelcontextprotocol/server-filesystem@2.5.0", "."]],
  ["npx", ["-y", "@modelcontextprotocol/server-memory@2.2.4"]],
  ["npx", ["-y", "@modelcontextprotocol/server-everything@2.5.0"]],
  ["npx", ["-y", "@modelcontextprotocol/server-sequential-thinking@2.2.2"]],
  // The handshake era, on each SDK's 1.x line: the per-revision labels are for servers like these.
  ["npx", ["-y", "@modelcontextprotocol/server-memory@2025.9.25"]],
  ["uvx", ["--with", "mcp<2", "mcp-server-time@2026.6.4"]],
  // Python SDK
  ["uvx", ["mcp-server-fetch@2026.12.18"]],
  ["uvx", ["mcp-server-git@2026.12.18"]],
  ["uvx", ["mcp-server-time@2026.12.18"]],
];

let failed = 0;
for (const [command, args] of SERVERS) {
  const label = args.find((arg) => /@\d/.test(arg)) ?? command;
  const { report } = await audit({ kind: "stdio", command, args }, { startupTimeoutMs: 180_000 });
  const suspects = report.fatal !== null ? [] : report.findings.filter((finding) => finding.severity === "high" || finding.basis === "spec-must");
  if (report.fatal !== null) {
    failed += 1;
    console.log(`FAIL  ${label}: the audit could not run\n${report.fatal}`);
  } else if (suspects.length > 0) {
    failed += 1;
    console.log(`CHECK ${label}: ${[...new Set(suspects.map((finding) => finding.id))].join(", ")} fired. Suspect the rule first.`);
  } else {
    const { tools, prompts, resources } = report.exercised.counts;
    console.log(`ok    ${label}: ${report.exercised.eras.join(" + ")}; ${String(tools)} tools, ${String(prompts)} prompts, ${String(resources)} resources; ${String(report.exercised.read.length)} read, ${String(report.exercised.fetched.length)} fetched`);
  }
}
process.exit(failed > 0 ? 1 : 0);
