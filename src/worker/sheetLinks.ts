// Edit links for sheets. An owner sets a sheet's public link to "can edit";
// whoever opens it confirms an email address, joins, and edits in the browser.
//
// The rules, all enforced here or in the sheet's room, never in the page:
// - A link gives access to people in a browser session only. Agent tokens
//   never read `sheet_link_editors`, so they get nothing from a link.
// - It counts only while the link they joined with still allows editing.
// - Each edit list is checked against `LINK_LIMITS` and may not delete content
//   with a tab, row or column, sort, or rename and move tabs.
// - The sheet is saved as a restore point before link editors' and agents' edits.

import { isPublicToken } from "../shared/publicLinks.ts";
import {
  LINK_LIMITS,
  type LinkEditor,
  type RestorePoint,
} from "../shared/sheetLinks.ts";
import type { Applied, Edit, Refusal, Workbook, WorkbookRecords } from "../shared/sheet/index.ts";
import { isAdmin, MEMBER_TABLE_NAMES } from "./access.ts";
import { randomId } from "./crypto.ts";
import { NotFoundError } from "./docs.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** SQL: `e` is an active editor of the sheet, by the link that is on now. */
const ACTIVE = `e.blocked = 0 AND EXISTS (SELECT 1 FROM public_links l
  WHERE l.token = e.token AND l.sheet_id = e.sheet_id AND l.access = 'edit')`;

// ---- the link ----

/** The sheet an edit link opens, or null for any other token. */
export async function editLinkSheet(db: D1Database, token: unknown): Promise<string | null> {
  if (typeof token !== "string" || !isPublicToken(token)) return null;
  const row = await db
    .prepare("SELECT sheet_id FROM public_links WHERE token = ? AND access = 'edit'")
    .bind(token)
    .first<{ sheet_id: string | null }>();
  return row?.sheet_id ?? null;
}

/** Changes what a sheet's link allows; false when the sheet has no link. */
export async function setLinkAccess(
  db: D1Database,
  sheetId: string,
  access: "view" | "edit",
): Promise<boolean> {
  const result = await db
    .prepare("UPDATE public_links SET access = ? WHERE sheet_id = ?")
    .bind(access, sheetId)
    .run();
  return result.meta.changes === 1;
}

/** Counts one sign-in code against the link; false once this hour's are used up. */
export async function spendLinkCode(db: D1Database, token: string, now: number): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO link_code_limits (token, hour, sent) VALUES (?1, ?2, 1)
       ON CONFLICT (token) DO UPDATE SET
         sent = CASE WHEN hour = ?2 THEN sent + 1 ELSE 1 END, hour = ?2
       WHERE hour <> ?2 OR sent < ?3
       RETURNING sent`,
    )
    .bind(token, Math.floor(now / HOUR_MS), LINK_LIMITS.codesPerHour)
    .first();
  return row !== null;
}

// ---- people ----

/** Whether the account came from a link and nobody has added its person to anything by name. */
export async function isLinkGuest(db: D1Database, userId: string): Promise<boolean> {
  if (isAdmin(userId)) return false;
  const row = await db
    .prepare(
      `SELECT 1 FROM users u WHERE u.id = ?1 AND u.link_guest = 1 AND NOT (${MEMBER_TABLE_NAMES.map(
        (table) => `EXISTS (SELECT 1 FROM ${table} WHERE user_id = ?1)`,
      ).join(" OR ")})`,
    )
    .bind(userId)
    .first();
  return row !== null;
}

/** Whether the person edits this sheet by a link that is still on. Never ask this for a token. */
export async function isLinkEditor(
  db: D1Database,
  sheetId: string,
  userId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 FROM sheet_link_editors e WHERE e.sheet_id = ? AND e.user_id = ? AND ${ACTIVE}`,
    )
    .bind(sheetId, userId)
    .first();
  return row !== null;
}

export type JoinResult =
  | { readonly ok: true; readonly sheetId: string }
  | { readonly ok: false; readonly error: "not_found" | "link_blocked" | "link_full" };

