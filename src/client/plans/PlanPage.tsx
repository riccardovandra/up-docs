import { useCallback, useEffect, useState, useSyncExternalStore, type MouseEvent } from "react";

import { canEdit as roleCanEdit, hasRole } from "../../shared/access.ts";
import {
  groupProgress,
  MAX_PLAN_TASK_LENGTH,
  MAX_PLAN_TITLE_LENGTH,
  nextTask,
  planCounts,
  PLANS_PATH,
  planTasks,
  type PlanContent,
  type PlanView,
} from "../../shared/plans.ts";
import { ApiError } from "../api.ts";
import { useEmbedProject } from "../embedContext.ts";
import { openProjectDocs } from "../home/homeScope.ts";
import { useLockedProject } from "../lockedProject.ts";
import { useMe } from "../me.ts";
import { setPlanTabTitle } from "../openTabs.ts";
import { navigate } from "../router.ts";
import { ShareButton } from "../share/ShareButton.tsx";
import { InlineText } from "./InlineText.tsx";
import { PlanList } from "./PlanList.tsx";
import { PlanMap } from "./PlanMap.tsx";
import { plansApi } from "./plansApi.ts";
import { PlanSync } from "./planSync.ts";
import "../home/home.css";
import "./plans.css";

/** How often an open plan asks for changes made elsewhere. */
const REFRESH_MS = 5_000;

/** What of a plan is on screen, kept on this device so a reload comes back to it. */
interface Shown {
  readonly view: "list" | "map";
  readonly taskId: string | null;
}

const shownKey = (planId: string) => `up-docs.plan.${planId}`;

function storedShown(planId: string): Shown {
  try {
    const value = JSON.parse(window.localStorage.getItem(shownKey(planId)) ?? "{}") as Partial<Shown>;
    return {
      view: value.view === "map" ? "map" : "list",
      taskId: typeof value.taskId === "string" ? value.taskId : null,
    };
  } catch {
    return { view: "list", taskId: null };
  }
}

const follow = (event: MouseEvent, go: () => void) => {
  if (event.metaKey || event.ctrlKey) return;
  event.preventDefault();
  go();
};

/** One plan's own page: `/plans/:id`. */
export function PlanPage(props: { readonly planId: string }) {
  const { planId } = props;
  const lock = useLockedProject();
  const me = useMe();
  const meId = me?.user.id ?? "";
  const meName = me?.user.name || me?.user.email || "";
  const [sync, setSync] = useState<PlanSync | null>(null);
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);

  useEffect(() => {
    let live = true;
    let created: PlanSync | null = null;
    plansApi.get(planId).then(
      (plan) => {
        if (!live) return;
        created = new PlanSync(plan, {
          me: { userId: meId, name: meName, kind: "person" },
          transport: {
            change: (id, ops) => plansApi.change(planId, id, ops),
            undo: (revision) => plansApi.undo(planId, revision),
            since: async (revision) => {
              try {
                return await plansApi.since(planId, revision);
              } catch (cause) {
                if (cause instanceof ApiError && cause.status === 404) return "gone";
                throw cause;
              }
            },
          },
        });
        setSync(created);
      },
      (cause) => {
        if (!live) return;
        setProblem(cause instanceof ApiError && cause.status === 404 ? "missing" : "failed");
      },
    );
    return () => {
      live = false;
      created?.close();
    };
  }, [planId, meId, meName]);

  const message = (text: string, className = "home-empty") => (
    <main className="home">
      <p className={className}>{text}</p>
      <button type="button" className="button secondary" onClick={() => navigate(PLANS_PATH)}>
        Back to Plans
      </button>
    </main>
  );
  const missing = "This plan does not exist, or it is not shared with you.";
  if (problem === "missing") return message(missing);
  if (problem === "failed") return message("Could not load this plan.", "error");
  if (!sync || lock.kind === "loading") return null;
  return (
    <OpenPlan
      sync={sync}
      meId={meId}
      refusal={(plan) =>
        lock.kind === "locked" && (lock.projectId === null || plan.projectId !== lock.projectId)
          ? message(`This plan is not part of ${lock.name}.`)
          : null
      }
      missing={message(missing)}
    />
  );
}

