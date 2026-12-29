// Plans: the D1 store, who may see and change one, and the `/api/plans`
// routes. The REST API and the MCP tools both change a plan through
// `changePlan`, so both share one behaviour. A plan is shared like a sheet:
// its people list (plan_members) gives each person a role, and the admin owns
// every plan. Changes are lists of small ops applied to the plan as it is now,
// so a person and an agent can work on one plan at the same time.

import { canEdit, hasRole, isAdmin, type DocRole } from "../shared/access.ts";
import {
  applyPlanOps,
  describePlanOps,
  EMPTY_PLAN,
  isPlanId,
  MAX_PLAN_TITLE_LENGTH,
  onlyNotes,
  parsePlanOps,
  planCounts,
  PlanError,
  type PlanAuthor,
  type PlanContent,
  type PlanListItem,
  type PlanOp,
  type PlanUnchanged,
  type PlanView,
} from "../shared/plans.ts";
import { canSeeProject, memberRole, planOwnerStatement, planScope } from "./access.ts";
import type { Principal } from "./auth.ts";
import { randomId } from "./crypto.ts";
import { getProject, NotFoundError } from "./docs.ts";

/** How many changes can be taken back. */
const HISTORY_KEPT = 30;
/** Times a change is applied again when another writer got in first. */
const WRITE_ATTEMPTS = 6;

/** A role on a plan that falls short of what the ask needs. */
export class PlanForbiddenError extends Error {
  readonly required: DocRole;

  constructor(required: DocRole) {
    super(`forbidden: plan ${required}`);
    this.required = required;
  }
}

/** Undo named a revision that is no longer the latest, or there is nothing to undo. */
export class PlanUndoError extends Error {
  constructor() {
    super("cannot_undo");
  }
}

interface PlanRow {
  id: string;
  project_id: string | null;
  title: string;
  content: string;
  revision: number;
  updated_at: number;
}

const COLUMNS = "id, project_id, title, content, revision, updated_at";

