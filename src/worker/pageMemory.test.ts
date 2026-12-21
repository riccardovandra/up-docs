import { readSharedMemory } from "./sharedPageMemory.ts";
import { createPublicLink, deletePublicLink } from "./publicLinks.ts";

import { describe, it, expect } from "vitest";
import { createApiToken } from "./auth.ts";
import { handleApi } from "./api.ts";
import { makeApiHarness, ORIGIN } from "./testing/apiHarness.ts";
import { layoutFrom, validValues, type Field, type Pin } from "../shared/pageMemory.ts";
import { readPrivateMemory } from "./pageMemory.ts";
import type { PageView } from "../shared/htmlPages.ts";
import type { DocWithTabs } from "../shared/protocol.ts";

const fields: Field[] = [
  { type: "boolean", key: "done", label: "Finish" },
  { type: "number", key: "count", min: 0, max: 10, label: "Count" },
  { type: "choice", key: "mode", options: ["A", "B"], label: "Mode" },
];
const html = (list: unknown[] = fields) =>
  "<!doctype html><!--up-memory-v1 " +
  JSON.stringify({
    title: "Launch",
    theme: "forest",
    sections: [{ title: "Tasks", fields: list }],
  }) +
  '--><script>location="/trap"</script><form action="/trap"></form>';
