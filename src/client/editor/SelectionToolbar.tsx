import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { useState, type MouseEvent, type ReactNode } from "react";

import { ChevronDown, CodeIcon, CommentIcon, LinkIcon, ListIcon } from "../doc/toolbar/icons.tsx";
import { TEXT_COLORS, type TextColor } from "../../shared/textColors.ts";
import { linkHref } from "./linkHref.ts";

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;
type TextStyle = "paragraph" | HeadingLevel | "quote";

const HEADING_LEVELS: ReadonlyArray<HeadingLevel> = [1, 2, 3, 4, 5, 6];
type ListKind = "bulletList" | "orderedList" | "taskList";

const TEXT_STYLES: ReadonlyArray<{ readonly value: TextStyle; readonly label: string }> = [
  { value: "paragraph", label: "Text" },
  { value: 1, label: "Heading 1" },
  { value: 2, label: "Heading 2" },
  { value: 3, label: "Heading 3" },
  { value: 4, label: "Heading 4" },
  { value: 5, label: "Heading 5" },
  { value: 6, label: "Heading 6" },
  { value: "quote", label: "Quote" },
];

const colorName = (color: TextColor) => color[0]!.toUpperCase() + color.slice(1);

const LISTS: ReadonlyArray<{ readonly value: ListKind; readonly label: string }> = [
  { value: "bulletList", label: "Bulleted list" },
  { value: "orderedList", label: "Numbered list" },
  { value: "taskList", label: "Checklist" },
];

type MenuId = "style" | "list" | "color";

// Every press keeps the editor's focus and selection, so the menu stays up
// and the command applies to what was selected.
const keepSelection = (event: MouseEvent) => event.preventDefault();

/**
 * The menu over a text selection: Comment first, then (for editors) text
 * style, marks, colors, lists and link. Commenters get Comment alone. Code blocks,
 * diagrams and rich tables have their own comment paths, so it stays away
 * from them.
 */
