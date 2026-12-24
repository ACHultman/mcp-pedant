import { readFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Request } from "@playwright/test";
import { VERSION } from "../../src/version.js";

const FIXTURES = "https://127.0.0.1:47312";
const SHOTS = process.env["PEDANT_SHOTS"] ?? "test-results/screenshots";
mkdirSync(SHOTS, { recursive: true });

/** Fail on anything the browser complains about: a CSP violation is a console error. */
function watch(page: Page): { problems: string[]; requests: Request[] } {
  const problems: string[] = [];
  const requests: Request[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("request", (request) => requests.push(request));
  return { problems, requests };
}

/** Errors a browser logs because of what the test server did on purpose, not because of the page. */
function expected(problem: string): boolean {
  return /Failed to load resource|CORS|Cross-Origin Request Blocked|access control checks|ERR_CONNECTION_REFUSED|NS_ERROR_CONNECTION_REFUSED|Could not connect|due to access control|status of 4\d\d|Fetch API cannot load|net::ERR_FAILED|Preflight response is not successful|Request header field/i.test(problem);
}

async function audit(page: Page, path: string): Promise<void> {
  await page.goto("./");
  await page.getByLabel("Server URL").fill(`${FIXTURES}/${path}`);
  await page.getByRole("button", { name: "Audit", exact: true }).click();
  await expect(page.locator("#report-title")).toBeVisible();
}

async function axe(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help} (${violation.nodes.map((node) => node.target.join(" ")).join("; ")})`)).toEqual([]);
}

async function shot(page: Page, name: string, project: string): Promise<void> {
  await page.screenshot({ path: join(SHOTS, `${name}-${project}.png`), fullPage: true });
}

test.describe("a clean server", () => {
  test("is audited from the page, with progress, and gets an A", async ({ page }, info) => {
    const seen = watch(page);
    await page.goto("./");
    await page.getByLabel("Server URL").fill(`${FIXTURES}/clean/mcp`);
    await page.keyboard.press("Enter");
    await expect(page.locator("#report-title")).toHaveText("Grade A, 100/100");
    // Focus moves to the verdict, so a screen reader starts there.
    await expect(page.locator("#report-title")).toBeFocused();
    await expect(page.locator(".identity")).toContainText("fixture-notes 1.2.3");
    await expect(page.locator(".identity")).toContainText("http, 2026-07-28 + 2025-11-25");
    await expect(page.locator(".summary")).toHaveText("0 high, 0 medium, 0 low, 0 info");
    await expect(page.locator(".none")).toHaveText("No findings.");
    await expect(page.locator(".remark")).toContainText("Nothing to fix.");

    const did = page.locator(".did");
    await expect(did).toContainText("Called with no arguments, because they are declared read-only: list_notes.");
    await expect(did).toContainText("Did not call (not declared read-only): add_note.");
    await expect(did).toContainText("all from this browser to 127.0.0.1:47312");
    const didNot = page.locator(".did-not");
    await expect(didNot.getByRole("heading")).toHaveText("What I did not look at");
    await expect(didNot.locator("li")).toHaveCount(5);
    await expect(didNot).toContainText("A browser sets that header itself");

    // The address is now a link to this audit, and holds the URL and nothing else.
    expect(new URL(page.url()).hash).toBe(`#url=${encodeURIComponent(`${FIXTURES}/clean/mcp`)}`);
    expect(seen.problems.filter((problem) => !expected(problem))).toEqual([]);
    await shot(page, "clean", info.project.name);
  });

  test("talks to the page's own origin and the server that was typed, and to nothing else", async ({ page }) => {
    const seen = watch(page);
    await audit(page, "clean/mcp");
    await page.goto("rules/");
    const origins = new Set(seen.requests.map((request) => new URL(request.url()).origin));
    expect([...origins].sort()).toEqual(["http://127.0.0.1:47311", FIXTURES].sort());
    // To the server: POSTs and the session's DELETE, no cookies, no Referer, no credentials.
    const toServer = seen.requests.filter((request) => request.url().startsWith(FIXTURES));
    expect(toServer.length).toBeGreaterThan(10);
    for (const request of toServer) {
      expect(["POST", "DELETE", "OPTIONS"]).toContain(request.method());
      const headers = await request.allHeaders();
      expect(headers["cookie"]).toBeUndefined();
      expect(headers["referer"]).toBeUndefined();
      expect(headers["authorization"]).toBeUndefined();
    }
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, ""]);
  });

  test("the report can be downloaded as the JSON the CLI prints", async ({ page }) => {
    await audit(page, "clean/mcp");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download JSON" }).click()]);
    expect(download.suggestedFilename()).toBe("mcp-pedant-127.0.0.1_47312.json");
    const report = JSON.parse(readFileSync(await download.path(), "utf8")) as { tool: { version: string }; grade: { letter: string }; exercised: { notObserved: string[] }; target: string };
    expect(report.tool.version).toBe(VERSION);
    expect(report.grade.letter).toBe("A");
    expect(report.target).toBe(`${FIXTURES}/clean/mcp`);
    expect(report.exercised.notObserved).toHaveLength(5);
  });

  test("the report can be copied as Markdown", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "Only Chromium lets a test read the clipboard back.");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await audit(page, "clean/mcp");
    await page.getByRole("button", { name: "Copy as Markdown" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    const markdown = await page.evaluate(() => navigator.clipboard.readText());
    expect(markdown).toContain(`## mcp-pedant: \`${FIXTURES}/clean/mcp\``);
    expect(markdown).toContain("**fixture-notes 1.2.3**: grade **A** (100/100).");
    expect(markdown).toContain("### What I did not look at");
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
  });

  test("a server that streams its answers is read the same way", async ({ page }) => {
    await audit(page, "sse/mcp");
    await expect(page.locator("#report-title")).toHaveText("Grade A, 100/100");
  });
});

