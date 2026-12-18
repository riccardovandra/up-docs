import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";

import { DocsCodeBlock } from "./codeBlock.ts";
import { DrawioSupport, type DrawioSupportOptions } from "./drawio/drawioSupport.ts";
import { EmbedSupport, type EmbedSupportOptions } from "./embed/embedSupport.ts";
import { HeadingFold } from "./headingFold.ts";
import { DocImage, type DocImageOptions, DocParagraph } from "./image.ts";
import { LinkClick } from "./linkClick.ts";
import { LinkPaste } from "./linkPaste.ts";
import { TableBreakout } from "./table/plainTableBreakout.ts";
import { DocTable, MIN_COLUMN_WIDTH, TableWidths } from "./table/plainTableMarkdown.ts";
import { TabLinks } from "./tabLinks.ts";
import { SlashMenu } from "./slashMenu/plugin.ts";
import { HighlightMark, TextColorMark } from "./textColor.ts";
import { ToggleExtensions } from "./toggle/index.ts";
import { VideoDrop, type VideoDropOptions } from "./video/videoDrop.ts";

/**
 * The editor's whole extension list. Every extension must round-trip through
 * markdown, since tabs are stored and served to agents as markdown (diagrams
 * are ```mermaid fenced code blocks).
 */
export const createEditorExtensions = (
  images: DocImageOptions = { upload: null, onUploadError: () => undefined },
  videos: VideoDropOptions = { onFiles: null },
  embeds: EmbedSupportOptions = { load: null },
  drawio: DrawioSupportOptions = { context: () => null },
) => [
  StarterKit.configure({ link: { openOnClick: false }, codeBlock: false, paragraph: false }),
  DocParagraph,
  TextColorMark,
  HighlightMark,
  DocsCodeBlock,
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit.configure({ table: false }),
  DocTable.configure({ resizable: true, cellMinWidth: MIN_COLUMN_WIDTH }),
  TableWidths,
  TableBreakout,
  ...ToggleExtensions,
  DocImage.configure(images),
  VideoDrop.configure(videos),
  EmbedSupport.configure(embeds),
  DrawioSupport.configure(drawio),
  HeadingFold,
  LinkClick,
  LinkPaste,
  TabLinks,
  SlashMenu,
  Markdown,
];
