import { useId, useState } from "react";

import {
  MAX_PLAN_NOTE_LENGTH,
  MAX_PLAN_TASK_LENGTH,
  MAX_PLAN_TEXT_LENGTH,
  openQuestions,
  planTasks,
  usersOf,
  isTaskDone,
  type PlacedTask,
  type PlanContent,
  type PlanNote,
  type PlanOp,
} from "../../shared/plans.ts";
import { formatDay } from "../home/homeLogic.ts";
import { DraftBox, InlineText, LinkedText } from "./InlineText.tsx";
import { dependentsOf } from "./planLogic.ts";
import { TaskTick } from "./TaskTick.tsx";

/** Which part of the card to start in, when a menu item opened it. */
export type CardFocus = "what" | "needs" | null;

/** A task opened in its place: what it is, how it fits in the whole plan, and notes. */
export function TaskCard(props: {
  readonly content: PlanContent;
  readonly placed: PlacedTask;
  readonly canEdit: boolean;
  readonly canComment: boolean;
  readonly meId: string;
  readonly focus: CardFocus;
  readonly change: (ops: ReadonlyArray<PlanOp>) => boolean;
  readonly onOpen: (taskId: string) => void;
  readonly onClose: () => void;
}) {
  const { content, placed, canEdit, change } = props;
  const { task, group } = placed;
  const [choosing, setChoosing] = useState(props.focus === "needs");
  const headingId = useId();
  const byId = new Map(planTasks(content).map((entry) => [entry.task.id, entry]));
  const needs = task.needs.flatMap((need) => {
    const entry = byId.get(need.taskId);
    return entry ? [{ ...entry, why: need.why }] : [];
  });
  const users = usersOf(content, task.id);
  const set = (fields: Omit<Extract<PlanOp, { op: "setTask" }>, "op" | "taskId">) =>
    change([{ op: "setTask", taskId: task.id, ...fields }]);
  /** Rewrites why `taskId` needs `neededId`. */
  const setWhy = (taskId: string, neededId: string, why: string) => {
    const from = byId.get(taskId)!.task.needs;
    change([
      {
        op: "setTask",
        taskId,
        needs: from.map((need) => (need.taskId === neededId ? { ...need, why } : need)),
      },
    ]);
  };

  const row = (
    entry: PlacedTask & { readonly why: string },
    link: { readonly taskId: string; readonly neededId: string },
  ) => (
    <li key={entry.task.id} className="plan-fit-row">
      <span className="plan-fit-group">{entry.group.name}</span>
      <button
        type="button"
        className={`plan-fit-task${isTaskDone(entry) ? " done" : ""}`}
        onClick={() => props.onOpen(entry.task.id)}
      >
        {entry.task.text}
      </button>
      <InlineText
        label={`Why: ${entry.task.text}`}
        value={entry.why}
        placeholder="Say what for"
        canEdit={canEdit}
        maxLength={MAX_PLAN_TASK_LENGTH}
        className="plan-fit-why"
        onSave={(why) => setWhy(link.taskId, link.neededId, why)}
      />
    </li>
  );

  return (
    <section className="plan-card" aria-labelledby={headingId} data-task-id={task.id}>
      <div className="plan-card-head">
        <TaskTick placed={placed} canEdit={canEdit} change={change} />
        <h3 id={headingId} className="plan-card-title">
          <InlineText
            label="Task"
            value={task.text}
            canEdit={canEdit}
            required
            maxLength={MAX_PLAN_TASK_LENGTH}
            onSave={(text) => set({ text })}
          />
        </h3>
        <button type="button" className="link-button plan-card-close" onClick={props.onClose}>
          Close
        </button>
      </div>

      {task.what || canEdit ? (
        <div className="plan-card-part">
          <h4>What it is</h4>
          <InlineText
            label="What it is"
            value={task.what}
            placeholder="Say what this is, in a sentence or two"
            canEdit={canEdit}
            multiline
            startOpen={props.focus === "what"}
            maxLength={MAX_PLAN_TEXT_LENGTH}
            onSave={(what) => set({ what })}
          />
        </div>
      ) : null}

      <div className="plan-card-part">
        <h4>How it fits in the whole plan</h4>
        <InlineText
          label="How it fits in the whole plan"
          value={task.fits}
          placeholder="Say what this makes possible in the rest of the plan"
          canEdit={canEdit}
          multiline
          maxLength={MAX_PLAN_TEXT_LENGTH}
          onSave={(fits) => set({ fits })}
        />
        {needs.length > 0 ? (
          <>
            <h5>Needs first</h5>
            <ul className="plan-fit-rows">
              {needs.map((entry) => row(entry, { taskId: task.id, neededId: entry.task.id }))}
            </ul>
          </>
        ) : null}
        {users.length > 0 ? (
          <>
            <h5>Used by</h5>
            <ul className="plan-fit-rows">
              {users.map((entry) => row(entry, { taskId: entry.task.id, neededId: task.id }))}
            </ul>
          </>
        ) : null}
        {needs.length + users.length === 0 && !canEdit && !task.fits ? (
          <p className="muted">It stands on its own: it needs no other task, and none uses it.</p>
        ) : null}
        {canEdit ? (
          choosing ? (
            <NeedsPicker
              content={content}
              placed={placed}
              change={change}
              onDone={() => setChoosing(false)}
            />
          ) : (
            <button
              type="button"
              className="link-button plan-card-more"
              onClick={() => setChoosing(true)}
            >
              Change what it needs
            </button>
          )
        ) : null}
      </div>

      {group.kind === "habits" ? <HabitTarget placed={placed} canEdit={canEdit} change={change} /> : null}

      {task.notes.length > 0 || props.canComment ? (
        <Notes
          notes={task.notes}
          open={openQuestions(task)}
          meId={props.meId}
          canEdit={canEdit}
          canComment={props.canComment}
          onAdd={(text, question) =>
            change([{ op: "addNote", id: crypto.randomUUID(), taskId: task.id, text, question }])
          }
          onRemove={(noteId) => change([{ op: "removeNote", taskId: task.id, noteId }])}
        />
      ) : null}
    </section>
  );
}

