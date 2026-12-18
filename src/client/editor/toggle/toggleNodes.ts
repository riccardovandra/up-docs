import { type Editor, InputRule, Node } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import type { NodeView, ViewMutationRecord } from "@tiptap/pm/view";

import {
  backspaceAfterClosedToggle,
  canBecomeToggle,
  enterFromTitle,
  exitFromBody,
  joinBodyToTitle,
  setToggle,
  setToggleOpen,
  toggleOpenFromTitle,
  unwrapFromTitle,
  visibleSelection,
} from "./toggleCommands.ts";
import {
  headingLevel,
  parseToggleToken,
  renderToggle,
  type ToggleHeadingLevel,
  toggleTokenizer,
} from "./toggleMarkdown.ts";
import "./toggle.css";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    toggle: {
      /** Makes the current block a toggle, or inserts an empty one; the caret goes to its title. */
      setToggle: () => ReturnType;
      /** The same, as a toggle heading of `level`. */
      setToggleHeading: (level: ToggleHeadingLevel) => ReturnType;
    };
  }
}

/** Runs a transaction helper as a tiptap command; a dry run (`can()`) uses a scratch transaction. */
const run =
  (apply: (tr: Transaction) => boolean) =>
  ({ tr, state, dispatch }: { tr: Transaction; state: { tr: Transaction }; dispatch?: unknown }) =>
    dispatch ? apply(tr) : apply(state.tr);

