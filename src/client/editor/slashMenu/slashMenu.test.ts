import { getSchema } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";

import { createEditorExtensions } from "../extensions.ts";
import { setToggle } from "../toggle/toggleCommands.ts";
import { clearSlashQuery, prepareSlashInsert } from "./apply.ts";
import { SLASH_ITEMS } from "./items.ts";
import { filterSlashItems, hasSlashMatches } from "./match.ts";
import { canOpenAt, slashMenuKey, slashMenuPlugin, slashMenuState } from "./plugin.ts";

const extensions = createEditorExtensions();
const schema = getSchema(extensions);
const markdown = new MarkdownManager({ extensions });
const parse = (source: string) => schema.nodeFromJSON(markdown.parse(source));
const serialize = (doc: ProseMirrorNode) => markdown.serialize(doc.toJSON()).trim();

/** The position just after the first `text` in the doc. */
function after(doc: ProseMirrorNode, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found >= 0 || !node.isText) return found < 0;
    const at = node.text!.indexOf(text);
    if (at >= 0) found = pos + at + text.length;
    return false;
  });
  if (found < 0) throw new Error(`"${text}" not in doc`);
  return found;
}

/** A state over `source` with the caret after `caretAfter`, or in the first block. */
function stateOf(source: string, caretAfter?: string): EditorState {
  const doc = source === "" ? schema.node("doc", null, [schema.node("paragraph")]) : parse(source);
  const pos = caretAfter === undefined ? 1 : after(doc, caretAfter);
  return EditorState.create({
    schema,
    doc,
    plugins: [slashMenuPlugin(() => null)],
    selection: TextSelection.create(doc, pos),
  });
}

/** Types "/" the way the plugin does on text input: it opens the menu where it may. */
function typeSlash(state: EditorState): EditorState {
  const { from, to, $from } = state.selection;
  const tr = state.tr.insertText("/", from, to);
  if (canOpenAt(state, $from)) tr.setMeta(slashMenuKey, { open: from });
  return state.apply(tr);
}

const type = (state: EditorState, text: string) => state.apply(state.tr.insertText(text));

const titles = (query: string) => filterSlashItems(SLASH_ITEMS, query).map((item) => item.title);

describe("slash trigger", () => {
  it("opens at the start of a block and after whitespace", () => {
    expect(slashMenuState(typeSlash(stateOf("")))).toEqual({ from: 1, query: "" });
    const afterSpace = typeSlash(type(stateOf("Some text", "text"), " "));
    expect(slashMenuState(afterSpace)?.query).toBe("");
  });

  it("stays shut mid-word, in code, inline code and table cells", () => {
    expect(slashMenuState(typeSlash(stateOf("and", "and")))).toBeNull();
    expect(slashMenuState(typeSlash(stateOf("```\nconst a\n```", "const ")))).toBeNull();
    expect(slashMenuState(typeSlash(stateOf("x `code ` y", "code ")))).toBeNull();
    expect(slashMenuState(typeSlash(stateOf("| a | b |\n|---|---|\n| c e | d |", "c ")))).toBeNull();
  });

  it("opens in a toggle's body but not in its title", () => {
    const source = "<details open>\n<summary>Title here</summary>\n\nBody here\n\n</details>";
    const body = typeSlash(type(stateOf(source, "Body"), " "));
    expect(slashMenuState(body)?.query).toBe("");
    const title = typeSlash(type(stateOf(source, "Title"), " "));
    expect(slashMenuState(title)).toBeNull();
  });

  it("tracks the query as it is typed", () => {
    let state = typeSlash(stateOf(""));
    state = type(state, "h2");
    expect(slashMenuState(state)).toEqual({ from: 1, query: "h2" });
    state = type(state, "x");
    expect(slashMenuState(state)?.query).toBe("h2x");
  });

  it("keeps a spaced query that matches and closes on a space nothing matches", () => {
    let state = type(typeSlash(stateOf("")), "heading ");
    expect(slashMenuState(state)?.query).toBe("heading ");
    state = type(typeSlash(stateOf("")), "hello ");
    expect(slashMenuState(state)).toBeNull();
  });

  it("closes when the slash goes, the caret leaves, or Escape closes it", () => {
    const open = type(typeSlash(type(stateOf("First\n\nSecond", "First"), " ")), "ta");
    expect(slashMenuState(open)?.query).toBe("ta");

    const deleted = open.apply(open.tr.delete(open.selection.head - 3, open.selection.head));
    expect(slashMenuState(deleted)).toBeNull();

    const moved = open.apply(
      open.tr.setSelection(TextSelection.create(open.doc, after(open.doc, "Second"))),
    );
    expect(slashMenuState(moved)).toBeNull();

    const before = open.apply(open.tr.setSelection(TextSelection.create(open.doc, 2)));
    expect(slashMenuState(before)).toBeNull();

    const closed = open.apply(open.tr.setMeta(slashMenuKey, { close: true }));
    expect(slashMenuState(closed)).toBeNull();
    // Escape leaves the text as typed, and further typing does not reopen it.
    expect(closed.doc.textContent).toContain("First /ta");
    expect(slashMenuState(type(closed, "b"))).toBeNull();
  });

  it("closes on a space right after the slash, so prose like \"either / or\" stays prose", () => {
    const state = type(typeSlash(type(stateOf("either", "either"), " ")), " or");
    expect(slashMenuState(state)).toBeNull();
  });

  it("closes when the caret moves without typing", () => {
    const open = type(typeSlash(stateOf("")), "hea");
    const back = open.apply(
      open.tr.setSelection(TextSelection.create(open.doc, open.selection.head - 1)),
    );
    expect(slashMenuState(back)).toBeNull();
  });

  it("does not open for a slash that was only inserted, not typed", () => {
    expect(slashMenuState(type(stateOf(""), "/"))).toBeNull();
  });
});

