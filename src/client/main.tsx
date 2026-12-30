import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";
import { isEmbedded, startEmbedBridge } from "./embedBridge.ts";
import { startOpenTabs } from "./OpenTabsStrip.tsx";
import "./styles.css";
import { startTheme } from "./theme.ts";
import { isPublicToken } from "../shared/publicLinks.ts";

const PublicLinkPage = lazy(() =>
  import("./pages/PublicLinkPage.tsx").then((module) => ({ default: module.PublicLinkPage })),
);

const LinkEditPage = lazy(() =>
  import("./pages/LinkEditPage.tsx").then((module) => ({ default: module.LinkEditPage })),
);

/** The token of a public link's page (`/p/<token>`), or null for every other page. */
function publicToken(pathname: string): string | null {
  const match = /^\/p\/([^/]+)\/?$/.exec(pathname);
  return match && isPublicToken(match[1]!) ? match[1]! : null;
}

startTheme({ embedded: isEmbedded() });
startEmbedBridge();
// A public link's page stands apart from the app: no sign-in check, no
// library, no account. It never calls the signed-in API.
const token = publicToken(window.location.pathname);
// Editing by link does sign in: a page of its own, so the read-only one never does.
const editToken = publicToken(window.location.pathname.replace(/\/edit\/?$/, ""));
const editing = token === null && editToken !== null;

// Open-doc tabs are a T3 Code feature; the standalone site keeps one doc per browser tab.
if (isEmbedded() && token === null && !editing) startOpenTabs();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {token !== null ? (
      <Suspense fallback={null}>
        <PublicLinkPage token={token} />
      </Suspense>
    ) : editing ? (
      <Suspense fallback={null}>
        <LinkEditPage token={editToken} />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
