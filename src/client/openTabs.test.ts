import { describe, expect, it } from "vitest";

import {
  closeTab,
  openTabKind,
  parsePinnedTabs,
  parseTabSets,
  pinTab,
  tabInitials,
  unpinTab,
  retitleTab,
  visitTab,
  type OpenTab,
} from "./openTabs.ts";

const spec: OpenTab = { key: "doc:spec", path: "/d/spec", title: "Spec" };
const plan: OpenTab = { key: "doc:plan", path: "/d/plan/t2", title: "Build plan" };
const run: OpenTab = { key: "doc:run", path: "/d/run", title: "First run" };

describe("visitTab", () => {
  it("opens a new doc as the last tab", () => {
    expect(visitTab([spec], "/d/plan")).toEqual([
      spec,
      { key: "doc:plan", path: "/d/plan", title: "Untitled" },
    ]);
  });

  it("keeps one tab per doc and remembers its in-doc tab", () => {
    const tabs = visitTab([spec, plan], "/d/spec/t9");
    expect(tabs).toEqual([{ ...spec, path: "/d/spec/t9" }, plan]);
  });

  it("titles a project file from its path", () => {
    expect(visitTab([], "/local/docs/build-plan.md")).toEqual([
      { key: "local:docs/build-plan.md", path: "/local/docs/build-plan.md", title: "build plan" },
    ]);
  });

  it("opens diagrams and sheets as tabs of their own kind", () => {
    const tabs = visitTab(visitTab([spec], "/diagrams/flow"), "/sheets/budget/Q1");
    expect(tabs).toEqual([
      spec,
      { key: "diagram:flow", path: "/diagrams/flow", title: "Untitled" },
      { key: "sheet:budget", path: "/sheets/budget/Q1", title: "Untitled" },
    ]);
    expect(tabs.map((tab) => openTabKind(tab.key))).toEqual(["doc", "diagram", "sheet"]);
  });

  it("opens plans as tabs, but not the list of plans", () => {
    const tabs = visitTab([], "/plans/launch");
    expect(tabs).toEqual([{ key: "plan:launch", path: "/plans/launch", title: "Untitled" }]);
    expect(openTabKind(tabs[0]!.key)).toBe("plan");
    expect(visitTab(tabs, "/plans")).toBe(tabs);
  });

  it("keeps one tab per sheet and remembers its sheet tab", () => {
    const tabs = visitTab([{ key: "sheet:b", path: "/sheets/b/Q1", title: "Budget" }], "/sheets/b/Q2");
    expect(tabs).toEqual([{ key: "sheet:b", path: "/sheets/b/Q2", title: "Budget" }]);
  });

  it("ignores home, the library views and settings", () => {
    const tabs = [spec];
    expect(visitTab(tabs, "/")).toBe(tabs);
    expect(visitTab(tabs, "/diagrams")).toBe(tabs);
    expect(visitTab(tabs, "/sheets")).toBe(tabs);
    expect(visitTab(tabs, "/settings")).toBe(tabs);
  });
});

describe("closeTab", () => {
  it("moves to the right-hand neighbour when the active tab closes", () => {
    expect(closeTab([spec, plan, run], "doc:plan", "doc:plan")).toEqual({
      tabs: [spec, run],
      next: run.path,
    });
  });

  it("falls back to the left neighbour, then home", () => {
    expect(closeTab([spec, plan], "doc:plan", "doc:plan").next).toBe(spec.path);
    expect(closeTab([spec], "doc:spec", "doc:spec").next).toBe("/");
  });

  it("stays put when a background tab closes", () => {
    expect(closeTab([spec, plan], "doc:spec", "doc:plan")).toEqual({ tabs: [plan], next: null });
  });
});

it("retitles a tab once its doc loads", () => {
  const tabs = retitleTab([spec, plan], "doc:plan", "Build plan v2");
  expect(tabs[1]?.title).toBe("Build plan v2");
  expect(retitleTab(tabs, "doc:plan", "Build plan v2")).toBe(tabs);
});

describe("parseTabSets", () => {
  it("keeps each project's tabs apart", () => {
    const stored = JSON.stringify({ "github.com/a/app": [spec], "": [plan] });
    expect(parseTabSets(stored)).toEqual({ "github.com/a/app": [spec], "": [plan] });
  });

  it("drops stored tabs that are malformed or point elsewhere", () => {
    const stored = JSON.stringify({
      "github.com/a/app": [spec, { key: "doc:x", path: "/d/y", title: "x" }, { key: 1 }],
      broken: "nope",
    });
    expect(parseTabSets(stored)).toEqual({ "github.com/a/app": [spec], broken: [] });
    expect(parseTabSets("not json")).toEqual({});
    expect(parseTabSets(null)).toEqual({});
  });

  it("files tabs saved before projects under no project", () => {
    expect(parseTabSets(JSON.stringify([spec, run]))).toEqual({ "": [spec, run] });
  });
});

describe("pinned tabs", () => {
  const plan: OpenTab = { key: "doc:plan", path: "/d/plan", title: "Daily Plan" };

  it("pins a tab out of every project's own tabs", () => {
    const sets = { a: [spec, plan], b: [plan] };
    const next = pinTab(sets, [], plan);
    expect(next.pinned).toEqual([plan]);
    expect(next.sets).toEqual({ a: [spec], b: [] });
  });

  it("pins a tab once", () => {
    const next = pinTab({ a: [] }, [plan], plan);
    expect(next.pinned).toEqual([plan]);
  });

  it("keeps an unpinned tab open first in the current project", () => {
    expect(unpinTab([spec], [plan], plan.key)).toEqual({ tabs: [plan, spec], pinned: [] });
  });

  it("reads stored pins and drops malformed ones", () => {
    const raw = JSON.stringify([plan, { key: "doc:x", path: "/d/y", title: "Bad" }, 7]);
    expect(parsePinnedTabs(raw)).toEqual([plan]);
    expect(parsePinnedTabs("not json")).toEqual([]);
  });

  it("badges a pinned tab with up to two initials", () => {
    expect(tabInitials("Daily Plan")).toBe("DP");
    expect(tabInitials("roadmap — Q1 2027 draft")).toBe("RQ");
    expect(tabInitials("")).toBe("?");
  });
});
