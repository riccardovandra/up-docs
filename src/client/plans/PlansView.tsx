import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";

import { canEdit, hasRole } from "../../shared/access.ts";
import { planPath, type PlanListItem } from "../../shared/plans.ts";
import type { Project } from "../../shared/protocol.ts";
import { diagramsInScope } from "../diagrams/DiagramsView.tsx";
import type { ProjectScope } from "../home/homeLogic.ts";
import { MoreIcon, PlusIcon } from "../home/icons.tsx";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "../home/Menu.tsx";
import { NoProjectBadge, ProjectBadge } from "../home/ProjectSwitcher.tsx";
import { TitleDialog } from "../home/TitleDialog.tsx";
import { useRereadWhileVisible } from "../htmlPages/pageRefresh.ts";
import { navigate } from "../router.ts";
import { plansApi } from "./plansApi.ts";
import "./plans.css";

const follow = (path: string) => (event: MouseEvent) => {
  if (event.metaKey || event.ctrlKey) return;
  event.preventDefault();
  navigate(path);
};

/** The library's Plans view: a line per plan, with its project and how far it is. */
export function PlansView(props: {
  readonly scope: ProjectScope;
  /** The scope's name, or null when every project shows. */
  readonly scopeLabel: string | null;
  readonly projects: ReadonlyArray<Project>;
  /** Where a new plan is filed, in words. */
  readonly createIn: string;
  readonly resolveProjectId: () => Promise<string | null>;
  /** Shows a project's docs; absent where the frame stays in one project. */
  readonly onOpenProject?: (projectKey: string) => void;
}) {
  const [plans, setPlans] = useState<ReadonlyArray<PlanListItem> | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<PlanListItem | null>(null);

  const reload = useCallback(async () => {
    try {
      setPlans(await plansApi.list());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  useRereadWhileVisible(() => void reload());

  const shown = useMemo(
    () => diagramsInScope(plans ?? [], props.scope, props.projects),
    [plans, props.scope, props.projects],
  );
  const projectOf = useMemo(
    () => new Map(props.projects.map((project) => [project.id, project])),
    [props.projects],
  );

  if (failed && !plans) {
    return (
      <>
        <p className="error">Could not load your plans.</p>
        <button type="button" className="button secondary" onClick={() => void reload()}>
          Try again
        </button>
      </>
    );
  }
  if (!plans) return null;

  const run = async (action: Promise<unknown>) => {
    setNotice(null);
    try {
      await action;
    } catch {
      setNotice("That did not work. Try again.");
    }
    await reload();
  };

  const actions = (plan: PlanListItem) => {
    const owner = hasRole(plan.role, "owner");
    if (!canEdit(plan.role)) return null;
    return (
      <Menu
        label={`${plan.title} options`}
        trigger={<MoreIcon size={16} />}
        triggerClassName="plan-more"
      >
        {(close) => (
          <>
            <MenuItem
              onSelect={() => {
                close();
                setRenaming(plan);
              }}
            >
              Rename
            </MenuItem>
            {owner ? (
              <>
                <MenuSeparator />
                <MenuLabel>Move to</MenuLabel>
                <div className="home-menu-scroll">
                  {[...props.projects, null].map((project) => (
                    <MenuItem
                      key={project?.id ?? ""}
                      kind="radio"
                      checked={plan.projectId === (project?.id ?? null)}
                      icon={project ? <ProjectBadge name={project.name} /> : <NoProjectBadge />}
                      onSelect={() => {
                        close();
                        void run(plansApi.move(plan.id, project?.id ?? null));
                      }}
                    >
                      {project?.name ?? "No project"}
                    </MenuItem>
                  ))}
                </div>
                <MenuSeparator />
                <MenuItem
                  danger
                  onSelect={() => {
                    close();
                    if (!window.confirm(`Delete "${plan.title}" for everyone?`)) return;
                    void run(plansApi.remove(plan.id));
                  }}
                >
                  Delete
                </MenuItem>
              </>
            ) : null}
          </>
        )}
      </Menu>
    );
  };

  return (
    <div>
      <div className="plans-bar">
        <button type="button" className="button plans-new" onClick={() => setCreating(true)}>
          <PlusIcon size={16} />
          New plan
        </button>
      </div>
      {notice ? (
        <p className="error" role="alert">
          {notice}
        </p>
      ) : null}
      {shown.length > 0 ? (
        <ul className="plans-list">
          {shown.map((plan) => {
            const project = plan.projectId ? projectOf.get(plan.projectId) : undefined;
            const finished = plan.total > 0 && plan.done === plan.total;
            return (
              <li key={plan.id} className={finished ? "plans-row finished" : "plans-row"}>
                <a href={planPath(plan.id)} className="plans-title" onClick={follow(planPath(plan.id))}>
                  {plan.title}
                </a>
                <span className="plans-project">
                  {project ? (
                    props.onOpenProject ? (
                      <button
                        type="button"
                        className="link-button"
                        title={`Everything in ${project.name}`}
                        onClick={() => props.onOpenProject!(project.key)}
                      >
                        {project.name}
                      </button>
                    ) : (
                      project.name
                    )
                  ) : null}
                </span>
                <span className="plans-progress">
                  {plan.total === 0
                    ? "No tasks yet"
                    : finished
                      ? "Done"
                      : `${plan.done} of ${plan.total}`}
                </span>
                {actions(plan)}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="home-empty">
          {props.scopeLabel
            ? `No plans in ${props.scopeLabel} yet.`
            : "No plans yet. Start one with New plan."}
        </p>
      )}

      {creating ? (
        <TitleDialog
          heading="New plan"
          detail={`In ${props.createIn}`}
          placeholder="A short name"
          initial=""
          submitLabel="Create"
          onSubmit={async (title) => {
            const plan = await plansApi.create({ title, projectId: await props.resolveProjectId() });
            navigate(planPath(plan.id));
          }}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {renaming ? (
        <TitleDialog
          heading="Rename plan"
          detail={null}
          initial={renaming.title}
          submitLabel="Rename"
          onSubmit={async (title) => {
            if (title !== renaming.title) await plansApi.rename(renaming.id, title);
            await reload();
          }}
          onClose={() => setRenaming(null)}
        />
      ) : null}
    </div>
  );
}
