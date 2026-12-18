import type { Editor } from "@tiptap/core";
import type { NodeType } from "@tiptap/pm/model";
import { liftListItem } from "@tiptap/pm/schema-list";
import { type EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { canSplit } from "@tiptap/pm/transform";

import type { InsertContext } from "../../doc/toolbar/insertActions.ts";
import type { SlashItem, SlashList } from "./items.ts";
import { slashMenuKey, type SlashState } from "./plugin.ts";

const LIST_ITEMS = new Set(["listItem", "taskItem"]);

/**
 * Removes the "/query" text and closes the menu. A block that still has text
 * keeps it, and the item goes into a new empty block below it, as in Notion:
 * a paragraph, or a new item when the text is a list item's. An emptied block
 * takes the item itself.
 */
export function clearSlashQuery(state: EditorState, slash: SlashState): Transaction {
  const to = Math.max(Math.min(slash.from + 1 + slash.query.length, state.selection.head), slash.from + 1);
  let from = slash.from;
  const $from = state.doc.resolve(from);
  // "foo /h1" at the end of a block leaves "foo", not "foo ".
  if (to === $from.end() && from > $from.start() && state.doc.textBetween(from - 1, from) === " ") {
    from -= 1;
  }
  const tr = state.tr.delete(from, to).setMeta(slashMenuKey, { close: true });
  const $pos = tr.doc.resolve(from);
  if ($pos.parent.content.size === 0) return tr.setSelection(TextSelection.create(tr.doc, from));

  const end = $pos.end();
  const paragraph = state.schema.nodes.paragraph!;
  const item = $pos.depth >= 2 && $pos.index($pos.depth - 1) === 0 ? $pos.node($pos.depth - 1) : null;
  if (item && LIST_ITEMS.has(item.type.name)) {
    const types = [
      { type: item.type, attrs: item.type.name === "taskItem" ? { checked: false } : null },
      { type: paragraph },
    ];
    if (canSplit(tr.doc, end, 2, types)) {
      tr.split(end, 2, types);
      return tr.setSelection(TextSelection.create(tr.doc, end + 4)).setStoredMarks([]);
    }
  }
  if (!canSplit(tr.doc, end, 1, [{ type: paragraph }])) {
    return tr.setSelection(TextSelection.create(tr.doc, from));
  }
  tr.split(end, 1, [{ type: paragraph }]);
  return tr.setSelection(TextSelection.create(tr.doc, end + 2)).setStoredMarks([]);
}

/**
 * The list item the caret's empty first paragraph belongs to, with its list's
 * type; null elsewhere.
 */
function emptyListItemAt(state: EditorState): { readonly item: NodeType; readonly list: string } | null {
  const { $head } = state.selection;
  if ($head.parent.content.size > 0 || $head.depth < 3 || $head.index($head.depth - 1) !== 0) {
    return null;
  }
  const item = $head.node($head.depth - 1);
  if (!LIST_ITEMS.has(item.type.name)) return null;
  return { item: item.type, list: $head.node($head.depth - 2).type.name };
}

/**
 * The transaction that readies the block `item` goes into: removes the
 * "/query" (clearSlashQuery), then takes an emptied list item out of its
 * lists unless the item makes that same list. A block inserted in an empty
 * item would otherwise follow the item's empty first paragraph, which does
 * not survive markdown; another list kind starts its own list instead of
 * converting the whole one.
 */
export function prepareSlashInsert(
  state: EditorState,
  slash: SlashState,
  keep: SlashList | undefined,
): Transaction {
  const tr = clearSlashQuery(state, slash);
  for (let guard = 0; guard < 10; guard++) {
    const current = state.apply(tr);
    const at = emptyListItemAt(current);
    if (!at || at.list === keep) break;
    let lifted = false;
    liftListItem(at.item)(current, (lift) => {
      for (const step of lift.steps) tr.step(step);
      tr.setSelection(TextSelection.create(tr.doc, lift.selection.head));
      lifted = true;
    });
    if (!lifted) break;
  }
  return tr;
}

/**
 * Inserts `item` in place of the "/query". Blocks that insert at once share
 * one undo step with the removal; a picker (image, video, library items)
 * inserts when something is picked, and the "/query" stays removed if the
 * picker is cancelled.
 */
export function runSlashItem(
  editor: Editor,
  item: SlashItem,
  slash: SlashState,
  context: Omit<InsertContext, "editor">,
): void {
  editor.view.dispatch(prepareSlashInsert(editor.state, slash, item.list));
  item.run({ ...context, editor });
}
