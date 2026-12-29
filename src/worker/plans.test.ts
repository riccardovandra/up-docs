import { describe, expect, it } from "vitest";

import type { PlanListItem, PlanView } from "../shared/plans.ts";
import { changePlan, planAuthor } from "./plans.ts";
import { makeApiHarness, ORIGIN } from "./testing/apiHarness.ts";
import { makeMcpHarness } from "./testing/mcpHarness.ts";

type Reply = { plan: PlanView; error?: string; message?: string };

async function setup() {
  const api = makeApiHarness();
  const admin = await api.signIn();
  const send = async <A = Reply>(cookie: string, method: string, path: string, body?: unknown) => {
    const response = await api.call(method, path, { body, headers: { Cookie: cookie } });
    return { status: response.status, body: (await response.json()) as A };
  };
  const { project } = (
    await send<{ project: { id: string } }>(admin, "POST", "/api/projects", { name: "Acme" })
  ).body;
  const { plan } = (
    await send(admin, "POST", "/api/plans", { title: "Bakery", projectId: project.id })
  ).body;
  const path = `/api/plans/${plan.id}`;
  let changes = 0;
  const change = (cookie: string, ops: ReadonlyArray<object>, changeId = `change-${++changes}`) =>
    send(cookie, "POST", `${path}/changes`, { changeId, ops });
  const built = await change(admin, [
    { op: "setPlan", goal: "Open the bakery" },
    { op: "addGroup", id: "room", name: "Room" },
    { op: "addTask", id: "paint", groupId: "room", text: "Paint the walls" },
  ]);
  expect(built.status).toBe(200);
  const person = async (email: string, role: string) => {
    const shared = await send(admin, "POST", `${path}/members`, { email, role });
    expect(shared.status).toBe(201);
    return api.signIn(email);
  };
  return { api, admin, send, project, planId: plan.id, path, change, person };
}

const tick = { op: "setTask", taskId: "paint", done: true };
const isTicked = (plan: PlanView) => plan.content.groups[0]!.tasks[0]!.done;

