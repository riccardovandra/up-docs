import { Extension } from "@tiptap/core";
import type { ResolvedPos } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import { hasSlashMatches } from "./match.ts";

/** An open slash menu: the "/" sits at `from`, the query runs from `from + 1` to the caret. */
export interface SlashState {
  readonly from: number;
  readonly query: string;
}

type Meta = { readonly open: number } | { readonly close: true };

export const slashMenuKey = new PluginKey<SlashState | null>("docsCloudSlashMenu");

/** Longest query the menu keeps up with; past it the "/" is plain text. */
const MAX_QUERY = 40;

/** Blocks that hold one line of text: markdown table cells and toggle titles. A "/" there inserts nothing. */
const INLINE_ONLY = new Set(["tableCell", "tableHeader", "toggleSummary"]);

/**
 * Whether a "/" typed at `$pos` opens the menu: in a text block that is not
 * code, outside inline code, markdown table cells and toggle titles, at the start of the
 * block or after whitespace.
 */
export function canOpenAt(state: EditorState, $pos: ResolvedPos): boolean {
  const { parent } = $pos;
  if (!parent.isTextblock || parent.type.spec.code) return false;
  for (let depth = $pos.depth; depth > 0; depth--) {
    if (INLINE_ONLY.has($pos.node(depth).type.name)) return false;
  }
  const marks = state.storedMarks ?? $pos.marks();
  if (marks.some((mark) => mark.type.spec.code)) return false;
  if ($pos.parentOffset === 0) return true;
  const before = state.doc.textBetween($pos.pos - 1, $pos.pos, "\n", "\n");
  return /\s/.test(before);
}

/**
 * The open menu after `tr`, or null once it closes: the "/" was deleted, the
 * caret moved without typing or left its block, the query grew past its
 * limit, began with a space, or a space ended a query nothing matches.
 */
export function nextSlashState(
  previous: SlashState | null,
  tr: Transaction,
  state: EditorState,
  hasMatches: (query: string) => boolean = hasSlashMatches,
): SlashState | null {
  const meta = tr.getMeta(slashMenuKey) as Meta | undefined;
  if (meta && "close" in meta) return null;
  let from: number;
  if (meta && "open" in meta) from = meta.open;
  else if (previous) {
    // Arrows or a click move the caret off the query's end: the menu would act on other text.
    if (!tr.docChanged && tr.selectionSet) return null;
    const mapped = tr.mapping.mapResult(previous.from, 1);
    if (mapped.deleted) return null;
    from = mapped.pos;
  } else return null;

  const { selection, doc } = state;
  if (!selection.empty || from + 1 > doc.content.size) return null;
  const head = selection.head;
  if (head < from + 1) return null;
  const $slash = doc.resolve(from);
  if ($slash.parent !== selection.$head.parent || $slash.start() !== selection.$head.start()) {
    return null;
  }
  if (doc.textBetween(from, from + 1) !== "/") return null;
  const query = doc.textBetween(from + 1, head, "\n", "\n");
  if (query.length > MAX_QUERY || query.includes("\n")) return null;
  // "/ " is prose, as in Notion; so is a spaced query nothing matches.
  if (/^\s/.test(query) || (/\s/.test(query) && !hasMatches(query))) return null;
  return { from, query };
}

/** The menu's state in `state`, or null when it is closed. */
export const slashMenuState = (state: EditorState): SlashState | null =>
  slashMenuKey.getState(state) ?? null;

/** Closes the menu, leaving the "/" and its query as typed. */
export function closeSlashMenu(view: EditorView): void {
  if (slashMenuState(view.state)) view.dispatch(view.state.tr.setMeta(slashMenuKey, { close: true }));
}

/** Handles a key while the menu is open; true when the menu used it. */
export type SlashKeyHandler = (event: KeyboardEvent) => boolean;

export interface SlashMenuStorage {
  /** Set by the open menu's popup, for arrow keys, Enter and Tab. */
  onKeyDown: SlashKeyHandler | null;
}

declare module "@tiptap/core" {
  interface Storage {
    slashMenu: SlashMenuStorage;
  }
}

export function slashMenuPlugin(
  onKeyDown: () => SlashKeyHandler | null,
  hasMatches: (query: string) => boolean = hasSlashMatches,
): Plugin<SlashState | null> {
  return new Plugin<SlashState | null>({
    key: slashMenuKey,
    state: {
      init: () => null,
      apply: (tr, previous, _old, state) => nextSlashState(previous, tr, state, hasMatches),
    },
    props: {
      handleTextInput(view, from, to, text) {
        if (text !== "/" || !view.editable) return false;
        const { state } = view;
        if (!canOpenAt(state, state.doc.resolve(from))) return false;
        view.dispatch(state.tr.insertText("/", from, to).setMeta(slashMenuKey, { open: from }));
        return true;
      },
      handleKeyDown(view, event) {
        if (!slashMenuState(view.state)) return false;
        if (event.key === "Escape") {
          closeSlashMenu(view);
          return true;
        }
        return onKeyDown()?.(event) ?? false;
      },
      handleDOMEvents: {
        blur(view) {
          closeSlashMenu(view);
          return false;
        },
      },
    },
  });
}

/**
 * Typing "/" at the start of a block or after a space opens the insert menu
 * (SlashMenu.tsx). It tracks the query typed after the "/"; the popup lists
 * the matching blocks.
 */
export const SlashMenu = Extension.create<Record<string, never>, SlashMenuStorage>({
  name: "slashMenu",
  // Ahead of list and table keymaps, so Enter and the arrows reach an open menu first.
  priority: 1000,
  addStorage: () => ({ onKeyDown: null }),
  addProseMirrorPlugins() {
    return [slashMenuPlugin(() => this.storage.onKeyDown)];
  },
});
