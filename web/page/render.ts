import type { Blocked, FindingGroup, ReportView } from "../shared/protocol.js";
import { h, prose } from "./dom.js";
import { cliCommand } from "./url.js";

const SEVERITIES = ["high", "medium", "low", "info"] as const;
const SEVERITY_NAME: Record<(typeof SEVERITIES)[number], string> = { high: "High", medium: "Medium", low: "Low", info: "Info" };

export interface Actions {
  copy(text: string, button: HTMLButtonElement): void;
  download(): void;
  link: string;
  markdown: string;
}

function finding(group: FindingGroup, rulesHref: string): HTMLElement {
  const anchor = `finding-${group.id.replace(/[^a-z0-9]+/gi, "-")}`;
  return h(
    "article",
    { class: "finding", "aria-labelledby": anchor },
    h("h4", { id: anchor }, prose(group.title)),
    h(
      "p",
      { class: "meta" },
      h("a", { href: `${rulesHref}#${group.id}`, class: "rule-id" }, h("code", {}, group.id)),
      " ",
      h("span", { class: "basis" }, group.basisLabel),
    ),
    h(
      "ul",
      { class: "hits" },
      group.lines.map((line) =>
        h(
          "li",
          {},
          line.subjects.flatMap((subject, index) => [index > 0 ? ", " : "", h("code", {}, subject)]),
          line.subjects.length > 0 ? ": " : "",
          prose(line.message),
        ),
      ),
    ),
    h(
      "dl",
      {},
      h("dt", {}, "Why"),
      h(
        "dd",
        {},
        h("p", {}, prose(group.rationale)),
        group.cites.map((cite) => h("blockquote", { cite: cite.url }, h("p", {}, cite.quote), h("footer", {}, h("a", { href: cite.url, rel: "noopener noreferrer" }, cite.url.replace(/^https:\/\//, ""))))),
      ),
      h("dt", {}, "Fix"),
      h("dd", {}, h("p", {}, prose(group.fix))),
      h("dt", {}, "Ref"),
      h("dd", {}, h("p", {}, h("a", { href: group.ref, rel: "noopener noreferrer" }, group.ref.replace(/^https:\/\//, "")))),
    ),
  );
}

/** The report, in the order and the words the terminal uses. */
export function renderReport(view: ReportView, actions: Actions, rulesHref: string, requests: number): HTMLElement {
  const copyMarkdown = h("button", { type: "button", id: "copy-markdown" }, "Copy as Markdown");
  copyMarkdown.addEventListener("click", () => {
    actions.copy(actions.markdown, copyMarkdown);
  });
  const download = h("button", { type: "button", id: "download-json" }, "Download JSON");
  download.addEventListener("click", actions.download);
  const copyLink = h("button", { type: "button", id: "copy-link" }, "Copy link");
  copyLink.addEventListener("click", () => {
    actions.copy(actions.link, copyLink);
  });

  const sections: HTMLElement[] = [];
  for (const severity of SEVERITIES) {
    const groups = view.groups.filter((group) => group.severity === severity);
    if (groups.length === 0) continue;
    const hits = groups.reduce((sum, group) => sum + group.lines.reduce((inner, line) => inner + Math.max(1, line.subjects.length), 0), 0);
    sections.push(
      h(
        "section",
        { class: `severity severity-${severity}`, "aria-labelledby": `severity-${severity}` },
        h("h3", { id: `severity-${severity}` }, h("span", { class: "badge" }, SEVERITY_NAME[severity]), " ", h("span", { class: "count" }, `${String(groups.length)} ${groups.length === 1 ? "rule" : "rules"}, ${String(hits)} ${hits === 1 ? "hit" : "hits"}`)),
        groups.map((group) => finding(group, rulesHref)),
      ),
    );
  }

  const seconds = (view.elapsedMs / 1000).toFixed(1);
  return h(
    "article",
    { class: "report" },
    h(
      "header",
      { class: "verdict" },
      h("p", { class: "target" }, view.target),
      h(
        "div",
        { class: "grade" },
        h("p", { class: `letter letter-${view.letter.toLowerCase()}`, "aria-hidden": "true" }, view.letter),
        h(
          "div",
          {},
          h("h2", { id: "report-title", tabindex: "-1" }, `Grade ${view.letter}, ${String(view.score)}/100`),
          h("p", { class: "identity" }, h("strong", {}, view.identity), ` · ${view.transport}, ${view.eras.join(" + ")}`),
          h("p", { class: "summary" }, view.summary),
        ),
      ),
      h("p", { class: "remark" }, view.remark),
      h("p", { class: "actions" }, copyMarkdown, download, copyLink, h("span", { class: "status", role: "status", id: "action-status" })),
    ),
    sections.length > 0 ? sections : h("p", { class: "none" }, "No findings."),
    h("section", { class: "did", "aria-labelledby": "did-title" }, h("h3", { id: "did-title" }, "What I did"), h("ul", {}, view.did.map((line) => h("li", {}, prose(line)))), h("p", { class: "small" }, `${String(requests)} requests in ${seconds} s, all from this browser to ${new URL(view.target).host}.`)),
    view.didNot.length > 0
      ? h("section", { class: "did-not", "aria-labelledby": "did-not-title" }, h("h3", { id: "did-not-title" }, view.didNotTitle), h("ul", {}, view.didNot.map((line) => h("li", {}, prose(line)))))
      : null,
  );
}

function command(text: string, actions: Pick<Actions, "copy">): HTMLElement {
  const button = h("button", { type: "button", class: "copy-command" }, "Copy");
  button.addEventListener("click", () => {
    actions.copy(text, button);
  });
  return h("div", { class: "command" }, h("pre", { tabindex: "0", "aria-label": "Command" }, h("code", {}, text)), button);
}

export interface BlockedContext {
  url: string;
  version: string;
  headerSent: boolean;
  copy: Actions["copy"];
}

/** No report. Say exactly why, and what will work instead. */
export function renderBlocked(blocked: Blocked, context: BlockedContext): HTMLElement {
  const host = new URL(context.url).host;
  const actions = { copy: context.copy };
  const cli = (withHeader = false): HTMLElement[] => [
    h("p", {}, "The same audit from a terminal, where that rule does not exist:"),
    command(cliCommand(context.url, context.version, withHeader), actions),
    h("p", { class: "small" }, "Needs Node 22 or later. It installs nothing globally and sends nothing anywhere but the server."),
  ];
  const title = (text: string): HTMLElement => h("h2", { id: "report-title", tabindex: "-1" }, text);

  switch (blocked.kind) {
    case "cors":
      return h(
        "article",
        { class: "blocked", "data-kind": "cors" },
        title("Blocked by CORS."),
        h(
          "p",
          {},
          prose(
            `A browser only lets a page read another site's replies when that site opts in with CORS headers, and \`${host}\` does not opt in for this page. That is not a fault in the server: one that is only called from desktop apps and terminals has no reason to.`,
          ),
        ),
        blocked.partial
          ? h("p", {}, prose("It did answer the first request. The next one, which carries `Mcp-Method` and `MCP-Protocol-Version`, was refused before it left, so its `Access-Control-Allow-Headers` probably does not list them."))
          : null,
        h("p", { class: "small" }, "Two other things look the same from here, because a browser will not tell a page what it was not allowed to read: a URL that redirects, and a server that is rate-limiting you and sends its refusal without CORS headers. If this address worked a minute ago, wait a minute."),
        context.headerSent ? h("p", {}, prose("You added a header. If the server's `Access-Control-Allow-Headers` does not list it, that alone blocks every request; try once without it.")) : null,
        cli(context.headerSent),
      );
    case "unreachable":
      return h(
        "article",
        { class: "blocked", "data-kind": "unreachable" },
        title("Nothing came back."),
        h(
          "p",
          {},
          prose(
            `No reply of any kind reached this page from \`${host}\`. Either nothing is there (the name did not resolve, the connection was refused, the certificate was not accepted, a content blocker stepped in, you are offline), or the server refuses cross-site requests more firmly than CORS does, which a \`Cross-Origin-Resource-Policy\` header will do. A browser reports all of those the same way, so I cannot tell you which.`,
          ),
        ),
        h("p", {}, "The CLI can:"),
        command(cliCommand(context.url, context.version), actions),
      );
    case "redirect":
      return h(
        "article",
        { class: "blocked", "data-kind": "redirect" },
        title("That URL redirects."),
        h("p", {}, "A browser will not show a page where a cross-site redirect leads, and I do not follow what I cannot see. Use the address it ends up at."),
        h("p", {}, "The CLI will tell you the status it got:"),
        command(cliCommand(context.url, context.version), actions),
      );
    case "auth":
      return h(
        "article",
        { class: "blocked", "data-kind": "auth" },
        title(`The server answered HTTP ${String(blocked.status)}.`),
        blocked.status === 401
          ? h("p", {}, context.headerSent ? "It did not accept the header you sent." : "It wants credentials. Add them under \u201cThe server needs a header\u201d above and run it again.")
          : h("p", {}, prose("It wants credentials, or it refuses requests that come from a web page: the browser sends this page's `Origin`, and a page cannot change it. If it is the second, the CLI will get through.")),
        blocked.status === 403 ? command(cliCommand(context.url, context.version), actions) : null,
      );
    case "session":
      return h(
        "article",
        { class: "blocked", "data-kind": "session" },
        title("The server started a session this page cannot continue."),
        h(
          "p",
          {},
          prose(
            `\`initialize\` worked, and the request after it was refused with HTTP ${String(blocked.status)}. The usual cause is that the server names the session in an \`Mcp-Session-Id\` response header and does not list that header in \`Access-Control-Expose-Headers\`, so a page is never shown it.`,
          ),
        ),
        h("p", {}, prose("If this is your server and you want browsers to use it, add `Access-Control-Expose-Headers: Mcp-Session-Id`.")),
        cli(),
      );
    case "no-mcp":
      return h(
        "article",
        { class: "blocked", "data-kind": "no-mcp" },
        title("No audit."),
        h("p", {}, "Something answered, and not the way an MCP server does."),
        h("pre", { class: "detail", tabindex: "0", "aria-label": "What came back" }, blocked.detail),
        h("p", {}, "The CLI reports the same exchange without a browser in the way:"),
        command(cliCommand(context.url, context.version), actions),
      );
  }
}