function OpenPlan(props: {
  readonly sync: PlanSync;
  readonly meId: string;
  readonly refusal: (plan: PlanView) => React.ReactNode;
  readonly missing: React.ReactNode;
}) {
  const { sync } = props;
  const { plan, content, saving, notice, gone } = useSyncExternalStore(sync.subscribe, sync.state);
  const embedProject = useEmbedProject();
  const [shown, setShown] = useState<Shown>(() => storedShown(plan.id));
  const canEdit = roleCanEdit(plan.role);

  const show = useCallback(
    (next: Partial<Shown>) =>
      setShown((current) => {
        const merged = { ...current, ...next };
        try {
          window.localStorage.setItem(shownKey(plan.id), JSON.stringify(merged));
        } catch {
          // Remembering is a convenience.
        }
        return merged;
      }),
    [plan.id],
  );

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void sync.refresh();
    };
    const onOnline = () => {
      sync.retryNow();
      refresh();
    };
    const onLeave = (event: BeforeUnloadEvent) => {
      if (sync.unsaved || document.querySelector("[data-plan-draft]")) event.preventDefault();
    };
    const timer = setInterval(refresh, REFRESH_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", onOnline);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, [sync]);

  useEffect(() => setPlanTabTitle(plan.id, plan.title), [plan.id, plan.title]);

  if (gone) return props.missing;
  const refusal = props.refusal(plan);
  if (refusal) return refusal;

  const known = planTasks(content).some((entry) => entry.task.id === shown.taskId);
  const taskId = known ? shown.taskId : null;
  const counts = planCounts(content);
  const { project, undo } = plan;

  return (
    <main className={shown.view === "map" ? "plan-page wide" : "plan-page"}>
      <header className="plan-top">
        <a
          href={PLANS_PATH}
          className="home-link"
          onClick={(event) => follow(event, () => navigate(PLANS_PATH))}
        >
          ← All plans
        </a>
        <div className="plan-top-actions">
          {hasRole(plan.role, "commenter") ? (
            <span className="plan-saving" role="status">
              {saving === "saved"
                ? "Saved"
                : saving === "saving"
                  ? "Saving…"
                  : "Not saved yet, trying again"}
            </span>
          ) : (
            <span className="plan-saving">View only</span>
          )}
          {canEdit && (undo || saving !== "saved") ? (
            <button
              type="button"
              className="link-button plan-undo"
              title={
                undo && saving === "saved"
                  ? `Undo: ${undo.summary}${undo.by.name ? `, by ${undo.by.name}` : ""}`
                  : undefined
              }
              onClick={sync.undo}
            >
              Undo
            </button>
          ) : null}
          <div className="plan-switch" role="group" aria-label="Show">
            {(["list", "map"] as const).map((view) => (
              <button
                key={view}
                type="button"
                aria-pressed={shown.view === view}
                onClick={() => show({ view })}
              >
                {view === "list" ? "List" : "How it fits"}
              </button>
            ))}
          </div>
          <ShareButton
            target={{ kind: "plan", id: plan.id }}
            role={plan.role}
            title={plan.title}
            onClosed={() => void sync.refresh()}
          />
        </div>
      </header>

      {notice ? (
        <div className="notice" role="alert">
          {notice}
          <button type="button" className="link-button" onClick={sync.dismiss}>
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="plan-head">
        <div className="plan-name">
          <InlineText
            label="Plan name"
            value={plan.title}
            canEdit={canEdit}
            required
            maxLength={MAX_PLAN_TITLE_LENGTH}
            onSave={(title) => {
              void plansApi.rename(plan.id, title).then(sync.receive, sync.refresh);
            }}
          />
          {project ? (
            <span className="plan-project">
              {", in "}
              {embedProject?.locked ? (
                project.name
              ) : (
                <a
                  href="/"
                  title={`Everything in ${project.name}`}
                  onClick={(event) => {
                    event.preventDefault();
                    openProjectDocs(project.key, embedProject);
                  }}
                >
                  {project.name}
                </a>
              )}
            </span>
          ) : null}
        </div>
        <h1>
          <InlineText
            label="Goal"
            value={content.goal}
            placeholder="What will be finished when this plan is done?"
            canEdit={canEdit}
            required
            maxLength={MAX_PLAN_TASK_LENGTH}
            onSave={(goal) => sync.change([{ op: "setPlan", goal }])}
          />
        </h1>
        {content.doneWhen || canEdit ? (
          <div className="plan-done-when">
            <span>Done when:</span>
            <InlineText
              label="Done when"
              value={content.doneWhen}
              placeholder="how you will know it is finished"
              canEdit={canEdit}
              maxLength={1_000}
              onSave={(doneWhen) => sync.change([{ op: "setPlan", doneWhen }])}
            />
          </div>
        ) : null}
        {counts.total > 0 ? <Progress content={content} /> : null}
      </div>

      {shown.view === "list" ? (
        <PlanList
          content={content}
          canEdit={canEdit}
          canComment={hasRole(plan.role, "commenter")}
          meId={props.meId}
          openId={taskId}
          onOpen={(id) => show({ taskId: id })}
          change={sync.change}
        />
      ) : (
        <PlanMap
          content={content}
          selectedId={
            taskId ?? nextTask(content)?.task.id ?? planTasks(content)[0]?.task.id ?? null
          }
          onSelect={(id) => show({ taskId: id })}
          onOpen={(id) => show({ view: "list", taskId: id })}
        />
      )}
    </main>
  );
}

/** One thin segment per group, filled as its tasks get done. */
function Progress(props: { readonly content: PlanContent }) {
  const { done, total } = planCounts(props.content);
  return (
    <div
      className="plan-progress"
      role="img"
      aria-label={`${done} of ${total} done`}
      title={`${done} of ${total} done`}
    >
      {props.content.groups
        .filter((group) => group.tasks.length > 0)
        .map((group) => (
          <span key={group.id}>
            <span style={{ width: `${groupProgress(group) * 100}%` }} />
          </span>
        ))}
    </div>
  );
}
