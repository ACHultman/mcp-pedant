import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { describe, expect, test } from "vitest";
import { rules } from "../../src/rules/index.js";
import { VERSION } from "../../src/version.js";

const site = (path: string): string => readFileSync(fileURLToPath(new URL(`../../site/${path}`, import.meta.url)), "utf8");

describe("the browser entry", () => {
  test("bundles for a browser with no Node built-in and no process-spawning code", async () => {
    const result = await build({
      entryPoints: [fileURLToPath(new URL("../../src/browser.ts", import.meta.url))],
      bundle: true,
      platform: "browser",
      format: "esm",
      write: false,
      metafile: true,
      logLevel: "silent",
    });
    expect(result.errors).toEqual([]);
    const inputs = Object.keys(result.metafile.inputs);
    expect(inputs.filter((input) => /wire\/stdio|cross-spawn|sarif|server\.ts|cli\.ts/.test(input))).toEqual([]);
    const imports = Object.values(result.metafile.inputs).flatMap((input) => input.imports.map((entry) => entry.path));
    expect(imports.filter((path) => path.startsWith("node:"))).toEqual([]);
  });
});

describe("the built site", () => {
  const index = site("index.html");
  const rulesPage = site("rules/index.html");
  const engine = site("engine.html");
  const cspOf = (html: string): string => /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? "";

  test("the page's policy: itself, any https origin to connect to, and nothing else", () => {
    expect(cspOf(index)).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src https:; frame-src 'self'; base-uri 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
    );
    expect(cspOf(rulesPage)).toBe("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types 'none'");
  });

  test("the engine frame's policy: it may evaluate, and reach nothing", () => {
    expect(cspOf(engine)).toBe("default-src 'none'; script-src 'self' 'unsafe-eval'; base-uri 'none'; form-action 'none'");
  });

  test("no page loads anything from another origin, and none has inline script or style", () => {
    for (const html of [index, rulesPage, engine]) {
      const loaded = [...html.matchAll(/<(?:script|link|img|iframe|source|video|audio|embed|object)\b[^>]*?\b(?:src|href|data)="([^"]+)"/g)].map((match) => match[1] ?? "");
      expect(loaded.length).toBeGreaterThan(0);
      for (const url of loaded) expect(url).not.toMatch(/^(?:[a-z]+:)?\/\//i);
      expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
      expect(html).not.toMatch(/<style\b|\sstyle="|\son[a-z]+="/);
    }
  });

  test("the scripts name no other host to talk to", () => {
    for (const script of ["assets/main.js", "assets/rules.js"]) {
      const hosts = [...site(script).matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((match) => match[1]);
      expect(hosts).toEqual([]);
    }
    expect(site("assets/main.js")).not.toMatch(/sendBeacon|WebSocket|EventSource|XMLHttpRequest|document\.cookie|indexedDB|sessionStorage/);
    expect(site("assets/engine.js")).not.toMatch(/sendBeacon|WebSocket|EventSource|XMLHttpRequest|document\.cookie|indexedDB|localStorage|sessionStorage/);
  });

  test("the rules page has every rule in the registry, by id, with its quotes", () => {
    for (const rule of rules) {
      expect(rulesPage).toContain(`<article class="rule" id="${rule.id}" data-basis="${rule.basis}">`);
      expect(rulesPage).toContain(`<a href="#${rule.id}">${rule.id}</a>`);
    }
    expect([...rulesPage.matchAll(/<article class="rule"/g)]).toHaveLength(rules.length);
    const quotes = rules.flatMap((rule) => rule.cites ?? []);
    expect([...rulesPage.matchAll(/<blockquote /g)]).toHaveLength(quotes.length);
    expect(quotes.length).toBeGreaterThan(20);
  });

  test("it says which version and commit it was built from, and how big it is", () => {
    const report = JSON.parse(site("build.json")) as { version: string; firstLoadGzip: number; engineGzip: number; rules: number };
    expect(report.version).toBe(VERSION);
    expect(index).toContain(`mcp-pedant ${VERSION}, built from`);
    expect(report.rules).toBe(rules.length);
    // Budgets, so growth is a decision. The engine is the CLI's, with Ajv and the SDK's schemas.
    expect(report.firstLoadGzip).toBeLessThan(16_000);
    expect(report.engineGzip).toBeLessThan(150_000);
  });
});
