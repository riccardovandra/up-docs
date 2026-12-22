import { describe, expect, it } from "vitest";
import { layoutFrom, type Schedule } from "./pageMemory.ts";

const options = ["Planned", "Started", "Done", "Pending", "Skipped"];
const fields = ["first", "second"].map((key) => ({
  key,
  label: key,
  type: "choice",
  options,
}));
const memory =
  "<!--up-memory-v1 " +
  JSON.stringify({
    title: "Plan",
    theme: "ocean",
    sections: [{ title: "Morning", fields }],
  }) +
  "-->";
const schedule: Schedule = {
  headline: "Finish by 10:00",
  summary: "Review today’s work.",
  primary: "first",
  days: [
    {
      start: 480,
      end: 600,
      slots: [
        { key: "first", minutes: 45, detail: "Read and write" },
        { kind: "free", minutes: 10 },
        { kind: "messages", minutes: 5 },
        { key: "second", minutes: 60 },
      ],
    },
  ],
};
const marker = (value: unknown) => "<!--up-schedule-v1 " + JSON.stringify(value) + "-->";

describe("optional schedule presentation", () => {
  it("preserves the underlying memory fields", () => {
    expect(layoutFrom(memory + marker(schedule))).toEqual({
      ...layoutFrom(memory),
      schedule,
    });
  });
  it("falls back to the original controls for unsafe or inconsistent metadata", () => {
    const day = schedule.days[0]!;
    for (const invalid of [
      marker(schedule).repeat(2),
      "<!--up-schedule-v1 {-->",
      marker({ ...schedule, primary: "missing" }),
      marker({ ...schedule, headline: "<script>" }),
      marker({ ...schedule, days: [] }),
      marker({ ...schedule, days: [{ ...day, end: 601 }] }),
      marker({
        ...schedule,
        days: [{ ...day, slots: day.slots.slice().reverse() }],
      }),
      marker(schedule).replace('"minutes":45', '"minutes":-5'),
      marker(schedule).replace('"key":"second"', '"key":"first"'),
      marker(schedule).replace("Read and write", "<img>"),
      marker(schedule).replace('"kind":"free"', '"kind":"free","key":"first"'),
    ])
      expect(layoutFrom(memory + invalid)).toEqual(layoutFrom(memory));
  });
  it("keeps ordinary punctuation in schedule descriptions", () => {
    const summary = 'Review #2 + 5% of €40; mark "ready"';
    expect(layoutFrom(memory + marker({ ...schedule, summary }))?.schedule?.summary).toBe(summary);
  });
  it("requires the exact status options", () => {
    expect(layoutFrom(memory.replace("Done", "Open") + marker(schedule))?.schedule).toBeUndefined();
  });
});
