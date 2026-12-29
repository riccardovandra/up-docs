import { docTitleFromPath } from "../host/docPaths.ts";
import { useSyncExternalStore } from "react";

import { navigate, parseRoute, type Route } from "./router.ts";

/**
 * A doc, diagram, sheet or plan open in the tab strip. `path` is where it was last,
 * in-doc (or in-sheet) tab included.
 */
export interface OpenTab {
  readonly key: string;
  readonly path: string;
  readonly title: string;
}

export function openTabKey(route: Route): string | null {
  if (route.name === "doc") return `doc:${route.docId}`;
  if (route.name === "local") return `local:${route.path}`;
  if (route.name === "diagram") return `diagram:${route.diagramId}`;
  if (route.name === "sheet") return `sheet:${route.sheetId}`;
  if (route.name === "plan") return `plan:${route.planId}`;
  return null;
}

export type OpenTabKind = "doc" | "diagram" | "sheet" | "plan";

/** What a tab holds, for its icon. Project files are docs. */
export function openTabKind(key: string): OpenTabKind {
  if (key.startsWith("diagram:")) return "diagram";
  if (key.startsWith("sheet:")) return "sheet";
  if (key.startsWith("plan:")) return "plan";
  return "doc";
}

/** Records a visit to `path`: adds its doc as a tab, or moves that tab to it. */
export function visitTab(tabs: ReadonlyArray<OpenTab>, path: string): ReadonlyArray<OpenTab> {
  const route = parseRoute(path);
  const key = openTabKey(route);
  if (key === null) return tabs;
  const index = tabs.findIndex((tab) => tab.key === key);
  if (index === -1) {
    const title = route.name === "local" ? docTitleFromPath(route.path) : "Untitled";
    return [...tabs, { key, path, title }];
  }
  if (tabs[index]!.path === path) return tabs;
  return tabs.with(index, { ...tabs[index]!, path });
}

export function retitleTab(
  tabs: ReadonlyArray<OpenTab>,
  key: string,
  title: string,
): ReadonlyArray<OpenTab> {
  const index = tabs.findIndex((tab) => tab.key === key);
  if (index === -1 || tabs[index]!.title === title) return tabs;
  return tabs.with(index, { ...tabs[index]!, title });
}

/**
 * Removes a tab. Closing the active one moves to its right-hand neighbour,
 * else its left, else home; closing another tab stays put (`next` is null).
 */
export function closeTab(
  tabs: ReadonlyArray<OpenTab>,
  key: string,
  activeKey: string | null,
): { readonly tabs: ReadonlyArray<OpenTab>; readonly next: string | null } {
  const index = tabs.findIndex((tab) => tab.key === key);
  if (index === -1) return { tabs, next: null };
  const rest = tabs.toSpliced(index, 1);
  if (key !== activeKey) return { tabs: rest, next: null };
  return { tabs: rest, next: rest[Math.min(index, rest.length - 1)]?.path ?? "/" };
}

/**
 * Pins the tab for `tab.key`: it joins `pinned` (shown in every project) and
 * leaves every project's own tabs, so it never shows twice.
 */
export function pinTab(
  sets: TabSets,
  pinned: ReadonlyArray<OpenTab>,
  tab: OpenTab,
): { readonly sets: TabSets; readonly pinned: ReadonlyArray<OpenTab> } {
  if (pinned.some((entry) => entry.key === tab.key)) return { sets, pinned };
  return {
    sets: Object.fromEntries(
      Object.entries(sets).map(([key, tabs]) => [key, tabs.filter((entry) => entry.key !== tab.key)]),
    ),
    pinned: [...pinned, tab],
  };
}

/** Unpins a tab; it stays open as the first ordinary tab of `tabs`, the current project's. */
export function unpinTab(
  tabs: ReadonlyArray<OpenTab>,
  pinned: ReadonlyArray<OpenTab>,
  key: string,
): { readonly tabs: ReadonlyArray<OpenTab>; readonly pinned: ReadonlyArray<OpenTab> } {
  const tab = pinned.find((entry) => entry.key === key);
  if (!tab) return { tabs, pinned };
  return {
    tabs: tabs.some((entry) => entry.key === key) ? tabs : [tab, ...tabs],
    pinned: pinned.filter((entry) => entry.key !== key),
  };
}