async function planRow(db: D1Database, planId: string): Promise<PlanRow> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM plans WHERE id = ?`)
    .bind(planId)
    .first<PlanRow>();
  if (!row) throw new NotFoundError("plan");
  return row;
}

/**
 * The person's role on a plan, once it is known to grant at least `minimum`.
 * A plan the person is not on is NotFoundError, as with docs, so ids do not
 * reveal what exists; a role that falls short is PlanForbiddenError.
 */
export async function requirePlan(
  db: D1Database,
  input: { readonly planId: string; readonly userId: string; readonly minimum: DocRole },
): Promise<DocRole> {
  const exists = await db.prepare("SELECT 1 FROM plans WHERE id = ?").bind(input.planId).first();
  if (!exists) throw new NotFoundError("plan");
  const role = isAdmin(input.userId)
    ? "owner"
    : await memberRole(db, planScope(input.planId), input.userId);
  if (!role) throw new NotFoundError("plan");
  if (!hasRole(role, input.minimum)) throw new PlanForbiddenError(input.minimum);
  return role;
}

export const planTitle = async (db: D1Database, planId: string): Promise<string> =>
  (await planRow(db, planId)).title;

/** The plans a person is on, newest change first; every plan for the admin. */
export async function listPlans(
  db: D1Database,
  input: { readonly userId: string; readonly projectId?: string | null | undefined },
): Promise<ReadonlyArray<PlanListItem>> {
  const { results } = await db
    .prepare(
      `SELECT ${COLUMNS}, (SELECT m.role FROM plan_members m
           WHERE m.plan_id = plans.id AND m.user_id = ?2) AS role
       FROM plans
       WHERE (?1 OR EXISTS (SELECT 1 FROM plan_members m
           WHERE m.plan_id = plans.id AND m.user_id = ?2))
         AND (?3 OR project_id IS ?4)
       ORDER BY updated_at DESC, id`,
    )
    .bind(
      isAdmin(input.userId) ? 1 : 0,
      input.userId,
      input.projectId === undefined ? 1 : 0,
      input.projectId ?? null,
    )
    .all<PlanRow & { role: DocRole | null }>();
  return results.map((row) => ({
    id: row.id,
    title: row.title,
    projectId: row.project_id,
    role: isAdmin(input.userId) ? "owner" : (row.role ?? "viewer"),
    ...planCounts(JSON.parse(row.content) as PlanContent),
    updatedAt: row.updated_at,
  }));
}

/** The plan as one person sees it. The caller has checked their role with requirePlan. */
export async function planView(
  db: D1Database,
  input: { readonly planId: string; readonly userId: string; readonly role: DocRole },
): Promise<PlanView> {
  const row = await planRow(db, input.planId);
  const last = await db
    .prepare(
      `SELECT summary, by_name, by_kind FROM plan_history
       WHERE plan_id = ? ORDER BY revision DESC LIMIT 1`,
    )
    .bind(row.id)
    .first<{ summary: string; by_name: string; by_kind: PlanAuthor["kind"] }>();
  // The project's name shows only to someone who sees that project elsewhere.
  const project =
    row.project_id !== null && (await canSeeProject(db, row.project_id, input.userId))
      ? await getProject(db, row.project_id)
      : null;
  return {
    id: row.id,
    title: row.title,
    projectId: row.project_id,
    project: project ? { key: project.key, name: project.name } : null,
    role: input.role,
    revision: row.revision,
    content: JSON.parse(row.content) as PlanContent,
    undo: last ? { summary: last.summary, by: { name: last.by_name, kind: last.by_kind } } : null,
    updatedAt: row.updated_at,
  };
}

/** Creates a plan from `ops` applied to an empty one, owned by its author. Returns its id. */
export async function createPlan(
  db: D1Database,
  input: {
    readonly projectId: string | null;
    readonly title: string;
    readonly ops: ReadonlyArray<PlanOp>;
    readonly author: PlanAuthor;
    readonly now: number;
  },
): Promise<string> {
  if (input.projectId !== null) await getProject(db, input.projectId);
  const id = randomId();
  const content = applyPlanOps(EMPTY_PLAN, input.ops, { ...input, canEdit: true });
  const userId = input.author.userId;
  await db.batch([
    db
      .prepare(
        `INSERT INTO plans (id, project_id, title, content, revision, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, ?, ?, ?)`,
      )
      .bind(id, input.projectId, input.title, JSON.stringify(content), userId, input.now, input.now),
    planOwnerStatement(db, { planId: id, userId, now: input.now }),
  ]);
  return id;
}

/**
 * Writes over revision `from`, or answers false when the plan has moved on.
 * `revision` is NOT NULL, so a stale write fails the whole batch.
 */
async function writePlan(
  db: D1Database,
  input: {
    readonly planId: string;
    readonly from: number;
    readonly content: string;
    readonly now: number;
    readonly history: ReadonlyArray<D1PreparedStatement>;
  },
): Promise<boolean> {
  try {
    await db.batch([
      db
        .prepare(
          `UPDATE plans SET revision = CASE WHEN revision = ?1 THEN ?1 + 1 ELSE NULL END,
             content = ?2, updated_at = ?3 WHERE id = ?4`,
        )
        .bind(input.from, input.content, input.now, input.planId),
      ...input.history,
    ]);
    return true;
  } catch (cause) {
    if ((await planRow(db, input.planId)).revision !== input.from) return false;
    throw cause;
  }
}

/**
 * Applies `ops` to the plan as it is now: all of them, or none. A change that
 * was already applied (`changeId`) or that changes nothing writes nothing.
 * The caller has checked `role`; a commenter may only add and remove notes.
 */
export async function changePlan(
  db: D1Database,
  input: {
    readonly planId: string;
    readonly changeId: string;
    readonly ops: ReadonlyArray<PlanOp>;
    readonly role: DocRole;
    readonly author: PlanAuthor;
    readonly now: number;
  },
): Promise<void> {
  const { planId, ops, author, now } = input;
  if (!canEdit(input.role) && !onlyNotes(ops)) throw new PlanForbiddenError("editor");
  if (!hasRole(input.role, "commenter")) throw new PlanForbiddenError("commenter");
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
    const row = await planRow(db, planId);
    const seen = await db
      .prepare("SELECT 1 FROM plan_history WHERE plan_id = ? AND change_id = ?")
      .bind(planId, input.changeId)
      .first();
    if (seen) return;
    const before = JSON.parse(row.content) as PlanContent;
    const after = applyPlanOps(before, ops, { author, now, canEdit: canEdit(input.role) });
    const content = JSON.stringify(after);
    if (content === row.content) return;
    const history = [
      db
        .prepare(
          `INSERT INTO plan_history
             (plan_id, revision, change_id, content, summary, by_name, by_kind, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          planId,
          row.revision + 1,
          input.changeId,
          row.content,
          describePlanOps(ops, before),
          author.name,
          author.kind,
          now,
        ),
      db
        .prepare(
          `DELETE FROM plan_history WHERE plan_id = ?1 AND revision NOT IN (
             SELECT revision FROM plan_history WHERE plan_id = ?1 ORDER BY revision DESC LIMIT ?2)`,
        )
        .bind(planId, HISTORY_KEPT),
    ];
    if (await writePlan(db, { planId, from: row.revision, content, now, history })) return;
  }
  throw new Error("plan write kept losing to other writers");
}

