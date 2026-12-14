import { describe, expect, it } from "vitest";

import { nextShownVersion } from "./pageRefresh.ts";

describe("nextShownVersion", () => {
  it("shows the latest version on first load", () => {
    expect(nextShownVersion(null, null, 3)).toBe(3);
  });

  it("follows a new version when the newest was on screen", () => {
    expect(nextShownVersion(3, 3, 4)).toBe(4);
  });

  it("stays on an older version the person picked", () => {
    expect(nextShownVersion(1, 3, 4)).toBe(1);
  });

  it("keeps the shown version when nothing changed", () => {
    expect(nextShownVersion(3, 3, 3)).toBe(3);
    expect(nextShownVersion(2, 3, 3)).toBe(2);
  });
});
