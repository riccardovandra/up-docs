import { Fragment, type Node as ProseMirrorNode, type ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";

import type { ToggleHeadingLevel } from "./toggleMarkdown.ts";

/**
 * Toggle edits as plain transaction steps, so they run the same from a key, an
 * input rule, a tiptap command or a test. Each returns false and leaves `tr`
 * untouched when it does not apply.
 */

const isToggle = (node: ProseMirrorNode) => node.type.name === "toggle";

/** The innermost toggle around `$pos`, with its position. */
export function findToggle($pos: ResolvedPos): { node: ProseMirrorNode; pos: number } | null {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (isToggle(node)) return { node, pos: $pos.before(depth) };
  }
  return null;
}

/** Position of the end of a toggle's title text. */
const titleEnd = (togglePos: number, toggle: ProseMirrorNode) =>
  togglePos + 2 + toggle.firstChild!.content.size;

/** Where a toggle's body starts: inside its first block. */
const bodyStart = (togglePos: number, toggle: ProseMirrorNode) =>
  togglePos + 1 + toggle.firstChild!.nodeSize + 2;

function makeToggle(
  tr: Transaction,
  title: Fragment,
  heading: ToggleHeadingLevel | null,
  open = false,
): ProseMirrorNode {
  const { schema } = tr.doc.type;
  const text = titleText(tr, title);
  // A paragraph holding images keeps them: it goes into the body whole.
  const body = text ? schema.nodes.paragraph!.create() : schema.nodes.paragraph!.create(null, title);
  return schema.nodes.toggle!.create({ open: open || !text, heading }, [
    schema.nodes.toggleSummary!.create(null, text ?? []),
    schema.nodes.toggleContent!.create(null, body),
  ]);
}

/**
 * Inline content as a title, which holds marked text only: line breaks become
 * spaces. Null when it holds anything else, such as an image.
 */
function titleText(tr: Transaction, content: Fragment): Array<ProseMirrorNode> | null {
  const text: Array<ProseMirrorNode> = [];
  let ok = true;
  content.forEach((node) => {
    if (node.isText) text.push(node);
    else if (node.type.name === "hardBreak") text.push(tr.doc.type.schema.text(" "));
    else ok = false;
  });
  return ok ? text : null;
}

/** Blocks a toggle may sit in: its markdown survives in these, not in list items or table cells. */
const HOLDS_TOGGLE = new Set(["doc", "toggleContent", "blockquote"]);

/** Whether a toggle can stand in for `$pos`'s textblock. */
export function canBecomeToggle($pos: ResolvedPos): boolean {
  const toggleType = $pos.doc.type.schema.nodes.toggle;
  if (!toggleType || $pos.depth === 0) return false;
  const container = $pos.node($pos.depth - 1);
  const index = $pos.index($pos.depth - 1);
  return (
    HOLDS_TOGGLE.has(container.type.name) && container.canReplaceWith(index, index + 1, toggleType)
  );
}

/**
 * Makes a toggle at the selection: a paragraph or heading becomes one with its
 * text as the title; a toggle's title changes its heading level; anywhere else,
 * an empty toggle goes after the current block. The caret ends in the title.
 */
export function setToggle(tr: Transaction, heading: ToggleHeadingLevel | null): boolean {
  const { $from } = tr.selection;
  const { schema } = tr.doc.type;
  const toggleType = schema.nodes.toggle;
  if (!toggleType) return false;
  const parent = $from.parent;

  if (parent.type.name === "toggleSummary") {
    const pos = $from.before($from.depth - 1);
    const toggle = tr.doc.nodeAt(pos)!;
    if (toggle.attrs.heading === heading) return true;
    tr.setNodeAttribute(pos, "heading", heading);
    return true;
  }

  const depth = $from.depth;
  if ((parent.type.name === "paragraph" || parent.type.name === "heading") && canBecomeToggle($from)) {
    const pos = $from.before(depth);
    const offset = $from.parentOffset;
    const toggle = makeToggle(tr, parent.content, heading);
    tr.replaceWith(pos, pos + parent.nodeSize, toggle);
    const caret = Math.min(pos + 2 + offset, titleEnd(pos, toggle));
    tr.setSelection(TextSelection.create(tr.doc, caret));
    return true;
  }

  // Anywhere else (a list item, a code block, a table cell): after the nearest
  // block whose parent can hold a toggle.
  for (let d = depth; d > 0; d -= 1) {
    const container = $from.node(d - 1);
    const index = $from.index(d - 1) + 1;
    if (!HOLDS_TOGGLE.has(container.type.name)) continue;
    if (!container.canReplaceWith(index, index, toggleType)) continue;
    const pos = $from.after(d);
    const toggle = makeToggle(tr, Fragment.empty, heading);
    tr.insert(pos, toggle);
    tr.setSelection(TextSelection.create(tr.doc, pos + 2));
    return true;
  }
  return false;
}

