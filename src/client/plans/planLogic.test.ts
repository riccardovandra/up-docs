import { describe, expect, it } from "vitest";

import { applyPlanOps, EMPTY_PLAN, type PlanContent, type PlanOp } from "../../shared/plans.ts";
import {
  dependentsOf,
  fitSummary,
  linkParts,
  localDay,
  MAP,
  planMap,
  stepGroup,
  stepTask,
  taskState,
  turnIntoHabit,
} from "./planLogic.ts";

const writer = {
  author: { userId: "me", name: "Sam", kind: "person" },
  now: 0,
  canEdit: true,
} as const;
const run = (content: PlanContent, ops: ReadonlyArray<PlanOp>) => applyPlanOps(content, ops, writer);
const order = (content: PlanContent) =>
  content.groups.map((group) => group.tasks.map((task) => task.id).join(" "));

const need = (taskId: string) => [{ taskId, why: "" }];
const plan = run(EMPTY_PLAN, [
  { op: "addGroup", id: "room", name: "Room", kind: "tasks" },
  { op: "addGroup", id: "kitchen", name: "Kitchen", kind: "tasks" },
  { op: "addGroup", id: "shop", name: "Shop", kind: "tasks" },
  { op: "addTask", id: "measure", groupId: "room", text: "Measure" },
  { op: "addTask", id: "paint", groupId: "room", text: "Paint", needs: need("measure") },
  { op: "addTask", id: "oven", groupId: "kitchen", text: "Oven", needs: need("measure") },
  { op: "addTask", id: "bake", groupId: "shop", text: "Bake", needs: need("oven") },
]);

describe("moving by one place", () => {
  it("steps a task inside its group, then into the next one", () => {
    const down = run(plan, [stepTask(plan, "measure", 1)!]);
    expect(order(down)).toEqual(["paint measure", "oven", "bake"]);
    const across = run(down, [stepTask(down, "measure", 1)!]);
    expect(order(across)).toEqual(["paint", "measure oven", "bake"]);
    expect(order(run(across, [stepTask(across, "measure", -1)!]))).toEqual([
      "paint measure",
      "oven",
      "bake",
    ]);
    expect(order(run(down, [stepTask(down, "measure", -1)!]))).toEqual(order(plan));
    expect(stepTask(plan, "measure", -1)).toBeNull();
    expect(stepTask(plan, "bake", 1)).toBeNull();
  });

  it("steps a group", () => {
    const names = (content: PlanContent) => content.groups.map((group) => group.id);
    const down = run(plan, [stepGroup(plan, "room", 1)!]);
    expect(names(down)).toEqual(["kitchen", "room", "shop"]);
    expect(names(run(down, [stepGroup(down, "room", -1)!]))).toEqual(names(plan));
    expect(stepGroup(plan, "shop", 1)).toBeNull();
  });
});

describe("turnIntoHabit", () => {
  it("makes a Habits group once and reuses it", () => {
    const first = run(plan, turnIntoHabit(plan, "bake", "habits"));
    expect(first.groups.at(-1)).toMatchObject({ kind: "habits", name: "Habits" });
    expect(run(first, turnIntoHabit(first, "paint", "other")).groups).toHaveLength(4);
  });
});

describe("words", () => {
  it("says what a task waits for and who uses it", () => {
    const [measure, , oven] = plan.groups.flatMap((group) =>
      group.tasks.map((task) => ({ task, group })),
    );
    expect(taskState(plan, measure!)).toBe("Can start now");
    expect(taskState(plan, oven!)).toBe("Waits for 1 task");
    expect(fitSummary(plan, "measure")).toBe(
      "Needs nothing first. 2 tasks use it: “Paint” and “Oven”.",
    );
    expect(fitSummary(plan, "bake")).toBe("Needs “Oven” first. No other task uses it.");
    expect([...dependentsOf(plan, "measure")].toSorted()).toEqual(["bake", "oven", "paint"]);
  });

  it("finds web links and leaves the sentence around them", () => {
    expect(linkParts("See https://example.com/a (or https://example.com/b).")).toEqual([
      { text: "See ", href: null },
      { text: "https://example.com/a", href: "https://example.com/a" },
      { text: " (or ", href: null },
      { text: "https://example.com/b", href: "https://example.com/b" },
      { text: ").", href: null },
    ]);
    expect(linkParts("javascript:alert(1)")).toEqual([{ text: "javascript:alert(1)", href: null }]);
  });

  it("names the day where the person is", () => {
    expect(localDay(new Date(2030, 0, 5, 23, 59))).toBe("2030-01-05");
  });
});

describe("planMap", () => {
  it("draws the selected task's lines without crossing a card", () => {
    // One user in the same column, one in the next, and one two columns away.
    const wide = run(plan, [{ op: "setTask", taskId: "bake", needs: need("measure") }]);
    const map = planMap(wide, "measure");
    expect(map.lines.map((line) => line.key)).toEqual([
      "measure-paint",
      "measure-oven",
      "measure-bake",
    ]);
    for (const { path } of map.lines) {
      const points: Array<[number, number]> = [];
      let [x, y] = [0, 0];
      for (const [, command, a, b] of path.matchAll(/([MHV])([\d.-]+) ?([\d.-]+)?/g)) {
        if (command === "V") y = Number(a);
        else x = Number(a);
        if (command === "M") y = Number(b);
        points.push([x, y]);
      }
      for (const [index, [toX, toY]] of points.entries()) {
        const [fromX, fromY] = points[index - 1] ?? [toX, toY];
        for (const card of map.cards) {
          const crosses =
            Math.max(fromX, toX) > card.x &&
            Math.min(fromX, toX) < card.x + MAP.width &&
            Math.max(fromY, toY) > card.y &&
            Math.min(fromY, toY) < card.y + MAP.height;
          expect(crosses).toBe(false);
        }
      }
    }
    expect(planMap(wide, null).lines).toEqual([]);
  });
});
