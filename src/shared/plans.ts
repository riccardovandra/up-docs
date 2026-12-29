// Plans: a goal that can be finished, reached by small tasks in groups that
// are ordered by what blocks what. The model, the one function that changes a
// plan (the Worker and the open page both run it), and what is worked out from
// it: progress, what can start and what comes next. Nothing here is a status
// someone keeps up by hand.

import type { DocRole } from "./access.ts";

export const PLANS_PATH = "/plans";
export const planPath = (planId: string) => `${PLANS_PATH}/${planId}`;

export const MAX_PLAN_TITLE_LENGTH = 200;
export const MAX_PLAN_OPS = 200;
export const MAX_PLAN_TASK_LENGTH = 300;
export const MAX_PLAN_TEXT_LENGTH = 5_000;
export const MAX_PLAN_NOTE_LENGTH = 2_000;
const MAX_GROUPS = 30;
const MAX_TASKS = 300;
const MAX_NEEDS = 20;
const MAX_NOTES = 100;
const MAX_DAYS = 400;
/** The stored plan, as JSON characters. */
const MAX_CONTENT_LENGTH = 400_000;

/** Days a habit is kept before it counts as held, unless the habit sets its own. */
export const DEFAULT_HABIT_DAYS = 10;
const MAX_HABIT_DAYS = 365;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const isPlanId = (value: unknown): value is string =>
  typeof value === "string" && ID.test(value);

// ---- the model ----

export interface PlanAuthor {
  readonly userId: string;
  readonly name: string;
  readonly kind: "person" | "agent";
}

export interface PlanNote {
  readonly id: string;
  readonly text: string;
  readonly at: number;
  readonly by: PlanAuthor;
  /** Asked of an agent. Open until an agent writes a later note on the task. */
  readonly question: boolean;
}

/** Another task this one waits for, and what it takes from it. */
export interface PlanNeed {
  readonly taskId: string;
  readonly why: string;
}

export interface PlanTask {
  readonly id: string;
  readonly text: string;
  /** What it is. */
  readonly what: string;
  /** How it fits in the whole plan. */
  readonly fits: string;
  readonly needs: ReadonlyArray<PlanNeed>;
  readonly notes: ReadonlyArray<PlanNote>;
  /** Ticked. A habit is done by its days instead. */
  readonly done: boolean;
  /** The days a habit was kept, `YYYY-MM-DD`, in order. */
  readonly days: ReadonlyArray<string>;
  /** How many days make the habit held. */
  readonly target: number;
}

export interface PlanGroup {
  readonly id: string;
  readonly name: string;
  readonly kind: "tasks" | "habits";
  readonly tasks: ReadonlyArray<PlanTask>;
}

export interface PlanContent {
  readonly goal: string;
  readonly doneWhen: string;
  readonly groups: ReadonlyArray<PlanGroup>;
}

export const EMPTY_PLAN: PlanContent = { goal: "", doneWhen: "", groups: [] };

// ---- changes ----

/** Where something goes: after that id, first (null), or last (absent). */
type After = string | null | undefined;

export type PlanOp =
  | { readonly op: "setPlan"; readonly goal?: string; readonly doneWhen?: string }
  | {
      readonly op: "addGroup";
      readonly id: string;
      readonly name: string;
      readonly kind: PlanGroup["kind"];
      readonly after?: After;
    }
  | { readonly op: "renameGroup"; readonly groupId: string; readonly name: string }
  | { readonly op: "moveGroup"; readonly groupId: string; readonly after: string | null }
  | { readonly op: "removeGroup"; readonly groupId: string }
  | {
      readonly op: "addTask";
      readonly id: string;
      readonly groupId: string;
      readonly text: string;
      readonly what?: string;
      readonly fits?: string;
      readonly needs?: ReadonlyArray<PlanNeed>;
      readonly target?: number;
      readonly after?: After;
    }
  | {
      readonly op: "setTask";
      readonly taskId: string;
      readonly text?: string;
      readonly what?: string;
      readonly fits?: string;
      readonly needs?: ReadonlyArray<PlanNeed>;
      readonly done?: boolean;
      readonly target?: number;
    }
  | {
      readonly op: "moveTask";
      readonly taskId: string;
      readonly groupId: string;
      readonly after?: After;
    }
  | { readonly op: "removeTask"; readonly taskId: string }
  | {
      readonly op: "markDay";
      readonly taskId: string;
      readonly date: string;
      readonly done: boolean;
    }
  | {
      readonly op: "addNote";
      readonly id: string;
      readonly taskId: string;
      readonly text: string;
      readonly question: boolean;
    }
  | { readonly op: "removeNote"; readonly taskId: string; readonly noteId: string };

