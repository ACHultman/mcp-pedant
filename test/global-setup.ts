import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The CLI and server tests run the built files, as a user would. Build them once. */
export default function setup(): void {
  if (process.env["MCP_PEDANT_SKIP_BUILD"]) return;
  const root = fileURLToPath(new URL("..", import.meta.url));
  execFileSync(process.execPath, [fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url)), "-p", "tsconfig.build.json"], { cwd: root, stdio: "inherit" });
}
