import { describe, expect, it } from "vitest";

import type { PublicLink, PublicSheet } from "../shared/publicLinks.ts";
import type { Edit } from "../shared/sheet/index.ts";
import { LINK_LIMITS, type LinkEditor, type RestorePoint } from "../shared/sheetLinks.ts";
import type { SheetResponse } from "../shared/sheets.ts";
import { makeApiHarness } from "./testing/apiHarness.ts";

async function setup() {
  const api = makeApiHarness();
  const admin = await api.signIn();
  const send = async <A = Record<string, unknown>>(
    auth: string | null,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    const headers: Record<string, string> = !auth
      ? {}
      : auth.startsWith("dct_")
        ? { Authorization: `Bearer ${auth}` }
        : { Cookie: auth };
    const response = await api.call(method, path, { body, headers });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as A };
  };
  const created = (await send<SheetResponse>(admin, "POST", "/api/sheets", { title: "List" })).body;
  const id = created.sheet.id;
  const tab = created.records.sheets[0]!.id;
  const path = `/api/sheets/${id}`;
  const link = (await send<{ link: PublicLink }>(admin, "PUT", `${path}/public-link`)).body.link;
  const access = (value: string, auth = admin) =>
    send<{ link: PublicLink }>(auth, "PATCH", `${path}/public-link`, { access: value });
  const revision = async () =>
    (await send<SheetResponse>(admin, "GET", path)).body.sheet.revision;
  const edit = async (auth: string, ...edits: Array<Edit>) =>
    send<{ detail?: string; error?: string }>(auth, "POST", `${path}/edits`, {
      base: await revision(),
      edits,
    });
  const write = (auth: string, text: string, topLeft = "A1") =>
    edit(auth, { kind: "writeCells", sheet: tab, topLeft, rows: [[text]] });
  const cells = async () =>
    (await send<SheetResponse>(admin, "GET", path)).body.records.cells.map((cell) => cell.input);
  /** Signs in with a code asked for through the link; null when no code was sent. */
  const visit = async (email: string, token = link.token): Promise<string | null> => {
    const before = api.sentCodes.length;
    await send(null, "POST", "/api/auth/request-code", { email, link: token });
    const sent = api.sentCodes[before];
    if (!sent) return null;
    const response = await api.call("POST", "/api/auth/verify", {
      body: { email, code: sent.code, link: token },
    });
    return response.headers.get("Set-Cookie")!.split(";")[0]!;
  };
  const join = (auth: string, token = link.token) =>
    send<{ sheetId?: string; error?: string }>(auth, "POST", "/api/sheets/join", { token });
  const editor = async (email = "guest@example.com") => {
    const cookie = (await visit(email))!;
    expect((await join(cookie)).body).toEqual({ sheetId: id });
    return cookie;
  };
  return { api, admin, send, id, tab, path, link, access, edit, write, cells, visit, join, editor };
}