const block = (p: Pin) => ["```t3-page", p.pageId + " memory=" + p.instanceId, "```"].join("\n");
async function setup() {
  const api = makeApiHarness();
  const admin = await api.signIn();
  const auth = (cookie: string) => ({ Cookie: cookie, "X-Page-Memory": "1" });
  const create = async () =>
    (await (
      await api.call("POST", "/api/docs", {
        headers: auth(admin),
        body: { title: "Test", projectId: null },
      })
    ).json()) as DocWithTabs;
  const { doc, tabs } = await create();
  const upload = async (pageId = "", body = html()) => {
    const r = await handleApi(
      new Request(ORIGIN + "/api/pages" + (pageId ? "/" + pageId + "/versions" : "?title=Test"), {
        method: "POST",
        headers: { ...auth(admin), Origin: ORIGIN, "Content-Type": "text/html" },
        body,
      }),
      api.deps,
    );
    expect(r.status).toBe(201);
    const { page } = (await r.json()) as { page: PageView };
    return { pageId: page.id, version: page.version, sha256: page.versions[0]!.sha256 };
  };
  const pin: Pin = {
    ...(await upload()),
    userId: "owner",
    docId: doc.id,
    tabId: tabs[0]!.id,
    instanceId: crypto.randomUUID(),
  };
  const write = async (markdown: string, id = pin.tabId) =>
    api.db
      .prepare("UPDATE tabs SET markdown=?, version=version+1 WHERE id=?")
      .bind(markdown, id)
      .run();
  await write(block(pin));
  const send = async (body: unknown, cookie = admin, headers: Record<string, string> = {}) => {
    const r = await api.call("POST", "/api/page-memory", {
      body,
      headers: { ...auth(cookie), ...headers },
    });
    return { status: r.status, data: (await r.json()) as Record<string, unknown> };
  };
  const approve = { action: "approve", pin, revision: 0 };
  const save = { action: "save", pin, revision: 1, values: { done: true, count: 3, mode: "A" } };
  return { api, admin, send, pin, approve, save, upload, write, create };
}
describe("private Page memory", () => {
  it("projects only typed controls and rejects hostile, duplicate and oversized declarations", () => {
    expect(JSON.stringify(layoutFrom(html()))).not.toMatch(/trap|script|form/);
    for (const list of [
      [...fields, fields[0]],
      [{ ...fields[0], key: "constructor" }],
      [{ ...fields[0], style: "url(x)" }],
      [{ ...fields[0], label: "<svg>" }],
      Array.from({ length: 65 }, (_, i) => ({ ...fields[0], key: "a" + i })),
    ])
      expect(layoutFrom(html(list))).toBeNull();
    expect(layoutFrom(html() + html())).toBeNull();
    expect(validValues(fields, { count: Infinity })).toBe(false);
    const large: Field[] = Array.from({ length: 64 }, (_, i) => ({
      type: "choice",
      label: "Label",
      key: "k" + i,
      options: ["a", "界".repeat(80)],
    }));
    expect(validValues(large, Object.fromEntries(large.map((f) => [f.key, "界".repeat(80)])))).toBe(
      false,
    );
  });
  it("requires a same-origin session and exact typed payload", async () => {
    const { send, pin, approve, save, admin } = await setup();
    for (const headers of [
      { Origin: "null" },
      { Origin: "https://other.test" },
      { "X-Page-Memory": "0" },
    ])
      expect((await send(approve, admin, headers)).status).toBe(403);
    expect((await send(approve, "")).status).toBe(401);
    expect((await send({ ...approve, extra: true })).status).toBe(400);
    expect((await send({ ...approve, pin: { ...pin, userId: "other" } })).status).toBe(400);
    expect((await send({ ...approve, pin: { ...pin, sha256: "a".repeat(64) } })).status).toBe(409);
    expect((await send({ ...save, revision: 0 })).status).toBe(403);
    expect((await send(approve)).status).toBe(200);
    for (const values of [
      { extra: 1 },
      { done: "yes" },
      { mode: "C" },
      { count: -1 },
      { count: 11 },
      [],
      null,
      { done: {} },
    ])
      expect((await send({ ...save, values })).status).toBe(422);
    expect((await send({ ...save, values: { done: "x".repeat(13000) } })).status).toBe(413);
  });
  it("refuses bearer tokens, missing origins and replaced object bytes", async () => {
    const { api, admin, send, approve, pin } = await setup();
    const { token } = await createApiToken(api.db, {
      userId: "owner",
      name: "Synthetic",
      now: api.clock.now,
    });
    expect((await send(approve, admin, { Authorization: "Bearer " + token })).status).toBe(403);
    const request = new Request(ORIGIN + "/api/page-memory", {
      method: "POST",
      headers: { Cookie: admin, "Content-Type": "application/json", "X-Page-Memory": "1" },
      body: JSON.stringify(approve),
    });
    expect((await handleApi(request, api.deps)).status).toBe(403);
    await send(approve);
    for (const object of api.images.values())
      object.body = new TextEncoder().encode(html() + " ").buffer;
    expect((await send({ action: "read", pin })).status).toBe(409);
  });
  it("serializes concurrent writes, restores across sessions and keeps clear revisioned", async () => {
    const { api, send, pin, approve, save } = await setup();
    await send(approve);
    expect((await Promise.all([send(save), send(save)])).map((r) => r.status).sort()).toEqual([
      200, 409,
    ]);
    expect((await send({ action: "read", pin }, await api.signIn())).data.values).toEqual(
      save.values,
    );
    expect((await send({ action: "clear", pin, revision: 2 })).data).toMatchObject({
      revision: 3,
      values: {},
    });
    expect((await send(save)).status).toBe(409);
  });
  it("isolates tab and instance copies, rejects removal and ambiguity", async () => {
    const { send, api, admin, pin, approve, save, write, create } = await setup();
    await send(approve);
    await send(save);
    const copy = { ...pin, instanceId: crypto.randomUUID() };
    await write(block(pin) + "\n" + block(copy));
    expect((await send({ ...approve, pin: copy })).data.values).toEqual({});
    const { tab } = (await (
      await api.call("POST", "/api/docs/" + pin.docId + "/tabs", {
        headers: { Cookie: admin },
        body: { markdown: block(pin) },
      })
    ).json()) as { tab: { id: string } };
    expect((await send({ ...approve, pin: { ...pin, tabId: tab.id } })).data.values).toEqual({});
    const other = await create();
    expect((await send({ ...approve, pin: { ...pin, docId: other.doc.id } })).status).toBe(409);
    for (const body of ["", block(pin) + "\n" + block(pin)]) {
      await write(body);
      expect((await send({ action: "read", pin })).status).toBe(409);
    }
  });
  it("allows private viewer progress and checks access before binding, even for admin", async () => {
    const { api, admin, pin, send, approve, save } = await setup();
    const email = "viewer@example.com";
    await api.call("POST", "/api/docs/" + pin.docId + "/members", {
      headers: { Cookie: admin },
      body: { email, role: "viewer" },
    });
    const viewer = await api.signIn(email);
    const { user } = (await (
      await api.call("GET", "/api/me", { headers: { Cookie: viewer } })
    ).json()) as { user: { id: string } };
    const other = { ...pin, userId: user.id };
    await send(approve);
    await send(save);
    expect((await send({ ...approve, pin: other }, viewer)).data.values).toEqual({});
    expect((await send({ ...save, pin: other, values: { done: false } }, viewer)).status).toBe(200);
    expect((await readPrivateMemory(api.deps, "owner", pin)).values).toEqual(save.values);
    await api.db.prepare("DELETE FROM page_members WHERE page_id=?").bind(pin.pageId).run();
    expect((await send({ action: "read", pin: other }, viewer)).status).toBe(404);
    await api.db.prepare("DELETE FROM doc_members WHERE doc_id=?").bind(pin.docId).run();
    expect((await send({ action: "read", pin })).status).toBe(404);
    expect((await send({ ...approve, pin: { ...other, tabId: "missing" } }, viewer)).status).toBe(
      404,
    );
  });
  it("withholds progress on update, refusal or incompatible fields", async () => {
    const { send, pin, api, approve, save, upload } = await setup();
    await send(approve);
    await send(save);
    const updated = { ...pin, ...(await upload(pin.pageId, html().replace("forest", "ocean"))) };
    expect((await send({ action: "read", pin })).status).toBe(409);
    expect((await send({ action: "read", pin: updated })).data).not.toHaveProperty("values");
    await expect(readPrivateMemory(api.deps, "owner", updated)).rejects.toThrow(
      "approval_required",
    );
    expect((await send({ ...save, pin: updated, revision: 2 })).status).toBe(403);
    expect((await send({ ...approve, pin: updated, revision: 2 })).data.values).toEqual(
      save.values,
    );
    const changed = { ...pin, ...(await upload(pin.pageId, html([fields[0]]))) };
    expect((await send({ ...approve, pin: changed, revision: 3 })).status).toBe(409);
    const restored = { ...pin, ...(await upload(pin.pageId, html() + " ")) };
    expect((await send({ ...approve, pin: restored, revision: 3 })).data.values).toEqual(
      save.values,
    );
  });
  it("caps writes per embed and user", async () => {
    const { api, approve, save, send } = await setup();
    await send(approve);
    for (let revision = 1; revision < 30; revision++)
      expect((await send({ ...save, revision })).status).toBe(200);
    expect((await send({ ...save, revision: 30 })).status).toBe(429);
    api.clock.now += 60000;
    expect((await send({ ...save, revision: 30 })).status).toBe(200);
    const other = { ...save.pin, instanceId: crypto.randomUUID() };
    await api.db
      .prepare("UPDATE tabs SET markdown=? WHERE id=?")
      .bind(block(save.pin) + "\n" + block(other), save.pin.tabId)
      .run();
    await send({ ...approve, pin: other });
    await api.db
      .prepare("UPDATE page_memory SET writes=179 WHERE instance_id=?")
      .bind(other.instanceId)
      .run();
    expect((await send({ ...save, revision: 31 })).status).toBe(429);
  });
});