/** A change that cannot be read or applied; the message says why in plain words. */
export class PlanError extends Error {
  readonly code: "invalid" | "not_found" | "forbidden";

  constructor(message: string, code: PlanError["code"] = "invalid") {
    super(message);
    this.code = code;
  }
}

/** Whether every op only adds or removes notes, which a commenter may do. */
export const onlyNotes = (ops: ReadonlyArray<PlanOp>) =>
  ops.every((op) => op.op === "addNote" || op.op === "removeNote");

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads untrusted ops. Ids left out of the adding ops are made with `newId`. */
export function parsePlanOps(value: unknown, newId: () => string): ReadonlyArray<PlanOp> {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PLAN_OPS) {
    throw new PlanError(`Send a list of 1 to ${MAX_PLAN_OPS} changes.`);
  }
  return value.map((raw: unknown, index) => {
    try {
      return parseOp(raw, newId);
    } catch (cause) {
      if (cause instanceof PlanError) {
        throw new PlanError(`Change ${index + 1}: ${cause.message}`, cause.code);
      }
      throw cause;
    }
  });
}

const OP_FIELDS: Readonly<Record<PlanOp["op"], ReadonlyArray<string>>> = {
  setPlan: ["goal", "doneWhen"],
  addGroup: ["id", "name", "kind", "after"],
  renameGroup: ["groupId", "name"],
  moveGroup: ["groupId", "after"],
  removeGroup: ["groupId"],
  addTask: ["id", "groupId", "text", "what", "fits", "needs", "target", "after"],
  setTask: ["taskId", "text", "what", "fits", "needs", "done", "target"],
  moveTask: ["taskId", "groupId", "after"],
  removeTask: ["taskId"],
  markDay: ["taskId", "date", "done"],
  addNote: ["id", "taskId", "text", "question"],
  removeNote: ["taskId", "noteId"],
};

