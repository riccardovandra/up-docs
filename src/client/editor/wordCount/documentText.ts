import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import { hidesSource } from "../codeBlock.ts";
import { countText, type TextCounts } from "./count.ts";

/**
 * The readable text of a document, or of the range `from` to `to`: one line
 * per block, without markdown syntax. Diagrams, embeds and other blocks shown
 * as something other than their source are left out; ordinary code blocks
 * count, as they read as text.
 */
export function documentText(
  doc: ProseMirrorNode,
  from = 0,
  to = doc.content.size,
): string {
  let text = "";
  let separated = true;
  const breakLine = () => {
    if (!separated) text += "\n";
    separated = true;
  };
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === "codeBlock" && hidesSource(node)) {
      breakLine();
      return false;
    }
    if (node.isText) {
      const value = node.text ?? "";
      text += value.slice(Math.max(0, from - pos), Math.max(0, to - pos));
      separated = false;
      return false;
    }
    if (node.isBlock) breakLine();
    else if (node.type.name === "hardBreak") breakLine();
    return true;
  });
  return text;
}

/** Counts for a whole document, or for the range `from` to `to`. */
export function countDocument(
  doc: ProseMirrorNode,
  from?: number,
  to?: number,
): TextCounts {
  return countText(documentText(doc, from, to));
}
