/** URL handling for the page. Pure, so it is tested without a browser. */

export type Checked = { ok: true; url: string } | { ok: false; message: string };

/** What the visitor typed, as a URL this page is able and willing to call. */
export function checkUrl(raw: string): Checked {
  const typed = raw.trim();
  if (typed.length === 0) return { ok: false, message: "Paste the URL of an MCP server." };
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, message: "That is not a URL." };
  }
  if (url.protocol === "http:") {
    return { ok: false, message: "This page can only call https URLs: a browser will not let an https page read plain http, and this page's own policy forbids it too. For a local or plain-http server, use the CLI." };
  }
  if (url.protocol !== "https:") return { ok: false, message: "Only https URLs. For a stdio server, use the CLI: a page cannot start a process." };
  if (url.username !== "" || url.password !== "") return { ok: false, message: "Leave credentials out of the URL. If the server needs a token, use the header field below." };
  url.hash = "";
  return { ok: true, url: url.href };
}

/** Quote for a POSIX shell. A URL can hold `&`, `?` and `'`. */
function shellQuote(value: string): string {
  return /^[A-Za-z0-9_.:/@%+=-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

/** The one-line command that runs the same audit from a terminal. */
export function cliCommand(url: string, version: string, withHeader = false): string {
  const header = withHeader ? ' --header "Authorization: Bearer $TOKEN"' : "";
  return `npx -y github:ACHultman/mcp-pedant#v${version}${header} ${shellQuote(url)}`;
}

const PARAM = "url";

/** A link that carries the server URL and nothing else. In the fragment, so it is never sent to the host of this page either. */
export function permalink(pageUrl: string, serverUrl: string): string {
  const link = new URL(pageUrl);
  link.search = "";
  link.hash = `${PARAM}=${encodeURIComponent(serverUrl)}`;
  return link.href;
}

export function linkedUrl(hash: string): string | null {
  const value = new URLSearchParams(hash.replace(/^#/, "")).get(PARAM);
  return value !== null && value.length > 0 ? value : null;
}

/** Request header names a page may not set, or that would defeat the point of asking. */
const FORBIDDEN = /^(accept-charset|accept-encoding|access-control-request-.*|connection|content-length|cookie|cookie2|date|dnt|expect|host|keep-alive|origin|referer|set-cookie|te|trailer|transfer-encoding|upgrade|via|proxy-.*|sec-.*|content-type|accept|mcp-.*)$/i;

export type CheckedHeader = { ok: true; header: { name: string; value: string } | null } | { ok: false; message: string };

export function checkHeader(rawName: string, rawValue: string): CheckedHeader {
  const name = rawName.trim();
  const value = rawValue.trim();
  if (value.length === 0) return { ok: true, header: null };
  if (name.length === 0) return { ok: false, message: "The header needs a name, for example Authorization." };
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) return { ok: false, message: "That is not a valid header name." };
  if (FORBIDDEN.test(name)) return { ok: false, message: `A page is not allowed to set ${name}, or the audit sets it itself.` };
  if (/[\r\n\0]/.test(value) || /[^\t\x20-\x7e\x80-\xff]/.test(value)) return { ok: false, message: "The header value has characters a header cannot carry." };
  return { ok: true, header: { name, value } };
}