/** Applies `apply` to a fresh transaction from a key handler, dispatching it when it applies. */
function keyCommand(editor: Editor, apply: (tr: Transaction) => boolean): boolean {
  if (!editor.isEditable) return false;
  const tr = editor.state.tr;
  if (!apply(tr)) return false;
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

const TRIANGLE =
  '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3.5l5 4.5-5 4.5z" fill="currentColor"/></svg>';

/**
 * The editor's view of a toggle: a triangle button beside the title and body.
 * The open state lives in the doc; in a read-only view the triangle only opens
 * or closes this reader's copy.
 */
class ToggleView implements NodeView {
  readonly dom = document.createElement("div");
  readonly contentDOM = document.createElement("div");
  private readonly button = document.createElement("button");
  private node: ProseMirrorNode;
  private readonly editor: Editor;
  private readonly getPos: () => number | undefined;

  constructor(node: ProseMirrorNode, editor: Editor, getPos: () => number | undefined) {
    this.node = node;
    this.editor = editor;
    this.getPos = getPos;
    this.dom.className = "toggle-block";
    this.button.type = "button";
    this.button.className = "toggle-triangle";
    this.button.contentEditable = "false";
    this.button.innerHTML = TRIANGLE;
    this.contentDOM.className = "toggle-children";
    this.dom.append(this.button, this.contentDOM);
    // Keep the caret where it is; the click does the work.
    this.button.addEventListener("mousedown", (event) => event.preventDefault());
    this.button.addEventListener("click", this.onClick);
    this.sync(node);
  }

  update(node: ProseMirrorNode) {
    if (node.type !== this.node.type) return false;
    const opened = node.attrs.open !== this.node.attrs.open;
    this.node = node;
    // A reader's own open or close in a read-only view lasts until the doc's state changes.
    this.sync(node, opened);
    return true;
  }

  stopEvent(event: Event) {
    return event.target instanceof globalThis.Node && this.button.contains(event.target);
  }

  ignoreMutation(mutation: ViewMutationRecord) {
    return mutation.type !== "selection" && !this.contentDOM.contains(mutation.target);
  }

  destroy() {
    this.button.removeEventListener("click", this.onClick);
  }

  private readonly onClick = () => {
    const open = this.dom.dataset.open !== "true";
    if (!this.editor.isEditable) {
      this.setOpen(open);
      return;
    }
    const pos = this.getPos();
    if (typeof pos !== "number") return;
    const tr = this.editor.state.tr;
    if (setToggleOpen(tr, pos, open)) this.editor.view.dispatch(tr);
  };

  private sync(node: ProseMirrorNode, opened = true) {
    if (opened) this.setOpen(node.attrs.open === true);
    const level = headingLevel(node.attrs.heading);
    if (level) this.dom.dataset.heading = String(level);
    else delete this.dom.dataset.heading;
  }

  private setOpen(open: boolean) {
    this.dom.dataset.open = String(open);
    this.button.setAttribute("aria-expanded", String(open));
    this.button.setAttribute("aria-label", open ? "Close toggle" : "Open toggle");
  }
}

const visibleCaretKey = new PluginKey("docsToggleVisibleCaret");

/** Keeps the caret out of closed toggle bodies, which are hidden. */
const visibleCaretPlugin = () =>
  new Plugin({
    key: visibleCaretKey,
    appendTransaction(transactions, oldState, newState) {
      if (!transactions.some((tr) => tr.selectionSet || tr.docChanged)) return null;
      const selection = visibleSelection(newState.doc, newState.selection, oldState.selection);
      return selection ? newState.tr.setSelection(selection) : null;
    },
  });

/** The title line of a toggle: marked text only, so it stays one line in markdown. */
export const ToggleSummary = Node.create({
  name: "toggleSummary",
  content: "text*",
  defining: true,
  selectable: false,
  parseHTML: () => [{ tag: "summary" }],
  renderHTML: () => ["summary", 0],
  renderMarkdown: (node, helpers) => (node.content ? helpers.renderChildren(node.content) : ""),
  addNodeView: () => () => {
    const dom = document.createElement("div");
    dom.className = "toggle-summary";
    return { dom, contentDOM: dom };
  },
});

/** A toggle's body: any blocks, nested toggles included. */
export const ToggleContent = Node.create({
  name: "toggleContent",
  content: "block+",
  defining: true,
  selectable: false,
  parseHTML: () => [{ tag: "div[data-toggle-content]" }],
  renderHTML: () => ["div", { "data-toggle-content": "" }, 0],
  renderMarkdown: (node, helpers) =>
    node.content ? helpers.renderChildren(node.content, "\n\n") : "",
  addNodeView: () => () => {
    const dom = document.createElement("div");
    dom.className = "toggle-content";
    return { dom, contentDOM: dom };
  },
});

/**
 * A Notion-style toggle: a title with a triangle, and a body that opens and
 * closes. With `heading` set (1-3) it is a toggle heading. Stored in markdown as
 * `<details>`; see toggleMarkdown.ts.
 */
export const Toggle = Node.create({
  name: "toggle",
  group: "block",
  content: "toggleSummary toggleContent",
  defining: true,
  // Its keys must run before the list, paragraph and base keymaps.
  priority: 200,

  addAttributes() {
    return {
      open: {
        default: false,
        parseHTML: (element) => element.hasAttribute("open"),
        renderHTML: (attrs) => (attrs.open ? { open: "" } : {}),
      },
      heading: {
        default: null,
        parseHTML: (element) => headingLevel(element.getAttribute("data-heading")),
        renderHTML: (attrs) => (attrs.heading ? { "data-heading": String(attrs.heading) } : {}),
      },
    };
  },

  parseHTML: () => [{ tag: "details" }],
  renderHTML: ({ HTMLAttributes }) => ["details", HTMLAttributes, 0],

  markdownTokenizer: toggleTokenizer,
  parseMarkdown: parseToggleToken,
  renderMarkdown: renderToggle,

  addNodeView() {
    return ({ node, editor, getPos }) => new ToggleView(node, editor, getPos);
  },

  addCommands() {
    return {
      setToggle: () => run((tr) => setToggle(tr, null)),
      setToggleHeading: (level) => run((tr) => setToggle(tr, level)),
    };
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) =>
        keyCommand(editor, (tr) => enterFromTitle(tr) || exitFromBody(tr)),
      "Mod-Enter": ({ editor }) => keyCommand(editor, toggleOpenFromTitle),
      Backspace: ({ editor }) =>
        // Right after `>> `, Backspace undoes the input rule, as for any other.
        editor.commands.undoInputRule() ||
        keyCommand(
          editor,
          (tr) => unwrapFromTitle(tr) || joinBodyToTitle(tr) || backspaceAfterClosedToggle(tr),
        ),
    };
  },

  addInputRules() {
    return [
      // `> ` is a quote, so `>> ` at the start of a paragraph makes a toggle.
      new InputRule({
        find: /^>>\s$/,
        handler: ({ state, range }) => {
          const { tr } = state;
          const { $from } = tr.selection;
          if ($from.parent.type.name !== "paragraph" || !canBecomeToggle($from)) return null;
          tr.delete(range.from, range.to);
          if (!setToggle(tr, null)) return null;
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    return [visibleCaretPlugin()];
  },
});

export const ToggleExtensions = [Toggle, ToggleSummary, ToggleContent];
