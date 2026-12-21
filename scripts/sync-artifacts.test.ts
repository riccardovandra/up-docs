import { expect, test } from "vitest";
import { extractHtml, parseList } from "./sync-artifacts.ts";

test("only imports owned web pages and follows pagination", () => {
  expect(
    parseList(`3 artifacts available:
- (mine, Data) Data — https://claude.ai/artifact/a
- (mine, web page, not a Doc, pinned) My — page — https://claude.ai/artifact/b — updated 2026-10-25 — you opened yesterday
- (shared, web page) Others — https://claude.ai/artifact/c
(More exist: pass \`page_token\` "next123")`),
  ).toEqual({
    items: [
      {
        title: "My — page",
        url: "https://claude.ai/artifact/b",
        artifactId: "b",
      },
    ],
    next: "next123",
  });
});

test("rejects errors, partial listings and spoofed links", () => {
  expect(() => parseList("Unavailable")).toThrow();
  expect(() => parseList("1 artifact\n(4 more not shown)")).toThrow();
  expect(() =>
    parseList(
      "1 artifact\n- (mine, web page) Test — https://example.com/artifact/abc",
    ),
  ).toThrow();
  expect(parseList("No published or shared artifacts yet.").items).toEqual([]);
});

test("keeps the HTML document intact and excludes the tool wrapper", () => {
  const html = "<!doctype html>\n<html lang='en'><body>demo</body></html>";
  expect(extractHtml("origin\n" + html + "\nend")).toBe(html);
  expect(() => extractHtml("<html>cut off")).toThrow();
});
