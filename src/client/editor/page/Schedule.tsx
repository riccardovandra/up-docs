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
  const primary = tasks.find((t) => t.key === schedule.primary)?.status ?? 0;
  const active = tasks.find((t) => t.key === picked);
  function open(key: string) {
    pick(key);
    dialog.current?.showModal();
  }
  function task(t: (typeof tasks)[number]) {
    return (
      <button
        key={t.key}
        className={"task s" + t.status}
        onClick={() => open(t.key)}
        aria-label={t.name + ", " + labels[t.status]}
      >
        <i>{icons[t.status]}</i>
        <time>{t.start}</time>
        <b>{t.name}</b>
        <small>{labels[t.status]}</small>
      </button>
    );
  }
  return (
    <div className="schedule">
      <style>{styles}</style>
      <main>
        <p>
          <b>Main outcome</b> · {schedule.headline}{" "}
          <span role="img" aria-label={labels[primary]}>
            {icons[primary]}
          </span>
        </p>
        <p>{schedule.summary}</p>
        <section>
          <div className="spread">
            <b>Planned schedule</b>
            <small>
              {tasks.filter((t) => t.status === 2).length} of {tasks.length} done
            </small>
          </div>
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
                        style={{ flex: t.minutes }}
                        className={"s" + t.status}
                        onClick={() => open(t.key)}
                        aria-label={t.name + ", " + labels[t.status]}
                        title={t.name + " · " + labels[t.status]}
                      >
                        {icons[t.status]}
                      </button>
                    ) : (
                      <span
                        key={j}
                        style={{ flex: t.minutes }}
                        className={t.kind === "messages" ? "comm" : ""}
                        role="img"
                        aria-label={t.kind === "messages" ? "Messages" : "Free"}
                        title={t.kind === "messages" ? "Messages" : "Free"}
                      />
                    ),
                  )}
                </div>
                {slots.filter((t) => t.key).map(task)}
              </div>
            ))}
          </div>
          <footer>
            {disabled ? "Choose a task to view details." : "Choose a task to change its status."}
            <span>Hatched · free Blue · messages</span>
          </footer>
        </section>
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
