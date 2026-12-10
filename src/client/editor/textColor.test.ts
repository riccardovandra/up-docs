import { flattenExtensions } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { describe, expect, it } from "vitest";

import { markdownToText } from "../../shared/anchors.ts";
import { createEditorExtensions } from "./extensions.ts";

const markdown = new MarkdownManager({
  extensions: flattenExtensions(createEditorExtensions()),
});
const roundTrip = (source: string) => markdown.serialize(markdown.parse(source));

type Json = {
  type?: string;
  text?: string;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: Array<Json>;
};
const texts = (node: Json): Array<Json> =>
  node.type === "text" ? [node] : (node.content ?? []).flatMap(texts);

describe("text color and highlight markdown", () => {
  it.each([
    ["a text color", 'Before <span data-color="red">red words</span> after.'],
    ["a highlight", 'Before <mark data-color="yellow">marked</mark> after.'],
    ["bold inside a color", '<span data-color="blue">**bold** and plain</span>'],
    ["a heading with a color", '## A <span data-color="green">green</span> title'],
  ])("round-trips %s", (_name, source) => {
    expect(roundTrip(source)).toBe(source);
  });

  it("parses into marks with the color", () => {
    const nodes = texts(
      markdown.parse('<span data-color="red">a</span> <mark data-color="pink">b</mark>') as Json,
    );
    expect(nodes.find((node) => node.text === "a")?.marks).toEqual([
      { type: "textColor", attrs: { color: "red" } },
    ]);
    expect(nodes.find((node) => node.text === "b")?.marks).toEqual([
      { type: "highlight", attrs: { color: "pink" } },
    ]);
  });

  it("keeps both marks on the same words", () => {
    const source = '<mark data-color="yellow"><span data-color="red">both</span></mark>';
    const nodes = texts(markdown.parse(source) as Json);
    expect(nodes[0]?.marks?.map((mark) => mark.type).sort()).toEqual(["highlight", "textColor"]);
    expect(markdownToText(roundTrip(source))).toBe("both");
  });

  it("leaves a color outside the palette as written text", () => {
    const nodes = texts(markdown.parse('<span data-color="teal">x</span>') as Json);
    expect(nodes.some((node) => node.marks?.some((mark) => mark.type === "textColor"))).toBe(false);
  });

  it("reads as plain words for comment anchors", () => {
    expect(
      markdownToText(
        'One <span data-color="red">**two**</span> <mark data-color="blue">three</mark>',
      ),
    ).toBe("One two three");
  });
});
