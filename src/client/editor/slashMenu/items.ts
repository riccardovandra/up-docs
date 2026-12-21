import type { Editor } from "@tiptap/core";

import { getInsertAction, type InsertContext } from "../../doc/toolbar/insertActions.ts";

export type SlashGroup = "basic" | "media" | "advanced";

export const SLASH_GROUPS: ReadonlyArray<{ readonly id: SlashGroup; readonly label: string }> = [
  { id: "basic", label: "Basic blocks" },
  { id: "media", label: "Media" },
  { id: "advanced", label: "Advanced" },
];

/** The glyph tiles in icons.tsx. */
export type SlashIcon =
  | "text"
  | "h1"
  | "h2"
  | "h3"
  | "bullet"
  | "numbered"
  | "todo"
  | "toggle"
  | "toggle-h1"
  | "toggle-h2"
  | "toggle-h3"
  | "quote"
  | "divider"
  | "table"
  | "image"
  | "video"
  | "upload"
  | "embed"
  | "code"
  | "diagram"
  | "mermaid"
  | "drawio"
  | "design";

export type SlashList = "bulletList" | "orderedList" | "taskList";

/**
 * One block the "/" menu inserts. `run` is called with the caret in an empty
 * block: the one the "/query" was typed in, or a new one below it when that
 * block still has text (see apply.ts).
 */
export interface SlashItem {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly group: SlashGroup;
  /** Other words that find it: markdown shorthands, Notion's names. */
  readonly aliases: ReadonlyArray<string>;
  readonly icon: SlashIcon;
  /** For list items: the list it makes. An empty item of that list stays put; others leave their list first. */
  readonly list?: SlashList;
  readonly run: (context: InsertContext) => void;
  /** False hides the item, e.g. a toolbar action this page did not register. */
  readonly available?: () => boolean;
}

const chain = (editor: Editor) => editor.chain().focus();

/** Wraps the block in a list, unless it is in one of that kind already (toggling would unwrap it). */
const list =
  (name: SlashList) =>
  ({ editor }: InsertContext) => {
    if (editor.isActive(name)) return;
    const run = chain(editor);
    (name === "bulletList"
      ? run.toggleBulletList()
      : name === "orderedList"
        ? run.toggleOrderedList()
        : run.toggleTaskList()
    ).run();
  };

/** Runs a toolbar insert action (src/client/doc/toolbar/insertActions.ts), so both insert the same block. */
const action = (id: string) => ({
  run: (context: InsertContext) => getInsertAction(id)?.run(context),
  available: () => getInsertAction(id) !== undefined,
});

const STARTER_MERMAID = "flowchart LR\n  A[Start] --> B[Finish]";