export function SelectionToolbar(props: {
  readonly editor: Editor;
  readonly canEdit: boolean;
  readonly onComment: () => void;
}) {
  const { editor, canEdit } = props;
  // A dropdown belongs to the selection it was opened on and closes when that changes.
  const [openMenu, setOpenMenu] = useState<{
    readonly id: MenuId;
    readonly at: string;
  } | null>(null);
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      from: current.state.selection.from,
      to: current.state.selection.to,
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      underline: current.isActive("underline"),
      strike: current.isActive("strike"),
      code: current.isActive("code"),
      link: current.isActive("link"),
      textColor: (current.getAttributes("textColor").color as TextColor | undefined) ?? null,
      highlight: (current.getAttributes("highlight").color as TextColor | undefined) ?? null,
      style: current.isActive("blockquote")
        ? ("quote" as const)
        : (HEADING_LEVELS.find((level) => current.isActive("heading", { level })) ?? null),
      list: LISTS.find((list) => current.isActive(list.value))?.value ?? null,
    }),
  });
  const at = `${state.from}:${state.to}`;
  const menu = openMenu?.at === at ? openMenu.id : null;
  const setMenu = (id: MenuId | null) => setOpenMenu(id === null ? null : { id, at });

  const chain = () => editor.chain().focus();
  // Quote wraps the selected blocks; the other styles set the block type and
  // lift it out of a quote, so picking Text on a quote turns it back to text.
  const setStyle = (style: TextStyle) => {
    if (style === "quote") {
      chain().toggleBlockquote().run();
      return;
    }
    const run = state.style === "quote" ? chain().lift("blockquote") : chain();
    (style === "paragraph" ? run.setParagraph() : run.setHeading({ level: style })).run();
  };
  const toggleList = (list: ListKind) => {
    const run = chain();
    (list === "bulletList"
      ? run.toggleBulletList()
      : list === "orderedList"
        ? run.toggleOrderedList()
        : run.toggleTaskList()
    ).run();
  };
  const toggleLink = () => {
    if (state.link) {
      chain().extendMarkRange("link").unsetLink().run();
      return;
    }
    const href = linkHref(window.prompt("Link address") ?? "");
    if (href) chain().extendMarkRange("link").setLink({ href }).run();
  };

  const mark = (label: string, active: boolean, run: () => void, content: ReactNode) => (
    <button
      type="button"
      className="toolbar-button"
      aria-label={label}
      aria-pressed={active}
      onMouseDown={keepSelection}
      onClick={run}
    >
      {content}
    </button>
  );

  const dropdown = (
    id: "style" | "list",
    label: string,
    trigger: ReactNode,
    items: ReadonlyArray<{ readonly label: string; readonly checked: boolean; run: () => void }>,
  ) => (
    <div className="popover">
      <button
        type="button"
        className="toolbar-button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={menu === id}
        onMouseDown={keepSelection}
        onClick={() => setMenu(menu === id ? null : id)}
      >
        {trigger}
        <ChevronDown />
      </button>
      {menu === id ? (
        <div className="popover-panel selection-toolbar-menu" role="menu">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitemradio"
              aria-checked={item.checked}
              className="menu-item"
              onMouseDown={keepSelection}
              onClick={() => {
                setMenu(null);
                item.run();
              }}
            >
              <span className="menu-item-check" aria-hidden="true">
                {item.checked ? "✓" : ""}
              </span>
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );

  const swatch = (
    kind: "text" | "highlight",
    color: TextColor | null,
    label: string,
    checked: boolean,
    run: () => void,
  ) => (
    <button
      key={`${kind}-${color ?? "none"}`}
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      aria-label={label}
      title={label}
      className={`color-swatch color-swatch-${kind}`}
      data-color={color ?? undefined}
      onMouseDown={keepSelection}
      onClick={() => {
        setMenu(null);
        run();
      }}
    >
      A
    </button>
  );

  const colorMenu = (
    <div className="popover">
      <button
        type="button"
        className="toolbar-button"
        aria-label="Color"
        aria-haspopup="menu"
        aria-expanded={menu === "color"}
        onMouseDown={keepSelection}
        onClick={() => setMenu(menu === "color" ? null : "color")}
      >
        <span
          className="selection-toolbar-glyph color-trigger"
          data-color={state.textColor ?? undefined}
          data-highlight={state.highlight ?? undefined}
        >
          A
        </span>
        <ChevronDown />
      </button>
      {menu === "color" ? (
        <div className="popover-panel selection-toolbar-menu color-menu" role="menu">
          <div className="color-menu-label">Text color</div>
          <div className="color-menu-row">
            {swatch("text", null, "Default text color", state.textColor === null, () =>
              chain().unsetTextColor().run(),
            )}
            {TEXT_COLORS.map((color) =>
              swatch("text", color, `${colorName(color)} text`, state.textColor === color, () =>
                chain().setTextColor(color).run(),
              ),
            )}
          </div>
          <div className="color-menu-label">Highlight</div>
          <div className="color-menu-row">
            {swatch("highlight", null, "No highlight", state.highlight === null, () =>
              chain().unsetHighlight().run(),
            )}
            {TEXT_COLORS.map((color) =>
              swatch(
                "highlight",
                color,
                `${colorName(color)} highlight`,
                state.highlight === color,
                () => chain().setHighlight(color).run(),
              ),
            )}
          </div>
        </div>
      ) : null}
    </div>
  );

  return (
    <BubbleMenu
      editor={editor}
      className="selection-toolbar"
      role="toolbar"
      aria-label="Selection"
      options={{ placement: "top-start" }}
      shouldShow={({ editor: current, view, state: editorState }) => {
        const { selection } = editorState;
        if (selection.empty || !(selection instanceof TextSelection)) return false;
        if (selection.$from.parent.type.spec.code || selection.$to.parent.type.spec.code) {
          return false;
        }
        // A read-only view never takes focus, so the page selection says whether it is live.
        return current.isEditable
          ? current.isFocused
          : view.dom.contains(window.getSelection()?.anchorNode ?? null);
      }}
    >
      <button
        type="button"
        className="toolbar-button"
        aria-label="Comment (Cmd+Option+M)"
        onMouseDown={keepSelection}
        onClick={props.onComment}
      >
        <CommentIcon />
      </button>
      {canEdit ? (
        <>
          <span className="toolbar-separator" aria-hidden="true" />
          {dropdown(
            "style",
            "Text style",
            <span className="selection-toolbar-glyph">Aa</span>,
            TEXT_STYLES.map((style) => ({
              label: style.label,
              checked: (state.style ?? "paragraph") === style.value,
              run: () => setStyle(style.value),
            })),
          )}
          <span className="toolbar-separator" aria-hidden="true" />
          {mark(
            "Bold",
            state.bold,
            () => chain().toggleBold().run(),
            <b className="selection-toolbar-glyph">B</b>,
          )}
          {mark(
            "Italic",
            state.italic,
            () => chain().toggleItalic().run(),
            <i className="selection-toolbar-glyph">I</i>,
          )}
          {mark(
            "Underline",
            state.underline,
            () => chain().toggleUnderline().run(),
            <u className="selection-toolbar-glyph">U</u>,
          )}
          {mark(
            "Strikethrough",
            state.strike,
            () => chain().toggleStrike().run(),
            <s className="selection-toolbar-glyph">S</s>,
          )}
          {mark("Inline code", state.code, () => chain().toggleCode().run(), <CodeIcon />)}
          {colorMenu}
          <span className="toolbar-separator" aria-hidden="true" />
          {dropdown(
            "list",
            "List",
            <ListIcon />,
            LISTS.map((list) => ({
              label: list.label,
              checked: state.list === list.value,
              run: () => toggleList(list.value),
            })),
          )}
          <span className="toolbar-separator" aria-hidden="true" />
          {mark(state.link ? "Remove link" : "Link", state.link, toggleLink, <LinkIcon />)}
        </>
      ) : null}
    </BubbleMenu>
  );
}
