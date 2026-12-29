import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyPlanOps, type PlanAuthor, type PlanOp, type PlanView } from "../../shared/plans.ts";
import type { PlanWrite } from "./plansApi.ts";
import { PlanSync } from "./planSync.ts";

const me: PlanAuthor = { userId: "me", name: "Sam", kind: "person" };
const add = (id: string): PlanOp => ({ op: "addTask", id, groupId: "room", text: id });

const start: PlanView = {
  id: "plan",
  title: "Bakery",
  projectId: null,
  project: null,
  role: "editor",
  revision: 1,
  content: {
    goal: "Open the bakery",
    doneWhen: "",
    groups: [{ id: "room", name: "Room", kind: "tasks", tasks: [] }],
  },
  undo: null,
  updatedAt: 0,
};

/** A server holding one plan, whose next answers can be replaced. */
function setup() {
  let plan = start;
  const answers: Array<PlanWrite> = [];
  const sent: Array<string> = [];
  const seen = new Set<string>();
  const apply = (ops: ReadonlyArray<PlanOp>) => {
    const content = applyPlanOps(plan.content, ops, { author: me, now: 0, canEdit: true });
    plan = { ...plan, content, revision: plan.revision + 1 };
  };
  const sync = new PlanSync(start, {
    me,
    now: () => 0,
    transport: {
      change: async (id, ops) => {
        sent.push(id);
        const answer = answers.shift();
        if (answer) return answer;
        if (!seen.has(id)) apply(ops);
        seen.add(id);
        return { kind: "applied", plan };
      },
      undo: async (revision) => {
        const answer = answers.shift();
        if (answer) return answer;
        if (revision !== plan.revision) return { kind: "refused", message: null };
        plan = { ...start, revision: plan.revision + 1 };
        return { kind: "applied", plan };
      },
      since: async (revision) =>
        revision === plan.revision ? { unchanged: true, role: plan.role } : { plan },
    },
  });
  const shown = () => sync.state().content.groups[0]!.tasks.map((task) => task.id);
  return { sync, answers, sent, shown, elsewhere: apply, server: () => plan };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe("PlanSync", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("shows a change at once and says when it is saved", async () => {
    const { sync, shown, server } = setup();
    expect(sync.change([add("a")])).toBe(true);
    expect(shown()).toEqual(["a"]);
    expect(sync.state().saving).toBe("saving");
    expect(sync.unsaved).toBe(true);
    await settle();
    expect(sync.state()).toMatchObject({ saving: "saved", plan: server() });
    expect(sync.unsaved).toBe(false);
  });

  it("keeps a change that did not go through and sends it again under the same id", async () => {
    const { sync, answers, sent, shown, server } = setup();
    answers.push({ kind: "failed" });
    sync.change([add("a")]);
    await settle();
    expect(sync.state().saving).toBe("retrying");
    sync.change([add("b")]);
    await settle();
    expect(shown()).toEqual(["a", "b"]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sync.state().saving).toBe("saved");
    expect(server().content.groups[0]!.tasks.map((task) => task.id)).toEqual(["a", "b"]);
    expect(new Set(sent).size).toBe(2);
  });

  it("drops a change the server refuses and says why", async () => {
    const { sync, answers, shown } = setup();
    answers.push({ kind: "refused", message: "That task is no longer in the plan." });
    sync.change([add("a")]);
    await settle();
    expect(shown()).toEqual([]);
    expect(sync.state()).toMatchObject({
      saving: "saved",
      notice: "Not saved: That task is no longer in the plan.",
    });
  });

  it("does not send a change the plan cannot take", async () => {
    const { sync, sent } = setup();
    expect(sync.change([{ op: "removeTask", taskId: "gone" }])).toBe(false);
    await settle();
    expect(sent).toEqual([]);
    expect(sync.state().notice).toContain("no longer in the plan");
  });

  it("brings in changes made elsewhere and keeps its own on top", async () => {
    const { sync, answers, shown, elsewhere } = setup();
    answers.push({ kind: "failed" });
    sync.change([add("mine")]);
    await settle();
    elsewhere([add("theirs")]);
    await sync.refresh();
    expect(shown()).toEqual(["theirs", "mine"]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(shown()).toEqual(["theirs", "mine"]);
  });

  it("undoes after what is pending is saved, and says when it could not", async () => {
    const { sync, answers, shown } = setup();
    sync.change([add("a")]);
    sync.undo();
    await settle();
    expect(shown()).toEqual([]);
    answers.push({ kind: "refused", message: null });
    sync.undo();
    await settle();
    expect(sync.state().notice).toContain("nothing was undone");
  });

  it("stops when the plan is gone", async () => {
    const { sync, answers } = setup();
    answers.push({ kind: "gone" });
    sync.change([add("a")]);
    await settle();
    expect(sync.state().gone).toBe(true);
    expect(sync.unsaved).toBe(false);
  });
});