describe("slash item matching", () => {
  it("lists every item in menu order for an empty query", () => {
    expect(titles("")).toEqual(SLASH_ITEMS.map((item) => item.title));
  });

  it("finds items by name, shorthand and alias", () => {
    expect(titles("h2")[0]).toBe("Heading 2");
    expect(titles("todo")[0]).toBe("To-do list");
    expect(titles("checkbox")[0]).toBe("To-do list");
    expect(titles("ul")[0]).toBe("Bulleted list");
    expect(titles("bullet")[0]).toBe("Bulleted list");
    expect(titles("hr")[0]).toBe("Divider");
    expect(titles("---")[0]).toBe("Divider");
    expect(titles("table")[0]).toBe("Table");
    expect(titles("Code")[0]).toBe("Code block");
    expect(titles("linkedin")[0]).toBe("Embed post");
    expect(titles("toggle")[0]).toBe("Toggle list");
    expect(titles("details")[0]).toBe("Toggle list");
    expect(titles(">>")[0]).toBe("Toggle list");
    expect(titles("toggle h2")[0]).toBe("Toggle heading 2");
    // A plain heading still comes before its toggle twin.
    expect(titles("h2").slice(0, 2)).toEqual(["Heading 2", "Toggle heading 2"]);
  });

  it("ranks exact and prefix matches first and keeps menu order on ties", () => {
    expect(titles("heading").slice(0, 3)).toEqual(["Heading 1", "Heading 2", "Heading 3"]);
    expect(titles("diagram").slice(0, 3)).toEqual(["Diagram", "Mermaid diagram", "Draw.io diagram"]);
    expect(titles("to do")[0]).toBe("To-do list");
  });

  it("finds nothing for unrelated text", () => {
    expect(titles("zzqx")).toEqual([]);
    expect(hasSlashMatches("hello")).toBe(false);
    expect(hasSlashMatches("num")).toBe(true);
  });
});

