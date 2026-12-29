// What the plan page works out: words, days, links in text, where a dragged
// task lands, and the shape of the "How it fits" picture.

import {
  isTaskDone,
  planTasks,
  usersOf,
  waitingFor,
  type PlacedTask,
  type PlanContent,
  type PlanGroup,
  type PlanOp,
} from "../../shared/plans.ts";

/** Today where the person is, as `YYYY-MM-DD`. */
export function localDay(now: Date = new Date()): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function joinWords(words: ReadonlyArray<string>): string {
  if (words.length < 2) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)!}`;
}

export interface TextPart {
  readonly text: string;
  readonly href: string | null;
}

/** Text split at its web links. Punctuation that ends a sentence stays out of the link. */
export function linkParts(text: string): ReadonlyArray<TextPart> {
  const parts: Array<TextPart> = [];
  let from = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    let href = match[0].replace(/[.,;:!?'\]]+$/, "");
    if (href.endsWith(")") && !href.includes("(")) href = href.slice(0, -1);
    if (match.index > from) parts.push({ text: text.slice(from, match.index), href: null });
    parts.push({ text: href, href });
    from = match.index + href.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), href: null });
  return parts;
}

/** Moves a task one place up or down, across groups when it is at an edge; null at the ends. */
export function stepTask(content: PlanContent, taskId: string, by: -1 | 1): PlanOp | null {
  const groupIndex = content.groups.findIndex((group) =>
    group.tasks.some((task) => task.id === taskId),
  );
  const group = content.groups[groupIndex];
  if (!group) return null;
  const index = group.tasks.findIndex((task) => task.id === taskId);
  const move = (to: PlanGroup, after: string | null): PlanOp => ({
    op: "moveTask",
    taskId,
    groupId: to.id,
    after,
  });
  if (by === 1 && index < group.tasks.length - 1) return move(group, group.tasks[index + 1]!.id);
  if (by === -1 && index > 0) return move(group, group.tasks[index - 2]?.id ?? null);
  const next = content.groups[groupIndex + by];
  if (!next) return null;
  return move(next, by === 1 ? null : (next.tasks.at(-1)?.id ?? null));
}

/** Moves a group one place up or down; null at the ends. */
export function stepGroup(content: PlanContent, groupId: string, by: -1 | 1): PlanOp | null {
  const index = content.groups.findIndex((group) => group.id === groupId);
  if (index === -1 || !content.groups[index + by]) return null;
  const after = by === 1 ? content.groups[index + 1]!.id : (content.groups[index - 2]?.id ?? null);
  return { op: "moveGroup", groupId, after };
}

/** Puts a task among the habits, in the plan's first habits group or a new one. */
export function turnIntoHabit(
  content: PlanContent,
  taskId: string,
  newId: string,
): ReadonlyArray<PlanOp> {
  const habits = content.groups.find((group) => group.kind === "habits");
  return habits
    ? [{ op: "moveTask", taskId, groupId: habits.id }]
    : [
        { op: "addGroup", id: newId, name: "Habits", kind: "habits" },
        { op: "moveTask", taskId, groupId: newId },
      ];
}

/** Tasks that wait for this one, straight or through others: it cannot need any of them. */
export function dependentsOf(content: PlanContent, taskId: string): ReadonlySet<string> {
  const found = new Set<string>();
  const visit = (id: string) => {
    for (const { task } of usersOf(content, id)) {
      if (found.has(task.id)) continue;
      found.add(task.id);
      visit(task.id);
    }
  };
  visit(taskId);
  return found;
}

/** A task's state in a few words. */
export function taskState(content: PlanContent, placed: PlacedTask): string {
  if (isTaskDone(placed)) return "Done";
  const waiting = waitingFor(content, placed.task).length;
  return waiting === 0 ? "Can start now" : `Waits for ${plural(waiting, "task")}`;
}

/** What a task needs and what uses it, in a sentence each. */
export function fitSummary(content: PlanContent, taskId: string): string {
  const placed = planTasks(content).find((entry) => entry.task.id === taskId);
  if (!placed) return "";
  const texts = new Map(planTasks(content).map((entry) => [entry.task.id, entry.task.text]));
  const needs = placed.task.needs.map((need) => `“${texts.get(need.taskId) ?? ""}”`);
  const users = usersOf(content, taskId).map((entry) => `“${entry.task.text}”`);
  return [
    needs.length === 0 ? "Needs nothing first." : `Needs ${joinWords(needs)} first.`,
    users.length === 0
      ? "No other task uses it."
      : `${users.length === 1 ? "1 task uses" : `${users.length} tasks use`} it: ${joinWords(users)}.`,
  ].join(" ");
}

// ---- "How it fits" ----

/** Every card is this size, so the space between rows is free for lines at any column. */
export const MAP = { width: 232, height: 72, gapX: 48, gapY: 28, left: 24, top: 56 } as const;

const columnX = (column: number) => MAP.left + column * (MAP.width + MAP.gapX);
const rowY = (row: number) => MAP.top + row * (MAP.height + MAP.gapY);

export interface MapCard extends PlacedTask {
  readonly x: number;
  readonly y: number;
}

export interface PlanMapLayout {
  readonly width: number;
  readonly height: number;
  readonly headings: ReadonlyArray<{ readonly group: PlanGroup; readonly x: number }>;
  readonly cards: ReadonlyArray<MapCard>;
  /** From each task the selected one needs, and to each task that uses it. */
  readonly lines: ReadonlyArray<{ readonly key: string; readonly path: string }>;
}

/** Lines run beside the columns and between the rows, so none crosses a card. */
export function planMap(content: PlanContent, selectedId: string | null): PlanMapLayout {
  const spots = new Map<string, { readonly column: number; readonly row: number }>();
  const cards = content.groups.flatMap((group, column) =>
    group.tasks.map((task, row) => {
      spots.set(task.id, { column, row });
      return { task, group, x: columnX(column), y: rowY(row) };
    }),
  );
  const line = (fromId: string, toId: string) => {
    const from = spots.get(fromId)!;
    const to = spots.get(toId)!;
    const startX = columnX(from.column) + MAP.width;
    const startY = rowY(from.row) + MAP.height / 2;
    const outX = startX + MAP.gapX / 2;
    const endX = columnX(to.column);
    const endY = rowY(to.row) + MAP.height / 2;
    const inX = endX - MAP.gapX / 2;
    const between = rowY(to.row) - MAP.gapY / 2;
    const path =
      to.column === from.column + 1
        ? `M${startX} ${startY}H${outX}V${endY}H${endX}`
        : `M${startX} ${startY}H${outX}V${between}H${inX}V${endY}H${endX}`;
    return { key: `${fromId}-${toId}`, path };
  };
  const selected = cards.find((card) => card.task.id === selectedId);
  const rows = Math.max(1, ...content.groups.map((group) => group.tasks.length));
  return {
    width: columnX(content.groups.length) - MAP.gapX + MAP.left,
    height: rowY(rows) - MAP.gapY + 4,
    headings: content.groups.map((group, column) => ({ group, x: columnX(column) })),
    cards,
    lines: selected
      ? [
          ...selected.task.needs.map((need) => line(need.taskId, selected.task.id)),
          ...usersOf(content, selected.task.id).map((user) => line(selected.task.id, user.task.id)),
        ]
      : [],
  };
}
