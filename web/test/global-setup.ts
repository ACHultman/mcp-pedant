import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** These tests run the built site, as a visitor's browser would. Build it once. */
export default function setup(): void {
  if (process.env["MCP_PEDANT_SKIP_BUILD"]) return;
  const root = fileURLToPath(new URL("../..", import.meta.url));
  execFileSync(process.execPath, [fileURLToPath(new URL("../../node_modules/typescript/bin/tsc", import.meta.url)), "-p", "tsconfig.build.json"], { cwd: root, stdio: "inherit" });
  execFileSync(process.execPath, [fileURLToPath(new URL("../build.mjs", import.meta.url))], { cwd: root, stdio: "inherit" });
}
