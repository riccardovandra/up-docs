import { instancePattern, isPageId, PAGE_LANGUAGE, parsePageBlock } from "./htmlPages.ts";
import { findFences } from "./table.ts";

export interface Binding {
  docId: string;
  tabId: string;
  pageId: string;
  instanceId: string;
}
export interface Pin extends Binding {
  userId: string;
  version: number;
  sha256: string;
}
export type Values = Record<string, boolean | number | string>;
export type Field = { key: string; label: string } & (
  | { type: "boolean" }
  | { type: "number"; min: number; max: number }
  | { type: "choice"; options: string[] }
);
export interface Schedule {
  headline: string;
  summary: string;
  primary: string;
  days: {
    start: number;
    end: number;
    slots: {
      minutes: number;
      key?: string;
      detail?: string;
      kind?: "free" | "messages";
    }[];
  }[];
}
export interface Layout {
  schedule?: Schedule;
  title: string;
  theme: "forest" | "ocean" | "plum";
  sections: { title: string; fields: Field[] }[];
}
export interface Snapshot {
  layout: Layout;
  approved: boolean;
  revision: number;
  values?: Values;
}

export function validBinding(b: Binding): boolean {
  return (
    [b.docId, b.tabId, b.pageId].every((v) => typeof v === "string" && isPageId(v)) &&
    typeof b.instanceId === "string" &&
    instancePattern.test(b.instanceId)
  );
}
export function bound(markdown: string, b: Binding): boolean {
  const matches = findFences(markdown)
    .filter((f) => f.language === PAGE_LANGUAGE)
    .map((f) => parsePageBlock(f.body))
    .filter((block) => block?.instanceId === b.instanceId);
  return matches.length === 1 && matches[0]?.pageId === b.pageId;
}

export function dictionary(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
const short = (v: unknown): v is string =>
  typeof v === "string" && /^[\p{L}\p{M}\p{N} ._!?,'()-]{1,80}$/u.test(v) && !!v.trim();
const bounded = (v: unknown): v is number => typeof v === "number" && Math.abs(v) <= 1e9;

// This is a data envelope, never an HTML parser. No markup crosses into the renderer.
function envelope(html: string, marker: string): unknown {
  const start = html.indexOf(marker);
  const end = html.indexOf("-->", start);
  if (start < 0 || start !== html.lastIndexOf(marker) || end < 0 || end - start > 32768)
    return null;
  try {
    return JSON.parse(html.slice(start + marker.length, end));
  } catch {
    return null;
  }
}

const statuses = ["Planned", "Started", "Done", "Pending", "Skipped"];
const plain = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[\p{L}\p{M}\p{N} ._!?,’'():–—&/%+";#€-]{1,240}$/u.test(v) &&
  !!v.trim();

// A schedule can only decorate the same choices, once each, in their original order.
function validSchedule(
  data: unknown,
  sections: Layout["sections"],
  keys: Set<string>,
): data is Schedule {
  if (!dictionary(data) || Object.keys(data).length !== 4) return false;
  const { headline, summary, primary, days } = data;
  if (
    !plain(headline) ||
    !plain(summary) ||
    typeof primary !== "string" ||
    !keys.has(primary) ||
    !Array.isArray(days) ||
    days.length !== sections.length
  )
    return false;
  return days.every((day, i) => {
    if (!dictionary(day) || Object.keys(day).length !== 3) return false;
    const { start, end, slots } = day;
    if (
      typeof start !== "number" ||
      typeof end !== "number" ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end > 1440 ||
      !Array.isArray(slots) ||
      slots.length > 128
    )
      return false;
    const fields = sections[i]!.fields;
    let index = 0;
    let time = start;
    for (const slot of slots) {
      if (!dictionary(slot)) return false;
      const { minutes, kind, key, detail } = slot;
      if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1) return false;
      time += minutes;
      if (kind === "free" || kind === "messages") {
        if (Object.keys(slot).length !== 2) return false;
        continue;
      }
      const field = fields[index++];
      if (
        field?.type !== "choice" ||
        field.key !== key ||
        field.options.length !== statuses.length ||
        !statuses.every((status, j) => field.options[j] === status) ||
        (detail !== undefined && !plain(detail)) ||
        Object.keys(slot).length !== (detail === undefined ? 2 : 3)
      )
        return false;
    }
    return time === end && index === fields.length;
  });
}

export function layoutFrom(html: string): Layout | null {
  const data = envelope(html, "<!--up-memory-v1 ");
  if (!dictionary(data) || Object.keys(data).length !== 3) return null;
  const { title, theme, sections } = data;
  if (
    !short(title) ||
    (theme !== "forest" && theme !== "ocean" && theme !== "plum") ||
    !Array.isArray(sections) ||
    !sections.length ||
    sections.length > 16
  )
    return null;
  const layout: Layout = { title, theme, sections: [] };
  const keys = new Set<string>();
  for (const section of sections) {
    if (
      !dictionary(section) ||
      Object.keys(section).length !== 2 ||
      !short(section.title) ||
      !Array.isArray(section.fields) ||
      !section.fields.length
    )
      return null;
    const list = section.fields;
    const fields: Field[] = [];
    for (const raw of list) {
      if (!dictionary(raw)) return null;
      const { key, label, type, min, max, options } = raw;
      if (
        typeof key !== "string" ||
        !/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(key) ||
        key in Object.prototype ||
        keys.has(key) ||
        keys.size >= 64 ||
        !short(label)
      )
        return null;
      keys.add(key);
      if (type === "boolean" && Object.keys(raw).length === 3) fields.push({ key, label, type });
      else if (
        type === "number" &&
        Object.keys(raw).length === 5 &&
        bounded(min) &&
        bounded(max) &&
        min < max
      )
        fields.push({ key, label, type, min, max });
      else if (
        type === "choice" &&
        Object.keys(raw).length === 4 &&
        Array.isArray(options) &&
        options.length >= 2 &&
        options.length <= 20 &&
        options.every(short) &&
        new Set(options).size === options.length
      )
        fields.push({ key, label, type, options });
      else return null;
    }
    layout.sections.push({ title: section.title, fields });
  }
  const schedule = envelope(html, "<!--up-schedule-v1 ");
  if (validSchedule(schedule, layout.sections, keys)) layout.schedule = schedule;
  return layout;
}
export function validValues(fields: Field[], values: unknown): values is Values {
  return (
    dictionary(values) &&
    new TextEncoder().encode(JSON.stringify(values)).length <= 8192 &&
    Object.entries(values).every(([key, v]) => {
      const f = fields.find((field) => field.key === key);
      if (!f) return false;
      switch (f.type) {
        case "boolean":
          return typeof v === "boolean";
        case "choice":
          return typeof v === "string" && f.options.includes(v);
        case "number":
          return bounded(v) && v >= f.min && v <= f.max;
      }
    })
  );
}

export type ShareMode = "off" | "view" | "personal" | "shared";
export interface Sharing {
  grant: string;
  mode: ShareMode;
  active: boolean;
  docOwner: boolean;
  pageOwner: boolean;
  members: { id: string; name: string }[];
  writers: string[];
}
export interface MemoryRoute {
  pin: Pin;
  scope: "private" | "personal" | "shared" | "temporary" | "view";
  grant?: string;
  sharing?: Sharing;
}
