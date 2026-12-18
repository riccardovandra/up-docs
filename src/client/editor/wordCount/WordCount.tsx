import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { useEffect, useState } from "react";

import type { TextCounts } from "./count.ts";
import { countDocument } from "./documentText.ts";
import {
  isWordCountShortcut,
  setWordCountVisible,
  toggleWordCountVisible,
  useWordCountVisible,
} from "./preference.ts";
import "./wordCount.css";

interface Counts {
  readonly doc: TextCounts;
  /** Counts of the selected text; null when nothing is selected. */
  readonly selection: TextCounts | null;
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const SHORTCUT = isMac ? "⌘⇧C" : "Ctrl+Shift+C";

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);
const format = (count: number) => count.toLocaleString();

/** "1,204 words · 7,021 characters", or "12 of 1,204 words · …" with a selection. */
export function countsLabel(counts: Counts): string {
  const { doc, selection } = counts;
  const part = (selected: number | undefined, total: number, one: string, many: string) =>
    selected === undefined
      ? `${format(total)} ${plural(total, one, many)}`
      : `${format(selected)} of ${format(total)} ${plural(total, one, many)}`;
  return [
    part(selection?.words, doc.words, "word", "words"),
    part(selection?.characters, doc.characters, "character", "characters"),
  ].join(" · ");
}

/** Live counts for the editor's document and selection, recounted once per frame at most. */
function useCounts(editor: Editor): Counts | null {
  const [counts, setCounts] = useState<Counts | null>(null);
  useEffect(() => {
    let frame = 0;
    let lastDoc: ProseMirrorNode | null = null;
    let docCounts: TextCounts = { words: 0, characters: 0 };
    const recount = () => {
      frame = 0;
      if (editor.isDestroyed) return;
      const { doc, selection } = editor.state;
      if (doc !== lastDoc) {
        lastDoc = doc;
        docCounts = countDocument(doc);
      }
      const selected = selection.empty ? null : countDocument(doc, selection.from, selection.to);
      setCounts((previous) => {
        const next = {
          doc: docCounts,
          selection: selected && selected.characters > 0 ? selected : null,
        };
        return previous && countsLabel(previous) === countsLabel(next) ? previous : next;
      });
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(recount);
    };
    recount();
    editor.on("transaction", schedule);
    return () => {
      editor.off("transaction", schedule);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [editor]);
  return counts;
}

function Counter(props: { readonly editor: Editor }) {
  const counts = useCounts(props.editor);
  if (!counts) return null;
  return (
    <div className="word-count" role="status" aria-live="off">
      <span className="word-count-text">{countsLabel(counts)}</span>
      <button
        type="button"
        className="word-count-hide"
        aria-label="Hide word count"
        title={`Hide word count (${SHORTCUT})`}
        onClick={() => setWordCountVisible(false)}
      >
        ×
      </button>
    </div>
  );
}

/**
 * The current tab's word and character counts, pinned to the bottom right of
 * the window. Renders nothing while hidden. Also listens for the show/hide
 * shortcut, so mount it once per doc page.
 */
export function WordCount(props: { readonly editor: Editor | null }) {
  const visible = useWordCountVisible();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || !isWordCountShortcut(event)) return;
      event.preventDefault();
      toggleWordCountVisible();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!visible || !props.editor) return null;
  return <Counter editor={props.editor} />;
}

/** "Word count" in the doc toolbar, shown only while the counter is hidden, to bring it back. */
export function WordCountToggle() {
  const visible = useWordCountVisible();
  if (visible) return null;
  return (
    <button
      type="button"
      className="word-count-show"
      title={`Show word count (${SHORTCUT})`}
      onClick={() => setWordCountVisible(true)}
    >
      Word count
    </button>
  );
}