/** Lets a signed-in person edit the sheet the link opens. */
export async function joinByLink(
  db: D1Database,
  input: { readonly token: unknown; readonly userId: string; readonly now: number },
): Promise<JoinResult> {
  const sheetId = await editLinkSheet(db, input.token);
  if (!sheetId) return { ok: false, error: "not_found" };
  // One statement, so people joining at once cannot pass the limit together.
  const joined = await db
    .prepare(
      `INSERT INTO sheet_link_editors (sheet_id, user_id, token, joined_at)
       SELECT ?1, ?2, ?3, ?4 WHERE
         EXISTS (SELECT 1 FROM public_links WHERE token = ?3 AND access = 'edit')
         AND (EXISTS (SELECT 1 FROM sheet_link_editors WHERE sheet_id = ?1 AND user_id = ?2 AND token = ?3)
           OR (SELECT COUNT(*) FROM sheet_link_editors
             WHERE sheet_id = ?1 AND token = ?3 AND blocked = 0) < ?5)
       ON CONFLICT (sheet_id, user_id) DO UPDATE SET token = excluded.token WHERE blocked = 0`,
    )
    .bind(sheetId, input.userId, input.token, input.now, LINK_LIMITS.editorsPerSheet)
    .run();
  if (joined.meta.changes > 0) return { ok: true, sheetId };
  const blocked = await db
    .prepare("SELECT 1 FROM sheet_link_editors WHERE sheet_id = ? AND user_id = ? AND blocked = 1")
    .bind(sheetId, input.userId)
    .first();
  return { ok: false, error: blocked ? "link_blocked" : "link_full" };
}

export async function listLinkEditors(
  db: D1Database,
  sheetId: string,
): Promise<ReadonlyArray<LinkEditor>> {
  const { results } = await db
    .prepare(
      `SELECT e.user_id, u.email, u.name, e.joined_at, e.last_edit_at
       FROM sheet_link_editors e JOIN users u ON u.id = e.user_id
       WHERE e.sheet_id = ? AND ${ACTIVE} ORDER BY e.joined_at, e.user_id`,
    )
    .bind(sheetId)
    .all<{
      user_id: string;
      email: string | null;
      name: string;
      joined_at: number;
      last_edit_at: number | null;
    }>();
  return results.map((row) => ({
    userId: row.user_id,
    email: row.email ?? "",
    name: row.name,
    joinedAt: row.joined_at,
    lastEditAt: row.last_edit_at,
  }));
}

/** People who joined by a link that no longer lets them in, and are not on the sheet themselves. */
export async function endedLinkEditors(
  db: D1Database,
  sheetId: string,
): Promise<ReadonlyArray<string>> {
  const { results } = await db
    .prepare(
      `SELECT e.user_id FROM sheet_link_editors e WHERE e.sheet_id = ?1 AND NOT (${ACTIVE})
         AND NOT EXISTS (SELECT 1 FROM sheet_members m
           WHERE m.sheet_id = ?1 AND m.user_id = e.user_id)`,
    )
    .bind(sheetId)
    .all<{ user_id: string }>();
  return results.map((row) => row.user_id);
}

/** Removes one person and keeps them from joining this sheet by any later link. */
export async function blockLinkEditor(
  db: D1Database,
  sheetId: string,
  userId: string,
): Promise<void> {
  const result = await db
    .prepare("UPDATE sheet_link_editors SET blocked = 1 WHERE sheet_id = ? AND user_id = ?")
    .bind(sheetId, userId)
    .run();
  if (result.meta.changes === 0) throw new NotFoundError("link_editor");
}

// ---- what one edit list may do (called by the sheet's room, one list at a time) ----

const refuse = (detail: string): Refusal => ({ refusal: "badEdit", editIndex: null, detail });

const DELETES = new Set<Edit["kind"]>(["deleteSheet", "deleteRows", "deleteColumns"]);
const INSERTS = new Set<Edit["kind"]>(["insertRows", "insertColumns"]);
const OWNERS_ONLY = new Set<Edit["kind"]>(["sortRows", "renameSheet", "moveSheets"]);
/** What a new tab costs in cells. */
const NEW_TAB_COST = 100;

function filledCells(workbook: Workbook): number {
  let filled = 0;
  for (const sheet of workbook.sheets) {
    for (const cell of sheet.cells.values()) if (cell.input !== "") filled++;
  }
  return filled;
}