function parseOp(raw: unknown, newId: () => string): PlanOp {
  if (!isObject(raw) || typeof raw.op !== "string" || !Object.hasOwn(OP_FIELDS, raw.op)) {
    throw new PlanError(`"op" must be one of ${Object.keys(OP_FIELDS).join(", ")}.`);
  }
  const name = raw.op as PlanOp["op"];
  // A misspelt field would otherwise be dropped in silence.
  const unknown = Object.keys(raw).find((key) => key !== "op" && !OP_FIELDS[name].includes(key));
  if (unknown) {
    throw new PlanError(`${name} has no "${unknown}". It takes ${OP_FIELDS[name].join(", ")}.`);
  }

  const id = (key: string): string => {
    const value = raw[key];
    if (!isPlanId(value)) throw new PlanError(`"${key}" must be an id from this plan.`);
    return value;
  };
  const ownId = () => (raw.id === undefined ? newId() : id("id"));
  const line = (key: string, max: number): string => {
    const value = raw[key];
    const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
    if (!text || text.length > max) {
      throw new PlanError(`"${key}" must be text of 1 to ${max} characters.`);
    }
    return text;
  };
  const text = (key: string, max = MAX_PLAN_TEXT_LENGTH): string => {
    const value = raw[key];
    if (typeof value !== "string" || value.length > max) {
      throw new PlanError(`"${key}" must be text of at most ${max} characters.`);
    }
    return value.replace(/\r\n?/g, "\n").trim();
  };
  const flag = (key: string): boolean => {
    const value = raw[key];
    if (typeof value !== "boolean") throw new PlanError(`"${key}" must be true or false.`);
    return value;
  };
  const target = (): number => {
    const value = raw.target;
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > MAX_HABIT_DAYS
    ) {
      throw new PlanError(`"target" must be a number of days from 1 to ${MAX_HABIT_DAYS}.`);
    }
    return value;
  };
  const needs = (): ReadonlyArray<PlanNeed> => {
    const value = raw.needs;
    if (!Array.isArray(value) || value.length > MAX_NEEDS) {
      throw new PlanError(`"needs" must be a list of at most ${MAX_NEEDS} {taskId, why}.`);
    }
    return value.map((need: unknown) => {
      if (!isObject(need) || !isPlanId(need.taskId)) {
        throw new PlanError('Each of "needs" must be {taskId, why}, with a task id from this plan.');
      }
      const why = need.why ?? "";
      if (typeof why !== "string" || why.length > MAX_PLAN_TASK_LENGTH) {
        throw new PlanError(`"why" must be text of at most ${MAX_PLAN_TASK_LENGTH} characters.`);
      }
      return { taskId: need.taskId, why: why.replace(/\s+/g, " ").trim() };
    });
  };
  const after = () =>
    raw.after === undefined ? {} : { after: raw.after === null ? null : id("after") };
  const optional = <K extends string, V>(key: K, read: (key: K) => V) =>
    raw[key] === undefined ? {} : ({ [key]: read(key) } as Record<K, V>);

  switch (name) {
    case "setPlan":
      return {
        op: name,
        ...optional("goal", (key) => line(key, MAX_PLAN_TASK_LENGTH)),
        ...optional("doneWhen", (key) => text(key, 1_000)),
      };
    case "addGroup": {
      const kind = raw.kind ?? "tasks";
      if (kind !== "tasks" && kind !== "habits") {
        throw new PlanError('"kind" must be tasks or habits.');
      }
      return { op: name, id: ownId(), name: line("name", 100), kind, ...after() };
    }
    case "renameGroup":
      return { op: name, groupId: id("groupId"), name: line("name", 100) };
    case "moveGroup":
      return { op: name, groupId: id("groupId"), after: raw.after == null ? null : id("after") };
    case "removeGroup":
      return { op: name, groupId: id("groupId") };
    case "addTask":
      return {
        op: name,
        id: ownId(),
        groupId: id("groupId"),
        text: line("text", MAX_PLAN_TASK_LENGTH),
        ...optional("what", (key) => text(key)),
        ...optional("fits", (key) => text(key)),
        ...optional("needs", needs),
        ...optional("target", target),
        ...after(),
      };
    case "setTask":
      return {
        op: name,
        taskId: id("taskId"),
        ...optional("text", (key) => line(key, MAX_PLAN_TASK_LENGTH)),
        ...optional("what", (key) => text(key)),
        ...optional("fits", (key) => text(key)),
        ...optional("needs", needs),
        ...optional("done", flag),
        ...optional("target", target),
      };
    case "moveTask":
      return { op: name, taskId: id("taskId"), groupId: id("groupId"), ...after() };
    case "removeTask":
      return { op: name, taskId: id("taskId") };
    case "markDay": {
      const date = raw.date;
      if (typeof date !== "string" || !isDay(date)) {
        throw new PlanError('"date" must be a day as YYYY-MM-DD.');
      }
      return { op: name, taskId: id("taskId"), date, done: flag("done") };
    }
    case "addNote": {
      const note = text("text", MAX_PLAN_NOTE_LENGTH);
      if (!note) throw new PlanError('"text" must not be empty.');
      return {
        op: name,
        id: ownId(),
        taskId: id("taskId"),
        text: note,
        question: raw.question === undefined ? false : flag("question"),
      };
    }
    case "removeNote":
      return { op: name, taskId: id("taskId"), noteId: id("noteId") };
  }
}

function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** Puts `item` after the entry with id `after`: first for null, last when absent. */
function placed<A extends { readonly id: string }>(
  list: ReadonlyArray<A>,
  item: A,
  after: After,
  what: string,
): ReadonlyArray<A> {
  if (after === undefined) return [...list, item];
  if (after === null) return [item, ...list];
  const index = list.findIndex((entry) => entry.id === after);
  if (index === -1) throw new PlanError(`"after" names no ${what} there.`, "not_found");
  return list.toSpliced(index + 1, 0, item);
}

export interface PlanWriter {
  readonly author: PlanAuthor;
  readonly now: number;
  /** False for a commenter, who removes only their own notes. */
  readonly canEdit: boolean;
}