function HabitTarget(props: {
  readonly placed: PlacedTask;
  readonly canEdit: boolean;
  readonly change: (ops: ReadonlyArray<PlanOp>) => boolean;
}) {
  const { task } = props.placed;
  return (
    <div className="plan-card-part plan-habit-target">
      <h4>Done after</h4>
      <InlineText
        label="Days until the habit is done"
        value={String(task.target)}
        canEdit={props.canEdit}
        required
        maxLength={3}
        className="plan-habit-days"
        onSave={(value) => {
          const target = Number(value);
          if (Number.isInteger(target) && target >= 1 && target <= 365) {
            props.change([{ op: "setTask", taskId: task.id, target }]);
          }
        }}
      />
      <span>{task.target === 1 ? "day" : "days"}, {task.days.length} so far</span>
    </div>
  );
}

/** Ticks which tasks this one needs first. One that waits for it cannot be chosen. */
function NeedsPicker(props: {
  readonly content: PlanContent;
  readonly placed: PlacedTask;
  readonly change: (ops: ReadonlyArray<PlanOp>) => boolean;
  readonly onDone: () => void;
}) {
  const { task } = props.placed;
  const blocked = dependentsOf(props.content, task.id);
  const needed = new Set(task.needs.map((need) => need.taskId));
  const toggle = (taskId: string) =>
    props.change([
      {
        op: "setTask",
        taskId: task.id,
        needs: needed.has(taskId)
          ? task.needs.filter((need) => need.taskId !== taskId)
          : [...task.needs, { taskId, why: "" }],
      },
    ]);
  return (
    <fieldset className="plan-needs">
      <legend>What it needs first</legend>
      {props.content.groups.map((group) => {
        const others = group.tasks.filter((other) => other.id !== task.id);
        return others.length === 0 ? null : (
          <div key={group.id} className="plan-needs-group">
            <span className="plan-needs-name">{group.name}</span>
            {others.map((other) => (
              <label key={other.id} className={blocked.has(other.id) ? "disabled" : undefined}>
                <input
                  type="checkbox"
                  checked={needed.has(other.id)}
                  disabled={blocked.has(other.id)}
                  onChange={() => toggle(other.id)}
                />
                <span>
                  {other.text}
                  {blocked.has(other.id) ? <small> waits for this one</small> : null}
                </span>
              </label>
            ))}
          </div>
        );
      })}
      <button type="button" className="button secondary small" onClick={props.onDone}>
        Done
      </button>
    </fieldset>
  );
}

function Notes(props: {
  readonly notes: ReadonlyArray<PlanNote>;
  readonly open: ReadonlyArray<PlanNote>;
  readonly meId: string;
  readonly canEdit: boolean;
  readonly canComment: boolean;
  readonly onAdd: (text: string, question: boolean) => boolean;
  readonly onRemove: (noteId: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = (question: boolean) => {
    const text = draft.trim();
    if (text && props.onAdd(text, question)) setDraft("");
  };
  return (
    <div className="plan-card-part">
      <h4>Your notes</h4>
      {props.notes.length > 0 ? (
        <ul className="plan-notes">
          {props.notes.map((note) => {
            const mine = note.by.kind === "person" && note.by.userId === props.meId;
            return (
              <li key={note.id} title={formatDay(note.at)}>
                <div className="plan-note-text">
                  <LinkedText text={note.text} />
                  {mine ? null : <span className="plan-note-by">{note.by.name || "Someone"}</span>}
                  {props.open.includes(note) ? (
                    <span className="plan-note-by">
                      Waiting for an agent. It sees this when it next opens the plan.
                    </span>
                  ) : null}
                </div>
                {props.canEdit || (props.canComment && note.by.userId === props.meId) ? (
                  <button
                    type="button"
                    className="link-button plan-note-remove"
                    aria-label={`Delete note: ${note.text.slice(0, 60)}`}
                    onClick={() => props.onRemove(note.id)}
                  >
                    Delete
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {props.canComment ? (
        <div className="plan-note-add">
          <DraftBox
            label="Add a note, a link or a question"
            value={draft}
            saved=""
            placeholder="Add a note, a link or a question"
            maxLength={MAX_PLAN_NOTE_LENGTH}
            onChange={setDraft}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.key !== "Enter" || event.shiftKey) return;
              event.preventDefault();
              add(false);
            }}
          />
          {draft.trim() ? (
            <button type="button" className="plan-note-send" onClick={() => add(false)}>
              Add note
            </button>
          ) : null}
          <button
            type="button"
            className="plan-note-send"
            disabled={!draft.trim()}
            title="Leaves your question here for an agent to answer"
            onClick={() => add(true)}
          >
            Ask the agent
          </button>
        </div>
      ) : null}
    </div>
  );
}
