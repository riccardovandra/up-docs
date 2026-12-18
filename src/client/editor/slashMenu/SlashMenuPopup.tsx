import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";

import { IMAGE_TYPES } from "../../../shared/images.ts";
import { VIDEO_TYPES } from "../../../shared/video.ts";
import { useInsertActions, type InsertContext } from "../../doc/toolbar/insertActions.ts";
import { imageAttributes } from "../image.ts";
import { runSlashItem } from "./apply.ts";
import { SlashItemIcon } from "./icons.tsx";
import { SLASH_GROUPS, SLASH_ITEMS, type SlashItem } from "./items.ts";
import { filterSlashItems } from "./match.ts";
import { closeSlashMenu, slashMenuState } from "./plugin.ts";
import "./slashMenu.css";

// Presses keep the editor's focus, so the menu does not close on blur.
const keepFocus = (event: MouseEvent) => event.preventDefault();

function chooseFile(accept: ReadonlyArray<string>, onFile: (file: File) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept.join(",");
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) onFile(file);
  });
  input.click();
}

const VIDEO_ACCEPT = [...Object.keys(VIDEO_TYPES), ...Object.values(VIDEO_TYPES).map((ext) => `.${ext}`)];

/** A row of the menu: a group heading, or an item with its index among the items. */
type Row =
  | { readonly kind: "group"; readonly label: string }
  | { readonly kind: "item"; readonly item: SlashItem; readonly index: number };

/** With no query the items sit under their groups; a query lists them best match first. */
function menuRows(items: ReadonlyArray<SlashItem>, grouped: boolean): ReadonlyArray<Row> {
  if (!grouped) return items.map((item, index) => ({ kind: "item", item, index }));
  const rows: Array<Row> = [];
  let index = 0;
  for (const group of SLASH_GROUPS) {
    const inGroup = items.filter((item) => item.group === group.id);
    if (inGroup.length === 0) continue;
    rows.push({ kind: "group", label: group.label });
    for (const item of inGroup) rows.push({ kind: "item", item, index: index++ });
  }
  return rows;
}

/**
 * The "/" insert menu at the caret, for editors (plugin.ts tracks the query).
 * Arrow keys move, Enter or Tab or a click inserts, Escape closes. Image and
 * video uploads go through the same paths as a pasted file.
 */
