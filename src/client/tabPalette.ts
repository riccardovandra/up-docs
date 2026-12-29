import { openTabKind, type OpenTab, type OpenTabKind } from "./openTabs.ts";

/** Something the tab palette can open: a doc, diagram, sheet or plan. */
export interface PaletteTarget {
  readonly key: string;
  readonly path: string;
  readonly title: string;
  readonly kind: OpenTabKind;
  /** The project's name, or null for none. */
  readonly projectName: string | null;
  /** Whether it is in the panel's project. */
  readonly here: boolean;
}

export interface PaletteEntry extends PaletteTarget {
  readonly state: "pinned" | "open" | null;
}

export const PALETTE_LIMIT = 50;

/**
 * What the palette lists for `query`. Empty: pinned tabs, then open tabs, then
 * the rest of this project. Otherwise every title containing the query, this
 * project's first. Open and pinned tabs come first in both, and each target
 * shows once.
 */
export function paletteEntries(
  query: string,
  pinned: ReadonlyArray<OpenTab>,
  open: ReadonlyArray<OpenTab>,
  targets: ReadonlyArray<PaletteTarget>,
): ReadonlyArray<PaletteEntry> {
  const needle = query.trim().toLowerCase();
  const byKey = new Map(targets.map((target) => [target.key, target]));
  const fromTab = (tab: OpenTab, state: "pinned" | "open"): PaletteEntry => {
    const target = byKey.get(tab.key);
    return {
      key: tab.key,
      path: tab.path,
      title: target?.title ?? tab.title,
      kind: target?.kind ?? openTabKind(tab.key),
      projectName: target?.projectName ?? null,
      here: target?.here ?? true,
      state,
    };
  };
  const seen = new Set<string>();
  const entries: Array<PaletteEntry> = [];
  const add = (entry: PaletteEntry) => {
    if (seen.has(entry.key)) return;
    if (needle && !entry.title.toLowerCase().includes(needle)) return;
    seen.add(entry.key);
    entries.push(entry);
  };
  for (const tab of pinned) add(fromTab(tab, "pinned"));
  for (const tab of open) add(fromTab(tab, "open"));
  const rest = needle
    ? [...targets].sort((a, b) => Number(b.here) - Number(a.here))
    : targets.filter((target) => target.here);
  for (const target of rest) add({ ...target, state: null });
  return entries.slice(0, PALETTE_LIMIT);
}

