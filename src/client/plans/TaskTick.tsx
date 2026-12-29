import { isTaskDone, type PlacedTask, type PlanOp } from "../../shared/plans.ts";
import { localDay } from "./planLogic.ts";

/** The box that ticks a task, or the circle that marks a habit as kept today. */
export function TaskTick(props: {
  readonly placed: PlacedTask;
  readonly canEdit: boolean;
  readonly change: (ops: ReadonlyArray<PlanOp>) => boolean;
}) {
  const { task, group } = props.placed;
  const habit = group.kind === "habits";
  const today = localDay();
  const checked = habit ? task.days.includes(today) : isTaskDone(props.placed);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={habit ? `Kept today: ${task.text}` : task.text}
      title={habit ? "Kept today" : undefined}
      disabled={!props.canEdit}
      className={`plan-tick${habit ? " habit" : ""}`}
      onClick={() =>
        props.change([
          habit
            ? { op: "markDay", taskId: task.id, date: today, done: !checked }
            : { op: "setTask", taskId: task.id, done: !checked },
        ])
      }
    >
      {checked ? (
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          <path
            d="m3 8.5 3.2 3.2L13 5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
    </button>
  );
}
