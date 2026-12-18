import { flattenExtensions, getSchema } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";

import { createEditorExtensions } from "../extensions.ts";
import { headingSections } from "../headingFold.ts";
import { countDocument } from "../wordCount/documentText.ts";
import {
  backspaceAfterClosedToggle,
  enterFromTitle,
  exitFromBody,
  joinBodyToTitle,
  setToggle,
  setToggleOpen,
  toggleOpenFromTitle,
  unwrapFromTitle,
  visibleSelection,
} from "./toggleCommands.ts";
import { parseDetailsAttrs, splitDetails } from "./toggleMarkdown.ts";

const extensions = createEditorExtensions();
const schema = getSchema(extensions);
const markdown = new MarkdownManager({ extensions: flattenExtensions(extensions) });
const parse = (source: string) => schema.nodeFromJSON(markdown.parse(source));
const serialize = (state: EditorState) => markdown.serialize(state.doc.toJSON());
const roundTrip = (source: string) => markdown.serialize(parse(source).toJSON());

/** A state with the caret just after the first occurrence of `marker` in the doc's text. */
function stateAt(source: string, marker: string, offset = marker.length): EditorState {
  const doc = parse(source);
  let caret = -1;
  doc.descendants((node, pos) => {
    if (caret !== -1 || !node.isText) return caret === -1;
    const index = node.text!.indexOf(marker);
    if (index !== -1) caret = pos + index + offset;
    return false;
  });
  if (caret === -1) throw new Error(`no ${marker}`);
  return EditorState.create({ doc, selection: TextSelection.create(doc, caret) });
}

/** A state with the caret in the first empty paragraph at or after `after`'s position. */
function stateInEmpty(source: string, nth = 0): EditorState {
  const doc = parse(source);
  const found: Array<number> = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "paragraph" && node.content.size === 0) found.push(pos + 1);
    return true;
  });
  return EditorState.create({ doc, selection: TextSelection.create(doc, found[nth]!) });
}

function apply(state: EditorState, edit: (tr: Transaction) => boolean) {
  const tr = state.tr;
  const applied = edit(tr);
  return { applied, state: applied ? state.apply(tr) : state };
}

const caretText = (state: EditorState) => {
  const { $from } = state.selection;
  return { parent: $from.parent.type.name, before: $from.parent.textContent.slice(0, $from.parentOffset) };
};

