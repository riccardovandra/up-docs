import type { Editor } from "@tiptap/core";
import { type EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { canSplit } from "@tiptap/pm/transform";

import type { InsertContext } from "../../doc/toolbar/insertActions.ts";
import type { SlashItem } from "./items.ts";
import { slashMenuKey, type SlashState } from "./plugin.ts";

/**
 * Removes the "/query" text and closes the menu. A block that still has text
 * keeps it and gets an empty paragraph below, with the caret, for the item to
 * fill, as in Notion; an emptied block takes the item itself.
 */
export function clearSlashQuery(state: EditorState, slash: SlashState): Transaction {
  const to = Math.min(slash.from + 1 + slash.query.length, state.selection.head);
  const tr = state.tr.delete(slash.from, Math.max(to, slash.from + 1));
  tr.setMeta(slashMenuKey, { close: true });
  const $pos = tr.doc.resolve(slash.from);
  if ($pos.parent.content.size === 0) {
    return tr.setSelection(TextSelection.create(tr.doc, slash.from));
  }
  const end = $pos.end();
  const paragraph = state.schema.nodes.paragraph!;
  if (!canSplit(tr.doc, end, 1, [{ type: paragraph }])) {
    return tr.setSelection(TextSelection.create(tr.doc, slash.from));
  }
  tr.split(end, 1, [{ type: paragraph }]);
  return tr.setSelection(TextSelection.create(tr.doc, end + 2)).setStoredMarks([]);
}

/** Inserts `item` in place of the "/query": one undo step takes both back. */
export function runSlashItem(
  editor: Editor,
  item: SlashItem,
  slash: SlashState,
  context: Omit<InsertContext, "editor">,
): void {
  editor.view.dispatch(clearSlashQuery(editor.state, slash));
  item.run({ ...context, editor });
}