/** Every item, in menu order within its group. Add new blocks here. */
export const SLASH_ITEMS: ReadonlyArray<SlashItem> = [
  {
    id: "text",
    title: "Text",
    description: "Plain text.",
    group: "basic",
    aliases: ["paragraph", "plain", "p"],
    icon: "text",
    run: ({ editor }) => void chain(editor).setParagraph().run(),
  },
  ...([1, 2, 3] as const).map(
    (level): SlashItem => ({
      id: `heading-${level}`,
      title: `Heading ${level}`,
      description: ["Big section heading.", "Medium section heading.", "Small section heading."][
        level - 1
      ]!,
      group: "basic",
      aliases: [`h${level}`, "#".repeat(level), "title", "heading"],
      icon: `h${level}`,
      run: ({ editor }) => void chain(editor).setHeading({ level }).run(),
    }),
  ),
  {
    id: "bullet-list",
    title: "Bulleted list",
    description: "A simple bulleted list.",
    group: "basic",
    aliases: ["ul", "bullet", "unordered", "-", "*"],
    icon: "bullet",
    list: "bulletList",
    run: list("bulletList"),
  },
  {
    id: "numbered-list",
    title: "Numbered list",
    description: "A list with numbering.",
    group: "basic",
    aliases: ["ol", "ordered", "1."],
    icon: "numbered",
    list: "orderedList",
    run: list("orderedList"),
  },
  {
    id: "todo-list",
    title: "To-do list",
    description: "Track tasks with checkboxes.",
    group: "basic",
    aliases: ["todo", "checkbox", "checklist", "task", "[]"],
    icon: "todo",
    list: "taskList",
    run: list("taskList"),
  },
  {
    id: "toggle-list",
    title: "Toggle list",
    description: "Hide and show content inside.",
    group: "basic",
    aliases: ["toggle", "details", "collapse", ">>"],
    icon: "toggle",
    run: ({ editor }) => void chain(editor).setToggle().run(),
  },
  ...([1, 2, 3] as const).map(
    (level): SlashItem => ({
      id: `toggle-heading-${level}`,
      title: `Toggle heading ${level}`,
      description: "A heading that hides and shows content.",
      group: "basic",
      aliases: [`toggle h${level}`, "toggle", "collapse"],
      icon: `toggle-h${level}`,
      run: ({ editor }) => void chain(editor).setToggleHeading(level).run(),
    }),
  ),
  {
    id: "quote",
    title: "Quote",
    description: "Capture a quote.",
    group: "basic",
    aliases: ["blockquote", "citation", ">"],
    icon: "quote",
    run: ({ editor }) => {
      if (!editor.isActive("blockquote")) chain(editor).toggleBlockquote().run();
    },
  },
  {
    id: "divider",
    title: "Divider",
    description: "Visually divide blocks.",
    group: "basic",
    aliases: ["hr", "---", "separator", "line", "rule"],
    icon: "divider",
    run: ({ editor }) => void chain(editor).setHorizontalRule().run(),
  },
  {
    id: "table",
    title: "Table",
    description: "Add a table.",
    group: "basic",
    aliases: ["grid", "rows", "columns"],
    icon: "table",
    ...action("table"),
  },
  {
    id: "image",
    title: "Image",
    description: "Upload an image.",
    group: "media",
    aliases: ["picture", "photo", "img", "upload"],
    icon: "image",
    ...action("image"),
  },
  {
    id: "video",
    title: "Video",
    description: "Embed a YouTube, Loom or video link.",
    group: "media",
    aliases: ["youtube", "loom", "movie", "film"],
    icon: "video",
    ...action("video-link"),
  },
  {
    id: "video-upload",
    title: "Upload video",
    description: "Upload a video file.",
    group: "media",
    aliases: ["video file", "mp4", "movie"],
    icon: "upload",
    ...action("video-upload"),
  },
  {
    id: "embed",
    title: "Embed post",
    description: "Show a LinkedIn or X post.",
    group: "media",
    aliases: ["linkedin", "twitter", "x", "tweet", "social"],
    icon: "embed",
    ...action("embed-link"),
  },
  {
    id: "page",
    title: "Interactive Page",
    description: "Paste a Page ID or a private memory ID.",
    group: "advanced",
    aliases: ["t3-page", "memory"],
    icon: "embed",
    run: ({ editor }) => void chain(editor).setCodeBlock({language:"t3-page"}).run(),
  },
  {
    id: "code",
    title: "Code block",
    description: "Capture a code snippet.",
    group: "advanced",
    aliases: ["code", "```", "snippet", "pre"],
    icon: "code",
    run: ({ editor }) => void chain(editor).setCodeBlock().run(),
  },
  {
    id: "diagram",
    title: "Diagram",
    description: "Draw a diagram Claude can edit.",
    group: "advanced",
    aliases: ["widget", "chart", "draw", "svg"],
    icon: "diagram",
    ...action("diagram"),
  },
  {
    id: "mermaid",
    title: "Mermaid diagram",
    description: "A flowchart or diagram from text.",
    group: "advanced",
    aliases: ["flowchart", "sequence", "graph", "diagram"],
    icon: "mermaid",
    run: ({ editor }) =>
      void chain(editor)
        .insertContent({
          type: "codeBlock",
          attrs: { language: "mermaid" },
          content: [{ type: "text", text: STARTER_MERMAID }],
        })
        .run(),
  },
  {
    id: "drawio",
    title: "Draw.io diagram",
    description: "Link a diagram from the library.",
    group: "advanced",
    aliases: ["drawio", "diagrams.net", "diagram"],
    icon: "drawio",
    ...action("drawio"),
  },
  {
    id: "design",
    title: "Design",
    description: "Show a design from the library.",
    group: "advanced",
    aliases: ["mockup", "screen", "layout"],
    icon: "design",
    ...action("design"),
  },
];
