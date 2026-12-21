import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { isLibraryRoute, parseRoute } from "../router.ts";
import { ArtifactLibrary } from "./ClaudeArtifacts.tsx";

describe("Claude Artifacts", () => {
  it("uses the library route while imported pages keep the ordinary viewer", () => {
    expect(parseRoute("/artifacts")).toEqual({ name: "artifacts" });
    expect(isLibraryRoute(parseRoute("/artifacts"))).toBe(true);
    expect(parseRoute("/pages/one")).toEqual({ name: "page", pageId: "one" });
  });

  it("shows a first sync instruction before anything has been imported", () => {
    expect(renderToStaticMarkup(<ArtifactLibrary items={[]} />)).toContain("sync-artifacts.ts");
  });

  it("groups dynamic accounts and keeps source links separate from private page links", () => {
    const items = ["demo", "team", "demo"].map((account, index) => ({
      account,
      pageId: String(index),
      title: "Budget <example>",
      url: "https://claude.ai/artifact/" + index,
      version: 3,
      updatedAt: 0,
    }));
    const html = renderToStaticMarkup(<ArtifactLibrary items={items} />);
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html).toContain("Demo</button>");
    expect(html).toContain("Team</button>");
    expect(html).toContain("Budget &lt;example&gt;");
    expect(html).toContain('href="/pages/1"');
    expect(html).toContain('href="https://claude.ai/artifact/1"');
  });
});