/** Takes back the latest change, when the plan is still at `revision`. */
export async function undoPlan(
  db: D1Database,
  input: { readonly planId: string; readonly revision: number; readonly now: number },
): Promise<void> {
  const last = await db
    .prepare(
      `SELECT revision, content FROM plan_history WHERE plan_id = ? ORDER BY revision DESC LIMIT 1`,
    )
    .bind(input.planId)
    .first<{ revision: number; content: string }>();
  if (!last) throw new PlanUndoError();
  const written = await writePlan(db, {
    planId: input.planId,
    from: input.revision,
    content: last.content,
    now: input.now,
    history: [
      db
        .prepare("DELETE FROM plan_history WHERE plan_id = ? AND revision = ?")
        .bind(input.planId, last.revision),
    ],
  });
  if (!written) throw new PlanUndoError();
}

/** Renames a plan or moves it to another project (null: no project). Not part of undo. */
export async function updatePlanMeta(
  db: D1Database,
  input: {
    readonly planId: string;
    readonly title?: string | undefined;
    readonly projectId?: string | null | undefined;
    readonly now: number;
  },
): Promise<void> {
  if (input.projectId != null) await getProject(db, input.projectId);
  await db
    .prepare(
      `UPDATE plans SET title = COALESCE(?1, title),
         project_id = CASE WHEN ?2 THEN ?3 ELSE project_id END,
         revision = revision + 1, updated_at = ?4
       WHERE id = ?5`,
    )
    .bind(
      input.title ?? null,
      input.projectId === undefined ? 0 : 1,
      input.projectId ?? null,
      input.now,
      input.planId,
    )
    .run();
}

export async function deletePlan(db: D1Database, planId: string): Promise<void> {
  await db.prepare("DELETE FROM plans WHERE id = ?").bind(planId).run();
}

/** When a project's docs move out, its plans go with them. */
export async function moveProjectPlans(
  db: D1Database,
  input: { readonly from: string; readonly to: string | null },
): Promise<void> {
  await db
    .prepare("UPDATE plans SET project_id = ?1, revision = revision + 1 WHERE project_id = ?2")
    .bind(input.to, input.from)
    .run();
}

/** Who a change is from: the person, or the agent writing with their token. */
export async function planAuthor(
  db: D1Database,
  principal: Principal,
  agentName?: string,
): Promise<PlanAuthor> {
  const { userId } = principal;
  if (principal.kind === "token") {
    return { userId, name: agentName ?? principal.tokenName, kind: "agent" };
  }
  const row = await db
    .prepare("SELECT name, email FROM users WHERE id = ?")
    .bind(userId)
    .first<{ name: string; email: string | null }>();
  return { userId, name: row?.name || row?.email || "", kind: "person" };
}

// ---- routes ----

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const error = (status: number, code: string, extra: object = {}) =>
  json({ error: code, ...extra }, status);

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
}

const titleArg = (value: unknown): string | null =>
  typeof value === "string" && value.trim() && value.length <= MAX_PLAN_TITLE_LENGTH
    ? value.trim()
    : null;

/** A project id, null for no project, or false when malformed. */
const projectArg = (value: unknown): string | null | false =>
  value === null ? null : typeof value === "string" && value.trim() ? value.trim() : false;

