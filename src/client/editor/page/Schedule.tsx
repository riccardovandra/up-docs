import { useState, useRef } from "react";
import type { Layout, Schedule, Values } from "../../../shared/pageMemory.ts";

import styles from "./schedule.css?inline";
const labels = ["Planned", "Started", "Done", "Pending", "Skipped"];
const icons = ["○", "◐", "✓", "↻", "×"];
function time(min: number) {
  return [Math.floor(min / 60), min % 60].map((n) => String(n).padStart(2, "0")).join(":");
}
interface Props {
  layout: Layout;
  schedule: Schedule;
  values: Values;
  disabled: boolean;
  change: (key: string, value: string) => void;
}
export function ScheduleView({ layout, schedule, values, disabled, change }: Props) {
  const [board, setBoard] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [picked, pick] = useState("");
  const fields = new Map(layout.sections.flatMap((s) => s.fields).map((f) => [f.key, f]));
  const days = schedule.days.map((day) => {
    let minute = day.start;
    return day.slots.map((slot) => {
      const start = time(minute);
      minute += slot.minutes;
      const key = slot.key ?? "";
      const status = Math.max(0, labels.indexOf(String(values[key] ?? "")));
      return { ...slot, start, key, status, name: fields.get(key)?.label };
    });
  });
  const tasks = days.flat().filter((t) => t.key);
  const active = tasks.find((t) => t.key === picked);
  function open(key: string) {
    pick(key);
    dialog.current?.showModal();
  }
  function task(t: (typeof tasks)[number]) {
    return (
      <button
        key={t.key}
        disabled={disabled}
        className={"task s" + t.status}
        onClick={() => open(t.key)}
        aria-label={t.name + ", " + labels[t.status]}
      >
        <i>{icons[t.status]}</i>
        <time>{t.start}</time>
        <b>{t.name}</b>
        {!board && <small>{labels[t.status]}</small>}
      </button>
    );
  }
  const groups = [1, 3, 0, 2, 4]
    .map((s) => ({ s, list: tasks.filter((t) => t.status === s) }))
    .filter((g) => g.list.length);
  return (
    <div className="schedule">
      <style>{styles}</style>
      <main>
        <p>
          <b>Main outcome</b> · {schedule.headline}{" "}
          {icons[tasks.find((t) => t.key === schedule.primary)?.status ?? 0]}
        </p>
        <p>{schedule.summary}</p>
        <section>
          <div className="spread">
            <b>{board ? "Progress by task" : "Planned schedule"}</b>
            <small>
              {tasks.filter((t) => t.status === 2).length} of {tasks.length} done
            </small>
          </div>
          {board ? (
            <>
              <div className="summary">
                {groups.flatMap(({ s, list }) =>
                  list.map((t) => <span key={t.key} className={"s" + s} />),
                )}
              </div>
              <div className="board">
                {groups.map(({ s, list }) => (
                  <div className="column" key={s}>
                    <div className={"spread label s" + s}>
                      {labels[s]}
                      <span>{list.length}</span>
                    </div>
                    {list.map(task)}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="grid">
              {days.map((slots, i) => (
                <div className="column" key={i}>
                  <div className="spread label">
                    {layout.sections[i]!.title}
                    <time>
                      {time(schedule.days[i]!.start)} – {time(schedule.days[i]!.end)}
                    </time>
                  </div>
                  <div className="track">
                    {slots.map((t, j) =>
                      t.key ? (
                        <button
                          key={t.key}
                          disabled={disabled}
                          style={{ flex: t.minutes }}
                          className={"s" + t.status}
                          onClick={() => open(t.key)}
                          title={t.name + " · " + labels[t.status]}
                        >
                          {icons[t.status]}
                        </button>
                      ) : (
                        <span
                          key={j}
                          style={{ flex: t.minutes }}
                          className={t.kind === "messages" ? "comm" : ""}
                          title={t.kind === "messages" ? "Messages" : "Free"}
                        />
                      ),
                    )}
                  </div>
                  {slots.filter((t) => t.key).map(task)}
                </div>
              ))}
            </div>
          )}
          <footer>
            Choose a task to change its status.
            <span>
              {board ? "Times show the original plan" : "Hatched · free   Blue · messages"}
            </span>
          </footer>
        </section>
        <nav>
          <button className={!board ? "on" : ""} onClick={() => setBoard(false)}>
            A · Schedule
          </button>
          <button className={board ? "on" : ""} onClick={() => setBoard(true)}>
            B · Status
          </button>
        </nav>
        <dialog ref={dialog} aria-label="Task status">
          <b>{active?.name}</b>
          <p>{active?.detail}</p>
          {labels.map((l, s) => (
            <button
              key={l}
              disabled={disabled}
              className={"s" + s}
              onClick={() => {
                change(picked, l);
                dialog.current?.close();
              }}
            >
              {icons[s]} {l}
            </button>
          ))}
          <button onClick={() => dialog.current?.close()}>Cancel</button>
        </dialog>
      </main>
    </div>
  );
}
