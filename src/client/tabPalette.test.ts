import { describe, expect, it } from "vitest";

import type { OpenTab } from "./openTabs.ts";
import { paletteEntries, type PaletteTarget } from "./tabPalette.ts";

const target = (id: string, title: string, here: boolean): PaletteTarget => ({
  key: `doc:${id}`,
  path: `/d/${id}`,
  title,
  kind: "doc",
  projectName: here ? "UP Docs" : "Brand Connections",
  here,
});

const plan = target("plan", "Daily Plan", false);
const audit = target("audit", "Codebase audit", true);
const sheets = target("sheets", "Sheets plan", true);
const sop = target("sop", "Supplier SOP", false);
const targets = [plan, audit, sheets, sop];
const tab = (entry: PaletteTarget): OpenTab => ({
  key: entry.key,
  path: entry.path,
  title: entry.title,
});

describe("paletteEntries", () => {
  it("lists pinned, then open tabs, then the rest of this project", () => {
    const entries = paletteEntries("", [tab(plan)], [tab(sheets)], targets);
    expect(entries.map((entry) => [entry.key, entry.state])).toEqual([
      ["doc:plan", "pinned"],
      ["doc:sheets", "open"],
      ["doc:audit", null],
    ]);
  });

  it("searches every project once typed, this project first", () => {
    const entries = paletteEntries("p", [], [], targets);
    expect(entries.map((entry) => entry.key)).toEqual(["doc:sheets", "doc:plan", "doc:sop"]);
  });

  it("keeps a tab whose doc is not in the library", () => {
    const local: OpenTab = { key: "local:docs/a.md", path: "/local/docs/a.md", title: "a" };
    const entries = paletteEntries("", [], [local], []);
    expect(entries).toEqual([
      { ...local, kind: "doc", projectName: null, here: true, state: "open" },
    ]);
  });
});
