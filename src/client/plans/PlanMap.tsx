import { isTaskDone, planTasks, usersOf, type PlanContent } from "../../shared/plans.ts";
import { fitSummary, MAP, planMap, taskState } from "./planLogic.ts";

/** "How it fits": every group as a column, and what the chosen task needs and is used by. */
export function PlanMap(props: {
  readonly content: PlanContent;
  readonly selectedId: string | null;
  readonly onSelect: (taskId: string) => void;
  /** Opens the task in the list. */
  readonly onOpen: (taskId: string) => void;
}) {
  const { content } = props;
  const tasks = planTasks(content);
  const selected = tasks.find((entry) => entry.task.id === props.selectedId) ?? null;
  const map = planMap(content, selected?.task.id ?? null);
  const users = new Map(
    selected ? usersOf(content, selected.task.id).map((entry) => [entry.task.id, entry.why]) : [],
  );
  const needs = new Map(selected?.task.needs.map((need) => [need.taskId, need.why]));

  if (tasks.length === 0) {
    return <p className="home-empty">Add tasks in the list, and this shows how they fit together.</p>;
  }
  return (
    <>
      <div className="plan-map-scroll">
        <div className="plan-map" style={{ width: map.width, height: map.height }}>
          <svg width={map.width} height={map.height} aria-hidden="true">
            {map.lines.map((line) => (
              <path key={line.key} d={line.path} />
            ))}
          </svg>
          {map.headings.map(({ group, x }, index) => (
            <h2 key={group.id} style={{ left: x, width: MAP.width }}>
              <span className="plan-number">{index + 1}</span> {group.name}
            </h2>
          ))}
          {map.cards.map((card) => {
            const { task } = card;
            const chosen = task.id === selected?.task.id;
            const link = users.get(task.id) ?? needs.get(task.id);
            const label = chosen
              ? taskState(content, card)
              : users.has(task.id)
                ? link || "Uses this"
                : needs.has(task.id)
                  ? link || "Needed first"
                  : null;
            const kind = chosen ? " chosen" : link === undefined ? "" : " linked";
            return (
              <button
                key={task.id}
                type="button"
                className={`plan-map-card${kind}${isTaskDone(card) ? " done" : ""}`}
                style={{ left: card.x, top: card.y, width: MAP.width, height: MAP.height }}
                aria-pressed={chosen}
                title={task.text}
                onClick={() => props.onSelect(task.id)}
              >
                <span className="plan-map-text">{task.text}</span>
                {label ? <span className="plan-map-label">{label}</span> : null}
              </button>
            );
          })}
        </div>
      </div>
      {selected ? (
        <div className="plan-map-about" aria-live="polite">
          <h3>{selected.task.text}</h3>
          <p>{fitSummary(content, selected.task.id)}</p>
          {selected.task.fits ? <p>{selected.task.fits}</p> : null}
          <button
            type="button"
            className="link-button plan-map-open"
            onClick={() => props.onOpen(selected.task.id)}
          >
            Open the task
          </button>
        </div>
      ) : null}
    </>
  );
}
