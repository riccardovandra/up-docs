import { expect, it } from "vitest";
import { makeApiHarness } from "./testing/apiHarness.ts";

const path = "/api/claude-artifacts";
const source = {
  account: "work",
  artifactId: "example-1",
  title: "Dashboard",
  url: "https://claude.ai/artifact/example-1",
  html: "<!doctype html><html><body>First</body></html>",
};

it("imports privately by account, deduplicates, versions and cleans up deleted pages", async () => {
  const api = makeApiHarness();
  const headers = { Cookie: await api.signIn() };
  const { token } = (await (
    await api.call("POST", "/api/tokens", { headers, body: { name: "sync" } })
  ).json()) as { token: string };
  const sync = async (body = source) => {
    const response = await api.call("POST", path, {
      headers: { Authorization: "Bearer " + token },
      body,
    });
    expect(response.ok).toBe(true);
    return (await response.json()) as { pageId: string; changed: boolean };
  };
  const list = async () =>
    (
      (await (await api.call("GET", path, { headers })).json()) as {
        artifacts: unknown[];
      }
    ).artifacts;
  const { pageId } = await sync();
  expect(await sync()).toEqual({ pageId, changed: false });
  expect(await sync({ ...source, title: "New" })).toEqual({
    pageId,
    changed: true,
  });
  expect(await list()).toMatchObject([{ pageId, version: 1, title: "New" }]);
  expect(
    await sync({ ...source, html: source.html.replace("First", "Second") }),
  ).toEqual({ pageId, changed: true });
  expect(await list()).toMatchObject([
    { pageId, version: 2, account: "work", url: source.url },
  ]);
  const frame = await api.call(
    "GET",
    "/api/pages/" + pageId + "/versions/1/content",
    { headers: { ...headers, "Sec-Fetch-Dest": "iframe" } },
  );
  expect(await frame.text()).toEqual(source.html);
  expect(frame.headers.get("Content-Security-Policy")).toContain("sandbox");
  const other = await sync({ ...source, account: "personal" });
  expect(other.pageId).not.toBe(pageId);
  expect(await list()).toHaveLength(2);
  await api.call("POST", "/api/pages/" + other.pageId + "/members", {
    headers,
    body: { email: "reader@example.com", role: "viewer" },
  });
  const guest = { Cookie: await api.signIn("reader@example.com") };
  for (const method of ["GET", "POST"]) {
    expect((await api.call(method, path, { headers: guest })).status).toBe(403);
  }
  expect(
    (await api.call("GET", "/api/pages/" + pageId, { headers: guest })).status,
  ).toBe(404);
  expect(
    (await api.call("DELETE", "/api/pages/" + pageId, { headers })).ok,
  ).toBe(true);
  expect(await list()).toHaveLength(1);
});

it("rejects foreign links, mismatched IDs and invalid HTML", async () => {
  const api = makeApiHarness();
  const headers = { Cookie: await api.signIn() };
  for (const change of [
    { url: "https://claude.ai.example.org/artifact/example-1" },
    { artifactId: "other" },
    { html: "bad" },
  ]) {
    const response = await api.call("POST", path, {
      headers,
      body: { ...source, ...change },
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  }
  expect(api.images.size).toBe(0);
});

it("leaves no catalog entry after a storage failure and accepts the retry", async () => {
  const api = makeApiHarness();
  const headers = { Cookie: await api.signIn() };
  const failing = {
    ...api.deps.images,
    put: async () => {
      throw new Error("storage offline");
    },
  };
  const { handleApi } = await import("./api.ts");
  const attempt = handleApi(
    new Request("https://docs.test" + path, {
      method: "POST",
      headers: {
        ...headers,
        Origin: "https://docs.test",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(source),
    }),
    { ...api.deps, images: failing },
  );
  await expect(attempt).rejects.toThrow("storage offline");
  expect(await (await api.call("GET", path, { headers })).json()).toEqual({
    artifacts: [],
  });
  expect((await api.call("POST", path, { headers, body: source })).status).toBe(
    201,
  );
});
