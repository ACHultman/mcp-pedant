// Builds the MCP Bundle (.mcpb) for the server mode: the compiled server, its
// production dependencies and a manifest, zipped. This is the artifact the MCP
// Registry points at, because the registry has no package type for "install
// from a git repository".
//
//   npm run build && node scripts/build-mcpb.mjs [out.mcpb]
//
// Prints the SHA-256 that server.json must carry as `fileSha256`.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const MCPB_CLI = "@anthropic-ai/mcpb@2.1.2";
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const out = resolve(process.argv[2] ?? `mcp-pedant-${pkg.version}.mcpb`);
const stage = resolve("build/mcpb");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const shell = process.platform === "win32";

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync("dist", join(stage, "dist"), { recursive: true });
for (const file of ["LICENSE", "README.md", "package-lock.json"]) cpSync(file, join(stage, file));
// Only what the runtime needs: no scripts, so nothing runs on install, and no dev dependencies.
writeFileSync(
  join(stage, "package.json"),
  `${JSON.stringify({ name: pkg.name, version: pkg.version, license: pkg.license, type: pkg.type, engines: pkg.engines, dependencies: pkg.dependencies }, null, 2)}\n`,
);
execFileSync(npm, ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: stage, stdio: "inherit", shell });

const manifest = {
  manifest_version: "0.3",
  name: pkg.name,
  display_name: "mcp-pedant",
  version: pkg.version,
  description: "Audits an MCP server against the spec: connects as a client, probes safely, returns graded findings.",
  long_description:
    "A deterministic reviewer for MCP servers. `audit_server` starts the stdio command or contacts the URL it is given, reads the declared tools, prompts and resources, probes error handling, and returns findings with a fix and a spec reference for each. It calls no model and sends nothing anywhere. `audit_server` runs the command you give it on this machine.",
  author: { name: "Adam Hultman", url: "https://github.com/ACHultman" },
  repository: { type: "git", url: "https://github.com/ACHultman/mcp-pedant" },
  homepage: "https://github.com/ACHultman/mcp-pedant",
  documentation: "https://github.com/ACHultman/mcp-pedant#readme",
  support: "https://github.com/ACHultman/mcp-pedant/issues",
  license: pkg.license,
  keywords: pkg.keywords,
  server: {
    type: "node",
    entry_point: "dist/server-main.js",
    mcp_config: { command: "node", args: ["${__dirname}/dist/server-main.js"] },
  },
  tools: [
    { name: "audit_server", description: "Audit a stdio command or a Streamable HTTP URL and return graded findings." },
    { name: "list_rules", description: "List every audit rule with its severity and basis." },
    { name: "explain_rule", description: "Explain one rule: rationale, spec quotes, fix." },
  ],
  compatibility: { runtimes: { node: pkg.engines.node } },
};
writeFileSync(join(stage, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

execFileSync(npx, ["-y", MCPB_CLI, "validate", join(stage, "manifest.json")], { stdio: "inherit", shell });
execFileSync(npx, ["-y", MCPB_CLI, "pack", stage, out], { stdio: "inherit", shell });

const sha256 = createHash("sha256").update(readFileSync(out)).digest("hex");

// The registry entry for this exact file. It cannot live in the repository:
// it names the hash of an artifact built from the repository.
const serverJson = {
  $schema: "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
  name: pkg.mcpName,
  title: "mcp-pedant",
  description: manifest.description,
  version: pkg.version,
  websiteUrl: "https://github.com/ACHultman/mcp-pedant",
  repository: { url: "https://github.com/ACHultman/mcp-pedant", source: "github" },
  packages: [
    {
      registryType: "mcpb",
      identifier: `https://github.com/ACHultman/mcp-pedant/releases/download/v${pkg.version}/${basename(out)}`,
      version: pkg.version,
      fileSha256: sha256,
      transport: { type: "stdio" },
    },
  ],
};
const serverJsonPath = join(dirname(out), "server.json");
writeFileSync(serverJsonPath, `${JSON.stringify(serverJson, null, 2)}\n`);
console.log(`\n${out}\nsha256 ${sha256}\n${serverJsonPath}`);