/** Up to two capitals for a pinned tab's badge: "Daily Plan" gives "DP". */
export function tabInitials(title: string): string {
  const letters = title
    .split(/\s+/)
    .map((word) => /[\p{L}\p{N}]/u.exec(word)?.[0] ?? "")
    .filter((letter) => letter !== "")
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return letters || "?";
}

function parseOpenTabs(value: unknown): ReadonlyArray<OpenTab> {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (tab): tab is OpenTab =>
      typeof tab?.key === "string" &&
      typeof tab.path === "string" &&
      typeof tab.title === "string" &&
      openTabKey(parseRoute(tab.path)) === tab.key,
  );
}

/** Open tabs by T3 Code project key, "" for no project. */
export type TabSets = Readonly<Record<string, ReadonlyArray<OpenTab>>>;

export function parsePinnedTabs(raw: string | null): ReadonlyArray<OpenTab> {
  try {
    return parseOpenTabs(JSON.parse(raw ?? "[]"));
  } catch {
    return [];
  }
}

export function parseTabSets(raw: string | null): TabSets {
  try {
    const value: unknown = JSON.parse(raw ?? "{}");
    // Tabs stored before they were kept per project had no project to go with.
    if (Array.isArray(value)) return { "": parseOpenTabs(value) };
    if (typeof value !== "object" || value === null) return {};
    return Object.fromEntries(
      Object.entries(value).map(([project, tabs]) => [project, parseOpenTabs(tabs)]),
    );
  } catch {
    return {};
  }
}

// Remembered per browser. Only T3 Code's Docs panel and mobile app show them.
const STORAGE_KEY = "docs-cloud:open-tabs";
// Pinned tabs belong to no project: they show in every one.
const PINNED_KEY = "docs-cloud:pinned-tabs";

const storage = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const NO_TABS: ReadonlyArray<OpenTab> = [];
let sets: TabSets | null = null;
let pinnedTabs: ReadonlyArray<OpenTab> | null = null;
// Set by startOpenTabs: the tab strip shows only where tabs are kept.
let enabled = false;
// Null until T3 Code says which project the panel is in, so no visit lands in the wrong one.
let project: string | null = null;
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

function read(): ReadonlyArray<OpenTab> {
  if (project === null) return NO_TABS;
  return readSets()[project] ?? NO_TABS;
}

function readSets(): TabSets {
  sets ??= parseTabSets(storage()?.getItem(STORAGE_KEY) ?? null);
  return sets;
}

function readPinned(): ReadonlyArray<OpenTab> {
  pinnedTabs ??= parsePinnedTabs(storage()?.getItem(PINNED_KEY) ?? null);
  return pinnedTabs;
}

function store(key: string, value: unknown): void {
  try {
    storage()?.setItem(key, JSON.stringify(value));
  } catch {
    // Private modes can refuse storage; the tabs still last until reload.
  }
}

function write(next: ReadonlyArray<OpenTab>): void {
  if (project === null || next === read()) return;
  sets = { ...readSets(), [project]: next };
  store(STORAGE_KEY, sets);
  notify();
}