/** The plan with every op applied in order, or a PlanError and nothing changed. */
export function applyPlanOps(
  content: PlanContent,
  ops: ReadonlyArray<PlanOp>,
  writer: PlanWriter,
): PlanContent {
  let next = content;
  for (const op of ops) next = applyOp(next, op, writer);
  const tasks = planTasks(next);
  if (next.groups.length > MAX_GROUPS) {
    throw new PlanError(`A plan holds at most ${MAX_GROUPS} groups.`);
  }
  if (tasks.length > MAX_TASKS) throw new PlanError(`A plan holds at most ${MAX_TASKS} tasks.`);
  if (JSON.stringify(next).length > MAX_CONTENT_LENGTH) throw new PlanError("The plan is too large.");
  assertNeeds(tasks.map((entry) => entry.task));
  return next;
}

function applyOp(content: PlanContent, op: PlanOp, writer: PlanWriter): PlanContent {
  const groups = content.groups;
  const group = (groupId: string): PlanGroup => {
    const found = groups.find((entry) => entry.id === groupId);
    if (!found) throw new PlanError("That group is no longer in the plan.", "not_found");
    return found;
  };
  const owner = (taskId: string): PlanGroup => {
    const found = groups.find((entry) => entry.tasks.some((task) => task.id === taskId));
    if (!found) throw new PlanError("That task is no longer in the plan.", "not_found");
    return found;
  };
  const withGroup = (changed: PlanGroup): PlanContent => ({
    ...content,
    groups: groups.map((entry) => (entry.id === changed.id ? changed : entry)),
  });
  const withTask = (taskId: string, change: (task: PlanTask) => PlanTask): PlanContent => {
    const from = owner(taskId);
    return withGroup({
      ...from,
      tasks: from.tasks.map((task) => (task.id === taskId ? change(task) : task)),
    });
  };
  /** Tasks that waited for a removed one no longer do. */
  const without = (removed: ReadonlySet<string>, from: PlanContent): PlanContent => ({
    ...from,
    groups: from.groups.map((entry) => ({
      ...entry,
      tasks: entry.tasks
        .filter((task) => !removed.has(task.id))
        .map((task) =>
          task.needs.some((need) => removed.has(need.taskId))
            ? { ...task, needs: task.needs.filter((need) => !removed.has(need.taskId)) }
            : task,
        ),
    })),
  });

  switch (op.op) {
    case "setPlan":
      return {
        ...content,
        goal: op.goal ?? content.goal,
        doneWhen: op.doneWhen ?? content.doneWhen,
      };
    case "addGroup": {
      if (groups.some((entry) => entry.id === op.id)) {
        throw new PlanError(`There is already a group with the id "${op.id}".`);
      }
      const added: PlanGroup = { id: op.id, name: op.name, kind: op.kind, tasks: [] };
      return { ...content, groups: placed(groups, added, op.after, "group") };
    }
    case "renameGroup":
      return withGroup({ ...group(op.groupId), name: op.name });
    case "moveGroup": {
      const moved = group(op.groupId);
      if (op.after === op.groupId) return content;
      const rest = groups.filter((entry) => entry.id !== op.groupId);
      return { ...content, groups: placed(rest, moved, op.after, "group") };
    }
    case "removeGroup": {
      const removed = group(op.groupId);
      return without(new Set(removed.tasks.map((task) => task.id)), {
        ...content,
        groups: groups.filter((entry) => entry.id !== op.groupId),
      });
    }
    case "addTask": {
      const into = group(op.groupId);
      if (groups.some((entry) => entry.tasks.some((task) => task.id === op.id))) {
        throw new PlanError(`There is already a task with the id "${op.id}".`);
      }
      const added: PlanTask = {
        id: op.id,
        text: op.text,
        what: op.what ?? "",
        fits: op.fits ?? "",
        needs: op.needs ?? [],
        notes: [],
        done: false,
        days: [],
        target: op.target ?? DEFAULT_HABIT_DAYS,
      };
      return withGroup({ ...into, tasks: placed(into.tasks, added, op.after, "task") });
    }
    case "setTask":
      return withTask(op.taskId, (task) => ({
        ...task,
        text: op.text ?? task.text,
        what: op.what ?? task.what,
        fits: op.fits ?? task.fits,
        needs: op.needs ?? task.needs,
        done: op.done ?? task.done,
        target: op.target ?? task.target,
      }));
    case "moveTask": {
      const from = owner(op.taskId);
      const into = group(op.groupId);
      if (op.after === op.taskId) return content;
      const task = from.tasks.find((entry) => entry.id === op.taskId)!;
      return {
        ...content,
        groups: groups.map((entry) => {
          const rest = entry.tasks.filter((other) => other.id !== op.taskId);
          if (entry.id === into.id) return { ...entry, tasks: placed(rest, task, op.after, "task") };
          return entry.id === from.id ? { ...entry, tasks: rest } : entry;
        }),
      };
    }
    case "removeTask":
      owner(op.taskId);
      return without(new Set([op.taskId]), content);
    case "markDay":
      if (owner(op.taskId).kind !== "habits") {
        throw new PlanError("Only a habit is marked by day; tick a task with setTask {done}.");
      }
      return withTask(op.taskId, (task) => {
        const others = task.days.filter((day) => day !== op.date);
        const days = op.done ? [...others, op.date].toSorted() : others;
        if (days.length > MAX_DAYS) throw new PlanError(`A habit keeps at most ${MAX_DAYS} days.`);
        return { ...task, days };
      });
    case "addNote":
      return withTask(op.taskId, (task) => {
        if (task.notes.length >= MAX_NOTES) {
          throw new PlanError(`A task holds at most ${MAX_NOTES} notes.`);
        }
        if (task.notes.some((note) => note.id === op.id)) {
          throw new PlanError(`There is already a note with the id "${op.id}".`);
        }
        const note: PlanNote = {
          id: op.id,
          text: op.text,
          at: writer.now,
          by: writer.author,
          question: op.question,
        };
        return { ...task, notes: [...task.notes, note] };
      });
    case "removeNote":
      return withTask(op.taskId, (task) => {
        const note = task.notes.find((entry) => entry.id === op.noteId);
        if (!note) throw new PlanError("That note is no longer in the plan.", "not_found");
        if (!writer.canEdit && note.by.userId !== writer.author.userId) {
          throw new PlanError("You can only remove your own notes.", "forbidden");
        }
        return { ...task, notes: task.notes.filter((entry) => entry.id !== op.noteId) };
      });
  }
}