describe("toggle markdown", () => {
  it.each([
    ["a closed toggle", "<details>\n<summary>Title</summary>\n\nBody.\n\n</details>"],
    ["an open toggle", "<details open>\n<summary>Title</summary>\n\nBody.\n\n</details>"],
    [
      "toggle headings",
      '<details data-heading="1">\n<summary>One</summary>\n\nA.\n\n</details>\n\n<details open data-heading="2">\n<summary>Two</summary>\n\nB.\n\n</details>\n\n<details data-heading="3">\n<summary>Three</summary>\n\nC.\n\n</details>',
    ],
    ["an empty toggle", "<details>\n<summary></summary>\n\n</details>"],
    ["a title with marks", "<details>\n<summary>**Bold** and `code`</summary>\n\nBody.\n\n</details>"],
    ["a title with escaped HTML", "<details>\n<summary>a &lt;b&gt; &amp; c</summary>\n\nBody.\n\n</details>"],
    [
      "nested toggles",
      "<details open>\n<summary>Outer</summary>\n\nBefore.\n\n<details>\n<summary>Inner</summary>\n\nDeep.\n\n</details>\n\nAfter.\n\n</details>",
    ],
    [
      "lists and code inside",
      "<details open>\n<summary>Mixed</summary>\n\n- one\n- two\n\n1. first\n2. second\n\n- [ ] task\n\n```ts\nconst a = 1;\n```\n\n</details>",
    ],
    [
      "a code block that shows details tags",
      "<details>\n<summary>Code</summary>\n\n```html\n<details>\n</details>\n```\n\n</details>",
    ],
    [
      "a toggle among prose and headings",
      "# Title\n\nIntro.\n\n<details>\n<summary>More</summary>\n\nHidden.\n\n</details>\n\n## Next\n\nEnd.",
    ],
    [
      "a toggle in a quote",
      "> <details>\n> <summary>Quoted</summary>\n>\n> Body.\n>\n> </details>",
    ],
  ])("keeps %s byte-stable", (_, source) => {
    expect(roundTrip(source)).toBe(source);
  });

  it("keeps a table inside as stable as one outside", () => {
    // The table serializer pads cells and blank lines on first save, in a toggle or not.
    const table = "| A | B |\n| --- | --- |\n| 1 | 2 |";
    const once = roundTrip(`<details>\n<summary>T</summary>\n\n${table}\n\n</details>`);
    expect(once).toContain("| A   | B   |");
    expect(parse(once).firstChild!.lastChild!.firstChild!.type.name).toBe("table");
    expect(roundTrip(once)).toBe(once);
  });

  it("parses the structure and attributes", () => {
    const doc = markdown.parse(
      '<details open data-heading="2">\n<summary>Title</summary>\n\nBody.\n\n</details>',
    );
    expect(doc.content?.[0]).toMatchObject({
      type: "toggle",
      attrs: { open: true, heading: 2 },
      content: [
        { type: "toggleSummary", content: [{ type: "text", text: "Title" }] },
        { type: "toggleContent", content: [{ type: "paragraph" }] },
      ],
    });
  });

  it("reads the GitHub style an agent may write", () => {
    expect(roundTrip("<details><summary>Click</summary>\n\nBody\n</details>")).toBe(
      "<details>\n<summary>Click</summary>\n\nBody\n\n</details>",
    );
    expect(roundTrip("<details>\n\nNo summary.\n\n</details>")).toBe(
      "<details>\n<summary></summary>\n\nNo summary.\n\n</details>",
    );
  });

  it("keeps an unclosed details tag as it was written", () => {
    const source = "<details>\n<summary>Open</summary>\n\nNever closed.";
    expect(splitDetails(source)).toBeUndefined();
    expect(roundTrip(source)).not.toContain("</details>");
  });

  it("reads open and data-heading only from real attributes", () => {
    expect(parseDetailsAttrs(' open data-heading="2"')).toEqual({ open: true, heading: 2 });
    expect(parseDetailsAttrs(' data-x="open"')).toEqual({ open: false, heading: null });
    expect(parseDetailsAttrs(' open=""')).toEqual({ open: true, heading: null });
    expect(parseDetailsAttrs(' data-heading="5"')).toEqual({ open: false, heading: null });
  });

  it("counts a toggle's title and body words, closed or open", () => {
    const doc = parse("<details>\n<summary>Two words</summary>\n\nThree more words\n\n</details>");
    expect(countDocument(doc).words).toBe(5);
  });

  it("keeps a one-line details inside a toggle", () => {
    const source =
      "<details open>\n<summary>Outer</summary>\n\n<details><summary>I</summary>x</details>\n\nAfter.\n\n</details>";
    const doc = parse(source);
    expect(doc.childCount).toBe(1);
    expect(doc.firstChild!.type.name).toBe("toggle");
    expect(doc.firstChild!.lastChild!.lastChild!.textContent).toBe("After.");
  });

  it("does not take a later summary's end for an unclosed one", () => {
    expect(
      splitDetails("<details>\n<summary>Open\n\nBody\n\n<details>\n<summary>In</summary>\n\n</details>\n\n</details>"),
    ).toBeUndefined();
  });

  it("reads simple HTML in a title as marks", () => {
    expect(roundTrip("<details>\n<summary>A <b>bold</b> <code>x</code><br>b</summary>\n\n</details>")).toBe(
      "<details>\n<summary>A **bold** `x` b</summary>\n\n</details>",
    );
  });

  it("reads a toggle in a list item as valid blocks", () => {
    const doc = parse(
      "- alpha\n\n  <details open>\n  <summary>Title</summary>\n\n  Body text\n\n  </details>\n- beta",
    );
    expect(() => doc.check()).not.toThrow();
    let body = "";
    doc.descendants((node) => {
      if (node.type.name === "toggleContent") body = node.firstChild!.type.name;
      return true;
    });
    expect(body).toBe("paragraph");
  });

  it("leaves plain heading folds alone", () => {
    const doc = parse(
      '# A\n\n<details data-heading="1">\n<summary>Toggle</summary>\n\nBody.\n\n</details>\n\n## B',
    );
    expect(headingSections(doc).map((section) => section.key)).toEqual(["1:A", "2:B"]);
  });
});