/**
 * Plans, under `/api/plans`:
 * - `GET /api/plans`: `{plans: PlanListItem[]}`.
 * - `POST /api/plans` `{title, projectId?}`: `{plan: PlanView}`, 201, an empty plan.
 * - `GET /api/plans/:id[?since=<revision>]`: `{plan: PlanView}`, or PlanUnchanged.
 * - `PATCH /api/plans/:id` `{title?, projectId?}`: rename (editor) or move (owner).
 * - `DELETE /api/plans/:id` (owner).
 * - `POST /api/plans/:id/changes` `{changeId, ops}` (editor; commenters for notes).
 * - `POST /api/plans/:id/undo` `{revision}` (editor): takes back the latest change.
 * Returns null when the path is not one of these.
 */
export async function handlePlans(
  request: Request,
  route: {
    readonly id: string | undefined;
    readonly sub: string | undefined;
    readonly url: URL;
    readonly principal: Principal;
  },
  deps: { readonly db: D1Database; readonly now: () => number },
): Promise<Response | null> {
  const { id, sub, url, principal } = route;
  const { db } = deps;
  const { method } = request;
  const { userId } = principal;
  const now = deps.now();

  if (!id && method === "GET") return json({ plans: await listPlans(db, { userId }) });
  if (!id && method === "POST") {
    const body = await readBody(request);
    const title = titleArg(body.title);
    const projectId = body.projectId === undefined ? null : projectArg(body.projectId);
    if (!title || projectId === false) return error(400, "invalid_plan");
    if (projectId && !(await canSeeProject(db, projectId, userId))) return error(404, "not_found");
    const author = await planAuthor(db, principal);
    const planId = await createPlan(db, { projectId, title, ops: [], author, now });
    return json({ plan: await planView(db, { planId, userId, role: "owner" }) }, 201);
  }
  if (!id) return null;
  if (!isPlanId(id)) return error(404, "not_found");
  const need = (minimum: DocRole) => requirePlan(db, { planId: id, userId, minimum });
  const reply = async (role: DocRole) => json({ plan: await planView(db, { planId: id, userId, role }) });

  if (sub === "changes" && method === "POST") {
    const role = await need("commenter");
    const body = await readBody(request);
    if (!isPlanId(body.changeId)) return error(400, "invalid_change_id");
    try {
      await changePlan(db, {
        planId: id,
        changeId: body.changeId,
        ops: parsePlanOps(body.ops, randomId),
        role,
        author: await planAuthor(db, principal),
        now,
      });
    } catch (cause) {
      if (!(cause instanceof PlanError)) throw cause;
      const status = cause.code === "forbidden" ? 403 : cause.code === "not_found" ? 409 : 400;
      return error(status, "change_refused", { message: cause.message });
    }
    return reply(role);
  }

  if (sub === "undo" && method === "POST") {
    const role = await need("editor");
    const { revision } = await readBody(request);
    if (typeof revision !== "number") return error(400, "invalid_revision");
    try {
      await undoPlan(db, { planId: id, revision, now });
    } catch (cause) {
      if (cause instanceof PlanUndoError) return error(409, "cannot_undo");
      throw cause;
    }
    return reply(role);
  }

  if (sub) return null;

  if (method === "GET") {
    const role = await need("viewer");
    const since = url.searchParams.get("since");
    if (since !== null && since === String((await planRow(db, id)).revision)) {
      return json({ unchanged: true, role } satisfies PlanUnchanged);
    }
    return reply(role);
  }
  if (method === "PATCH") {
    const body = await readBody(request);
    const title = body.title === undefined ? undefined : titleArg(body.title);
    const projectId = body.projectId === undefined ? undefined : projectArg(body.projectId);
    if (title === null) return error(400, "invalid_title");
    if (projectId === false) return error(400, "invalid_project");
    if (title === undefined && projectId === undefined) return error(400, "empty_write");
    // Editors rename; moving it to another project is the owner's.
    const role = await need(projectId === undefined ? "editor" : "owner");
    if (projectId && !(await canSeeProject(db, projectId, userId))) return error(404, "not_found");
    await updatePlanMeta(db, { planId: id, title, projectId, now });
    return reply(role);
  }
  if (method === "DELETE") {
    await need("owner");
    await deletePlan(db, id);
    return json({ ok: true });
  }
  return null;
}
