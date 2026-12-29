// The MCP tools for plans: list, create, read and edit. An edit is the same
// list of ops the plan page sends (shared/plans.ts), applied at once and taken
// back with the page's Undo.

import type { DocRole } from "../shared/access.ts";
import {
  DEFAULT_HABIT_DAYS,
  isPlanId,
  isTaskDone,
  MAX_PLAN_OPS,
  MAX_PLAN_TITLE_LENGTH,
  nextTask,
  openQuestions,
  parsePlanOps,
  planCounts,
  PlanError,
  planPath,
  planTasks,
  waitingFor,
  type PlanOp,
  type PlanView,
} from "../shared/plans.ts";
import { randomId } from "./crypto.ts";
import { NotFoundError } from "./docs.ts";
import { fail } from "./mcpResult.ts";
import type { ToolContext } from "./mcpTools.ts";
import * as Plans from "./plans.ts";

type Args = Record<string, unknown>;

const PLAN_ID_PROP = { type: "string", description: "The plan's id, or its link." } as const;

const NEEDS_PROP = {
  type: "array",
  description: "Tasks that must be done first, and in a few words what this one takes from each.",
  items: {
    type: "object",
    properties: { taskId: { type: "string" }, why: { type: "string" } },
    required: ["taskId"],
  },
} as const;

export const PLAN_TOOLS = [
  {
    name: "list_plans",
    description:
      "List the plans you are on (every plan for the workspace admin), newest change first, with how many tasks are done. Narrow to one project with projectId or projectKey, or pass noProject: true.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        projectKey: { type: "string" },
        noProject: { type: "boolean" },
      },
    },
  },
  {
    name: "create_plan",
    description: `Create a plan the user works through: one goal that can be finished (never a business target such as monthly revenue), and tasks in groups. Put the groups in the order they unblock each other. Make each task small enough to do in one sitting. Give every task \`fits\`, one or two sentences on how it serves the whole plan; that is the part the user reads most. Leave out decisions, background and status sections. Something done again and again (posting daily) goes in a group with kind "habits". File it like create_doc: projectKey (with projectName if new) or projectId. Returns the plan with its ids and its url; it is private until shared with share_doc {planId}.`,
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short name for the list of plans." },
        goal: { type: "string", description: "What will be finished, as one sentence." },
        doneWhen: { type: "string", description: "How the user can tell it is finished." },
        projectId: { type: "string" },
        projectKey: { type: "string" },
        projectName: { type: "string" },
        groups: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              kind: { type: "string", enum: ["tasks", "habits"] },
              tasks: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: {
                      type: "string",
                      description: "Your own short id, such as proof-numbers, for needs to refer to.",
                    },
                    text: { type: "string" },
                    what: { type: "string", description: "What it is, when the text is not enough." },
                    fits: { type: "string", description: "How it fits in the whole plan." },
                    needs: NEEDS_PROP,
                    target: {
                      type: "integer",
                      description: `Habits only: days until it counts as held (default ${DEFAULT_HABIT_DAYS}).`,
                    },
                  },
                  required: ["text"],
                },
              },
            },
            required: ["name"],
          },
        },
      },
      required: ["title", "goal"],
    },
  },
  {
    name: "read_plan",
    description:
      "Read a plan: goal, groups, tasks with their context, needs and notes; and worked out from them, the next task, what each task waits for, the user's open questions to you, and tasks with no `fits` yet. Read it before editing: the user changes plans too.",
    inputSchema: {
      type: "object",
      properties: { planId: PLAN_ID_PROP },
      required: ["planId"],
    },
  },
  {
    name: "edit_plan",
    description: `Change a plan: up to ${MAX_PLAN_OPS} changes, applied in order, all or none. The user sees them at once and can undo the call as a whole. Each change is an object with "op":
- setPlan {goal?, doneWhen?}
- addGroup {id?, name, kind?: tasks|habits, after?}, renameGroup {groupId, name}, moveGroup {groupId, after}, removeGroup {groupId}
- addTask {id?, groupId, text, what?, fits?, needs?, target?, after?}, moveTask {taskId, groupId, after?}, removeTask {taskId}
- setTask {taskId, text?, what?, fits?, needs?, done?, target?}: needs replaces the whole list
- markDay {taskId, date: YYYY-MM-DD, done}: a habit kept on that day, in the user's timezone
- addNote {taskId, text, question?}: how you answer a question on a task; removeNote {taskId, noteId}
after: the id to come after, null for first, absent for last. Tick a task only when it is really done. Pass title to rename the plan, or projectId, projectKey or noProject: true to move it (owner).`,
    inputSchema: {
      type: "object",
      properties: {
        planId: PLAN_ID_PROP,
        changes: {
          type: "array",
          maxItems: MAX_PLAN_OPS,
          items: { type: "object", properties: { op: { type: "string" } }, required: ["op"] },
        },
        title: { type: "string" },
        projectId: { type: "string" },
        projectKey: { type: "string" },
        noProject: { type: "boolean" },
      },
      required: ["planId"],
    },
  },
] as const;