describe("clearSlashQuery", () => {
  it("empties the block the query filled, keeping the caret there", () => {
    const p = (text?: string) => schema.node("paragraph", null, text ? [schema.text(text)] : []);
    const doc = schema.node("doc", null, [p("Above"), p(), p("Below")]);
    const blank = EditorState.create({
      schema,
      doc,
      plugins: [slashMenuPlugin(() => null)],
      selection: TextSelection.create(doc, after(doc, "Above") + 2),
    });
    const open = type(typeSlash(blank), "h2");
    expect(slashMenuState(open)?.query).toBe("h2");
    const next = open.apply(clearSlashQuery(open, slashMenuState(open)!));
    expect(slashMenuState(next)).toBeNull();
    expect(next.doc.childCount).toBe(3);
    expect(next.doc.textContent).toBe("AboveBelow");
    expect(next.selection.$head.parent).toBe(next.doc.child(1));
    expect(next.doc.child(1).content.size).toBe(0);
  });

  it("keeps the text of a block and opens an empty one below for the item", () => {
    const open = type(typeSlash(stateOf("Intro here\n\nEnd", "Intro ")), "todo");
    expect(open.doc.firstChild!.textContent).toBe("Intro /todohere");
    const next = open.apply(clearSlashQuery(open, slashMenuState(open)!));
    expect(next.doc.firstChild!.textContent).toBe("Intro here");
    expect(next.doc.child(1).type.name).toBe("paragraph");
    expect(next.doc.child(1).content.size).toBe(0);
    expect(next.selection.$head.parent).toBe(next.doc.child(1));
    expect(serialize(next.doc)).not.toContain("/todo");
  });

  it("drops the space before a query that ended the block", () => {
    const open = type(typeSlash(type(stateOf("Intro", "Intro"), " ")), "h1");
    const next = open.apply(clearSlashQuery(open, slashMenuState(open)!));
    expect(next.doc.firstChild!.textContent).toBe("Intro");
    expect(next.selection.$head.parent).toBe(next.doc.child(1));
  });

  it("opens a new list item below a list item that has text", () => {
    const open = type(typeSlash(type(stateOf("- one\n- two", "two"), " ")), "todo");
    const next = open.apply(clearSlashQuery(open, slashMenuState(open)!));
    expect(serialize(next.doc)).toBe("- one\n- two\n-");
    const { $head } = next.selection;
    expect($head.parent.content.size).toBe(0);
    expect($head.node($head.depth - 1).type.name).toBe("listItem");
    expect($head.node($head.depth - 2).childCount).toBe(3);
  });
});

describe("prepareSlashInsert", () => {
  /** "/" typed into the empty last item of `source`'s list, then readied for an item making `keep`. */
  function readied(source: string, keep?: "bulletList" | "orderedList" | "taskList") {
    const start = stateOf(source, "b");
    // Empty the last item: delete its "b".
    const emptied = start.apply(start.tr.delete(start.selection.head - 1, start.selection.head));
    const open = typeSlash(emptied);
    return open.apply(prepareSlashInsert(open, slashMenuState(open)!, keep));
  }
  const kinds = (state: EditorState) => {
    const names: Array<string> = [];
    state.doc.forEach((node) => names.push(node.type.name));
    return names;
  };

  it("takes an empty list item out of its list for a block", () => {
    const next = readied("- a\n- b");
    expect(kinds(next)).toEqual(["bulletList", "paragraph"]);
    expect(next.selection.$head.parent).toBe(next.doc.child(1));
    expect(slashMenuState(next)).toBeNull();
  });

  it("lifts a nested empty item all the way out", () => {
    expect(kinds(readied("- a\n  - b"))).toEqual(["bulletList", "paragraph"]);
  });

  it("keeps an empty item in a list of the kind being made", () => {
    const next = readied("- a\n- b", "bulletList");
    expect(kinds(next)).toEqual(["bulletList"]);
    expect(next.doc.child(0).childCount).toBe(2);
  });

  it("takes an item out of a list of another kind", () => {
    expect(kinds(readied("1. a\n2. b", "bulletList"))).toEqual(["orderedList", "paragraph"]);
  });
});

describe("toggle items", () => {
  /** Readies the block for "/query" typed after `caretAfter`, then runs S2's toggle command on it. */
  function toggled(source: string, caretAfter: string, heading: 1 | 2 | 3 | null) {
    const open = type(typeSlash(type(stateOf(source, caretAfter), " ")), "toggle");
    const tr = prepareSlashInsert(open, slashMenuState(open)!, undefined);
    expect(setToggle(tr, heading)).toBe(true);
    return open.apply(tr);
  }

  it("puts an empty toggle below a block that has text, the text unchanged", () => {
    const next = toggled("Intro", "Intro", null);
    expect(next.doc.firstChild!.textContent).toBe("Intro");
    expect(next.doc.child(1).type.name).toBe("toggle");
    expect(next.selection.$head.parent.type.name).toBe("toggleSummary");
    expect(serialize(next.doc)).toMatch(/^Intro\n\n<details/);
    expect(serialize(next.doc)).not.toContain("/toggle");
  });

  it("makes a toggle heading", () => {
    const next = toggled("Intro", "Intro", 2);
    expect(next.doc.child(1).type.name).toBe("toggle");
    expect(serialize(next.doc)).not.toContain("/toggle");
  });
});