test.describe("a flawed server", () => {
  test("gets its findings, grouped by severity, each with its rule, basis, reason, fix and reference", async ({ page }, info) => {
    const seen = watch(page);
    await audit(page, "flawed/mcp");
    await expect(page.locator("#report-title")).toContainText(/^Grade [B-F], \d+\/100$/);
    const order = await page.locator("section.severity h3 .badge").allTextContents();
    expect(order).toEqual(["High", "Medium", "Low", "Info"].filter((name) => order.includes(name)));
    expect(order[0]).toBe("High");

    const violation = page.locator("article.finding", { has: page.locator('a[href="rules/#call/output-schema-violation"]') });
    await expect(violation.getByRole("heading")).toHaveText("Result does not conform to the declared output schema");
    await expect(violation.locator(".basis")).toHaveText("spec: MUST");
    await expect(violation.locator(".hits")).toContainText("list_notes");
    await expect(violation.locator("blockquote")).toContainText("Servers MUST provide structured results that conform to this schema.");
    await expect(violation.locator("dt")).toHaveText(["Why", "Fix", "Ref"]);
    await expect(violation.locator('dd a[href="https://modelcontextprotocol.io/specification/2026-07-28/server/tools#output-schema"]')).toBeVisible();

    // An opinion is labelled as one.
    await expect(page.locator("article.finding", { has: page.locator('a[href="rules/#tool/description-missing"]') }).locator(".basis")).toHaveText("opinion");
    // What was not exercised is said, not implied.
    await expect(page.locator(".did")).toContainText("Did not call (not declared read-only): add_note, delete_note.");
    expect(seen.problems.filter((problem) => !expected(problem))).toEqual([]);
    await shot(page, "flawed", info.project.name);

    // The rule id leads to the rule.
    await violation.locator("a.rule-id").click();
    await expect(page).toHaveURL(/rules\/#call\/output-schema-violation$/);
    await expect(page.locator('[id="call/output-schema-violation"]')).toBeInViewport();
  });

  test("a server's own strings are shown as text, never as markup", async ({ page }) => {
    let dialogs = 0;
    page.on("dialog", (dialog) => {
      dialogs += 1;
      void dialog.dismiss();
    });
    await audit(page, "markup/mcp");
    await expect(page.locator("#result")).toContainText("<img src=x onerror=alert(1)>");
    expect(await page.locator("#result img, #result script").count()).toBe(0);
    expect(dialogs).toBe(0);
  });
});

test.describe("a server that does not answer browsers", () => {
  test("is reported as blocked by CORS, with the reason and the command that works", async ({ page }, info) => {
    const seen = watch(page);
    await audit(page, "nocors/mcp");
    const panel = page.locator('article.blocked[data-kind="cors"]');
    await expect(panel.getByRole("heading")).toHaveText("Blocked by CORS.");
    await expect(panel).toContainText("A browser only lets a page read another site's replies when that site opts in with CORS headers, and 127.0.0.1:47312 does not opt in for this page. That is not a fault in the server");
    await expect(panel.locator(".command code")).toHaveText(`npx -y github:ACHultman/mcp-pedant#v${VERSION} ${FIXTURES}/nocors/mcp`);
    await expect(page.locator(".grade")).toHaveCount(0);
    // The browser itself logs the refusal. The page adds nothing of its own.
    expect(seen.problems.filter((problem) => !expected(problem))).toEqual([]);
    await shot(page, "cors", info.project.name);
  });

  test("nothing listening is not called CORS", async ({ page }) => {
    await page.goto("./");
    await page.getByLabel("Server URL").fill("https://127.0.0.1:9/mcp");
    await page.getByRole("button", { name: "Audit", exact: true }).click();
    await expect(page.locator('article.blocked[data-kind="unreachable"]').getByRole("heading")).toHaveText("Nothing came back.");
  });

  test("a redirect, a page that is not MCP, and a session a page cannot continue each get their own answer", async ({ page }) => {
    await audit(page, "redirect/mcp");
    await expect(page.locator("#report-title")).toHaveText("That URL redirects.");
    // A redirect with no CORS headers is one more thing a page is not told. It is not guessed at.
    await audit(page, "moved/mcp");
    await expect(page.locator("#report-title")).toHaveText("Blocked by CORS.");
    await expect(page.locator(".blocked")).toContainText("A URL that redirects looks the same from here");
    await audit(page, "html/mcp");
    await expect(page.locator("#report-title")).toHaveText("No audit.");
    await expect(page.locator("pre.detail")).toContainText("initialize: HTTP 200");
    await audit(page, "session-hidden/mcp");
    await expect(page.locator("#report-title")).toHaveText("The server started a session this page cannot continue.");
    await expect(page.locator(".blocked")).toContainText("Access-Control-Expose-Headers: Mcp-Session-Id");
    await audit(page, "session-exposed/mcp");
    await expect(page.locator("#report-title")).toContainText("Grade A");
  });

  test("requests the browser would not send are listed as not looked at, and not held against the server", async ({ page }) => {
    await audit(page, "old-headers/mcp");
    await expect(page.locator("#report-title")).toHaveText("Grade A, 100/100");
    await expect(page.locator(".identity")).toContainText("http, 2025-11-25");
    await expect(page.locator(".did-not li").first()).toContainText("1 request got no reply this page could read: server/discover.");
    await expect(page.locator(".did-not li").first()).toContainText("era/legacy-only was not judged");
    await audit(page, "success-only/mcp");
    await expect(page.locator("#report-title")).toHaveText("Grade A, 100/100");
    await expect(page.locator(".did-not li").first()).toContainText("the unknown-method probe");
  });

  test("plain http, local files and credentials in the URL are refused before anything is sent", async ({ page }) => {
    const seen = watch(page);
    await page.goto("./");
    const before = seen.requests.length;
    for (const [value, message] of [
      ["http://localhost:3000/mcp", "This page can only call https URLs"],
      ["https://user:pass@example.com/mcp", "Leave credentials out of the URL"],
      ["", "Paste the URL of an MCP server."],
    ] as const) {
      await page.getByLabel("Server URL").fill(value);
      await page.getByRole("button", { name: "Audit", exact: true }).click();
      await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible();
      await expect(page.getByLabel("Server URL")).toHaveAttribute("aria-invalid", "true");
    }
    expect(seen.requests.length).toBe(before);
  });
});

test.describe("a server that needs a header", () => {
  test("says so, takes the header, and keeps it out of everything that lasts", async ({ page }, info) => {
    const seen = watch(page);
    await audit(page, "auth/mcp");
    await expect(page.locator("#report-title")).toHaveText("The server answered HTTP 401.");
    await expect(page.locator(".blocked")).toContainText("It wants credentials.");
    // The header field has been opened for you.
    await expect(page.getByLabel("Value")).toBeVisible();
    await expect(page.locator("#header-details")).toContainText("straight from this tab to the server you typed, and nowhere else");
    await expect(page.locator("#header-details")).toContainText("Do not paste production credentials into a website, including this one.");
    await expect(page.getByLabel("Value")).toHaveAttribute("type", "password");
    await shot(page, "auth", info.project.name);

    await page.getByLabel("Value").fill("Bearer e2e-secret-token");
    await page.getByRole("button", { name: "Audit", exact: true }).click();
    await expect(page.locator("#report-title")).toHaveText("Grade A, 100/100");

    const sent = seen.requests.filter((request) => request.url().startsWith(FIXTURES) && request.method() === "POST");
    expect((await sent.at(-1)?.allHeaders())?.["authorization"]).toBe("Bearer e2e-secret-token");
    // Not in the link, not in storage, not in the page's text, not in the download.
    expect(page.url()).not.toContain("e2e-secret-token");
    expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]))).not.toContain("e2e-secret-token");
    expect(await page.locator("body").innerText()).not.toContain("e2e-secret-token");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download JSON" }).click()]);
    expect(readFileSync(await download.path(), "utf8")).not.toContain("e2e-secret-token");
    // And gone on reload.
    await page.reload();
    await expect(page.getByLabel("Value", { exact: true })).toHaveValue("");
  });

  test("a header the browser or the audit owns is refused", async ({ page }) => {
    await page.goto("./");
    await page.getByLabel("Server URL").fill(`${FIXTURES}/auth/mcp`);
    await page.getByText("The server needs a header").click();
    await page.getByLabel("Name").fill("Cookie");
    await page.getByLabel("Value").fill("session=1");
    await page.getByRole("button", { name: "Audit", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "A page is not allowed to set Cookie" })).toBeVisible();
  });
});