/** The refusal for an edit a link never allows, or what the list costs in cells. */
export function linkEditCost(
  before: Workbook,
  applied: Applied,
  edits: ReadonlyArray<Edit>,
): Refusal | number {
  const kinds = new Set(edits.map((edit) => edit.kind));
  const some = (set: ReadonlySet<Edit["kind"]>) => [...kinds].some((kind) => set.has(kind));
  if (some(OWNERS_ONLY)) {
    return refuse("Sorting, renaming and moving tabs need someone added to the sheet as an editor.");
  }
  if (some(DELETES)) {
    // Empty ones may go, so undoing an insert works. Alone in the list, so
    // cells cannot be emptied and deleted in one step.
    if (![...kinds].every((kind) => DELETES.has(kind)) || filledCells(applied.workbook) < filledCells(before)) {
      return refuse("Deleting tabs, rows or columns that hold content needs someone added to the sheet as an editor.");
    }
  }
  // An insert moves the tab's cells, which hides what formatting touched from `changed`.
  if (some(INSERTS) && kinds.has("formatCells")) {
    return refuse("Insert first, then format.");
  }
  let written = 0;
  let added = 0;
  for (const edit of edits) {
    if (edit.kind === "writeCells") {
      for (const row of edit.rows) {
        written += row.length;
        if (row.some((cell) => (JSON.stringify(cell) ?? "").length > LINK_LIMITS.cellLength)) {
          return refuse(`A cell holds at most ${LINK_LIMITS.cellLength} characters when editing by link.`);
        }
      }
    } else if (edit.kind === "insertRows" || edit.kind === "insertColumns") added += edit.count;
    else if (edit.kind === "addSheet") added += NEW_TAB_COST;
  }
  return Math.max(1, written, applied.changed.cells.length) + added;
}

export type LinkCharge =
  | { readonly refusal: Refusal }
  /** `first`: the person has never edited this sheet before. */
  | { readonly statement: D1PreparedStatement; readonly first: boolean };

/**
 * Checks `cost` against the person's limits. The statement counts it, and
 * fails the batch it runs in (NOT NULL) if their access ended meanwhile.
 */
export async function chargeLinkEdit(
  db: D1Database,
  input: {
    readonly sheetId: string;
    readonly userId: string;
    readonly cost: number;
    readonly now: number;
  },
): Promise<LinkCharge> {
  const { sheetId, userId, cost, now } = input;
  const minute = Math.floor(now / MINUTE_MS);
  const day = Math.floor(now / DAY_MS);
  const row = await db
    .prepare(
      `SELECT e.last_edit_at,
         CASE WHEN e.minute = ?3 THEN e.minute_lists ELSE 0 END AS minute_lists,
         CASE WHEN e.minute = ?3 THEN e.minute_cells ELSE 0 END AS minute_cells,
         CASE WHEN e.day = ?4 THEN e.day_cells ELSE 0 END AS day_cells,
         (SELECT COALESCE(SUM(a.day_cells), 0) FROM sheet_link_editors a
           WHERE a.sheet_id = ?1 AND a.day = ?4) AS sheet_cells
       FROM sheet_link_editors e WHERE e.sheet_id = ?1 AND e.user_id = ?2 AND ${ACTIVE}`,
    )
    .bind(sheetId, userId, minute, day)
    .first<{
      last_edit_at: number | null;
      minute_lists: number;
      minute_cells: number;
      day_cells: number;
      sheet_cells: number;
    }>();
  if (!row) throw new NotFoundError("sheet");
  if (
    row.minute_lists + 1 > LINK_LIMITS.listsPerMinute ||
    row.minute_cells + cost > LINK_LIMITS.cellsPerMinute
  ) {
    return { refusal: refuse("Too many changes at once by link. Wait a minute, then try again.") };
  }
  if (row.day_cells + cost > LINK_LIMITS.cellsPerDay) {
    return { refusal: refuse("You have reached today's limit for editing by link. Ask the owner to add you as an editor.") };
  }
  if (row.sheet_cells + cost > LINK_LIMITS.sheetCellsPerDay) {
    return { refusal: refuse("This sheet has reached today's limit for editing by link. Ask the owner to add you as an editor.") };
  }
  const statement = db
    .prepare(
      `UPDATE sheet_link_editors AS e SET
         minute_lists = CASE WHEN ${ACTIVE} THEN ?3 ELSE NULL END,
         minute = ?4, minute_cells = ?5, day = ?6, day_cells = ?7, last_edit_at = ?8
       WHERE e.sheet_id = ?1 AND e.user_id = ?2`,
    )
    .bind(
      sheetId,
      userId,
      row.minute_lists + 1,
      minute,
      row.minute_cells + cost,
      day,
      row.day_cells + cost,
      now,
    );
  return { statement, first: row.last_edit_at === null };
}

