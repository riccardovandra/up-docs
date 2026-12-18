import { useSyncExternalStore } from "react";

/** localStorage key for whether the word counter shows. Absent means shown. */
export const WORD_COUNT_KEY = "docs-cloud:word-count";

type Store = Pick<Storage, "getItem" | "setItem">;

/** Whether the counter shows: true unless "hidden" is stored. Storage errors read as shown. */
export function readWordCountVisible(storage: Pick<Storage, "getItem"> | null): boolean {
  try {
    return storage?.getItem(WORD_COUNT_KEY) !== "hidden";
  } catch {
    return true;
  }
}

export function writeWordCountVisible(
  storage: Pick<Storage, "setItem"> | null,
  visible: boolean,
): void {
  try {
    storage?.setItem(WORD_COUNT_KEY, visible ? "shown" : "hidden");
  } catch {
    // Private modes can refuse storage; the choice still applies until reload.
  }
}

/** Cmd+Shift+C on a Mac, Ctrl+Shift+C elsewhere (either is accepted), as in Google Docs. */
export function isWordCountShortcut(
  event: Pick<KeyboardEvent, "code" | "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
): boolean {
  const isC = event.code === "KeyC" || event.key.toLowerCase() === "c";
  return isC && event.shiftKey && !event.altKey && (event.metaKey || event.ctrlKey);
}

const localStore = (): Store | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

let visible: boolean | null = null;
const listeners = new Set<() => void>();

const current = () => (visible ??= readWordCountVisible(localStore()));

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Follow the choice made in another browser tab.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== WORD_COUNT_KEY) return;
    visible = readWordCountVisible(localStore());
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function setWordCountVisible(next: boolean): void {
  visible = next;
  writeWordCountVisible(localStore(), next);
  for (const listener of listeners) listener();
}

export function toggleWordCountVisible(): void {
  setWordCountVisible(!current());
}

/** Whether the word counter shows, shared by every component on the page. */
export function useWordCountVisible(): boolean {
  return useSyncExternalStore(subscribe, current, () => true);
}