test.describe("links and memory", () => {
  test("a link fills the field in and sends nothing until asked", async ({ page }) => {
    const seen = watch(page);
    await page.goto(`./#url=${encodeURIComponent(`${FIXTURES}/clean/mcp`)}`);
    await expect(page.getByLabel("Server URL")).toHaveValue(`${FIXTURES}/clean/mcp`);
    await expect(page.locator("#linked")).toHaveText("This link names a server. Nothing is sent until you press Audit.");
    await expect(page.getByRole("button", { name: "Audit", exact: true })).toBeFocused();
    await page.waitForTimeout(500);
    expect(seen.requests.filter((request) => request.url().startsWith(FIXTURES))).toEqual([]);
    await page.keyboard.press("Enter");
    await expect(page.locator("#report-title")).toHaveText("Grade A, 100/100");
  });

  test("nothing is remembered unless asked, and the list can be cleared", async ({ page }) => {
    await audit(page, "clean/mcp");
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
    await expect(page.locator("#recent")).toBeHidden();

    await page.getByLabel("Keep a list of recent URLs in this browser").check();
    await page.getByRole("button", { name: "Audit", exact: true }).click();
    await expect(page.locator("#report-title")).toBeVisible();
    await expect(page.locator("#recent li")).toHaveText(["127.0.0.1:47312/clean/mcp"]);
    expect(await page.evaluate(() => ({ ...localStorage }))).toEqual({ "mcp-pedant:recent": JSON.stringify([`${FIXTURES}/clean/mcp`]) });

    await page.reload();
    await expect(page.locator("#recent li")).toHaveCount(1);
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(page.locator("#recent")).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("mcp-pedant:recent"))).toBe("[]");
    await page.getByLabel("Keep a list of recent URLs in this browser").uncheck();
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
  });

  test("an audit can be cancelled", async ({ page }) => {
    await page.goto("./");
    await page.getByLabel("Server URL").fill(`${FIXTURES}/hang/mcp`);
    await page.getByRole("button", { name: "Audit", exact: true }).click();
    await expect(page.locator("#progress-log")).toContainText("probing get_note with invalid arguments");
    await expect(page.getByRole("button", { name: "Audit", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator("#progress")).toBeHidden();
    await expect(page.getByRole("button", { name: "Audit", exact: true })).toBeEnabled();
    await expect(page.locator("iframe")).toHaveCount(0);
    // And the next one starts from nothing.
    await page.getByLabel("Server URL").fill(`${FIXTURES}/clean/mcp`);
    await page.getByRole("button", { name: "Audit", exact: true }).click();
    await expect(page.locator("#report-title")).toHaveText("Grade A, 100/100");
  });
});