describe("toggle commands", () => {
  it("makes a paragraph a toggle with its text as the title", () => {
    const { applied, state } = apply(stateAt("Intro.\n\nPlan", "Pl", 2), (tr) => setToggle(tr, null));
    expect(applied).toBe(true);
    expect(serialize(state)).toBe("Intro.\n\n<details>\n<summary>Plan</summary>\n\n</details>");
    expect(caretText(state)).toEqual({ parent: "toggleSummary", before: "Pl" });
  });

  it("makes an empty paragraph an empty toggle heading", () => {
    const { state } = apply(stateInEmpty("A\n\n&nbsp;\n\nB", 0), (tr) => setToggle(tr, 2));
    expect(serialize(state)).toContain('<details data-heading="2">\n<summary></summary>');
    expect(caretText(state)).toEqual({ parent: "toggleSummary", before: "" });
  });

  it("turns a heading into a toggle heading", () => {
    const { state } = apply(stateAt("## Goals", "Goals"), (tr) => setToggle(tr, 2));
    expect(serialize(state)).toBe('<details data-heading="2">\n<summary>Goals</summary>\n\n</details>');
  });

  it("changes the level from a toggle's title", () => {
    const source = "<details>\n<summary>T</summary>\n\nB\n\n</details>";
    const { state } = apply(stateAt(source, "T"), (tr) => setToggle(tr, 3));
    expect(serialize(state)).toBe('<details data-heading="3">\n<summary>T</summary>\n\nB\n\n</details>');
    const back = apply(state, (tr) => setToggle(tr, null)).state;
    expect(serialize(back)).toBe(source);
  });

  it("inserts an empty toggle after a block that cannot become one", () => {
    const { state } = apply(stateAt("```ts\ncode\n```", "code"), (tr) => setToggle(tr, null));
    expect(serialize(state)).toBe("```ts\ncode\n```\n\n<details>\n<summary></summary>\n\n</details>");
    expect(caretText(state).parent).toBe("toggleSummary");
  });

  it("opens and closes, moving a caret out of a closed body", () => {
    const source = "<details open>\n<summary>T</summary>\n\nBody\n\n</details>";
    const start = stateAt(source, "Body");
    const { state } = apply(start, (tr) => setToggleOpen(tr, 0, false));
    expect(serialize(state)).toBe("<details>\n<summary>T</summary>\n\nBody\n\n</details>");
    expect(caretText(state)).toEqual({ parent: "toggleSummary", before: "T" });
    const reopened = apply(stateAt(serialize(state), "T"), toggleOpenFromTitle).state;
    expect(reopened.doc.firstChild!.attrs.open).toBe(true);
  });

  it("moves from the end of the title into the body, opening it", () => {
    const source = "<details>\n<summary>Title</summary>\n\nBody\n\n</details>";
    const { state } = apply(stateAt(source, "Title"), enterFromTitle);
    expect(state.doc.firstChild!.attrs.open).toBe(true);
    expect(state.doc.firstChild!.lastChild!.childCount).toBe(2);
    expect(caretText(state)).toEqual({ parent: "paragraph", before: "" });
    expect(state.selection.$from.index(state.selection.$from.depth - 1)).toBe(0);
  });

  it("reuses an empty first body block on Enter", () => {
    const source = "<details>\n<summary>Title</summary>\n\n</details>";
    const { state } = apply(stateAt(source, "Title"), enterFromTitle);
    expect(serialize(state)).toBe("<details open>\n<summary>Title</summary>\n\n</details>");
    expect(caretText(state)).toEqual({ parent: "paragraph", before: "" });
  });

  it("carries the text after the caret into the body on Enter", () => {
    const source = "<details open>\n<summary>HeadTail</summary>\n\nBody\n\n</details>";
    const { state } = apply(stateAt(source, "Head"), enterFromTitle);
    expect(serialize(state)).toBe(
      "<details open>\n<summary>Head</summary>\n\nTail\n\nBody\n\n</details>",
    );
    expect(caretText(state)).toEqual({ parent: "paragraph", before: "" });
  });

  it("unwraps on Backspace at the start of the title", () => {
    const empty = "<details>\n<summary></summary>\n\nKept\n\n</details>";
    const doc = parse(empty);
    const start = EditorState.create({ doc, selection: TextSelection.create(doc, 2) });
    expect(serialize(apply(start, unwrapFromTitle).state)).toBe("Kept");

    const titled = '<details data-heading="2">\n<summary>Goals</summary>\n\nKept\n\n</details>';
    const { state } = apply(stateAt(titled, "Goals", 0), unwrapFromTitle);
    expect(serialize(state)).toBe("## Goals\n\nKept");
    expect(caretText(state)).toEqual({ parent: "heading", before: "" });

    const notAtStart = apply(stateAt(titled, "Goals"), unwrapFromTitle);
    expect(notAtStart.applied).toBe(false);
  });

  it("unwraps an empty toggle to one empty paragraph", () => {
    const doc = parse("<details>\n<summary></summary>\n\n</details>");
    const start = EditorState.create({ doc, selection: TextSelection.create(doc, 2) });
    const { state } = apply(start, unwrapFromTitle);
    expect(state.doc.childCount).toBe(1);
    expect(state.doc.firstChild!.type.name).toBe("paragraph");
  });

  it("leaves the toggle on Enter in an empty last body paragraph", () => {
    const source = "<details open>\n<summary>T</summary>\n\nBody\n\n&nbsp;\n\n</details>";
    const start = stateInEmpty(source);
    expect(start.selection.$from.node(start.selection.$from.depth - 1).type.name).toBe("toggleContent");
    const { applied, state } = apply(start, exitFromBody);
    expect(applied).toBe(true);
    expect(state.doc.firstChild!.lastChild!.childCount).toBe(1);
    expect(state.doc.childCount).toBe(2);
    expect(state.selection.$from.depth).toBe(1);
  });

  it("joins the first body paragraph to the title on Backspace", () => {
    const source = "<details open>\n<summary>Title</summary>\n\n more\n\nNext\n\n</details>";
    const { state } = apply(stateAt(source, " more", 0), joinBodyToTitle);
    expect(serialize(state)).toBe("<details open>\n<summary>Title more</summary>\n\nNext\n\n</details>");
    expect(caretText(state)).toEqual({ parent: "toggleSummary", before: "Title" });
  });

  it("refuses to make a toggle in a list item or table cell, where markdown cannot hold it", () => {
    const list = apply(stateAt("- alpha\n- beta", "alpha"), (tr) => setToggle(tr, null));
    expect(serialize(list.state)).toBe("- alpha\n- beta\n\n<details>\n<summary></summary>\n\n</details>");
    const table = apply(stateAt("| A   |\n| --- |\n| x   |", "x"), (tr) => setToggle(tr, null));
    let cellToggles = 0;
    table.state.doc.descendants((node, _pos, parent) => {
      if (node.type.name === "toggle" && parent?.type.name !== "doc") cellToggles += 1;
      return true;
    });
    expect(cellToggles).toBe(0);
  });

  it("works inside a quote", () => {
    const { state } = apply(stateAt("> Quoted", "Quoted"), (tr) => setToggle(tr, null));
    expect(state.doc.firstChild!.firstChild!.type.name).toBe("toggle");
    expect(roundTrip(serialize(state))).toBe(serialize(state));
  });

  it("turns line breaks into spaces in a title and keeps images in the body", () => {
    const broken = apply(stateAt("line1\\\nline2", "line2"), (tr) => setToggle(tr, null));
    expect(broken.state.doc.firstChild!.firstChild!.textContent).toBe("line1 line2");
    const image = apply(stateAt("See ![a](/api/images/a.png) here", "See"), (tr) => setToggle(tr, null));
    const toggle = image.state.doc.firstChild!;
    expect(toggle.firstChild!.content.size).toBe(0);
    expect(toggle.attrs.open).toBe(true);
    expect(toggle.lastChild!.firstChild!.textContent).toBe("See  here");
    expect(toggle.lastChild!.firstChild!.childCount).toBe(3);
  });

  it("keeps Backspace after a closed toggle from joining into the hidden body", () => {
    const source = "<details>\n<summary>T</summary>\n\nHidden\n\n</details>\n\nAfter";
    const full = apply(stateAt(source, "After", 0), backspaceAfterClosedToggle).state;
    expect(serialize(full)).toBe(source);
    expect(full.selection.from).toBe(0);
    const empty = apply(stateInEmpty(`${source}\n\n&nbsp;\n\nEnd`.replace("After\n\n", "")), backspaceAfterClosedToggle);
    expect(empty.applied).toBe(true);
    expect(caretText(empty.state)).toEqual({ parent: "toggleSummary", before: "T" });
  });

  it("keeps the caret out of a closed body", () => {
    const source = "Above\n\n<details>\n<summary>T</summary>\n\nHidden\n\n</details>\n\nBelow";
    const hidden = stateAt(source, "Hidden");
    const above = stateAt(source, "Above");
    const titleEnd = stateAt(source, "T");
    const down = visibleSelection(hidden.doc, hidden.selection, titleEnd.selection);
    expect(down && hidden.doc.resolve(down.from).parent.textContent).toBe("Below");
    const below = stateAt(source, "Below");
    const up = visibleSelection(hidden.doc, hidden.selection, below.selection);
    expect(up && hidden.doc.resolve(up.from).parent.type.name).toBe("toggleSummary");
    expect(visibleSelection(above.doc, above.selection, titleEnd.selection)).toBeNull();
  });
});