export function SlashMenuPopup(props: {
  readonly editor: Editor;
  readonly uploadImage: (file: File) => Promise<string>;
  readonly onUploadError: (error: unknown) => void;
  readonly onVideoFile: (file: File, at: number | null) => void;
}) {
  const { editor } = props;
  const slash = useEditorState({
    editor,
    selector: ({ editor: current }) => (current.isEditable ? slashMenuState(current.state) : null),
  });
  // Page actions (Draw.io, Design) come and go; re-list when they do.
  const actions = useInsertActions();
  const available = useMemo(
    () => SLASH_ITEMS.filter((item) => item.available?.() ?? true),
    // `available()` reads the registry, which `actions` follows.
    [actions],
  );
  const items = useMemo(
    () => (slash ? filterSlashItems(available, slash.query) : []),
    [available, slash],
  );
  const grouped = (slash?.query.trim() ?? "") === "";
  const rows = useMemo(() => menuRows(items, grouped), [items, grouped]);
  const ordered = useMemo(
    () => rows.flatMap((row) => (row.kind === "item" ? [row.item] : [])),
    [rows],
  );

  const [active, setActive] = useState(0);
  const query = slash?.query;
  useEffect(() => setActive(0), [query]);
  const activeIndex = Math.min(active, Math.max(0, ordered.length - 1));

  const latest = useRef(props);
  latest.current = props;
  const context = useMemo<Omit<InsertContext, "editor">>(
    () => ({
      pickImage: () =>
        chooseFile(Object.keys(IMAGE_TYPES), (file) => {
          void latest.current.uploadImage(file).then((src) => {
            if (editor.isDestroyed) return;
            editor
              .chain()
              .focus()
              .insertContent({ type: "image", attrs: imageAttributes(src, file) })
              .run();
          }, latest.current.onUploadError);
        }),
      pickVideo: () => chooseFile(VIDEO_ACCEPT, (file) => latest.current.onVideoFile(file, null)),
    }),
    [editor],
  );

  const choose = (item: SlashItem | undefined) => {
    const current = slashMenuState(editor.state);
    if (!item || !current) return;
    runSlashItem(editor, item, current, context);
  };

  // Keys reach the menu through the plugin, so the caret stays in the text.
  const keys = useRef<(event: KeyboardEvent) => boolean>(() => false);
  keys.current = (event) => {
    if (event.isComposing) return false;
    // Shift+Enter, Shift+Tab and shortcuts keep their own meaning.
    if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (ordered.length === 0) return false;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((activeIndex + step + ordered.length) % ordered.length);
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      if (ordered.length === 0) {
        // Nothing to insert: the key does what it would have done.
        closeSlashMenu(editor.view);
        return false;
      }
      choose(ordered[activeIndex]);
      return true;
    }
    return false;
  };
  useEffect(() => {
    const storage = editor.storage.slashMenu;
    const handler = (event: KeyboardEvent) => keys.current(event);
    storage.onKeyDown = handler;
    return () => {
      if (storage.onKeyDown === handler) storage.onKeyDown = null;
    };
  }, [editor]);

  const menuRef = useRef<HTMLDivElement>(null);
  const from = slash?.from ?? null;
  // Under the "/", or above it when there is more room there; inside the window.
  const place = useRef<() => void>(() => undefined);
  place.current = () => {
    const menu = menuRef.current;
    if (!menu || from === null || editor.isDestroyed) return;
    let caret: { top: number; bottom: number; left: number };
    try {
      caret = editor.view.coordsAtPos(from);
    } catch {
      return;
    }
    const gap = 6;
    const margin = 8;
    const { offsetHeight: height, offsetWidth: width } = menu;
    const below = window.innerHeight - caret.bottom - gap - margin;
    const above = caret.top - gap - margin;
    const top =
      below < height && above > below
        ? Math.max(margin, caret.top - gap - height)
        : caret.bottom + gap;
    menu.style.top = `${top}px`;
    menu.style.left = `${Math.max(margin, Math.min(caret.left, window.innerWidth - width - margin))}px`;
  };
  useLayoutEffect(() => place.current());
  useEffect(() => {
    if (from === null) return;
    const update = () => place.current();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [from]);

  const activeItem = ordered[activeIndex];
  useLayoutEffect(() => {
    if (!activeItem) return;
    menuRef.current
      ?.querySelector(`[data-slash-item="${activeItem.id}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeItem]);

  if (!slash) return null;
  return createPortal(
    <div
      ref={menuRef}
      className="slash-menu"
      role="listbox"
      aria-label="Insert block"
      onMouseDown={keepFocus}
    >
      {rows.length === 0 ? <div className="slash-menu-empty">No results</div> : null}
      {rows.map((row) =>
        row.kind === "group" ? (
          <div key={`group-${row.label}`} className="slash-menu-group" role="presentation">
            {row.label}
          </div>
        ) : (
          <button
            key={row.item.id}
            type="button"
            role="option"
            aria-selected={row.index === activeIndex}
            data-slash-item={row.item.id}
            className="slash-menu-item"
            onMouseDown={keepFocus}
            onMouseMove={() => {
              if (row.index !== activeIndex) setActive(row.index);
            }}
            onClick={() => choose(row.item)}
          >
            <SlashItemIcon icon={row.item.icon} />
            <span className="slash-menu-text">
              <span className="slash-menu-title">{row.item.title}</span>
              <span className="slash-menu-description">{row.item.description}</span>
            </span>
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