describe("plans over REST", () => {
  it("keeps changes, lists progress and names the project", async () => {
    const { admin, send, path, change } = await setup();
    await change(admin, [tick]);
    const { plan } = (await send(admin, "GET", path)).body;
    expect(isTicked(plan)).toBe(true);
    expect(plan.project).toEqual({ key: "title:acme", name: "Acme" });
    expect(plan.undo).toMatchObject({ summary: "Task ticked", by: { kind: "person" } });
    const { plans } = (await send<{ plans: PlanListItem[] }>(admin, "GET", "/api/plans")).body;
    expect(plans).toMatchObject([{ title: "Bakery", done: 1, total: 1, role: "owner" }]);
    expect((await send(admin, "GET", `${path}?since=${plan.revision}`)).body).toEqual({
      unchanged: true,
      role: "owner",
    });
  });

  it("undoes one change at a time, newest first, and only the one the caller saw", async () => {
    const { admin, send, path, change } = await setup();
    await change(admin, [{ op: "setTask", taskId: "paint", text: "Paint it green" }]);
    const ticked = (await change(admin, [tick])).body.plan;
    const undo = (revision: number) => send(admin, "POST", `${path}/undo`, { revision });
    expect((await undo(ticked.revision - 1)).status).toBe(409);
    const first = (await undo(ticked.revision)).body.plan;
    expect(isTicked(first)).toBe(false);
    expect(first.content.groups[0]!.tasks[0]!.text).toBe("Paint it green");
    const second = (await undo(first.revision)).body.plan;
    expect(second.content.groups[0]!.tasks[0]!.text).toBe("Paint the walls");
    const third = (await undo(second.revision)).body.plan;
    expect(third.content.groups).toEqual([]);
    expect(third.undo).toBeNull();
    expect((await undo(third.revision)).status).toBe(409);
  });

  it("applies a repeated change once, and writes nothing when nothing changes", async () => {
    const { admin, change } = await setup();
    const add = [{ op: "addTask", id: "door", groupId: "room", text: "Fix the door" }];
    const once = await change(admin, add, "same");
    const twice = await change(admin, add, "same");
    expect(twice.status).toBe(200);
    expect(twice.body.plan.revision).toBe(once.body.plan.revision);
    const nothing = await change(admin, [{ op: "setTask", taskId: "door", done: false }]);
    expect(nothing.body.plan.revision).toBe(once.body.plan.revision);
  });

  it("keeps both of two changes made at the same time", async () => {
    const { api, planId, path, admin, send } = await setup();
    const author = await planAuthor(api.db, { kind: "session", userId: "owner", email: "" });
    const add = (id: string) =>
      changePlan(api.db, {
        planId,
        changeId: id,
        ops: [{ op: "addTask", id, groupId: "room", text: id }],
        role: "owner",
        author,
        now: 1,
      });
    await Promise.all([add("a"), add("b"), add("c")]);
    const { plan } = (await send(admin, "GET", path)).body;
    expect(plan.content.groups[0]!.tasks.map((task) => task.id).toSorted()).toEqual([
      "a",
      "b",
      "c",
      "paint",
    ]);
  });

  it("gives each role what it has on a doc", async () => {
    const { admin, send, path, change, person, project } = await setup();
    const note = [{ op: "addNote", taskId: "paint", text: "Two coats" }];
    const roles = ["viewer", "commenter", "editor"] as const;
    const statuses: Record<string, ReadonlyArray<number>> = {};
    for (const role of roles) {
      const cookie = await person(`${role}@example.com`, role);
      const seen = await send(cookie, "GET", path);
      // Seeing the plan does not reveal the project's name.
      expect(seen.body.plan).toMatchObject({ role, project: null });
      statuses[role] = [
        (await change(cookie, note)).status,
        (await change(cookie, [tick, { op: "setTask", taskId: "paint", text: role }])).status,
        (await send(cookie, "PATCH", path, { title: "New name" })).status,
        (await send(cookie, "PATCH", path, { projectId: null })).status,
        (await send(cookie, "POST", `${path}/members`, { email: "x@example.com", role: "viewer" })).status,
        (await send(cookie, "DELETE", path)).status,
      ];
    }
    expect(statuses).toEqual({
      viewer: [403, 403, 403, 403, 403, 403],
      commenter: [200, 403, 403, 403, 403, 403],
      editor: [200, 200, 200, 403, 403, 403],
    });
    const stranger = await person("stranger@example.com", "viewer");
    const other = (await send(admin, "POST", "/api/plans", { title: "Private" })).body.plan;
    for (const [method, sub, body] of [
      ["GET", "", undefined],
      ["GET", "/members", undefined],
      ["POST", "/changes", { changeId: "x", ops: [tick] }],
      ["POST", "/undo", { revision: 0 }],
      ["PATCH", "", { title: "Mine" }],
      ["DELETE", "", undefined],
    ] as const) {
      expect((await send(stranger, method, `/api/plans/${other.id}${sub}`, body)).status).toBe(404);
    }
    expect(
      (await send<{ plans: PlanListItem[] }>(stranger, "GET", "/api/plans")).body.plans.map((p) => p.title),
    ).toEqual(["New name"]);
    expect((await send(stranger, "POST", "/api/plans", { title: "X", projectId: project.id })).status).toBe(404);
    expect((await send(admin, "DELETE", path)).status).toBe(200);
    expect((await send(admin, "GET", path)).status).toBe(404);
  });

  it("suggests the people on a plan and emails its link", async () => {
    const { api, admin, send, path, person } = await setup();
    await person("viewer@example.com", "viewer");
    expect(api.invites[0]).toMatchObject({ docTitle: "Bakery", url: `${ORIGIN}${path.replace("/api", "")}` });
    const { people } = (await send<{ people: Array<{ email: string }> }>(admin, "GET", "/api/people")).body;
    expect(people.map((each) => each.email)).toEqual(["viewer@example.com"]);
  });

  it("moves with its project, and stays when the project goes", async () => {
    const { admin, send, path, project } = await setup();
    const other = (
      await send<{ project: { id: string } }>(admin, "POST", "/api/projects", { name: "Other" })
    ).body.project;
    await send(admin, "POST", `/api/projects/${project.id}/move-docs`, { projectId: other.id });
    expect((await send(admin, "GET", path)).body.plan.projectId).toBe(other.id);
    expect((await send(admin, "DELETE", `/api/projects/${other.id}`)).status).toBe(200);
    expect((await send(admin, "GET", path)).body.plan.projectId).toBeNull();
  });
});

