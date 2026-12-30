import { useEffect, useState } from "react";

import type { PublicKind, PublicLink } from "../../shared/publicLinks.ts";
import { LINK_LIMITS, type LinkEditor } from "../../shared/sheetLinks.ts";
import { api, ApiError, type PublicTarget } from "../api.ts";
import { sheetsApi } from "../sheets/sheetsApi.ts";

const failure = (cause: unknown) =>
  cause instanceof ApiError && cause.body.error === "session_required"
    ? "Public links can be changed only from the browser, signed in."
    : cause instanceof ApiError && cause.body.error === "email_not_configured"
    ? "Editing by link needs email, so people can confirm who they are. Set up email first."
    : "That did not work. Try again.";

/** What a visitor sees, and what stays private, per kind of item. */
const WORDS: Readonly<Record<PublicKind, { readonly noun: string; readonly sees: string }>> = {
  doc: {
    noun: "doc",
    sees: "can read every tab of this doc, without signing in. Comments and people stay private.",
  },
  diagram: {
    noun: "diagram",
    sees: "can view every page of this diagram as a picture, without signing in. Its source, comments and people stay private.",
  },
  sheet: {
    noun: "sheet",
    sees: "can read every tab of this sheet, without signing in. People stay private.",
  },
  page: {
    noun: "page",
    sees: "can open the latest version of this page, without signing in. Earlier versions and people stay private.",
  },
};

/** Kept mounted across Share and Export so both copy the same URL. Null: it cannot have one. */
export function usePublicLink(target: PublicTarget | null, isOwner: boolean) {
  const kind = target?.kind ?? null;
  const id = target?.id ?? "";
  const owner = isOwner && kind !== null;
  const [link, setLink] = useState<PublicLink | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setLink(undefined);
    setError(null);
    if (!owner || kind === null) return;
    let live = true;
    api.publicLink({ kind, id }).then(
      (result) => live && setLink(result.link),
      (cause: unknown) => {
        if (!live) return;

        setError(failure(cause));
      },
    );
    return () => {
      live = false;
    };
  }, [kind, id, owner, attempt]);

  const run = async (call: () => Promise<{ link: PublicLink | null }>) => {
    if (busy) return;
    setBusy(true);
    setError(null);

    try {
      setLink((await call()).link);
    } catch (cause) {
      setLink(undefined);
      setError(failure(cause));
    } finally {
      setBusy(false);
    }
  };

  return {
    link: owner ? link : null,
    busy,
    error,
    run,
    retry: () => setAttempt((value) => value + 1),
  };
}

export function PublicLinkSection(props: {
  readonly target: PublicTarget;
  readonly state: ReturnType<typeof usePublicLink>;
}) {
  const { kind, id } = props.target;
  const words = WORDS[kind];
  const { link, busy, error, run } = props.state;
  return (
    <section className="share-public">
      <h3 className="share-section-label">Anyone with the link</h3>
      {link === undefined ? (
        error ? null : (
          <p className="muted share-status">Checking access…</p>
        )
      ) : link === null ? (
        <div className="share-public-row">
          <span className="muted">Off. Only people with access can open this {words.noun}.</span>
          <button
            type="button"
            className="button secondary small"
            disabled={busy}
            onClick={() => void run(() => api.createPublicLink({ kind, id }))}
          >
            Create public link
          </button>
        </div>
      ) : (
        <>
          <p className="share-public-warning">Anyone with this link {words.sees}</p>
          {kind === "sheet" ? (
            <label className="share-public-access">
              Link access
              <select
                className="share-input"
                disabled={busy}
                value={link.access}
                onChange={(event) => {
                  const access = event.target.value === "edit" ? "edit" : "view";
                  void run(() => api.setPublicLinkAccess({ kind, id }, access));
                }}
              >
                <option value="view">Can view</option>
                <option value="edit">Can edit</option>
              </select>
            </label>
          ) : null}
          {link.access === "edit" ? <LinkEditors sheetId={id} /> : null}
          <p className="share-email-link share-public-url">{link.url}</p>
          <div className="share-public-actions">
            <button
              type="button"
              className="button secondary small"
              disabled={busy}
              title="Make a new link. The current one stops working."
              onClick={() => void run(() => api.createPublicLink({ kind, id }))}
            >
              Reset link
            </button>
            <button
              type="button"
              className="button secondary small"
              disabled={busy}
              onClick={() => void run(() => api.removePublicLink({ kind, id }))}
            >
              Turn off
            </button>
          </div>
        </>
      )}
      {error ? (
        <p className="share-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** What editing by link means, and who does it, each with a way to stop them. */
function LinkEditors(props: { readonly sheetId: string }) {
  const { sheetId } = props;
  const [editors, setEditors] = useState<ReadonlyArray<LinkEditor> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    sheetsApi.linkEditors(sheetId).then(
      (result) => live && setEditors(result.editors),
      () => live && setError("Could not load who edits by link."),
    );
    return () => {
      live = false;
    };
  }, [sheetId]);

  const remove = async (editor: LinkEditor) => {
    setBusy(true);
    setError(null);
    try {
      setEditors((await sheetsApi.removeLinkEditor(sheetId, editor.userId)).editors);
    } catch {
      setError("That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="share-public-warning">
        To edit, a person confirms their email. They can change up to{" "}
        {LINK_LIMITS.cellsPerDay.toLocaleString()} cells a day, and cannot delete tabs, rows or
        columns with content. Agents get no access from this link. You can go back with Earlier
        versions.
      </p>
      {editors && editors.length > 0 ? (
        <ul className="share-link-editors" aria-label="People editing by link">
          {editors.map((editor) => (
            <li key={editor.userId}>
              <span>
                {editor.email}
                {editor.lastEditAt === null ? <span className="muted"> · no changes yet</span> : null}
              </span>
              <button
                type="button"
                className="link-button"
                disabled={busy}
                aria-label={`Remove ${editor.email}`}
                onClick={() => void remove(editor)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p className="share-error" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}
