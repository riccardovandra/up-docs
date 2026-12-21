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

export const bindingKey = "doc_id=? AND tab_id=? AND page_id=? AND instance_id=?";
export const bindingIds = (b: Binding) => [b.docId, b.tabId, b.pageId, b.instanceId];

export interface Guard {
  sql: string;
  args: (string | number)[];
}

// Repeat these conditions inside the write statement to close races with
// revocation, writer removal, token rotation and a new Page version.
export function grantGuard(grant: string, token: string, user: string, scope: string): Guard {
  const args = [grant];
  let sql = "SELECT 1 FROM active_page_sharing s WHERE s.grant_id=?";
  if (token) {
    sql += " AND EXISTS(SELECT 1 FROM public_links l WHERE l.doc_id=s.doc_id AND l.token=?)";
    args.push(token);
  }
  if (scope === "shared") {
    sql +=
      " AND s.mode='shared' AND EXISTS(SELECT 1 FROM doc_members m JOIN json_each(s.writers) w ON w.value=m.id WHERE m.doc_id=s.doc_id AND m.user_id=?)";
    args.push(user);
  } else if (scope === "personal") {
    sql += " AND s.mode='personal'";
  }
  return { sql: "EXISTS(" + sql + ")", args };
}

export const withinWriteLimit = `
 (SELECT coalesce(sum(writes),0) FROM page_memory WHERE user_id=? AND minute=?)
 + coalesce((SELECT writes FROM page_shared_rate WHERE user_id=? AND minute=?),0) < 180`;