/** Opens or closes the toggle at `pos`; a caret in a closed body moves to its title. */
export function setToggleOpen(tr: Transaction, pos: number, open: boolean): boolean {
  const toggle = tr.doc.nodeAt(pos);
  if (!toggle || !isToggle(toggle)) return false;
  if (toggle.attrs.open === open) return true;
  tr.setNodeAttribute(pos, "open", open);
  if (!open) {
    const contentStart = pos + 1 + toggle.firstChild!.nodeSize;
    const { from, to } = tr.selection;
    if (to > contentStart && from < pos + toggle.nodeSize) {
      tr.setSelection(TextSelection.create(tr.doc, titleEnd(pos, toggle)));
    }
  }
  return true;
}

/** The toggle whose title holds an empty selection, or null. */
function titleCaret(tr: Transaction) {
  const { selection } = tr;
  const { $from } = selection;
  if (!selection.empty || $from.parent.type.name !== "toggleSummary") return null;
  const pos = $from.before($from.depth - 1);
  return { $from, pos, toggle: tr.doc.nodeAt(pos)! };
}

/** Cmd/Ctrl+Enter in a title: open or close the toggle. */
export function toggleOpenFromTitle(tr: Transaction): boolean {
  const { $from } = tr.selection;
  if ($from.parent.type.name !== "toggleSummary") return false;
  const pos = $from.before($from.depth - 1);
  return setToggleOpen(tr, pos, !tr.doc.nodeAt(pos)!.attrs.open);
}

/**
 * Enter in a title: open the toggle and move into its body. Text after the caret
 * starts a new first block; at the end of the title, an empty first block is
 * reused rather than adding another.
 */
export function enterFromTitle(tr: Transaction): boolean {
  const at = titleCaret(tr);
  if (!at) return false;
  const { $from, pos, toggle } = at;
  const { schema } = tr.doc.type;
  const tail = $from.parent.content.cut($from.parentOffset);
  const first = toggle.lastChild!.firstChild!;
  if (!toggle.attrs.open) tr.setNodeAttribute(pos, "open", true);
  if (tail.size === 0 && first.type.name === "paragraph" && first.content.size === 0) {
    tr.setSelection(TextSelection.create(tr.doc, bodyStart(pos, toggle)));
    return true;
  }
  if (tail.size > 0) tr.delete($from.pos, $from.end());
  const contentStart = tr.mapping.map(pos + 1 + toggle.firstChild!.nodeSize) + 1;
  tr.insert(contentStart, schema.nodes.paragraph!.create(null, tail));
  tr.setSelection(TextSelection.create(tr.doc, contentStart + 1));
  return true;
}

/**
 * Backspace at the start of a title unwraps the toggle: a non-empty title stays
 * as a paragraph (a heading, for a toggle heading) and the body follows it.
 */
export function unwrapFromTitle(tr: Transaction): boolean {
  const at = titleCaret(tr);
  if (!at || at.$from.parentOffset !== 0) return false;
  const { pos, toggle } = at;
  const { schema } = tr.doc.type;
  const summary = toggle.firstChild!;
  const body = toggle.lastChild!;
  const blocks: Array<ProseMirrorNode> = [];
  if (summary.content.size > 0) {
    const level = toggle.attrs.heading as ToggleHeadingLevel | null;
    blocks.push(
      level && schema.nodes.heading
        ? schema.nodes.heading.create({ level }, summary.content)
        : schema.nodes.paragraph!.create(null, summary.content),
    );
  }
  const emptyBody =
    body.childCount === 1 && body.firstChild!.type.name === "paragraph" && body.firstChild!.content.size === 0;
  if (!emptyBody || blocks.length === 0) body.forEach((block) => blocks.push(block));
  tr.replaceWith(pos, pos + toggle.nodeSize, blocks);
  tr.setSelection(Selection.near(tr.doc.resolve(pos + 1)));
  return true;
}

