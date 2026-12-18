import { getSchema } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { describe, expect, it } from "vitest";

import { createEditorExtensions } from "../extensions.ts";
import { countCharacters, countText, countWords } from "./count.ts";
import { CellSelection } from "@tiptap/pm/tables";
import { EditorState } from "@tiptap/pm/state";

import { countDocument, countSelection, documentText } from "./documentText.ts";

const extensions = createEditorExtensions();
const schema = getSchema(extensions);
const markdown = new MarkdownManager({ extensions });
const parse = (source: string) => schema.nodeFromJSON(markdown.parse(source));

describe("countText", () => {
  it("counts nothing in empty or blank text", () => {
    expect(countText("")).toEqual({ words: 0, characters: 0 });
    expect(countText("   \n\t ")).toEqual({ words: 0, characters: 5 });
  });

  it("ignores punctuation on its own, keeps it inside words", () => {
    expect(countWords("Hello, world! — it's a well-known fact … 42.")).toBe(7);
    expect(countWords("# - --- * > |")).toBe(0);
  });

  it("counts accented, Cyrillic and Greek words", () => {
    expect(countWords("perché città Москва αβγ naïve")).toBe(5);
  });

  it("counts each Han or kana character as a word", () => {
    expect(countWords("我爱你")).toBe(3);
    expect(countWords("日本語 text")).toBe(4);
  });

  it("counts an emoji or accented letter as one character", () => {
    expect(countCharacters("e\u0301")).toBe(1);
    expect(countCharacters("👍🏽 ok")).toBe(4);
    expect(countCharacters("👨‍👩‍👧")).toBe(1);
  });

  it("counts spaces but not line breaks as characters", () => {
    expect(countCharacters("a b\nc")).toBe(4);
  });
});

describe("documentText", () => {
  it("reads the text without markdown syntax", () => {
    const doc = parse("# Title\n\n- **one** two\n- [link](https://example.com)\n\n---\n\n> quote");
    expect(documentText(doc)).toBe("Title\none two\nlink\nquote");
    expect(countDocument(doc)).toEqual({ words: 5, characters: 21 });
  });

  it("counts the text of code blocks", () => {
    const doc = parse("Intro\n\n```ts\nconst answer = 42;\n```");
    expect(documentText(doc)).toBe("Intro\nconst answer = 42;");
    expect(countDocument(doc).words).toBe(4);
  });

  it("skips diagram source", () => {
    const doc = parse("Before\n\n```mermaid\ngraph TD\n  A --> B\n```\n\nAfter");
    expect(documentText(doc)).toBe("Before\nAfter");
    expect(countDocument(doc)).toEqual({ words: 2, characters: 11 });
  });

  it("counts an empty document as nothing", () => {
    expect(countDocument(parse(""))).toEqual({ words: 0, characters: 0 });
  });

  it("counts only a range", () => {
    const doc = parse("alpha beta\n\ngamma delta");
    // Paragraph one holds positions 1..11; take "beta" through "gamma".
    const from = 7;
    const to = doc.content.size - 7;
    expect(documentText(doc, from, to)).toBe("beta\ngamma");
    expect(countDocument(doc, from, to)).toEqual({ words: 2, characters: 9 });
  });

  it("separates lines broken inside a paragraph", () => {
    const doc = parse("one\\\ntwo");
    expect(countDocument(doc).words).toBe(2);
  });

  it("counts a rich table's cells, not its JSON", () => {
    const table = {
      id: "t1",
      columns: [
        { id: "a", name: "Name", type: "text" },
        { id: "b", name: "Site", type: "link" },
      ],
      rows: [{ id: "r1", cells: { a: "Ada Lovelace", b: { text: "home page", url: "https://example.com" } } }],
    };
    const doc = parse("Intro\n\n```t3-table\n" + JSON.stringify(table) + "\n```");
    expect(documentText(doc)).toBe("Intro\nName\nSite\nAda Lovelace\nhome page");
  });

  it("parts words around an inline image", () => {
    const doc = parse("foo![x](https://example.com/a.png)bar");
    expect(countDocument(doc).words).toBe(2);
  });

  it("sums block counts to the same totals as the whole text", () => {
    const doc = parse("# A title\n\nSome *body* text.\n\n- one\n- two\n\n```\ncode here\n```");
    expect(countDocument(doc)).toEqual(countText(documentText(doc)));
  });

  it("counts only the selected cells of a table", () => {
    const doc = parse("| h1 | h2 |\n| --- | --- |\n| a1 | b1 |\n| a2 | b2 |");
    const cells: number[] = [];
    doc.descendants((node, pos) => {
      if (node.type.spec.tableRole === "cell" || node.type.spec.tableRole === "header_cell") cells.push(pos);
    });
    // Column one only: h1, a1, a2.
    const state = EditorState.create({ doc });
    const selection = CellSelection.create(state.doc, cells[0]!, cells[4]!);
    expect(countSelection(state.doc, selection)).toEqual({ words: 3, characters: 6 });
  });
});
