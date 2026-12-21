import type { Binding } from "../shared/pageMemory.ts";
import { requireDocRole } from "./access.ts";
import { requirePage } from "./htmlPages.ts";

// S2 owns this policy. S1 accepts only signed-in doc members with live Page access.
// Shared scope must use separate storage and explicit owner grants.
export async function privatePageVersion(
  db: D1Database,
  userId: string,
  b: Binding,
): Promise<number> {
  await requireDocRole(db, b.docId, userId, "viewer");
  return (await requirePage(db, { userId, pageId: b.pageId, need: "view" })).page.version;
}
