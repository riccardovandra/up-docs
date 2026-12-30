import { useCallback, useEffect, useState } from "react";

import { publicDocPath } from "../../shared/publicLinks.ts";
import { api, ApiError } from "../api.ts";
import { sheetPath, sheetsApi } from "../sheets/sheetsApi.ts";
import { LoginPage } from "./LoginPage.tsx";

const ERRORS: Readonly<Record<string, string>> = {
  not_found: "This link no longer allows editing.",
  link_blocked: "The owner has removed your access to edit this sheet.",
  link_full: "Too many people are editing by this link. Ask the owner to add you as an editor.",
};

/** `/p/<token>/edit`: confirms who the visitor is, joins them, and opens the sheet to edit. */
export function LinkEditPage(props: { readonly token: string }) {
  const { token } = props;
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const join = useCallback(async () => {
    try {
      const { sheetId } = await sheetsApi.join(token);
      window.location.replace(sheetPath(sheetId));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) return setSignedOut(true);
      const code = cause instanceof ApiError ? cause.body.error : undefined;
      setError((code && ERRORS[code]) || "Could not open the sheet. Reload to try again.");
    }
  }, [token]);

  useEffect(() => {
    document.title = "Edit sheet";
    api.me().then(
      () => join(),
      (cause) =>
        cause instanceof ApiError && cause.status === 401
          ? setSignedOut(true)
          : setError("Could not reach the server. Reload to try again."),
    );
  }, [join]);

  if (error) {
    return (
      <div className="public-doc-missing">
        <h1>You cannot edit this sheet</h1>
        <p>{error}</p>
        <a href={publicDocPath(token)}>Back to the link</a>
      </div>
    );
  }
  if (!signedOut) return null;
  return (
    <LoginPage
      link={token}
      onSignedIn={() => {
        setSignedOut(false);
        void join();
      }}
    />
  );
}
