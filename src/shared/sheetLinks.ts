// Edit links for sheets: what a link editor may do, and the REST shapes the
// Worker and the SPA share.

/** What one link editor may change. The room enforces these; see `worker/sheetLinks.ts`. */
export const LINK_LIMITS = {
  listsPerMinute: 60,
  cellsPerMinute: 1_000,
  cellsPerDay: 5_000,
  /** All link editors of one sheet together. */
  sheetCellsPerDay: 20_000,
  /** Characters in one cell. */
  cellLength: 5_000,
  editorsPerSheet: 50,
  /** Sign-in codes one link may send per hour to addresses with no other access. */
  codesPerHour: 20,
} as const;

/** `GET /api/sheets/:id/link-editors`: people editing by link. Owners only. */
export interface LinkEditor {
  readonly userId: string;
  readonly email: string;
  readonly name: string;
  readonly joinedAt: number;
  readonly lastEditAt: number | null;
}

/** `GET /api/sheets/:id/restore-points`, newest first. Owners only. */
export interface RestorePoint {
  readonly id: string;
  readonly createdAt: number;
  /** Whose change it was taken before. */
  readonly reason: "link" | "agent" | "restore";
  readonly email: string | null;
}

/** Where a visitor of an edit link signs in and joins. */
export const linkEditPath = (token: string) => `/p/${token}/edit`;
