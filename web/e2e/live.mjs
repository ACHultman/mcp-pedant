// Runs the playground against real servers in a real browser and prints what
// it showed. Not part of CI: it needs the network and other people's servers.
//   node web/e2e/live.mjs <page-url> <shots-dir> <server-url>...
// PEDANT_BROWSER picks chromium (the default), firefox or webkit.
import { mkdirSync } from "node:fs";
import * as playwright from "@playwright/test";

const engine = process.env.PEDANT_BROWSER ?? "chromium";

const [pageUrl, shots, ...servers] = process.argv.slice(2);
mkdirSync(shots, { recursive: true });
const browser = await playwright[engine].launch();
const pageOrigin = new URL(pageUrl).origin;
let failed = false;
for (const server of servers) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const page = await context.newPage();
  const origins = new Set();
  const problems = [];
  page.on("request", (request) => origins.add(new URL(request.url()).origin));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text().slice(0, 200));
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  await page.goto(pageUrl);
  await page.getByLabel("Server URL").fill(server);
  await page.getByRole("button", { name: "Audit", exact: true }).click();
  await page.locator("#report-title").waitFor({ timeout: 180_000 });
  const title = await page.locator("#report-title").innerText();
  const graded = (await page.locator(".grade").count()) > 0;
  const line = {
    server,
    title,
    identity: graded ? await page.locator(".identity").innerText() : null,
    summary: graded ? await page.locator(".summary").innerText() : null,
    findings: graded ? await page.locator("article.finding a.rule-id").allInnerTexts() : [],
    unreadable: graded ? ((await page.locator(".did-not li").first().innerText()).match(/^\d+ requests? got no reply[^.]*\./)?.[0] ?? null) : null,
    requests: graded ? await page.locator(".did .small").innerText() : null,
    otherOrigins: [...origins].filter((origin) => origin !== pageOrigin && origin !== new URL(server).origin),
    problems,
  };
  if (line.otherOrigins.length > 0) failed = true;
  console.log(JSON.stringify(line, null, 1));
  await page.screenshot({ path: `${shots}/${new URL(server).host}-${engine}.png`, fullPage: true });
  await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