test.describe("the policy in force", () => {
  test("the page cannot evaluate code, and the engine frame cannot reach anything", async ({ page }) => {
    await audit(page, "clean/mcp");
    // From a timer, not from the test's own call: a debugger's evaluation is exempt from the policy.
    expect(
      await page.evaluate(
        () =>
          new Promise<string>((resolve) => {
            setTimeout(() => {
              try {
                resolve(String(new Function("return 'allowed'")()));
              } catch (error) {
                resolve((error as Error).name);
              }
            }, 0);
          }),
      ),
    ).toMatch(/EvalError|TypeError/);
    const frame = page.locator("iframe");
    await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    await expect(frame).toBeHidden();
    const engine = page.frames().find((candidate) => candidate.url().includes("engine.html"));
    expect(engine).toBeDefined();
    const inside = await engine?.evaluate(async () => {
      const tried = { origin: self.origin, storage: "blocked", network: "blocked", evaluate: "blocked" };
      try {
        localStorage.setItem("x", "1");
        tried.storage = "allowed";
      } catch {
        // Expected: an opaque origin has no storage.
      }
      try {
        await fetch("https://127.0.0.1:47312/clean/mcp", { method: "POST", body: "{}" });
        tried.network = "allowed";
      } catch {
        // Expected: the frame's policy has no connect-src.
      }
      try {
        tried.evaluate = String(new Function("return 'allowed'")());
      } catch {
        // Would mean Ajv cannot run.
      }
      return tried;
    });
    expect(inside).toEqual({ origin: "null", storage: "blocked", network: "blocked", evaluate: "allowed" });
  });
});

