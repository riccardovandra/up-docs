import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { MemoryRoute } from "../shared/pageMemory.ts";
import type { PageView } from "../shared/htmlPages.ts";
import { handleApi } from "./api.ts";
import { ORIGIN } from "./testing/apiHarness.ts";
import { makeMcpHarness } from "./testing/mcpHarness.ts";

const html = readFileSync(
  new URL("../../examples/page-memory.html", import.meta.url),
  "utf8",
);
const name = "read_page_memory";
const values = { tested: true, issues: 2, decision: "Hold" };

async function setup() {
  const mcp = await makeMcpHarness();
  const { api, cookie, tool } = mcp;
  async function upload(id?: string) {
    const path = id ? "/" + id + "/versions" : "?title=Checklist";
    const response = await handleApi(
      new Request(ORIGIN + "/api/pages" + path, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: ORIGIN,
          "Content-Type": "text/html",
        },
        body: html,
      }),
      api.deps,
    );
    expect(response.status).toBe(201);
    return ((await response.json()) as { page: PageView }).page;
  }
  const page = await upload();
  const block = [
    "```t3-page",
    page.id + " memory=" + crypto.randomUUID(),
    "```",
  ].join("\n");
  const { doc, tab } = await mcp.seedDoc(block);
  const { docId } = doc;
  const { tabId } = tab;
  const read = await tool("read_doc", { docId, tabId });
  const [pageId, instanceId] = read.body.tab.markdown
    .split("\n")[1]
    .split(" memory=");
  const { version } = (await tool("read_page", { pageId })).body;
  const args = { docId, tabId, pageId, instanceId, version };
  async function save(session = cookie, data = values) {
    const headers = { Cookie: session, "X-Page-Memory": "1" };
    const { user } = (await (
      await api.call("GET", "/api/me", { headers })
    ).json()) as { user: { id: string } };
    const pin = { ...args, userId: user.id, sha256: page.versions[0]!.sha256 };
    for (const body of [
      { action: "approve", revision: 0, pin },
      { action: "save", revision: 1, pin, values: data },
    ])
      expect(
        (await api.call("POST", "/api/page-memory", { headers, body })).status,
      ).toBe(200);
  }
  return { mcp, args, upload, save, block };
}

const denied = { isError: true, body: { error: "memory_unavailable" } };

it("discovers a single read-only tool and reads only approved values for the bearer", async () => {
  const { mcp, args, save } = await setup();
  const list = await mcp.rpc("tools/list");
  expect(list.result?.tools).toContainEqual(
    expect.objectContaining({ name, annotations: { readOnlyHint: true } }),
  );
  expect(await mcp.tool(name, args)).toMatchObject(denied);
  await save();
  const request = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  };
  expect((await mcp.post(request, { Cookie: mcp.cookie })).status).toBe(401);
  for (const bad of [
    { userId: "owner" },
    { scope: "public" },
    { scope: null },
    { publicToken: "link" },
    { token: "link" },
    { action: "clear" },
    { version: "1" },
    { instanceId: "" },
  ])
    expect(await mcp.tool(name, { ...args, ...bad })).toMatchObject({
      isError: true,
      body: { error: "invalid_argument" },
    });
  for (let i = 0; i < 2; i++)
    expect(await mcp.tool(name, args)).toEqual({
      isError: false,
      body: { values, revision: 2 },
    });
});