export type PlanToolName = (typeof PLAN_TOOLS)[number]["name"];

export function planIdArg(args: Args): string {
  const value = args.planId;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (isPlanId(trimmed)) return trimmed;
    const linked = /\/plans\/([A-Za-z0-9_-]{1,64})(?:[/?#]|$)/.exec(trimmed)?.[1];
    if (linked) return linked;
  }
  return fail("invalid_argument", '"planId" must be a plan\'s id, or its link (<origin>/plans/<id>).');
}

function titleArg(args: Args): string {
  const { title } = args;
  if (typeof title !== "string" || !title.trim() || title.length > MAX_PLAN_TITLE_LENGTH) {
    return fail("invalid_argument", `"title" must be text of 1 to ${MAX_PLAN_TITLE_LENGTH} characters.`);
  }
  return title.trim();
}

export async function planRole(
  ctx: ToolContext,
  planId: string,
  minimum: DocRole,
): Promise<DocRole> {
  try {
    return await Plans.requirePlan(ctx.deps.db, {
      planId,
      userId: ctx.principal.userId,
      minimum,
    });
  } catch (cause) {
    if (cause instanceof NotFoundError) {
      return fail("not_found", "No plan with that id that you can see. list_plans lists yours.");
    }
    if (cause instanceof Plans.PlanForbiddenError) return forbidden(cause);
    throw cause;
  }
}

const forbidden = (cause: Plans.PlanForbiddenError): never =>
  fail("forbidden", `This needs the ${cause.required} role on the plan, and you have less.`, {
    required: cause.required,
  });

const urlOf = (ctx: ToolContext, planId: string) => `${ctx.origin}${planPath(planId)}`;

/** The plan as an agent reads it: the content, and what follows from it. Empty fields are left out. */
function planResult(ctx: ToolContext, plan: PlanView) {
  const { content } = plan;
  const next = nextTask(content);
  const tasks = planTasks(content);
  return {
    planId: plan.id,
    title: plan.title,
    url: urlOf(ctx, plan.id),
    projectId: plan.projectId,
    role: plan.role,
    goal: content.goal,
    doneWhen: content.doneWhen,
    progress: planCounts(content),
    next: next ? { taskId: next.task.id, text: next.task.text } : null,
    groups: content.groups.map((group) => ({
      groupId: group.id,
      name: group.name,
      kind: group.kind,
      tasks: group.tasks.map((task) => {
        const waits = waitingFor(content, task).map((entry) => entry.task.id);
        return {
          taskId: task.id,
          text: task.text,
          done: isTaskDone({ task, group }),
          ...(group.kind === "habits" ? { days: task.days, target: task.target } : {}),
          ...(task.what ? { what: task.what } : {}),
          ...(task.fits ? { fits: task.fits } : {}),
          ...(task.needs.length > 0 ? { needs: task.needs } : {}),
          ...(waits.length > 0 ? { waitingFor: waits } : {}),
          ...(task.notes.length > 0
            ? {
                notes: task.notes.map((note) => ({
                  noteId: note.id,
                  text: note.text,
                  by: note.by.kind === "agent" ? `${note.by.name} (agent)` : note.by.name || "owner",
                  at: new Date(note.at).toISOString(),
                  ...(note.question ? { question: true } : {}),
                })),
              }
            : {}),
        };
      }),
    })),
    openQuestions: tasks.flatMap(({ task }) =>
      openQuestions(task).map((note) => ({ taskId: task.id, question: note.text })),
    ),
    withoutFits: tasks.filter(({ task }) => !task.fits).map(({ task }) => task.id),
  };
}

const read = async (ctx: ToolContext, planId: string, role: DocRole) =>
  planResult(
    ctx,
    await Plans.planView(ctx.deps.db, { planId, userId: ctx.principal.userId, role }),
  );

const refused = (cause: PlanError): never => fail("change_refused", cause.message);

export async function listPlansTool(ctx: ToolContext, projectId: string | null | undefined) {
  const plans = await Plans.listPlans(ctx.deps.db, { userId: ctx.principal.userId, projectId });
  return {
    plans: plans.map((plan) => ({
      planId: plan.id,
      title: plan.title,
      url: urlOf(ctx, plan.id),
      projectId: plan.projectId,
      role: plan.role,
      done: plan.done,
      total: plan.total,
      updatedAt: new Date(plan.updatedAt).toISOString(),
    })),
  };
}

/** The nested groups of create_plan as ops. Needs go last, so a task may need a later one. */
function creationOps(args: Args): ReadonlyArray<PlanOp> {
  const raw: Array<Record<string, unknown>> = [
    { op: "setPlan", goal: args.goal, ...(args.doneWhen == null ? {} : { doneWhen: args.doneWhen }) },
  ];
  const needs: Array<Record<string, unknown>> = [];
  const { groups = [] } = args;
  if (!Array.isArray(groups)) throw new PlanError('"groups" must be a list.');
  for (const group of groups as Array<unknown>) {
    if (!group || typeof group !== "object") throw new PlanError("Each group must be an object.");
    const { tasks = [], ...fields } = group as Record<string, unknown>;
    if (!Array.isArray(tasks)) throw new PlanError('"tasks" must be a list.');
    const groupId = typeof fields.id === "string" ? fields.id : randomId();
    raw.push({ ...fields, op: "addGroup", id: groupId });
    for (const task of tasks as Array<unknown>) {
      if (!task || typeof task !== "object") throw new PlanError("Each task must be an object.");
      const { needs: taskNeeds, ...rest } = task as Record<string, unknown>;
      const id = typeof rest.id === "string" ? rest.id : randomId();
      raw.push({ ...rest, op: "addTask", id, groupId });
      if (taskNeeds != null) needs.push({ op: "setTask", taskId: id, needs: taskNeeds });
    }
  }
  // Read one by one: a whole plan may be longer than one edit's list.
  return [...raw, ...needs].map((op) => {
    const [parsed] = parsePlanOps([op], randomId);
    return parsed!;
  });
}

export async function createPlanTool(ctx: ToolContext, args: Args, project: () => Promise<string | null>) {
  const title = titleArg(args);
  try {
    const ops = creationOps(args);
    const planId = await Plans.createPlan(ctx.deps.db, {
      projectId: await project(),
      title,
      ops,
      author: await Plans.planAuthor(ctx.deps.db, ctx.principal, ctx.agentName),
      now: ctx.deps.now(),
    });
    return await read(ctx, planId, "owner");
  } catch (cause) {
    // Its "Change 1:" prefix means nothing here.
    if (cause instanceof PlanError) {
      return refused(new PlanError(cause.message.replace(/^Change \d+: /, ""), cause.code));
    }
    throw cause;
  }
}

export async function readPlanTool(ctx: ToolContext, args: Args) {
  const planId = planIdArg(args);
  return read(ctx, planId, await planRole(ctx, planId, "viewer"));
}

export async function editPlanTool(
  ctx: ToolContext,
  args: Args,
  target: () => Promise<string | null | undefined>,
) {
  const planId = planIdArg(args);
  const title = args.title === undefined ? undefined : titleArg(args);
  const role = await planRole(ctx, planId, title === undefined ? "commenter" : "editor");
  const projectId = await target();
  if (projectId !== undefined) await planRole(ctx, planId, "owner");
  if (args.changes === undefined && title === undefined && projectId === undefined) {
    fail("invalid_argument", 'Pass "changes", "title" or a project.');
  }
  const { db } = ctx.deps;
  const now = ctx.deps.now();
  try {
    if (args.changes !== undefined) {
      await Plans.changePlan(db, {
        planId,
        changeId: randomId(),
        ops: parsePlanOps(args.changes, randomId),
        role,
        author: await Plans.planAuthor(db, ctx.principal, ctx.agentName),
        now,
      });
    }
  } catch (cause) {
    if (cause instanceof PlanError) return refused(cause);
    if (cause instanceof Plans.PlanForbiddenError) return forbidden(cause);
    throw cause;
  }
  if (title !== undefined || projectId !== undefined) {
    await Plans.updatePlanMeta(db, { planId, title, projectId, now });
  }
  return read(ctx, planId, role);
}