async function sharingSetup() {
  const base = await setup();
  const { api, admin, pin } = base;
  const target = { kind: "doc" as const, id: pin.docId };
  const { token } = await createPublicLink(api.db, {
    target,
    userId: "owner",
    now: api.clock.now,
    publicOrigin: ORIGIN,
  });
  const email = "viewer@example.com";
  await api.call("POST", "/api/docs/" + pin.docId + "/members", {
    headers: { Cookie: admin },
    body: { email, role: "viewer" },
  });
  const viewer = await api.signIn(email);
  const call = async (body: object, cookie = admin, link = "") => {
    const r = await api.call("POST", "/api/page-memory/share", {
      body,
      headers: { Cookie: cookie, "X-Page-Memory": "1", "X-Page-Link": link },
    });
    return { status: r.status, data: (await r.json()) as any };
  };
  const open = async (cookie = admin, link = "") =>
    (await call({ action: "open", pin }, cookie, link)).data;
  const configure = async (mode: string, writers: string[] = []) => {
    const { sharing } = await open();
    expect(
      (await call({ action: "configure", mode, writers, pin, grant: sharing.grant })).status,
    ).toBe(200);
  };
  const members = await api.db
    .prepare("SELECT id,user_id FROM doc_members WHERE doc_id=?")
    .bind(pin.docId)
    .all<{ id: string; user_id: string }>();
  const ids = members.results.map((m) => m.id);
  const other = members.results.find((m) => m.user_id !== "owner")!;
  return { ...base, open, call, configure, viewer, token, target, ids, other };
}