it("isolates owner and viewer and rechecks access with the same token", async () => {
  const { mcp, args, save } = await setup();
  const email = "viewer@example.com";
  const { api, cookie } = mcp;
  await save();
  await api.call("POST", "/api/docs/" + args.docId + "/members", {
    headers: { Cookie: cookie },
    body: { email, role: "viewer" },
  });
  const viewer = await api.signIn(email);
  const other = await mcp.asUser(email);
  expect(await other(name, args)).toMatchObject(denied);
  const personal = { ...values, issues: 0 };
  await save(viewer, personal);
  expect((await other(name, args)).body).toEqual({
    values: personal,
    revision: 2,
  });
  expect((await mcp.tool(name, args)).body).toEqual({ values, revision: 2 });
  await api.db
    .prepare("DELETE FROM page_members WHERE page_id=?")
    .bind(args.pageId)
    .run();
  expect(await other(name, args)).toMatchObject(denied);
  await api.db
    .prepare("DELETE FROM doc_members WHERE doc_id=?")
    .bind(args.docId)
    .run();
  expect(await mcp.tool(name, args)).toMatchObject(denied);
});

it("withholds progress on missing or duplicate embeds and version changes", async () => {
  const { mcp, args, save, block, upload } = await setup();
  await save();
  for (const markdown of ["", block + "\n\n" + block, block]) {
    await mcp.api.db
      .prepare("UPDATE tabs SET markdown=?, version=version+1 WHERE id=?")
      .bind(markdown, args.tabId)
      .run();
    if (markdown !== block)
      expect(await mcp.tool(name, args)).toMatchObject(denied);
  }
  expect((await mcp.tool(name, args)).body.values).toEqual(values);
  const next = await upload(args.pageId);
  for (const version of [args.version, next.version])
    expect(await mcp.tool(name, { ...args, version })).toMatchObject(denied);
});

it("requires explicit shared scope and live writer membership even for owners", async () => {
  const { mcp, args, save, upload } = await setup();
  const { api, cookie, tool } = mcp;
  const email = "writer@example.com";
  await api.call("POST", "/api/docs/" + args.docId + "/members", {
    headers: { Cookie: cookie },
    body: { email, role: "viewer" },
  });
  const viewer = await api.signIn(email);
  const writer = await mcp.asUser(email);
  const shared = { ...args, scope: "shared" };
  const personal = { ...args, scope: "private" };
  await save(viewer);
  expect(await writer(name, shared)).toMatchObject(denied);
  expect((await writer(name, personal)).body.values).toEqual(values);
  const share = async (body: object, session = cookie) => {
    const response = await api.call("POST", "/api/page-memory/share", {
      headers: { Cookie: session, "X-Page-Memory": "1" },
      body,
    });
    expect(response.status).toBe(200);
    return response.json();
  };
  const open = (session = cookie): Promise<MemoryRoute> =>
    share({ action: "open", pin: args }, session) as Promise<MemoryRoute>;
  const configure = async (mode: "shared" | "view" | "off") => {
    const { pin, sharing } = await open();
    const id = sharing!.members.find((member) => member.name === email)!.id;
    await share({
      pin,
      grant: sharing!.grant,
      action: mode === "off" ? "revoke" : "configure",
      mode,
      writers: mode === "shared" ? [id] : [],
    });
  };
  await configure("shared");
  expect((await writer("read_doc", { docId: args.docId })).body.doc.role).toBe(
    "viewer",
  );
  expect((await writer(name, shared)).body).toEqual({
    values: {},
    revision: 0,
  });
  const route = await open(viewer);
  const team = { ...values, issues: 5 };
  await share({ ...route, action: "save", revision: 0, values: team }, viewer);
  expect((await writer(name, shared)).body).toEqual({
    values: team,
    revision: 1,
  });
  expect(await tool(name, shared)).toMatchObject(denied);
  for (const input of [args, personal])
    expect(await writer(name, input)).toMatchObject(denied);
  await configure("off");
  expect(await writer(name, shared)).toMatchObject(denied);
  expect((await writer(name, args)).body).toEqual({ values, revision: 2 });
  await configure("view");
  for (const input of [args, personal, shared])
    expect(await writer(name, input)).toMatchObject(denied);
  await configure("shared");
  expect((await writer(name, shared)).isError).toBe(false);
  const next = await upload(args.pageId);
  for (const version of [args.version, next.version])
    expect(await writer(name, { ...shared, version })).toMatchObject(denied);
});