/** Every need names another task once, and no task waits for itself through others. */
function assertNeeds(tasks: ReadonlyArray<PlanTask>): void {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  for (const task of tasks) {
    if (new Set(task.needs.map((need) => need.taskId)).size !== task.needs.length) {
      throw new PlanError(`"${task.text}" lists the same task twice in what it needs.`);
    }
    for (const need of task.needs) {
      if (!byId.has(need.taskId)) {
        throw new PlanError(`"${task.text}" needs a task that is not in the plan.`, "not_found");
      }
    }
  }
  const cleared = new Set<string>();
  const visit = (task: PlanTask, path: ReadonlySet<string>): void => {
    if (cleared.has(task.id)) return;
    if (path.has(task.id)) {
      throw new PlanError(`"${task.text}" would wait for itself. Two tasks cannot need each other.`);
    }
    const onward = new Set(path).add(task.id);
    for (const need of task.needs) visit(byId.get(need.taskId)!, onward);
    cleared.add(task.id);
  };
  for (const task of tasks) visit(task, new Set());
}

/** What a change did, for the Undo button and its tooltip. `before` is the plan it was made on. */
export function describePlanOps(ops: ReadonlyArray<PlanOp>, before: PlanContent): string {
  const added = ops.filter((op) => op.op === "addTask").length;
  const removed = ops.filter((op) => op.op === "removeTask").length;
  if (ops.length > 1) {
    const move = ops.find((op) => op.op === "moveTask");
    if (ops.length === 2 && move && ops[0]!.op === "addGroup") return "Turned into a habit";
    const parts = [
      ...(added > 0 ? [`${added} added`] : []),
      ...(removed > 0 ? [`${removed} deleted`] : []),
      ...(ops.length > added + removed ? [`${ops.length - added - removed} changed`] : []),
    ];
    return parts.join(", ");
  }
  const op = ops[0]!;
  switch (op.op) {
    case "setPlan":
      return op.goal !== undefined ? "Goal changed" : "“Done when” changed";
    case "addGroup":
      return "Group added";
    case "renameGroup":
      return "Group renamed";
    case "moveGroup":
      return "Group moved";
    case "removeGroup":
      return "Group deleted";
    case "addTask":
      return "Task added";
    case "setTask":
      if (op.done !== undefined) return op.done ? "Task ticked" : "Task unticked";
      if (op.text !== undefined) return "Task rewritten";
      return op.needs !== undefined ? "Needs changed" : "Context changed";
    case "moveTask": {
      const into = before.groups.find((group) => group.id === op.groupId);
      const stays = into?.tasks.some((task) => task.id === op.taskId);
      return into && !stays ? `Moved to ${into.name}` : "Task moved";
    }
    case "removeTask":
      return "Task deleted";
    case "markDay":
      return op.done ? "Day marked" : "Day unmarked";
    case "addNote":
      return op.question ? "Question added" : "Note added";
    case "removeNote":
      return "Note deleted";
  }
}

