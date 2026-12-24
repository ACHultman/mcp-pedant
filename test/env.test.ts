import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { audit } from "../src/audit.js";
import { parseArgs } from "../src/cli.js";
import { environmentFor } from "../src/wire/stdio.js";
import { FAST, RAW_SERVER } from "./helpers.js";

/**
 * An audited server is somebody else's code. By default it gets the short
 * environment the official SDK client passes, not the shell's: a token
 * exported for some other tool is none of its business.
 */

const SECRET = "MCP_PEDANT_TEST_SECRET";
const parent = { PATH: "/bin", HOME: "/home/x", USER: "x", GITHUB_TOKEN: "ghp_x", [SECRET]: "s3cret", BASH_FUNC_x: "() { :; }" };

describe("the environment handed to a stdio server", () => {
  test("by default: PATH and HOME, not tokens", () => {
    const env = environmentFor({}, parent);
    expect(env["PATH"]).toBe("/bin");
    expect(env).not.toHaveProperty("GITHUB_TOKEN");
    expect(env).not.toHaveProperty(SECRET);
  });

  test("named variables are added to the default, and only those", () => {
    const env = environmentFor({ inheritEnv: [SECRET, "NOT_SET_ANYWHERE"] }, parent);
    expect(env[SECRET]).toBe("s3cret");
    expect(env["PATH"]).toBe("/bin");
    expect(env).not.toHaveProperty("GITHUB_TOKEN");
    expect(env).not.toHaveProperty("NOT_SET_ANYWHERE");
  });

  test('"all" is everything', () => {
    expect(environmentFor({ inheritEnv: "all" }, parent)).toMatchObject({ GITHUB_TOKEN: "ghp_x", [SECRET]: "s3cret" });
  });

  test("--env wins over anything inherited", () => {
    expect(environmentFor({ inheritEnv: "all", env: { PATH: "/custom", EXTRA: "1" } }, parent)).toMatchObject({ PATH: "/custom", EXTRA: "1" });
    expect(environmentFor({ env: { [SECRET]: "explicit" } }, parent)[SECRET]).toBe("explicit");
  });

  test("the flags", () => {
    expect(parseArgs(["--pass-env", "A, B", "--pass-env", "C", "--", "node"])).toMatchObject({ passEnv: ["A", "B", "C"], passAllEnv: false });
    expect(parseArgs(["--pass-all-env", "--", "node"])).toMatchObject({ passAllEnv: true });
  });
});

describe("against a real child process", () => {
  const server = (flags: object, inheritEnv?: "default" | "all" | string[]) =>
    audit({ kind: "stdio", command: process.execPath, args: [RAW_SERVER, JSON.stringify(flags)], ...(inheritEnv ? { inheritEnv } : {}) }, FAST);

  beforeAll(() => {
    process.env[SECRET] = "s3cret";
  });
  afterAll(() => {
    Reflect.deleteProperty(process.env, SECRET);
  });

  test("a variable in this process does not reach the server by default", async () => {
    expect((await server({ forbidEnv: SECRET })).report.findings).toEqual([]);
    expect((await server({ requireEnv: SECRET })).report.fatal).toContain(`${SECRET} is not set`);
  });

  test("it does when named, or when everything is passed", async () => {
    expect((await server({ requireEnv: SECRET }, [SECRET])).report.fatal).toBeNull();
    expect((await server({ requireEnv: SECRET }, "all")).report.fatal).toBeNull();
    expect((await server({ forbidEnv: SECRET }, "all")).report.fatal).toContain("leaked");
  });
});