/** The toggle body block holding an empty caret, when the caret sits in a direct child paragraph. */
function bodyCaret(tr: Transaction) {
  const { selection } = tr;
  const { $from } = selection;
  if (!selection.empty || $from.depth < 3) return null;
  const content = $from.node($from.depth - 1);
  if (content.type.name !== "toggleContent" || $from.parent.type.name !== "paragraph") return null;
  const togglePos = $from.before($from.depth - 2);
  return {
    $from,
    content,
    index: $from.index($from.depth - 1),
    togglePos,
    toggle: tr.doc.nodeAt(togglePos)!,
  };
}

/**
 * Enter on an empty last paragraph of a body leaves the toggle: the paragraph
 * moves to just after it, as in Notion.
 */
export function exitFromBody(tr: Transaction): boolean {
  const at = bodyCaret(tr);
  if (!at || at.$from.parent.content.size > 0 || at.index !== at.content.childCount - 1) return false;
  if (at.content.childCount === 1) return false;
  const { $from, togglePos, toggle } = at;
  const after = togglePos + toggle.nodeSize;
  const paragraph = tr.doc.type.schema.nodes.paragraph!.create();
  tr.insert(after, paragraph);
  tr.delete($from.before(), $from.after());
  const target = tr.mapping.slice(tr.steps.length - 1).map(after);
  tr.setSelection(TextSelection.create(tr.doc, target + 1));
  return true;
}

/**
 * Backspace at the start of a body's first paragraph joins it to the title (an
 * empty one is removed), rather than breaking the toggle apart.
 */
export function joinBodyToTitle(tr: Transaction): boolean {
  const at = bodyCaret(tr);
  if (!at || at.index !== 0 || at.$from.parentOffset !== 0) return false;
  const { $from, content, togglePos, toggle } = at;
  const end = titleEnd(togglePos, toggle);
  const text = titleText(tr, $from.parent.content);
  if (!text) {
    // A paragraph with an image cannot join the title; the caret just moves up.
    tr.setSelection(TextSelection.create(tr.doc, end));
    return true;
  }
  if (content.childCount === 1) {
    tr.replaceWith($from.start(), $from.end(), Fragment.empty);
  } else {
    tr.delete($from.before(), $from.after());
  }
  if (text.length > 0) tr.insert(end, text);
  tr.setSelection(TextSelection.create(tr.doc, end));
  return true;
}

/**
 * Backspace at the start of a block right after a closed toggle would join it
 * into the hidden body. Instead an empty block is removed, with the caret at
 * the toggle's title; otherwise the toggle is selected.
 */
export function backspaceAfterClosedToggle(tr: Transaction): boolean {
  const { selection } = tr;
  const { $from } = selection;
  if (!selection.empty || $from.parentOffset !== 0 || $from.depth === 0) return false;
  const index = $from.index($from.depth - 1);
  if (index === 0) return false;
  const before = $from.node($from.depth - 1).child(index - 1);
  if (!isToggle(before) || before.attrs.open) return false;
  const togglePos = $from.before() - before.nodeSize;
  if ($from.parent.content.size === 0) {
    tr.delete($from.before(), $from.after());
    tr.setSelection(TextSelection.create(tr.doc, titleEnd(togglePos, before)));
  } else {
    tr.setSelection(NodeSelection.create(tr.doc, togglePos));
  }
  return true;
}

/**
 * A caret moved into a closed body (by arrow keys or a click) is put where the
 * reader expects: past the toggle when moving down, at the title's end otherwise.
 * Returns null when the selection is visible.
 */
export function visibleSelection(
  doc: ProseMirrorNode,
  selection: Selection,
  previous: Selection,
): Selection | null {
  if (!selection.empty) return null;
  const hidden = closedToggleAround(selection.$head);
  if (!hidden) return null;
  const { node, pos } = hidden;
  const end = pos + node.nodeSize;
  if (previous.head < selection.head && end < doc.content.size) {
    return Selection.findFrom(doc.resolve(end), 1, false) ?? Selection.near(doc.resolve(end));
  }
  return TextSelection.create(doc, titleEnd(pos, node));
}

/** The outermost closed toggle whose hidden body holds `$pos`. */
function closedToggleAround($pos: ResolvedPos): { node: ProseMirrorNode; pos: number } | null {
  for (let depth = 1; depth < $pos.depth; depth += 1) {
    const node = $pos.node(depth);
    if (isToggle(node) && !node.attrs.open && $pos.node(depth + 1).type.name === "toggleContent") {
      return { node, pos: $pos.before(depth) };
    }
  }
  return null;
}
