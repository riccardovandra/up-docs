import { describe, expect, it } from "vitest";

import {
  applyPlanOps,
  EMPTY_PLAN,
  groupProgress,
  nextTask,
  openQuestions,
  parsePlanOps,
  planCounts,
  PlanError,
  usersOf,
  waitingFor,
  type PlanContent,
  type PlanWriter,
} from "./plans.ts";

const writer: PlanWriter = {
  author: { userId: "u1", name: "Sam", kind: "person" },
  now: 1,
  canEdit: true,
};
let ids = 0;
const run = (content: PlanContent, ops: ReadonlyArray<object>, by: PlanWriter = writer) =>
  applyPlanOps(content, parsePlanOps(ops, () => `new-${++ids}`), by);
const ids_ = (content: PlanContent) =>
  content.groups.map((group) => [group.id, ...group.tasks.map((task) => task.id)]);
const task = (content: PlanContent, id: string) =>
  content.groups.flatMap((group) => group.tasks).find((entry) => entry.id === id)!;

/** Opening a bakery: measure, then two things that use the measurements, and one habit. */
const bakery = run(EMPTY_PLAN, [
  { op: "setPlan", goal: "Open the bakery", doneWhen: "The first customer has paid." },
  { op: "addGroup", id: "room", name: "Room" },
  { op: "addGroup", id: "kitchen", name: "Kitchen" },
  { op: "addGroup", id: "habits", name: "Habits", kind: "habits" },
  { op: "addTask", id: "measure", groupId: "room", text: "Measure the room" },
  { op: "addTask", id: "paint", groupId: "room", text: "Paint the walls" },
  {
    op: "addTask",
    id: "oven",
    groupId: "kitchen",
    text: "Order the oven",
    needs: [{ taskId: "measure", why: "The width of the wall" }],
  },
  { op: "addTask", id: "bake", groupId: "habits", text: "Bake a test loaf", target: 2 },
]);

describe("applyPlanOps", () => {
  it("places, moves and removes groups and tasks", () => {
    const added = run(bakery, [{ op: "addTask", id: "door", groupId: "room", text: "Fix the door", after: null }]);
    expect(ids_(added)[0]).toEqual(["room", "door", "measure", "paint"]);
    const moved = run(added, [
      { op: "moveTask", taskId: "door", groupId: "kitchen", after: "oven" },
      { op: "moveGroup", groupId: "kitchen", after: null },
    ]);
    expect(ids_(moved)).toEqual([
      ["kitchen", "oven", "door"],
      ["room", "measure", "paint"],
      ["habits", "bake"],
    ]);
    expect(ids_(run(moved, [{ op: "moveTask", taskId: "door", groupId: "kitchen", after: null }]))[0]).toEqual([
      "kitchen",
      "door",
      "oven",
    ]);
  });

  it("frees the tasks that needed a removed one", () => {
    expect(task(run(bakery, [{ op: "removeTask", taskId: "measure" }]), "oven").needs).toEqual([]);
    expect(task(run(bakery, [{ op: "removeGroup", groupId: "room" }]), "oven").needs).toEqual([]);
  });

  it("refuses a task that would wait for itself, and needs outside the plan", () => {
    const needs = (taskId: string, on: string) => [{ op: "setTask", taskId, needs: [{ taskId: on, why: "" }] }];
    expect(() => run(bakery, needs("measure", "oven"))).toThrow(/wait for itself/);
    expect(() => run(bakery, needs("oven", "oven"))).toThrow(/wait for itself/);
    expect(() => run(bakery, needs("oven", "gone"))).toThrow(/not in the plan/);
  });

  it("changes nothing when one op of a list is refused", () => {
    const before = JSON.stringify(bakery);
    expect(() =>
      run(bakery, [
        { op: "setTask", taskId: "paint", done: true },
        { op: "removeTask", taskId: "gone" },
      ]),
    ).toThrow(PlanError);
    expect(JSON.stringify(bakery)).toBe(before);
  });

  it("lets a commenter remove only their own notes", () => {
    const noted = run(bakery, [{ op: "addNote", id: "n1", taskId: "oven", text: "Gas or electric?" }]);
    const other: PlanWriter = { ...writer, author: { ...writer.author, userId: "u2" }, canEdit: false };
    const remove = [{ op: "removeNote", taskId: "oven", noteId: "n1" }];
    expect(() => run(noted, remove, other)).toThrow(/your own notes/);
    expect(task(run(noted, remove, { ...writer, canEdit: false }), "oven").notes).toEqual([]);
  });
});

describe("parsePlanOps", () => {
  it.each([
    [[{ op: "explode" }], /"op" must be one of/],
    [[{ op: "setTask", taskId: "a", txet: "x" }], /has no "txet"/],
    [[{ op: "addTask", groupId: "a", text: "  " }], /"text" must be text/],
    [[{ op: "markDay", taskId: "a", date: "2030-02-30", done: true }], /YYYY-MM-DD/],
    [[{ op: "setTask", taskId: "a", target: 0 }], /number of days/],
    [[], /list of 1 to/],
  ])("refuses %j", (ops, message) => {
    expect(() => parsePlanOps(ops, () => "x")).toThrow(message);
  });
});

describe("what follows from a plan", () => {
  it("finds the next task, what waits, and who uses a task", () => {
    expect(nextTask(bakery)?.task.id).toBe("measure");
    expect(waitingFor(bakery, task(bakery, "oven")).map((entry) => entry.task.id)).toEqual(["measure"]);
    expect(usersOf(bakery, "measure").map(({ task: { id }, why }) => [id, why])).toEqual([
      ["oven", "The width of the wall"],
    ]);
    // Paint is ticked first: the oven still waits for the measurements.
    const painted = run(bakery, [{ op: "setTask", taskId: "paint", done: true }]);
    expect(nextTask(painted)?.task.id).toBe("measure");
    const measured = run(painted, [{ op: "setTask", taskId: "measure", done: true }]);
    expect(nextTask(measured)?.task.id).toBe("oven");
    expect(nextTask(run(measured, [{ op: "setTask", taskId: "oven", done: true }]))).toBeNull();
  });

  it("counts a habit by its days, each day once", () => {
    const day = (date: string, done = true) => ({ op: "markDay", taskId: "bake", date, done });
    const once = run(bakery, [day("2030-01-02"), day("2030-01-02")]);
    expect(groupProgress(once.groups[2]!)).toBe(0.5);
    expect(planCounts(once)).toEqual({ done: 0, total: 4 });
    const held = run(once, [day("2030-01-01")]);
    expect(task(held, "bake").days).toEqual(["2030-01-01", "2030-01-02"]);
    expect(planCounts(held).done).toBe(1);
    expect(planCounts(run(held, [day("2030-01-01", false)])).done).toBe(0);
  });

  it("keeps a question open until an agent writes after it", () => {
    const asked = run(bakery, [
      { op: "addNote", taskId: "oven", text: "Which size fits?", question: true },
      { op: "addNote", taskId: "oven", text: "The wall is brick." },
    ]);
    expect(openQuestions(task(asked, "oven"))).toHaveLength(1);
    const answered = run(asked, [{ op: "addNote", taskId: "oven", text: "60 cm." }], {
      ...writer,
      author: { userId: "u1", name: "Helper", kind: "agent" },
    });
    expect(openQuestions(task(answered, "oven"))).toEqual([]);
  });
});