// ---- restore points ----

/** At most one restore point per this long, besides a new person's first edit and restores. */
export const RESTORE_INTERVAL_MS = 10 * MINUTE_MS;
/** Every point is kept this long, then the first of each day until `RESTORE_KEEP_MS`. */
export const RESTORE_ALL_MS = DAY_MS;
export const RESTORE_KEEP_MS = 30 * DAY_MS;
/** Base64 characters per row, under D1's 2,000,000-byte limit. */
const PART_CHARS = 1_800_000;

const gzip = (text: string) =>
  new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();

const gunzip = (bytes: Uint8Array) =>
  new Response(
    new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).text();

export async function restorePointDue(db: D1Database, sheetId: string, now: number): Promise<boolean> {
  const row = await db
    .prepare("SELECT MAX(created_at) AS latest FROM sheet_restore_points WHERE sheet_id = ?")
    .bind(sheetId)
    .first<{ latest: number | null }>();
  return row?.latest == null || now - row.latest >= RESTORE_INTERVAL_MS;
}

/** Saves `records` as a restore point and drops the ones past keeping; for the write's own batch. */
export async function restorePointStatements(
  db: D1Database,
  input: {
    readonly sheetId: string;
    readonly records: WorkbookRecords;
    readonly reason: RestorePoint["reason"];
    readonly userId: string;
    readonly now: number;
  },
): Promise<Array<D1PreparedStatement>> {
  const { sheetId, records, now } = input;
  const id = randomId();
  const data = new Uint8Array(await gzip(JSON.stringify(records))).toBase64();
  const statements = [
    db
      .prepare(
        `INSERT INTO sheet_restore_points (id, sheet_id, revision, reason, user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, sheetId, records.revision, input.reason, input.userId, now),
  ];
  for (let seq = 0; seq * PART_CHARS < data.length; seq++) {
    statements.push(
      db
        .prepare("INSERT INTO sheet_restore_parts (point_id, seq, data) VALUES (?, ?, ?)")
        .bind(id, seq, data.slice(seq * PART_CHARS, (seq + 1) * PART_CHARS)),
    );
  }
  statements.push(
    db
      .prepare(
        `DELETE FROM sheet_restore_points WHERE sheet_id = ?1 AND (created_at < ?2
           OR (created_at < ?3 AND EXISTS (SELECT 1 FROM sheet_restore_points o
             WHERE o.sheet_id = ?1 AND o.created_at / ${DAY_MS} = sheet_restore_points.created_at / ${DAY_MS}
               AND (o.created_at, o.id) < (sheet_restore_points.created_at, sheet_restore_points.id))))`,
      )
      .bind(sheetId, now - RESTORE_KEEP_MS, now - RESTORE_ALL_MS),
  );
  return statements;
}

export async function listRestorePoints(
  db: D1Database,
  sheetId: string,
): Promise<ReadonlyArray<RestorePoint>> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.created_at, p.reason, u.email FROM sheet_restore_points p
       LEFT JOIN users u ON u.id = p.user_id
       WHERE p.sheet_id = ? ORDER BY p.created_at DESC, p.id DESC`,
    )
    .bind(sheetId)
    .all<{ id: string; created_at: number; reason: RestorePoint["reason"]; email: string | null }>();
  return results.map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    reason: row.reason,
    email: row.email,
  }));
}

export async function loadRestorePoint(
  db: D1Database,
  sheetId: string,
  pointId: string,
): Promise<WorkbookRecords> {
  const { results } = await db
    .prepare(
      `SELECT r.data FROM sheet_restore_parts r JOIN sheet_restore_points p ON p.id = r.point_id
       WHERE p.id = ? AND p.sheet_id = ? ORDER BY r.seq`,
    )
    .bind(pointId, sheetId)
    .all<{ data: string }>();
  if (results.length === 0) throw new NotFoundError("restore_point");
  return JSON.parse(
    await gunzip(Uint8Array.fromBase64(results.map((row) => row.data).join(""))),
  ) as WorkbookRecords;
}
