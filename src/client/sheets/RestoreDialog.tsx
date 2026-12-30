import { useEffect, useRef, useState } from "react";

import type { RestorePoint } from "../../shared/sheetLinks.ts";
import { sheetsApi } from "./sheetsApi.ts";

const when = (at: number) =>
  new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const reasonText = (point: RestorePoint) =>
  point.reason === "restore"
    ? "Before an earlier version was restored"
    : point.reason === "agent"
      ? "Before changes by an agent"
      : `Before changes by link${point.email ? `, by ${point.email}` : ""}`;

/** The owner's way back: the sheet as it was before link editors' or agents' changes. */
export function RestoreDialog(props: { readonly sheetId: string; readonly onClose: () => void }) {
  const { sheetId } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const [points, setPoints] = useState<ReadonlyArray<RestorePoint> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
    let live = true;
    sheetsApi.restorePoints(sheetId).then(
      (result) => live && setPoints(result.points),
      () => live && setError("Could not load earlier versions. Close and try again."),
    );
    return () => {
      live = false;
    };
  }, [sheetId]);

  const restore = async (point: RestorePoint) => {
    const sure = window.confirm(
      `Restore the whole sheet to ${when(point.createdAt)}? Later changes by everyone are replaced. The current version is saved here first.`,
    );
    if (!sure) return;
    setBusy(true);
    setError(null);
    try {
      await sheetsApi.restore(sheetId, point.id);
      dialog.current?.close();
    } catch {
      setError("Could not restore the sheet. Try again.");
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} className="title-dialog" onClose={props.onClose}>
      <h2>Earlier versions</h2>
      <p className="muted">
        Saved before people edit by link and before agents edit, at most every 10 minutes. Kept for
        30 days.
      </p>
      {points?.length === 0 ? <p>No earlier versions yet.</p> : null}
      {points && points.length > 0 ? (
        <ul className="sheet-restore-list">
          {points.map((point) => (
            <li key={point.id}>
              <span>
                {when(point.createdAt)}
                <span className="muted">{reasonText(point)}</span>
              </span>
              <button
                type="button"
                className="button secondary small"
                disabled={busy}
                aria-label={`Restore ${when(point.createdAt)}`}
                onClick={() => void restore(point)}
              >
                Restore
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="title-dialog-actions">
        <button type="button" className="button secondary" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </div>
    </dialog>
  );
}