// ---- worked out from the plan ----

export interface PlacedTask {
  readonly task: PlanTask;
  readonly group: PlanGroup;
}

/** Every task in plan order, with its group. */
export const planTasks = (content: PlanContent): ReadonlyArray<PlacedTask> =>
  content.groups.flatMap((group) => group.tasks.map((task) => ({ task, group })));

/** A task is done when ticked, a habit when kept for as many days as it asks. */
export const isTaskDone = ({ task, group }: PlacedTask): boolean =>
  group.kind === "habits" ? task.days.length >= task.target : task.done;

/** The tasks that use this one, in plan order, with what they take from it. */
export const usersOf = (
  content: PlanContent,
  taskId: string,
): ReadonlyArray<PlacedTask & { readonly why: string }> =>
  planTasks(content).flatMap((entry) => {
    const need = entry.task.needs.find((each) => each.taskId === taskId);
    return need ? [{ ...entry, why: need.why }] : [];
  });

/** What this task still waits for: the tasks it needs that are not done. */
export function waitingFor(content: PlanContent, task: PlanTask): ReadonlyArray<PlacedTask> {
  const needed = new Set(task.needs.map((need) => need.taskId));
  return planTasks(content).filter((entry) => needed.has(entry.task.id) && !isTaskDone(entry));
}

/** The next thing to do: the first open task in plan order that waits for nothing. */
export function nextTask(content: PlanContent): PlacedTask | null {
  return (
    planTasks(content).find(
      (entry) =>
        entry.group.kind === "tasks" &&
        !entry.task.done &&
        waitingFor(content, entry.task).length === 0,
    ) ?? null
  );
}

/** How far a group is, 0 to 1. A habit counts for the share of its days kept. */
export function groupProgress(group: PlanGroup): number {
  if (group.tasks.length === 0) return 0;
  const parts = group.tasks.map((task) =>
    group.kind === "habits"
      ? Math.min(1, task.days.length / task.target)
      : task.done
        ? 1
        : 0,
  );
  return parts.reduce((sum: number, part) => sum + part, 0) / parts.length;
}

export const planCounts = (content: PlanContent) => {
  const tasks = planTasks(content);
  return { done: tasks.filter(isTaskDone).length, total: tasks.length };
};

/** Questions to an agent with no later note from one. */
export const openQuestions = (task: PlanTask): ReadonlyArray<PlanNote> =>
  task.notes.filter(
    (note, index) =>
      note.question && !task.notes.slice(index + 1).some((later) => later.by.kind === "agent"),
  );

// ---- wire types ----

/** One plan in `GET /api/plans`: a line in the list. */
export interface PlanListItem {
  readonly id: string;
  readonly title: string;
  readonly projectId: string | null;
  readonly role: DocRole;
  readonly done: number;
  readonly total: number;
  readonly updatedAt: number;
}

/** `GET /api/plans/:id`, and what every write returns: the plan as one caller sees it. */
export interface PlanView {
  readonly id: string;
  readonly title: string;
  readonly projectId: string | null;
  /** Null for no project, and for one the caller cannot see. */
  readonly project: { readonly key: string; readonly name: string } | null;
  readonly role: DocRole;
  readonly revision: number;
  readonly content: PlanContent;
  /** The last change, which `POST /api/plans/:id/undo` takes back; null when there is none. */
  readonly undo: {
    readonly summary: string;
    readonly by: Pick<PlanAuthor, "name" | "kind">;
  } | null;
  readonly updatedAt: number;
}

/** `GET /api/plans/:id?since=<revision>` when nothing changed since. */
export interface PlanUnchanged {
  readonly unchanged: true;
  readonly role: DocRole;
}