describe("Page sharing", () => {
  it("requires both live owners to approve the exact proposal and version", async () => {
    const { api, viewer, open, call, configure, token, pin, other, upload } = await sharingSetup();
    expect((await open("", token)).error).toBe("access");
    await api.db
      .prepare("UPDATE page_members SET role='editor' WHERE page_id=?")
      .bind(pin.pageId)
      .run();
    await api.db
      .prepare(
        "INSERT INTO page_members(id,page_id,user_id,role,created_at) VALUES('pageowner',?,?,'owner',0)",
      )
      .bind(pin.pageId, other.user_id)
      .run();
    await configure("view");
    expect((await open("", token)).error).toBe("access");
    const pending = await open(viewer);
    const endorse = { pin: pending.pin, action: "endorse", grant: pending.sharing.grant };
    expect(
      (await call({ ...endorse, action: "configure", mode: "view", writers: [] }, viewer)).status,
    ).toBe(403);
    expect((await call({ ...endorse, pin })).status).toBe(403);
    await configure("personal");
    expect((await call(endorse, viewer)).status).toBe(403);
    expect(
      (await call({ ...endorse, grant: (await open(viewer)).sharing.grant }, viewer)).status,
    ).toBe(200);
    expect((await open("", token)).scope).toBe("temporary");
    await api.db.prepare("UPDATE page_members SET role='editor' WHERE id='pageowner'").run();
    expect((await open("", token)).error).toBe("access");
    await api.db.prepare("UPDATE page_members SET role='owner' WHERE id='pageowner'").run();
    await upload(pin.pageId, html() + " ");
    expect((await open("", token)).error).toBe("access");
  });
  it("locks view-only on links and member docs and never returns private progress", async () => {
    const { send, approve, save, configure, open, call, token, viewer, admin } =
      await sharingSetup();
    await send(approve);
    await send(save);
    await configure("view");
    for (const [cookie, link] of [
      [admin, ""],
      [viewer, ""],
      ["", token],
      [admin, token],
    ] as const) {
      const route = await open(cookie, link);
      expect(route.scope).toBe("view");
      if (link || cookie === viewer) expect(route.sharing).toBeUndefined();
      expect((await call({ ...route, action: "read" }, cookie, link)).data.values).toEqual({});
      expect(
        (
          await call(
            { ...route, action: "save", revision: 0, values: { done: true } },
            cookie,
            link,
          )
        ).status,
      ).toBe(403);
    }
    expect((await send({ ...save, revision: 2 })).status).toBe(403);
  });
  it("keeps guests temporary, saves for a signed-in nonmember and denies a revoked open link", async () => {
    const { api, open, call, token, viewer, other, configure, target, send, approve, save } =
      await sharingSetup();
    await send(approve);
    await send(save);
    await configure("personal");
    await api.db.prepare("DELETE FROM doc_members WHERE id=?").bind(other.id).run();
    const guest = await open("", token);
    expect(guest.scope).toBe("temporary");
    expect((await call({ ...guest, action: "read" }, "", token)).data.values).toEqual({});
    expect((await call({ ...guest, action: "approve", revision: 0 }, "", token)).status).toBe(403);
    const route = await open(viewer, token);
    expect(route.scope).toBe("personal");
    expect(
      (await call({ ...route, action: "approve", revision: 0 }, viewer, token)).data.values,
    ).toEqual({});
    const write = { ...route, action: "save", revision: 1, values: { done: false } };
    expect((await call(write, viewer, token)).status).toBe(200);
    expect((await call({ ...route, action: "read" }, viewer, token)).data.values).toEqual(
      write.values,
    );
    expect((await call({ ...route, action: "read", pin: approve.pin }, viewer, token)).status).toBe(
      403,
    );
    expect((await send({ action: "read", pin: approve.pin })).data.values).toEqual(save.values);
    await deletePublicLink(api.db, target);
    expect((await call({ ...write, revision: 2 }, viewer, token)).status).toBe(403);
    expect((await call({ ...route, action: "read" }, viewer, token)).status).toBe(403);
  });
  it("rejects foreign links, forged approvals and over-quota shared writes", async () => {
    const { api, call, open, configure, ids, admin, token, pin, create } = await sharingSetup();
    await configure("shared", ids);
    const route = await open(admin, token);
    const another = await create();
    const wrong = await createPublicLink(api.db, {
      target: { kind: "doc", id: another.doc.id },
      userId: "owner",
      now: api.clock.now,
      publicOrigin: ORIGIN,
    });
    expect((await call({ ...route, action: "read" }, admin, wrong.token)).status).toBe(403);
    expect((await call({ ...route, action: "revoke" }, admin, token)).status).toBe(403);
    expect((await call({ ...route, action: "approve", revision: 0 }, admin, token)).status).toBe(
      403,
    );
    const save = { ...route, action: "save", revision: 0, values: { done: true } };
    expect((await call({ ...save, values: { done: 1 } }, admin, token)).status).toBe(422);
    expect((await call(save, admin, token)).status).toBe(200);
    await api.db
      .prepare("UPDATE page_shared_rate SET writes=180 WHERE user_id=?")
      .bind(pin.userId)
      .run();
    expect((await call({ ...save, revision: 1 }, admin, token)).status).toBe(429);
    api.clock.now += 60000;
    expect(
      (await call({ ...route, action: "clear", revision: 1 }, admin, token)).data.values,
    ).toEqual({});
  });
  it("serializes named writers, preserves viewer permissions and isolates both records", async () => {
    const {
      api,
      open,
      call,
      configure,
      viewer,
      admin,
      ids,
      other,
      token,
      send,
      approve,
      save,
      pin,
      write,
    } = await sharingSetup();
    await send(approve);
    await send(save);
    await configure("shared", ids);
    const a = await open(admin, token),
      b = await open(viewer);
    expect(a.scope).toBe("shared");
    expect(b.scope).toBe("shared");
    expect((await readSharedMemory(api.deps, "owner", pin)).values).toEqual({});
    expect(
      (
        await api.call("PATCH", "/api/tabs/" + pin.tabId, {
          headers: { Cookie: viewer },
          body: { baseVersion: 1, markdown: "changed" },
        })
      ).status,
    ).toBe(403);
    const results = await Promise.all([
      call({ ...a, action: "save", revision: 0, values: { count: 1 } }, admin, token),
      call({ ...b, action: "save", revision: 0, values: { count: 2 } }, viewer),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const saved = await readSharedMemory(api.deps, other.user_id, b.pin);
    expect(saved.revision).toBe(1);
    expect((await open("", token)).scope).toBe("view");
    await configure("shared", [other.id]);
    await expect(readSharedMemory(api.deps, "owner", pin)).rejects.toThrow();
    expect((await call({ ...a, action: "read" }, admin, token)).status).toBe(403);
    expect(await readSharedMemory(api.deps, other.user_id, b.pin)).toEqual(saved);
    const current = await open(viewer, token);
    await api.db.prepare("DELETE FROM doc_members WHERE id=?").bind(other.id).run();
    expect((await call({ ...current, action: "clear", revision: 1 }, viewer, token)).status).toBe(
      403,
    );
    const owner = await open();
    expect((await call({ action: "revoke", pin, grant: owner.sharing.grant })).status).toBe(200);
    expect((await send({ action: "read", pin })).data.values).toEqual(save.values);
    await configure(
      "shared",
      ids.filter((id) => id !== other.id),
    );
    const before = await open(admin, token);
    await write("");
    expect((await call({ ...before, action: "read" }, admin, token)).status).toBe(409);
  });
});
