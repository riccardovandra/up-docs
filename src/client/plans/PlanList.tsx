import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import {
  DEFAULT_HABIT_DAYS,
  isTaskDone,
  MAX_PLAN_TASK_LENGTH,
  nextTask,
  usersOf,
  type PlacedTask,
  type PlanContent,
  type PlanGroup,
  type PlanOp,
} from "../../shared/plans.ts";
import { MoreIcon } from "../home/icons.tsx";
import { Menu, MenuItem, MenuLabel } from "../home/Menu.tsx";
import { AddLine, InlineText } from "./InlineText.tsx";
import { joinWords, plural, stepGroup, stepTask, turnIntoHabit } from "./planLogic.ts";
import { TaskCard, type CardFocus } from "./TaskCard.tsx";
import { TaskTick } from "./TaskTick.tsx";

/** Where a dragged task would land. */
interface Drop {
  readonly groupId: string;
  readonly after: string | null;
}

/** The plan as a list: numbered groups in order, each with its small tasks. */
export function PlanList(props: {
  readonly content: PlanContent;
  readonly canEdit: boolean;
  readonly canComment: boolean;
  readonly meId: string;
  readonly openId: string | null;
  readonly onOpen: (taskId: string | null) => void;
  readonly change: (ops: ReadonlyArray<PlanOp>) => boolean;
}) {
  const { content, canEdit, change, openId } = props;
  const [focus, setFocus] = useState<CardFocus>(null);
  /** The task or group whose deletion waits for an answer. */
  const [asking, setAsking] = useState<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const next = nextTask(content);
  const using = new Set(openId ? usersOf(content, openId).map((entry) => entry.task.id) : []);

  const open = (taskId: string | null, part: CardFocus = null) => {
    setFocus(part);
    props.onOpen(taskId);
  };

  // Opening a task from another one's card can be far down the page.
  const wasOpen = useRef(openId);
  useEffect(() => {
    if (openId && openId !== wasOpen.current) {
      root.current
        ?.querySelector(`.plan-card[data-task-id="${openId}"]`)
        ?.scrollIntoView({ block: "nearest" });
    }
    wasOpen.current = openId;
  }, [openId]);

  /** The place nearest the pointer, among the rows and the groups. */
  const dropAt = (x: number, y: number): Drop | null => {
    const under = document.elementFromPoint(x, y);
    const group = under?.closest<HTMLElement>("[data-group-id]");
    if (!group || !root.current?.contains(group)) return null;
    let after: string | null = null;
    for (const row of group.querySelectorAll<HTMLElement>("[data-task-id]")) {
      const box = row.getBoundingClientRect();
      if (y > box.top + box.height / 2) after = row.dataset.taskId!;
    }
    return { groupId: group.dataset.groupId!, after };
  };

  const handle = (taskId: string) => ({
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragged(taskId);
      setDrop(null);
    },
    onPointerMove: (event: PointerEvent) => {
      if (dragged === taskId) setDrop(dropAt(event.clientX, event.clientY));
    },
    onPointerUp: () => {
      if (dragged === taskId && drop && drop.after !== taskId) {
        const group = content.groups.find((entry) => entry.id === drop.groupId);
        const index = group?.tasks.findIndex((task) => task.id === taskId) ?? -1;
        const before = index > 0 ? group!.tasks[index - 1]!.id : null;
        // Dropped where it already is.
        if (index === -1 || before !== drop.after) {
          change([{ op: "moveTask", taskId, groupId: drop.groupId, after: drop.after }]);
        }
      }
      setDragged(null);
      setDrop(null);
    },
    onPointerCancel: () => {
      setDragged(null);
      setDrop(null);
    },
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      const op = stepTask(content, taskId, event.key === "ArrowUp" ? -1 : 1);
      if (!op || !change([op])) return;
      // The row may be rebuilt in another group; the handle keeps the focus.
      requestAnimationFrame(() =>
        root.current
          ?.querySelector<HTMLElement>(`[data-task-id="${taskId}"] .plan-handle`)
          ?.focus(),
      );
    },
  });

  const removeTask = (taskId: string) => {
    if (change([{ op: "removeTask", taskId }]) && openId === taskId) open(null);
  };

  const line = (group: PlanGroup, after: string | null) =>
    dragged && drop?.groupId === group.id && drop.after === after ? (
      <li className="plan-drop" aria-hidden="true" />
    ) : null;

  const row = (placed: PlacedTask) => {
    const { task, group } = placed;
    if (task.id === openId) {
      return (
        <TaskCard
          key={`${task.id}-${focus ?? ""}`}
          content={content}
          placed={placed}
          canEdit={canEdit}
          canComment={props.canComment}
          meId={props.meId}
          focus={focus}
          change={change}
          onOpen={(id) => open(id)}
          onClose={() => open(null)}
        />
      );
    }
    const users = usersOf(content, task.id);
    const uses = using.has(task.id);
    const classes = [
      "plan-row",
      ...(uses ? ["uses"] : []),
      ...(isTaskDone(placed) ? ["done"] : []),
      ...(dragged === task.id ? ["dragged"] : []),
    ].join(" ");
    return (
      <>
        <div className={classes} data-task-id={task.id}>
          {canEdit ? (
            <button
              type="button"
              className="plan-handle"
              aria-label={`Move ${task.text}: drag, or use the up and down arrows`}
              title="Drag to move"
              {...handle(task.id)}
            >
              <svg viewBox="0 0 8 14" width="8" height="14" aria-hidden="true">
                <path
                  d="M2 2h.01M6 2h.01M2 7h.01M6 7h.01M2 12h.01M6 12h.01"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          ) : null}
          <TaskTick placed={placed} canEdit={canEdit} change={change} />
          <InlineText
            label="Task"
            value={task.text}
            canEdit={canEdit}
            required
            maxLength={MAX_PLAN_TASK_LENGTH}
            className="plan-row-text"
            onSave={(text) => change([{ op: "setTask", taskId: task.id, text }])}
          />
          {uses ? (
            <span className="plan-mark">Uses this</span>
          ) : next?.task.id === task.id ? (
            <span className="plan-mark">Next</span>
          ) : null}
          {group.kind === "habits" ? (
            <span className="plan-days">
              {isTaskDone(placed) ? "Done, " : ""}
              {task.days.length} of {plural(task.target, "day")}
            </span>
          ) : null}
          {canEdit ? (
            <Menu
              label={`Options for ${task.text}`}
              trigger={<MoreIcon size={16} />}
              triggerClassName="plan-more"
            >
              {(close) => (
                <TaskMenu
                  content={content}
                  placed={placed}
                  close={close}
                  change={change}
                  onOpen={(part) => open(task.id, part)}
                  onDelete={() => (users.length > 0 ? setAsking(task.id) : removeTask(task.id))}
                />
              )}
            </Menu>
          ) : null}
          <button
            type="button"
            className="plan-open"
            aria-label={`Open ${task.text}`}
            aria-expanded={false}
            onClick={() => open(task.id)}
          >
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <path
                d="m6 3.5 4.5 4.5L6 12.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
        {asking === task.id ? (
          <Ask
            text={`${users.length === 1 ? "1 task uses" : `${users.length} tasks use`} this: ${joinWords(users.map((user) => `“${user.task.text}”`))}. ${users.length === 1 ? "It" : "They"} will no longer wait for it.`}
            onKeep={() => setAsking(null)}
            onDelete={() => {
              setAsking(null);
              removeTask(task.id);
            }}
          />
        ) : null}
      </>
    );
  };

  return (
    <div className={dragged ? "plan-list dragging" : "plan-list"} ref={root}>
      {content.groups.map((group, index) => (
        <section key={group.id} className="plan-group" data-group-id={group.id}>
          <div className="plan-group-head">
            <span className="plan-number">{index + 1}</span>
            <h2>
              <InlineText
                label="Group"
                value={group.name}
                canEdit={canEdit}
                required
                maxLength={100}
                onSave={(name) => change([{ op: "renameGroup", groupId: group.id, name }])}
              />
            </h2>
            {canEdit ? (
              <Menu
                label={`Options for ${group.name}`}
                trigger={<MoreIcon size={16} />}
                triggerClassName="plan-more"
              >
                {(close) => {
                  const step = (by: -1 | 1) => stepGroup(content, group.id, by);
                  const move = (by: -1 | 1, label: string) => (
                    <MenuItem
                      disabled={step(by) === null}
                      onSelect={() => {
                        close();
                        change([step(by)!]);
                      }}
                    >
                      {label}
                    </MenuItem>
                  );
                  return (
                    <>
                      {move(-1, "Move up")}
                      {move(1, "Move down")}
                      <MenuItem
                        danger
                        onSelect={() => {
                          close();
                          if (group.tasks.length > 0) setAsking(group.id);
                          else change([{ op: "removeGroup", groupId: group.id }]);
                        }}
                      >
                        Delete
                      </MenuItem>
                    </>
                  );
                }}
              </Menu>
            ) : null}
          </div>
          {asking === group.id ? (
            <Ask
              text={`This also deletes its ${plural(group.tasks.length, group.kind === "habits" ? "habit" : "task")}.`}
              onKeep={() => setAsking(null)}
              onDelete={() => {
                setAsking(null);
                if (group.tasks.some((task) => task.id === openId)) open(null);
                change([{ op: "removeGroup", groupId: group.id }]);
              }}
            />
          ) : null}
          <ul className="plan-tasks">
            {line(group, null)}
            {group.tasks.map((task) => [
              <li key={task.id}>{row({ task, group })}</li>,
              <DropLine key={`${task.id}-after`}>{line(group, task.id)}</DropLine>,
            ])}
          </ul>
          {canEdit ? (
            <AddLine
              label={group.kind === "habits" ? "Add a habit" : "Add a task"}
              placeholder={group.kind === "habits" ? "What to keep doing" : "One small thing to do"}
              maxLength={MAX_PLAN_TASK_LENGTH}
              onAdd={(text) =>
                change([
                  {
                    op: "addTask",
                    id: crypto.randomUUID(),
                    groupId: group.id,
                    text,
                    ...(group.kind === "habits" ? { target: DEFAULT_HABIT_DAYS } : {}),
                  },
                ])
              }
            />
          ) : null}
        </section>
      ))}
      {canEdit ? (
        <div className="plan-group">
          <AddLine
            once
            className="group"
            label="Add a group"
            placeholder="A part of the plan, such as “Website”"
            maxLength={100}
            onAdd={(name) =>
              change([{ op: "addGroup", id: crypto.randomUUID(), name, kind: "tasks" }])
            }
          />
        </div>
      ) : null}
    </div>
  );
}

