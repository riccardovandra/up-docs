import { useState, type FormEvent } from "react";
import {
  MAX_PAGE_BYTES,
  MAX_PAGE_TITLE_LENGTH,
} from "../../shared/htmlPages.ts";
import { request } from "../api.ts";

import { artifactIdFromLink } from "../../shared/claudeArtifacts.ts";

/** Also works when a Claude account can't be read by the local sync process. */
export function ArtifactImport({
  onImported,
}: {
  readonly onImported: () => void;
}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const url = String(data.get("url")).split(/[?#]/)[0]!;
    const artifactId = artifactIdFromLink(url);
    const file = data.get("file");
    if (!artifactId) return setMessage("Enter a Claude artifact link.");
    if (!(file instanceof File) || !file.size || file.size > MAX_PAGE_BYTES)
      return setMessage("Choose an HTML file up to 5 MB.");
    setBusy(true);
    setMessage("");
    try {
      const result = await request<{ changed: boolean }>(
        "POST",
        "/api/claude-artifacts",
        {
          account: String(data.get("account")).toLowerCase(),
          url,
          artifactId,
          title: data.get("title"),
          html: await file.text(),
        },
      );
      setMessage(result.changed ? "Artifact saved." : "Already up to date.");
      form.reset();
      onImported();
    } catch {
      setMessage("Import failed. Check the HTML file and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="artifact-import">
      <summary>Import an HTML export</summary>
      <p className="muted">
        Use the same account and link to update a page. Anyone you shared that
        page with will see the update.
      </p>
      <form onSubmit={submit}>
        <label>
          Account
          <input
            name="account"
            required
            maxLength={64}
            pattern="[a-zA-Z0-9_\-]+"
            placeholder="work"
          />
        </label>
        <label>
          Title
          <input name="title" required maxLength={MAX_PAGE_TITLE_LENGTH} />
        </label>
        <label>
          Claude artifact link
          <input name="url" type="url" required />
        </label>
        <label>
          HTML file
          <input name="file" type="file" accept=".html,.htm" required />
        </label>
        <button className="button" disabled={busy}>
          {busy ? "Importing…" : "Import"}
        </button>
      </form>
      <p role="status">{message}</p>
    </details>
  );
}
