import type { AuditResult } from "../shared/protocol.js";
import { byId, h } from "./dom.js";
import { loadEngine, type Engine, type Progress } from "./engine.js";
import { renderBlocked, renderReport } from "./render.js";
import { checkHeader, checkUrl, linkedUrl, permalink } from "./url.js";

declare const __VERSION__: string;
declare const __ENGINE_SRC__: string;

const RECENT_KEY = "mcp-pedant:recent";
const RECENT_MAX = 6;

const form = byId<HTMLFormElement>("audit-form");
const urlInput = byId<HTMLInputElement>("url");
const urlError = byId("url-error");
const submit = byId<HTMLButtonElement>("submit");
const cancel = byId<HTMLButtonElement>("cancel");
const headerDetails = byId<HTMLDetailsElement>("header-details");
const headerName = byId<HTMLInputElement>("header-name");
const headerValue = byId<HTMLInputElement>("header-value");
const headerError = byId("header-error");
const remember = byId<HTMLInputElement>("remember");
const recent = byId("recent");
const linked = byId("linked");
const progress = byId("progress");
const progressNow = byId("progress-now");
const progressLog = byId<HTMLOListElement>("progress-log");
const result = byId("result");

let engine: Engine | null = null;
let running = false;
let cancelled = false;

// --- The optional "recent" list. The only thing this page ever stores, and only when asked. ---

function readRecent(): string[] | null {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return null;
  }
}

function writeRecent(urls: string[] | null): void {
  try {
    if (urls === null) localStorage.removeItem(RECENT_KEY);
    else localStorage.setItem(RECENT_KEY, JSON.stringify(urls.slice(0, RECENT_MAX)));
  } catch {
    // Storage is unavailable or full. The list is a convenience; lose it quietly.
  }
}

