// Nothing pushes a page's new versions to an open view, so the view asks: on a
// slow timer while it can be seen, and when the window or the tab comes back.
// An agent that uploads a version or a page then shows up without a reload.

import { useEffect, useRef } from "react";

/** How often a view that can be seen asks. */
export const PAGE_REFRESH_MS = 20_000;
/** A tab coming back sends focus and visibility together: one re-read answers both. */
const WAKE_GAP_MS = 2_000;

/**
 * The version to show after a re-read. Someone on the newest version follows a
 * newer one; someone on an older version stays where they are.
 */
export function nextShownVersion(
  shown: number | null,
  previousLatest: number | null,
  latest: number,
): number {
  if (shown === null || shown === previousLatest) return latest;
  return shown;
}

/** Calls `reread` on the timer while the page can be seen, and when it comes back. */
export function useRereadWhileVisible(reread: () => void): void {
  const latest = useRef(reread);
  latest.current = reread;

  useEffect(() => {
    let lastAt = Date.now();
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastAt < WAKE_GAP_MS) return;
      lastAt = Date.now();
      latest.current();
    };
    const timer = setInterval(wake, PAGE_REFRESH_MS);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    };
  }, []);
}