const DropLine = (props: { readonly children: React.ReactNode }) => props.children;

function TaskMenu(props: {
  readonly content: PlanContent;
  readonly placed: PlacedTask;
  readonly close: () => void;
  readonly change: (ops: ReadonlyArray<PlanOp>) => boolean;
  readonly onOpen: (part: CardFocus) => void;
  readonly onDelete: () => void;
}) {
  const { content, close, change } = props;
  const { task, group } = props.placed;
  const [moving, setMoving] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (moving) list.current?.querySelector<HTMLElement>("[role^=menuitem]")?.focus();
  }, [moving]);
  const others = content.groups.filter((entry) => entry.id !== group.id);
  const item = (label: string, run: () => void, danger = false) => (
    <MenuItem
      danger={danger}
      onSelect={() => {
        close();
        run();
      }}
    >
      {label}
    </MenuItem>
  );
  if (moving) {
    return (
      <div ref={list}>
        <MenuLabel>Move to</MenuLabel>
        <div className="home-menu-scroll">
          {others.map((entry) => (
            <MenuItem
              key={entry.id}
              onSelect={() => {
                close();
                change([{ op: "moveTask", taskId: task.id, groupId: entry.id }]);
              }}
            >
              {entry.name}
            </MenuItem>
          ))}
        </div>
      </div>
    );
  }
  return (
    <>
      {item(task.what ? "Edit context" : "Add context", () => props.onOpen("what"))}
      <MenuItem disabled={others.length === 0} onSelect={() => setMoving(true)}>
        Move to another group
      </MenuItem>
      {item("Change what it needs", () => props.onOpen("needs"))}
      {group.kind === "habits"
        ? null
        : item("Turn into a habit", () =>
            change(turnIntoHabit(content, task.id, crypto.randomUUID())),
          )}
      {item("Delete", props.onDelete, true)}
    </>
  );
}

/** Asks in place before a deletion that reaches further than its own line. */
function Ask(props: {
  readonly text: string;
  readonly onKeep: () => void;
  readonly onDelete: () => void;
}) {
  return (
    <div className="plan-ask" role="alertdialog" aria-label="Delete?">
      <p>{props.text}</p>
      <button type="button" className="button secondary small" autoFocus onClick={props.onKeep}>
        Keep it
      </button>
      <button type="button" className="button danger small" onClick={props.onDelete}>
        Delete anyway
      </button>
    </div>
  );
}