function writePinned(next: ReadonlyArray<OpenTab>): void {
  if (next === readPinned()) return;
  pinnedTabs = next;
  store(PINNED_KEY, next);
  notify();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useOpenTabs(): ReadonlyArray<OpenTab> {
  return useSyncExternalStore(subscribe, read);
}

/** Pinned tabs, the same in every project. None until T3 Code names the project. */
export function usePinnedTabs(): ReadonlyArray<OpenTab> {
  return useSyncExternalStore(subscribe, () => (project === null ? NO_TABS : readPinned()));
}

export const isPinnedTab = (key: string) => readPinned().some((tab) => tab.key === key);

export const enableOpenTabs = () => {
  enabled = true;
};

/** Whether this page keeps tabs at all: only inside T3 Code. */
export const openTabsEnabled = () => enabled;

/** Pins the doc, diagram or sheet at `path`, keeping the title it already has. */
export function pinOpenTab(path: string, title: string): void {
  const key = openTabKey(parseRoute(path));
  if (key === null || project === null) return;
  const known = [...read(), ...readPinned()].find((tab) => tab.key === key);
  const next = pinTab(readSets(), readPinned(), {
    key,
    path: known?.path ?? path,
    title: knownTitles.get(key) ?? known?.title ?? title,
  });
  sets = next.sets;
  store(STORAGE_KEY, sets);
  writePinned(next.pinned);
  notify();
}

export function unpinOpenTab(key: string): void {
  const next = unpinTab(read(), readPinned(), key);
  write(next.tabs);
  writePinned(next.pinned);
}

/** Closes every ordinary tab but `key`; pinned tabs stay. */
export function closeOtherTabs(key: string): void {
  const keep = read().filter((tab) => tab.key === key);
  write(keep);
  const active = openTabKey(parseRoute(window.location.pathname));
  if (active !== null && active !== key && !isPinnedTab(active)) {
    navigate(keep[0]?.path ?? "/");
  }
}

/**
 * Shows the tabs of the panel's project. The doc on screen joins them when the
 * panel first loads; after a project switch it stays only if already open there.
 */
export function setTabsProject(key: string): void {
  if (key === project) return;
  const first = project === null;
  project = key;
  notify();
  const path = window.location.pathname;
  const tabKey = openTabKey(parseRoute(path));
  if (
    first ||
    tabKey === null ||
    isPinnedTab(tabKey) ||
    read().some((tab) => tab.key === tabKey)
  ) {
    rememberTab(path);
  } else {
    navigate("/", { replace: true });
  }
}

// Titles seen this session, so a tab opened before T3 Code names the project still gets one.
const knownTitles = new Map<string, string>();

/** Adds or updates the tab for `path` without navigating, e.g. for a background tab. */
export function rememberTab(path: string): void {
  const key = openTabKey(parseRoute(path));
  // A pinned doc keeps its pinned tab; the visit only moves that tab to `path`.
  if (key !== null && isPinnedTab(key)) {
    writePinned(visitTab(readPinned(), path));
    return;
  }
  const tabs = visitTab(read(), path);
  const title = key === null ? undefined : knownTitles.get(key);
  write(key !== null && title ? retitleTab(tabs, key, title) : tabs);
}

function setTabTitle(key: string, title: string): void {
  knownTitles.set(key, title);
  write(retitleTab(read(), key, title));
  writePinned(retitleTab(readPinned(), key, title));
}

export const setDocTabTitle = (docId: string, title: string) => setTabTitle(`doc:${docId}`, title);

export const setDiagramTabTitle = (diagramId: string, title: string) =>
  setTabTitle(`diagram:${diagramId}`, title);

export const setSheetTabTitle = (sheetId: string, title: string) =>
  setTabTitle(`sheet:${sheetId}`, title);

export const setPlanTabTitle = (planId: string, title: string) =>
  setTabTitle(`plan:${planId}`, title);

/** Drops a tab without navigating, e.g. after its diagram or sheet is deleted. */
export const forgetTab = (key: string) => {
  write(closeTab(read(), key, null).tabs);
  writePinned(closeTab(readPinned(), key, null).tabs);
};

export function closeOpenTab(key: string): void {
  const active = openTabKey(parseRoute(window.location.pathname));
  const { tabs, next } = closeTab(read(), key, active);
  write(tabs);
  if (next !== null) navigate(next);
}

/** The doc is gone or out of reach: drop its tab and go home. */
export function leaveDoc(docId: string): void {
  forgetTab(`doc:${docId}`);
  navigate("/", { replace: true });
}
