import { ScheduleSettings } from "./Memory.tsx";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ScheduleView } from "./Schedule.tsx";
import type { Layout, Schedule } from "../../../shared/pageMemory.ts";

const schedule: Schedule = {
  headline: "Publish",
  summary: "Finish the review",
  primary: "review",
  days: [{ start: 480, end: 540, slots: [{ key: "review", minutes: 60 }] }],
};
const layout: Layout = {
  title: "Day",
  theme: "forest",
  schedule,
  sections: [
    {
      title: "Morning",
      fields: [
        {
          type: "choice",
          key: "review",
          label: "Review",
          options: ["Planned", "Started", "Done", "Pending", "Skipped"],
        },
      ],
    },
  ],
};
function render(disabled: boolean) {
  return renderToStaticMarkup(
    <ScheduleView
      layout={layout}
      schedule={schedule}
      values={{ review: "Done" }}
      disabled={disabled}
      change={() => {}}
    />,
  );
}
it("renders restored progress on a single schedule", () => {
  const html = render(false);
  expect(html).toContain("1 of 1 done");
  expect(html).toContain('aria-label="Review, Done"');
  expect(html).not.toContain("<nav");
  expect(html).not.toContain("Progress by task");
});
it("keeps details available in read-only mode while disabling the five choices", () => {
  const [cards, dialog] = render(true).split("<dialog");
  expect(cards).not.toContain('disabled=""');
  expect(dialog?.match(/disabled=""/g)).toHaveLength(5);
});

it("keeps sharing management available to read-only owners without offering reset", () => {
  const sharing = {
    grant: "grant",
    mode: "view" as const,
    active: true,
    docOwner: true,
    pageOwner: true,
    members: [],
    writers: [],
  };
  const owner = renderToStaticMarkup(
    <ScheduleSettings route={{ scope: "view", sharing }} metadata="Manage sharing" clear="Reset" />,
  );
  expect(owner).toContain("Manage sharing");
  expect(owner).not.toContain("Reset");
  expect(
    renderToStaticMarkup(
      <ScheduleSettings route={{ scope: "view" }} metadata="Manage sharing" clear="Reset" />,
    ),
  ).toBe("");
});