function drawRecent(): void {
  const urls = readRecent();
  remember.checked = urls !== null;
  recent.replaceChildren();
  recent.hidden = urls === null || urls.length === 0;
  if (urls === null || urls.length === 0) return;
  const clear = h("button", { type: "button", class: "link", id: "clear-recent" }, "Clear");
  clear.addEventListener("click", () => {
    writeRecent([]);
    drawRecent();
    remember.focus();
  });
  recent.append(
    h("span", { class: "label", id: "recent-label" }, "Recent"),
    h(
      "ul",
      { "aria-labelledby": "recent-label" },
      urls.map((url) => {
        const button = h("button", { type: "button", class: "link" }, url.replace(/^https:\/\//, ""));
        button.addEventListener("click", () => {
          urlInput.value = url;
          void run();
        });
        return h("li", {}, button);
      }),
    ),
    clear,
  );
}

remember.addEventListener("change", () => {
  writeRecent(remember.checked ? [] : null);
  drawRecent();
});

// --- Running an audit. ---

function setRunning(now: boolean): void {
  running = now;
  submit.disabled = now;
  cancel.hidden = !now;
  form.setAttribute("aria-busy", String(now));
}

function showError(element: HTMLElement, input: HTMLInputElement, message: string): void {
  element.textContent = message;
  element.hidden = message.length === 0;
  if (message.length > 0) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

function onProgress(host: string): (progress: Progress) => void {
  let last = "";
  return ({ message, requests }) => {
    const count = `${String(requests)} ${requests === 1 ? "request" : "requests"} to ${host}`;
    if (message !== last) {
      last = message;
      progressLog.append(h("li", {}, message));
      // One short line for screen readers per step, not one per request.
      progressNow.textContent = `${message}\u2026`;
    }
    byId("progress-count").textContent = count;
  };
}

async function copyText(text: string, button: HTMLButtonElement): Promise<void> {
  const original = button.textContent;
  let ok = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    ok = false;
  }
  button.textContent = ok ? "Copied" : "Copy failed";
  const status = document.getElementById("action-status");
  if (status) status.textContent = ok ? "Copied to the clipboard." : "The browser refused the clipboard.";
  setTimeout(() => {
    button.textContent = original;
  }, 1600);
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const anchor = h("a", { href: url, download: name });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

function show(node: HTMLElement): void {
  result.replaceChildren(node);
  result.hidden = false;
  const heading = result.querySelector<HTMLElement>("#report-title");
  heading?.focus({ preventScroll: true });
  result.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

function draw(outcome: AuditResult, url: string, headerSent: boolean): void {
  const copy = (text: string, button: HTMLButtonElement): void => {
    void copyText(text, button);
  };
  if (outcome.blocked || !outcome.view) {
    const blocked = outcome.blocked ?? { kind: "no-mcp" as const, detail: outcome.report.fatal ?? "The audit did not run." };
    if (blocked.kind === "auth") headerDetails.open = true;
    show(renderBlocked(blocked, { url, version: __VERSION__, headerSent, copy }));
    return;
  }
  const link = permalink(location.href, url);
  history.replaceState(null, "", link);
  const host = new URL(url).host.replace(/[^a-z0-9.-]/gi, "_");
  show(
    renderReport(
      outcome.view,
      {
        copy,
        download: () => {
          download(`mcp-pedant-${host}.json`, `${JSON.stringify(outcome.report, null, 2)}\n`);
        },
        link,
        markdown: outcome.markdown,
      },
      "rules/",
      outcome.requests,
    ),
  );
}

async function run(): Promise<void> {
  if (running) return;
  const checked = checkUrl(urlInput.value);
  showError(urlError, urlInput, checked.ok ? "" : checked.message);
  const header = checkHeader(headerName.value, headerValue.value);
  showError(headerError, headerValue, header.ok ? "" : header.message);
  if (!checked.ok) {
    urlInput.focus();
    return;
  }
  if (!header.ok) {
    headerDetails.open = true;
    headerValue.focus();
    return;
  }
  const url = checked.url;
  urlInput.value = url;
  linked.hidden = true;
  result.hidden = true;
  result.replaceChildren();
  progressLog.replaceChildren();
  progressNow.textContent = "Loading the audit engine\u2026";
  byId("progress-count").textContent = "";
  progress.hidden = false;
  setRunning(true);

  const remembered = readRecent();
  if (remembered !== null) {
    writeRecent([url, ...remembered.filter((entry) => entry !== url)]);
    drawRecent();
  }

  cancelled = false;
  try {
    engine ??= await loadEngine(__ENGINE_SRC__);
    // Cancel was pressed while the engine was still on its way.
    if (cancelled) throw new Error("cancelled");
    const outcome = await engine.audit({ url, header: header.header, onProgress: onProgress(new URL(url).host) });
    progress.hidden = true;
    draw(outcome, url, header.header !== null);
  } catch (error) {
    progress.hidden = true;
    const message = error instanceof Error ? error.message : String(error);
    if (message !== "cancelled") {
      // The engine is in an unknown state. Start a new one next time.
      engine?.dispose();
      engine = null;
      show(h("article", { class: "blocked", "data-kind": "crash" }, h("h2", { id: "report-title", tabindex: "-1" }, "The audit stopped."), h("p", {}, "That is a bug in this page, not a finding about the server."), h("pre", { class: "detail", tabindex: "0", "aria-label": "Error" }, message)));
    }
  } finally {
    setRunning(false);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void run();
});

cancel.addEventListener("click", () => {
  // Removing the frame aborts every request in flight. The next audit gets a new one.
  cancelled = true;
  engine?.dispose();
  engine = null;
  progress.hidden = true;
  submit.focus();
});

for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-example]")) {
  button.addEventListener("click", () => {
    urlInput.value = button.dataset["example"] ?? "";
    void run();
  });
}

// A link fills the field in. It does not run anything: requests leave this browser only when you press the button.
const fromLink = linkedUrl(location.hash);
if (fromLink !== null) {
  const checked = checkUrl(fromLink);
  urlInput.value = checked.ok ? checked.url : fromLink;
  linked.hidden = false;
  submit.focus();
}

drawRecent();
