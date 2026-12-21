import { useEffect, useRef, useState } from "react";
import { layoutFrom } from "../../shared/pageMemory.ts";

// Only validated plain text is used for the standalone, unsaved HTML preview.
export function checklistFile(title: string, lines: string, theme: string): File | null {
  const fields = lines
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((label, i) => ({ key: "task" + (i + 1), type: "boolean", label }));
  const data = { title: title.trim(), theme, sections: [{ title: "Checklist", fields }] };
  const envelope = "<!doctype html>\n<!--up-memory-v1 " + JSON.stringify(data) + "-->";
  if (!layoutFrom(envelope)) return null;
  const html =
    envelope +
    '\n<meta charset="utf-8"><style>body{font:18px/1.6 system-ui;margin:6%}label{display:block}</style><h1>' +
    data.title +
    "</h1><p>Preview only. In a document, use /page and paste a fresh memory ID to save private progress.</p>" +
    fields.map((f) => '<label><input type="checkbox"> ' + f.label + "</label>").join("\n");
  return new File([html], data.title + ".html", { type: "text/html" });
}

export function ChecklistDialog({
  create,
  close,
}: {
  create: (file: File) => Promise<void>;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState("");
  const [lines, setLines] = useState("");
  const [theme, setTheme] = useState("forest");
  const file = checklistFile(title, lines, theme);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="title-dialog" onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (file) {
            close();
            void create(file);
          }
        }}
      >
        <h2>New checklist</h2>
        <p className="muted">
          Use one task per line, up to 64. Use plain words and numbers, up to 80 characters per
          title or task. Anyone with Page access can see the prompts.
        </p>
        <input
          aria-label="Checklist title"
          placeholder="Checklist title"
          autoFocus
          maxLength={80}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <textarea
          aria-label="Tasks"
          placeholder="One task per line"
          rows={6}
          value={lines}
          maxLength={6000}
          onChange={(e) => setLines(e.target.value)}
        />
        <select aria-label="Theme" value={theme} onChange={(e) => setTheme(e.target.value)}>
          <option value="forest">Forest</option>
          <option value="ocean">Ocean</option>
          <option value="plum">Plum</option>
        </select>
        {title && lines && !file && (
          <p role="alert">Check task count, length and punctuation. Avoid symbols and markup.</p>
        )}
        <div className="title-dialog-actions">
          <button type="button" className="button secondary" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={!file}>
            Create Page
          </button>
        </div>
      </form>
    </dialog>
  );
}
