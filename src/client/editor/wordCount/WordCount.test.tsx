import { describe, expect, it } from "vitest";

import { countsLabel } from "./WordCount.tsx";

describe("countsLabel", () => {
  it("shows the tab's totals", () => {
    expect(countsLabel({ doc: { words: 1204, characters: 7021 }, selection: null })).toBe(
      `${(1204).toLocaleString()} words · ${(7021).toLocaleString()} characters`,
    );
  });

  it("uses the singular for one", () => {
    expect(countsLabel({ doc: { words: 1, characters: 1 }, selection: null })).toBe(
      "1 word · 1 character",
    );
  });

  it("adds the selection's counts", () => {
    expect(
      countsLabel({ doc: { words: 30, characters: 200 }, selection: { words: 12, characters: 60 } }),
    ).toBe("12 of 30 words · 60 of 200 characters");
  });
});
