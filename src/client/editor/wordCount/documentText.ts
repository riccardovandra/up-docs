import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Selection } from "@tiptap/pm/state";

import { cellText, parseTable } from "../../../shared/table.ts";
import { hidesSource } from "../codeBlock.ts";
import { isTableNode } from "../table/TableView.ts";
import { countText, type TextCounts } from "./count.ts";

interface Output {
  text: string;
  /** True at the start, and right after a line break. */
  separated: boolean;
}

const breakLine = (out: Output) => {
  if (!out.separated) out.text += "\n";
  out.separated = true;
};

const tableTexts = new WeakMap<ProseMirrorNode, string>();

/** A rich table's column names and cell text, one per line; its JSON source is not prose. */
function richTableText(node: ProseMirrorNode): string {
  let text = tableTexts.get(node);
  if (text === undefined) {
    const parsed = parseTable(node.textContent);
    text = parsed.ok
      ? [
          ...parsed.table.columns.map((column) => column.name),
          ...parsed.table.rows.flatMap((row) =>
            parsed.table.columns.map((column) => cellText(row.cells[column.id])),
          ),
        ]
          .filter((line) => line !== "")
          .join("\n")
      : "";
    tableTexts.set(node, text);
  }
  return text;
}

/** Adds `node`, which starts at `pos`, clipped to `from`..`to`. */
function visit(node: ProseMirrorNode, pos: number, from: number, to: number, out: Output): void {
  if (node.isText) {
    out.text += (node.text ?? "").slice(Math.max(0, from - pos), Math.max(0, to - pos));
    out.separated = false;
    return;
  }
  if (isTableNode(node)) {
    breakLine(out);
    const text = richTableText(node);
    if (text) {
      out.text += text;
      out.separated = false;
    }
    return;
  }
  // Diagrams, embeds and other blocks drawn from their source.
  if (node.type.name === "codeBlock" && hidesSource(node)) {
    breakLine(out);
    return;
  }
  // Blocks, hard breaks and inline atoms such as images all part words.
  if (node.isBlock || node.isLeaf) breakLine(out);
  visitChildren(node, pos + 1, from, to, out);
}

function visitChildren(
  parent: ProseMirrorNode,
  contentStart: number,
  from: number,
  to: number,
  out: Output,
): void {
  parent.forEach((child, offset) => {
    const start = contentStart + offset;
    if (start < to && start + child.nodeSize > from) visit(child, start, from, to, out);
  });
}

/**
 * The readable text of a document, or of the range `from` to `to`: one line
 * per block, without markdown syntax. Diagrams, embeds and other blocks shown
 * as something other than their source are left out; rich tables give their
 * cell text; ordinary code blocks count, as they read as text.
 */
export function documentText(doc: ProseMirrorNode, from = 0, to = doc.content.size): string {
  const out: Output = { text: "", separated: true };
  visitChildren(doc, 0, from, to, out);
  return out.text;
}

const blockCounts = new WeakMap<ProseMirrorNode, TextCounts>();

/** Counts of one top-level block, kept while the block is unchanged. */
function countBlock(node: ProseMirrorNode): TextCounts {
  let counts = blockCounts.get(node);
  if (!counts) {
    const out: Output = { text: "", separated: true };
    visit(node, 0, 0, node.nodeSize, out);
    counts = countText(out.text);
    blockCounts.set(node, counts);
  }
  return counts;
}

/**
 * Counts for a whole document, or for the range `from` to `to`. A whole
 * document is summed block by block: blocks are immutable, so an edit
 * recounts only the blocks it changed.
 */
export function countDocument(doc: ProseMirrorNode, from?: number, to?: number): TextCounts {
  if (from !== undefined || to !== undefined) return countText(documentText(doc, from, to));
  let words = 0;
  let characters = 0;
  doc.forEach((child) => {
    const counts = countBlock(child);
    words += counts.words;
    characters += counts.characters;
  });
  return { words, characters };
}

/** Counts for what a selection covers: every range of it, so a table cell selection counts only its cells. */
export function countSelection(doc: ProseMirrorNode, selection: Selection): TextCounts {
  return countText(
    selection.ranges
      .map((range) => documentText(doc, range.$from.pos, range.$to.pos))
      .join("\n"),
  );
}
