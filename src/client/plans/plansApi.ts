// The client's calls to /api/plans.

import type { PlanListItem, PlanOp, PlanUnchanged, PlanView } from "../../shared/plans.ts";
import { ApiError, request } from "../api.ts";

type PlanReply = { readonly plan: PlanView };

const path = (planId: string) => `/api/plans/${planId}`;
const plan = async (reply: Promise<PlanReply>) => (await reply).plan;

/** What a write came back with. */
export type PlanWrite =
  | { readonly kind: "applied"; readonly plan: PlanView }
  /** The server will never take it as it is; `message` says why, when it can. */
  | { readonly kind: "refused"; readonly message: string | null }
  /** Network failure or a server error: worth sending again. */
  | { readonly kind: "failed" }
  /** Deleted, or no longer this person's. */
  | { readonly kind: "gone" };

async function write(reply: Promise<PlanReply>): Promise<PlanWrite> {
  try {
    return { kind: "applied", plan: (await reply).plan };
  } catch (cause) {
    if (!(cause instanceof ApiError)) return { kind: "failed" };
    if (cause.status === 404) return { kind: "gone" };
    // Signed out, throttled or a server error: the change itself is fine.
    if (cause.status === 401 || cause.status === 429 || cause.status >= 500) {
      return { kind: "failed" };
    }
    const { message } = cause.body as { readonly message?: string };
    return { kind: "refused", message: message ?? null };
  }
}

export const plansApi = {
  list: async () =>
    (await request<{ plans: ReadonlyArray<PlanListItem> }>("GET", "/api/plans")).plans,
  create: (input: { readonly title: string; readonly projectId: string | null }) =>
    plan(request<PlanReply>("POST", "/api/plans", input)),
  get: (planId: string) => plan(request<PlanReply>("GET", path(planId))),
  /** The plan if it changed after `revision`. */
  since: (planId: string, revision: number) =>
    request<PlanReply | PlanUnchanged>("GET", `${path(planId)}?since=${revision}`),
  change: (planId: string, changeId: string, ops: ReadonlyArray<PlanOp>) =>
    write(request<PlanReply>("POST", `${path(planId)}/changes`, { changeId, ops })),
  undo: (planId: string, revision: number) =>
    write(request<PlanReply>("POST", `${path(planId)}/undo`, { revision })),
  rename: (planId: string, title: string) =>
    plan(request<PlanReply>("PATCH", path(planId), { title })),
  move: (planId: string, projectId: string | null) =>
    plan(request<PlanReply>("PATCH", path(planId), { projectId })),
  remove: (planId: string) => request<{ ok: true }>("DELETE", path(planId)),
};