test.describe("the rules page", () => {
  test("lists every rule, links each by id, and filters", async ({ page }, info) => {
    const seen = watch(page);
    await page.goto("rules/#http/origin-not-validated");
    const rule = page.locator('[id="http/origin-not-validated"]');
    await expect(rule).toBeInViewport();
    await expect(rule.locator(".basis")).toHaveText("spec: MUST");
    await expect(rule.locator("blockquote").first()).toContainText("Servers MUST validate the Origin header");
    const total = await page.locator("article.rule").count();
    expect(total).toBeGreaterThan(50);
    await expect(page.locator("#count")).toHaveText(`${String(total)} of ${String(total)} rules`);

    await page.getByLabel("Filter").fill("stdout");
    await expect(page.locator("article.rule:visible")).toHaveCount(1);
    await expect(page.locator("#count")).toHaveText(`1 of ${String(total)} rules`);
    await page.getByLabel("Filter").fill("");
    await page.locator('input[name="basis"][value="opinion"]').uncheck();
    expect(await page.locator("article.rule:visible").count()).toBeLessThan(total);
    await expect(page.locator('article.rule:visible[data-basis="opinion"]')).toHaveCount(0);
    expect(seen.problems).toEqual([]);
    expect(new Set(seen.requests.map((request) => new URL(request.url()).origin))).toEqual(new Set(["http://127.0.0.1:47311"]));
    await shot(page, "rules", info.project.name);
  });
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(`accessibility, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("the empty page", async ({ page }, info) => {
      await page.goto("./");
      await page.getByText("The server needs a header").click();
      await axe(page);
      await shot(page, `idle-${scheme}`, info.project.name);
    });

    test("a report with findings", async ({ page }, info) => {
      await audit(page, "flawed/mcp");
      await axe(page);
      await shot(page, `report-${scheme}`, info.project.name);
    });

    test("a blocked audit", async ({ page }, info) => {
      await audit(page, "nocors/mcp");
      await axe(page);
      await shot(page, `blocked-${scheme}`, info.project.name);
    });

    test("the rules page", async ({ page }) => {
      await page.goto("rules/");
      await axe(page);
    });
  });
}

test("the page can be used with a keyboard alone", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Safari does not tab to buttons and links unless the user has turned that on.");
  await page.goto("./");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to the form" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Server URL")).toBeFocused();
  await page.keyboard.type(`${FIXTURES}/flawed/mcp`);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Audit", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#report-title")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Copy as Markdown" })).toBeFocused();
});

test("nothing overflows a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Checked at phone width only.");
  await audit(page, "flawed/mcp");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.goto("rules/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
