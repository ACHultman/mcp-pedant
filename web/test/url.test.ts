import { describe, expect, test } from "vitest";
import { checkHeader, checkUrl, cliCommand, linkedUrl, permalink } from "../page/url.js";

describe("the URL field", () => {
  test("an https URL is taken as typed, without its fragment", () => {
    expect(checkUrl("  https://example.com/mcp?x=1#frag ")).toEqual({ ok: true, url: "https://example.com/mcp?x=1" });
  });
  test("a bare host is assumed to be https", () => {
    expect(checkUrl("example.com/mcp")).toEqual({ ok: true, url: "https://example.com/mcp" });
  });
  test.each([
    ["", "Paste the URL"],
    ["http://localhost:3000/mcp", "only call https"],
    ["http://example.com/mcp", "only call https"],
    ["file:///etc/passwd", "Only https"],
    ["javascript:alert(1)", "Only https"],
    ["https://user:secret@example.com/mcp", "Leave credentials out"],
    ["https://", "not a URL"],
  ])("%s is refused", (input, reason) => {
    const checked = checkUrl(input);
    expect(checked.ok).toBe(false);
    expect(checked.ok ? "" : checked.message).toContain(reason);
  });
});

describe("the command for a terminal", () => {
  test("pins the version of this build", () => {
    expect(cliCommand("https://example.com/mcp", "1.2.3")).toBe("npx -y github:ACHultman/mcp-pedant#v1.2.3 https://example.com/mcp");
  });
  test("quotes a URL a shell would take apart", () => {
    expect(cliCommand("https://example.com/mcp?a=1&b=it's", "1.2.3")).toBe(`npx -y github:ACHultman/mcp-pedant#v1.2.3 'https://example.com/mcp?a=1&b=it'\\''s'`);
  });
  test("shows where a token goes without holding one", () => {
    expect(cliCommand("https://example.com/mcp", "1.2.3", true)).toBe('npx -y github:ACHultman/mcp-pedant#v1.2.3 --header "Authorization: Bearer $TOKEN" https://example.com/mcp');
  });
});

describe("the permalink", () => {
  test("carries the server URL in the fragment and nothing else", () => {
    const link = permalink("https://site.example/mcp-pedant/?utm=x#old", "https://example.com/mcp?a=1&b=2");
    expect(link).toBe("https://site.example/mcp-pedant/#url=https%3A%2F%2Fexample.com%2Fmcp%3Fa%3D1%26b%3D2");
    expect(linkedUrl(new URL(link).hash)).toBe("https://example.com/mcp?a=1&b=2");
  });
  test("no link, no URL", () => {
    expect(linkedUrl("")).toBeNull();
    expect(linkedUrl("#url=")).toBeNull();
    expect(linkedUrl("#other=1")).toBeNull();
  });
});

describe("the header field", () => {
  test("empty means no header", () => {
    expect(checkHeader("Authorization", "  ")).toEqual({ ok: true, header: null });
  });
  test("a bearer token", () => {
    expect(checkHeader("Authorization", " Bearer abc ")).toEqual({ ok: true, header: { name: "Authorization", value: "Bearer abc" } });
  });
  test.each([
    ["", "x"],
    ["Bad Name", "x"],
    ["Cookie", "a=b"],
    ["Origin", "https://evil.example"],
    ["Mcp-Method", "tools/call"],
    ["Content-Type", "text/plain"],
    ["Sec-Fetch-Site", "none"],
    ["X-Key", "line\nbreak"],
  ])("%s is refused", (name, value) => {
    expect(checkHeader(name, value).ok).toBe(false);
  });
});