describe("sheet edit links", () => {
  it("stays view only until the owner allows editing, from the browser", async () => {
    const t = await setup();
    expect(t.link.access).toBe("view");
    expect(await t.visit("guest@example.com")).toBeNull();
    expect((await t.join(t.admin)).status).toBe(404);

    const token = (await t.send<{ token: string }>(t.admin, "POST", "/api/tokens", { name: "a" }))
      .body.token;
    expect((await t.access("edit", token)).status).toBe(403);
    await t.send(t.admin, "POST", `${t.path}/members`, { email: "ed@example.com", role: "editor" });
    expect((await t.access("edit", await t.api.signIn("ed@example.com"))).status).toBe(403);

    expect((await t.access("edit")).body.link).toMatchObject({ token: t.link.token, access: "edit" });
    const open = await t.send<PublicSheet>(null, "GET", `/api/public/${t.link.token}`);
    expect(open.body.access).toBe("edit");
    expect(open.body.records.cells).toEqual([]);
    // The token alone writes nothing.
    expect((await t.send(null, "POST", `/api/public/${t.link.token}`, {})).status).toBe(405);
    expect((await t.send(null, "POST", `${t.path}/edits`, { base: 0, edits: [] })).status).toBe(401);
  });

  it("is refused for docs, and without email", async () => {
    const t = await setup();
    const doc = (await t.send<{ doc: { id: string } }>(t.admin, "POST", "/api/docs", { title: "D" }))
      .body.doc.id;
    await t.send(t.admin, "PUT", `/api/docs/${doc}/public-link`);
    expect(
      (await t.send(t.admin, "PATCH", `/api/docs/${doc}/public-link`, { access: "edit" })).status,
    ).toBe(400);
    (t.api.deps as { emailEnabled: boolean }).emailEnabled = false;
    expect((await t.access("edit")).status).toBe(503);
  });

  it("lets a person who confirmed their email change cells, and nothing about the sheet", async () => {
    const t = await setup();
    await t.access("edit");
    const guest = await t.editor();
    expect((await t.write(guest, "Hello")).status).toBe(200);
    expect(await t.cells()).toEqual(["Hello"]);
    const read = await t.send<SheetResponse>(guest, "GET", t.path);
    expect(read.body).toMatchObject({ role: "editor", viaLink: true });

    for (const [method, path, body] of [
      ["PATCH", t.path, { title: "Mine" }],
      ["DELETE", t.path, undefined],
      ["GET", `${t.path}/members`, undefined],
      ["POST", `${t.path}/members`, { email: "x@example.com", role: "owner" }],
      ["PATCH", `${t.path}/public-link`, { access: "edit" }],
      ["GET", `${t.path}/link-editors`, undefined],
      ["GET", `${t.path}/restore-points`, undefined],
      ["POST", "/api/tokens", { name: "agent" }],
      ["POST", "/api/docs", { title: "Spam" }],
      ["POST", "/api/sheets", { title: "Spam" }],
      ["GET", "/api/library", undefined],
      ["GET", "/api/people", undefined],
    ] as const) {
      expect((await t.send(guest, method, path, body)).status, `${method} ${path}`).toBe(403);
    }
  });

  it("never gives an agent token access, even for someone who joined in the browser", async () => {
    const t = await setup();
    await t.access("edit");
    // A person with an account of their own, and so with tokens.
    const other = (await t.send<SheetResponse>(t.admin, "POST", "/api/sheets", {})).body.sheet.id;
    await t.send(t.admin, "POST", `/api/sheets/${other}/members`, {
      email: "member@example.com",
      role: "viewer",
    });
    const member = await t.api.signIn("member@example.com");
    const token = (await t.send<{ token: string }>(member, "POST", "/api/tokens", { name: "bot" }))
      .body.token;
    expect((await t.join(token)).status).toBe(403);
    expect((await t.join(member)).status).toBe(200);
    expect((await t.write(member, "By hand")).status).toBe(200);
    expect((await t.write(token, "By bot")).status).toBe(404);
    expect((await t.send(token, "GET", t.path)).status).toBe(404);
    expect(await t.cells()).toEqual(["By hand"]);
  });

  it("ends when the link is set to view, turned off or reset, and for a removed person for good", async () => {
    const t = await setup();
    await t.access("edit");
    const guest = await t.editor();
    const socket = async () => {
      await t.api.call("GET", `${t.path}/ws`, { headers: { Cookie: guest, Upgrade: "websocket" } });
      return t.api.sheetSockets.at(-1)!;
    };
    const first = await socket();
    expect(first.open).toBe(true);
    await t.access("view");
    expect(first.open).toBe(false);
    expect((await t.write(guest, "x")).status).toBe(404);
    expect((await t.send(guest, "GET", t.path)).status).toBe(404);

    await t.access("edit");
    expect((await t.write(guest, "x")).status).toBe(200);
    const second = await socket();
    const reset = (await t.send<{ link: PublicLink }>(t.admin, "PUT", `${t.path}/public-link`)).body
      .link;
    expect(reset.access).toBe("view");
    expect(second.open).toBe(false);
    await t.access("edit");
    expect((await t.write(guest, "y")).status).toBe(404);
    expect((await t.join(guest)).status).toBe(404);
    expect((await t.join(guest, reset.token)).status).toBe(200);

    const { editors } = (
      await t.send<{ editors: Array<LinkEditor> }>(t.admin, "GET", `${t.path}/link-editors`)
    ).body;
    expect(editors.map((e) => e.email)).toEqual(["guest@example.com"]);
    await t.send(t.admin, "DELETE", `${t.path}/link-editors/${editors[0]!.userId}`);
    expect((await t.write(guest, "z")).status).toBe(404);
    expect((await t.join(guest, reset.token)).body.error).toBe("link_blocked");
    // Still nothing else, with no sheet left.
    expect((await t.send(guest, "POST", "/api/sheets", {})).status).toBe(403);
  });

  it("refuses deleting content, sorting and renaming tabs, but lets an empty insert be undone", async () => {
    const t = await setup();
    await t.access("edit");
    await t.write(t.admin, "Keep", "A2");
    const guest = await t.editor();
    const refused: Array<Array<Edit>> = [
      [{ kind: "deleteRows", sheet: t.tab, rows: [2] }],
      [{ kind: "deleteColumns", sheet: t.tab, columns: ["A"] }],
      [{ kind: "sortRows", sheet: t.tab, rows: ["1:3"], byColumn: "A", direction: "ascending" }],
      [{ kind: "renameSheet", sheet: t.tab, name: "Gone" }],
      [
        { kind: "writeCells", sheet: t.tab, topLeft: "A2", rows: [[null]] },
        { kind: "deleteRows", sheet: t.tab, rows: [2] },
      ],
      [{ kind: "writeCells", sheet: t.tab, topLeft: "A1", rows: [["x".repeat(LINK_LIMITS.cellLength + 1)]] }],
    ];
    for (const edits of refused) {
      expect((await t.edit(guest, ...edits)).status, JSON.stringify(edits).slice(0, 80)).toBe(400);
    }
    expect(await t.cells()).toEqual(["Keep"]);
    const insert: Edit = { kind: "insertRows", sheet: t.tab, besideRow: 1, side: "before", count: 1 };
    expect((await t.edit(guest, insert)).status).toBe(200);
    expect((await t.edit(guest, { kind: "deleteRows", sheet: t.tab, rows: [1] })).status).toBe(200);
    expect(await t.cells()).toEqual(["Keep"]);
  });

  it("limits how much one person changes per minute and per day, not a named editor", async () => {
    const t = await setup();
    await t.access("edit");
    const guest = await t.editor();
    const block = (rows: number, value = "v"): Edit => ({
      kind: "writeCells",
      sheet: t.tab,
      topLeft: "A1",
      rows: Array.from({ length: rows }, () => Array.from({ length: 10 }, () => value)),
    });
    expect((await t.edit(guest, block(101))).status).toBe(400);
    for (let i = 0; i < LINK_LIMITS.cellsPerDay / LINK_LIMITS.cellsPerMinute; i++) {
      expect((await t.edit(guest, block(100, `v${i}`))).status).toBe(200);
      expect((await t.write(guest, "more")).body.detail).toMatch(/Too many changes/);
      t.api.clock.now += 60_000;
    }
    expect((await t.write(guest, "more")).body.detail).toMatch(/today's limit/);
    expect((await t.edit(t.admin, block(150))).status).toBe(200);
    t.api.clock.now += 24 * 3_600_000;
    for (let i = 0; i < LINK_LIMITS.listsPerMinute; i++) {
      expect((await t.write(guest, `n${i}`)).status).toBe(200);
    }
    expect((await t.write(guest, "again")).status).toBe(400);
  });

  it("caps the sign-in codes one link sends to strangers", async () => {
    const t = await setup();
    await t.access("edit");
    for (let i = 0; i < LINK_LIMITS.codesPerHour; i++) {
      expect(await t.visit(`p${i}@example.com`)).not.toBeNull();
    }
    expect(await t.visit("late@example.com")).toBeNull();
    expect(await t.visit("p0@example.com")).toBeNull();
    t.api.clock.now += 3_600_000;
    expect(await t.visit("late@example.com")).not.toBeNull();
  });

  it("saves the sheet before link and agent edits, and restores it for the owner", async () => {
    const t = await setup();
    await t.write(t.admin, "Original");
    await t.access("edit");
    const points = async () =>
      (await t.send<{ points: Array<RestorePoint> }>(t.admin, "GET", `${t.path}/restore-points`))
        .body.points;
    expect(await points()).toEqual([]);
    const guest = await t.editor();
    await t.write(guest, "Wrecked");
    await t.write(guest, "Wrecked again");
    expect((await points()).map((p) => [p.reason, p.email])).toEqual([["link", "guest@example.com"]]);

    const [point] = await points();
    t.api.clock.now += 1;
    expect((await t.send(guest, "POST", `${t.path}/restore-points/${point!.id}`, {})).status).toBe(403);
    expect(
      (await t.send(t.admin, "POST", `${t.path}/restore-points/${point!.id}`, {})).body,
    ).toEqual({ revision: 4 });
    expect(await t.cells()).toEqual(["Original"]);
    expect(t.api.sheetBroadcasts.at(-1)!.message).toMatchObject({ revision: 4, base: -1, edits: [] });
    // The restored sheet is what the room goes on from, and the restore can itself be undone.
    expect((await t.write(t.admin, "Next", "B1")).status).toBe(200);
    const undo = (await points())[0]!;
    expect(undo.reason).toBe("restore");
    await t.send(t.admin, "POST", `${t.path}/restore-points/${undo.id}`, {});
    expect(await t.cells()).toEqual(["Wrecked again"]);

    t.api.clock.now += 11 * 60_000;
    const token = (await t.send<{ token: string }>(t.admin, "POST", "/api/tokens", { name: "bot" }))
      .body.token;
    await t.write(token, "Bot");
    expect((await points())[0]!.reason).toBe("agent");
    // Another sheet's point is not reachable from here.
    const other = (await t.send<SheetResponse>(t.admin, "POST", "/api/sheets", {})).body.sheet.id;
    expect(
      (await t.send(t.admin, "POST", `/api/sheets/${other}/restore-points/${undo.id}`, {})).status,
    ).toBe(404);
  });

  it("keeps every restore point for a day, then one a day for 30 days", async () => {
    const t = await setup();
    await t.access("edit");
    const guest = await t.editor();
    const hour = 3_600_000;
    // Sessions outlast the weeks this test skips.
    await t.api.db.prepare("UPDATE sessions SET expires_at = ?").bind(1e15).run();
    t.api.clock.now = 100 * 24 * hour;
    for (let i = 0; i < 72; i++) {
      expect((await t.write(guest, `h${i}`)).status).toBe(200);
      t.api.clock.now += hour;
    }
    const count = async () =>
      (await t.send<{ points: Array<RestorePoint> }>(t.admin, "GET", `${t.path}/restore-points`))
        .body.points.length;
    // The last day hourly (both ends included), plus the first of each earlier day.
    expect(await count()).toBe(27);
    t.api.clock.now += 40 * 24 * hour;
    await t.write(guest, "later");
    expect(await count()).toBe(1);
  });

  it("gives a guest the whole app once someone adds them by name", async () => {
    const t = await setup();
    await t.access("edit");
    const guest = await t.editor();
    expect((await t.send(guest, "GET", "/api/me")).body).toMatchObject({ linkGuest: true });
    await t.send(t.admin, "POST", `${t.path}/members`, { email: "guest@example.com", role: "editor" });
    expect((await t.send(guest, "GET", "/api/me")).body).not.toHaveProperty("linkGuest");
    expect((await t.send<SheetResponse>(guest, "GET", t.path)).body.viaLink).toBe(false);
    expect((await t.send(guest, "GET", "/api/library")).status).toBe(200);
  });
});