describe("plans over MCP", () => {
  const groups = [
    {
      name: "Room",
      tasks: [{ id: "measure", text: "Measure the room", fits: "The oven has to fit." }],
    },
    {
      name: "Kitchen",
      tasks: [{ id: "oven", text: "Order the oven", needs: [{ taskId: "measure", why: "The width" }] }],
    },
    { name: "Habits", kind: "habits", tasks: [{ id: "bake", text: "Bake a loaf", target: 5 }] },
  ];
  const create = async () => {
    const mcp = await makeMcpHarness();
    const plan = await mcp.tool("create_plan", {
      title: "Bakery",
      goal: "Open the bakery",
      doneWhen: "The first customer has paid.",
      projectKey: "github.com/acme/bakery",
      projectName: "Bakery",
      groups,
    });
    expect(plan.isError).toBe(false);
    return { mcp, plan: plan.body };
  };

  it("creates a plan and tells the agent what comes next", async () => {
    const { mcp, plan } = await create();
    expect(plan.url).toBe(`${ORIGIN}/plans/${plan.planId}`);
    expect(plan.next.taskId).toBe("measure");
    expect(plan.groups[1].tasks[0].waitingFor).toEqual(["measure"]);
    expect(plan.withoutFits).toEqual(["oven", "bake"]);
    const listed = await mcp.tool("list_plans", { projectKey: "github.com/acme/bakery" });
    expect(listed.body.plans).toMatchObject([{ planId: plan.planId, done: 0, total: 3 }]);
    expect((await mcp.tool("list_plans", { noProject: true })).body.plans).toEqual([]);
  });

  it("edits by link, all or nothing, and answers questions", async () => {
    const { mcp, plan } = await create();
    const edit = (changes: ReadonlyArray<object>) =>
      mcp.tool("edit_plan", { planId: plan.url, changes });
    const asked = await edit([
      { op: "setTask", taskId: "measure", done: true },
      { op: "addNote", taskId: "oven", text: "Gas or electric?", question: true },
      { op: "markDay", taskId: "bake", date: "2030-01-02", done: true },
    ]);
    expect(asked.body.next.taskId).toBe("oven");
    expect(asked.body.openQuestions).toEqual([{ taskId: "oven", question: "Gas or electric?" }]);
    const refused = await edit([
      { op: "setTask", taskId: "oven", done: true },
      { op: "removeTask", taskId: "gone" },
    ]);
    expect(refused).toMatchObject({ isError: true, body: { error: "change_refused" } });
    const answered = await edit([{ op: "addNote", taskId: "oven", text: "Electric." }]);
    expect(answered.body.openQuestions).toEqual([]);
    expect(answered.body.next.taskId).toBe("oven");
    const renamed = await mcp.tool("edit_plan", { planId: plan.planId, title: "Shop", noProject: true });
    expect(renamed.body).toMatchObject({ title: "Shop", projectId: null });
  });

  it("refuses a goalless plan and needs that point nowhere, and creates nothing", async () => {
    const { mcp } = await create();
    const bad = async (extra: object) =>
      (await mcp.tool("create_plan", { title: "Bad", goal: "Finish", ...extra })).body.error;
    expect(await bad({ goal: "" })).toBe("change_refused");
    expect(
      await bad({ groups: [{ name: "A", tasks: [{ text: "x", needs: [{ taskId: "nope" }] }] }] }),
    ).toBe("change_refused");
    expect((await mcp.tool("list_plans", {})).body.plans).toHaveLength(1);
  });

  it("shares a plan, and holds the agent to its person's role", async () => {
    const { mcp, plan } = await create();
    const share = (role: string) =>
      mcp.tool("share_doc", { planId: plan.planId, email: "guest@example.com", role });
    expect((await share("viewer")).body.member).toMatchObject({ role: "viewer" });
    const guest = await mcp.asUser("guest@example.com");
    const edit = (changes: ReadonlyArray<object>) =>
      guest("edit_plan", { planId: plan.planId, changes });
    const note = { op: "addNote", taskId: "oven", text: "Hello" };
    expect((await guest("read_plan", { planId: plan.planId })).body.role).toBe("viewer");
    expect((await edit([note])).body.error).toBe("forbidden");
    await share("commenter");
    expect((await edit([note])).isError).toBe(false);
    expect((await edit([{ op: "removeTask", taskId: "oven" }])).body.error).toBe("forbidden");
    await mcp.tool("unshare_doc", { planId: plan.planId, email: "guest@example.com" });
    expect((await guest("read_plan", { planId: plan.planId })).body.error).toBe("not_found");
  });
});
