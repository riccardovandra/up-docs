import {
  bound,
  dictionary,
  layoutFrom,
  validBinding,
  validValues,
  type Pin,
  type Snapshot,
  type Values,
} from "../shared/pageMemory.ts";
import type { ApiDeps } from "./api.ts";

import { getVersion, pageObjectKey } from "./htmlPages.ts";
import { sha256Hex } from "./crypto.ts";
import {
  withinWriteLimit,
  bindingKey,
  bindingIds,
  privatePageVersion,
  type Guard,
} from "./pageMemoryPolicy.ts";

type Store = Pick<ApiDeps, "db" | "images">;
type Row = {
  approved_version: number;
  approved_digest: string;
  schema_hash: string;
  revision: number;
  saved: string;
  minute: number;
  writes: number;
};
export class Refusal extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const key = "user_id=? AND doc_id=? AND tab_id=? AND page_id=? AND instance_id=?";

export async function inspectLayout(
  { db, images }: Store,
  userId: string,
  pin: Pin,
  guard?: Guard,
) {
  async function check() {
    if (guard) {
      if (
        !(await db
          .prepare("SELECT 1 WHERE " + guard.sql)
          .bind(...guard.args)
          .first())
      )
        throw new Refusal(403, "access");
    } else if ((await privatePageVersion(db, userId, pin)) !== pin.version)
      throw new Refusal(409, "version_changed");
  }
  if (
    !validBinding(pin) ||
    pin.userId !== userId ||
    !Number.isSafeInteger(pin.version) ||
    pin.version < 1 ||
    typeof pin.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(pin.sha256)
  )
    throw new Refusal(400, "invalid_binding");
  const { docId, tabId, pageId, instanceId, version, sha256 } = pin;

  await check();
  const tab = await db
    .prepare("SELECT version,markdown FROM tabs WHERE id=? AND doc_id=?")
    .bind(tabId, docId)
    .first<{ version: number; markdown: string }>();
  if (!tab || !bound(tab.markdown, pin)) throw new Refusal(409, "binding_changed");
  const meta = await getVersion(db, pageId, version);
  if (meta?.sha256 !== sha256) throw new Refusal(409, "version_changed");
  const object = await images.get(pageObjectKey(pageId, version, sha256));
  if (!object) throw new Refusal(404, "missing_page");
  const bytes = await new Response(object.body).arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
  if (digest !== sha256) throw new Refusal(409, "version_changed");
  const layout = layoutFrom(new TextDecoder().decode(bytes));
  if (!layout) throw new Refusal(422, "invalid_layout");
  const fields = layout.sections.flatMap((s) => s.fields);
  const schema = await sha256Hex(
    JSON.stringify(
      fields.map(({ label, ...rest }) => rest).sort((a, b) => (a.key < b.key ? -1 : 1)),
    ),
  );
  const ids = [userId, docId, tabId, pageId, instanceId];
  // Revalidate after the object read so revocation during storage I/O fails closed.
  await check();
  const checked = await db
    .prepare("SELECT version FROM tabs WHERE id=? AND doc_id=?")
    .bind(tabId, docId)
    .first<{ version: number }>();
  if (checked?.version !== tab.version) throw new Refusal(409, "binding_changed");
  return { ids, tab, fields, schema, layout, check };
}

async function inspect(store: Store, userId: string, pin: Pin, guard?: Guard) {
  const { db } = store;
  const { ids, tab, fields, schema, layout, check } = await inspectLayout(
    store,
    userId,
    pin,
    guard,
  );
  const { version, sha256 } = pin;
  if (
    !guard &&
    (await db
      .prepare(
        "SELECT 1 FROM active_page_sharing WHERE mode IN ('view','shared') AND " + bindingKey,
      )
      .bind(...bindingIds(pin))
      .first())
  )
    throw new Refusal(403, "access");
  const row = await db
    .prepare("SELECT * FROM page_memory WHERE " + key)
    .bind(...ids)
    .first<Row>();
  if (guard) await check();
  const approved = row?.approved_version === version && row.approved_digest === sha256;
  const values: unknown = row ? JSON.parse(row.saved) : {};
  if (row && row.saved !== "{}" && row.schema_hash !== schema)
    throw new Refusal(409, "incompatible_fields");
  if (!validValues(fields, values)) throw new Refusal(409, "incompatible_fields");
  const snapshot: Snapshot = {
    layout,
    approved,
    revision: row?.revision ?? 0,
    ...(approved ? { values } : {}),
  };
  return { ids, tab, fields, row, schema, snapshot };
}

// S3 calls this with the authenticated principal, never a caller-selected subject.
export async function readPrivateMemory(
  store: Store,
  userId: string,
  pin: Pin,
): Promise<{ values: Values; revision: number }> {
  const { snapshot } = await inspect(store, userId, pin);
  if (!snapshot.values) throw new Refusal(403, "approval_required");
  return { values: snapshot.values, revision: snapshot.revision };
}

export async function apply(
  store: Store,
  userId: string,
  pin: Pin,
  action: string,
  revision: unknown,
  values: unknown,
  now: number,
  guard?: Guard,
): Promise<Snapshot> {
  const { db } = store;
  const { ids, tab, fields, row, schema, snapshot } = await inspect(store, userId, pin, guard);
  if (action === "read") return snapshot;
  if (revision !== snapshot.revision) throw new Refusal(409, "conflict");
  if (action === "approve" && snapshot.approved) return snapshot;
  if (action !== "approve" && !snapshot.approved) throw new Refusal(403, "approval_required");
  if (action === "save" && !validValues(fields, values)) throw new Refusal(422, "invalid_values");
  const saved =
    action === "approve"
      ? (row?.saved ?? "{}")
      : action === "clear"
        ? "{}"
        : JSON.stringify(values);
  const minute = Math.floor(now / 60000);
  const writes = row?.minute === minute ? row.writes + 1 : 1;
  if (writes > 30) throw new Refusal(429, "rate_limit");
  // One statement serializes quotas and compare-and-swap, including first approval.
  const result = await db
    .prepare(
      `INSERT INTO page_memory
 (user_id,doc_id,tab_id,page_id,instance_id,approved_version,approved_digest,schema_hash,revision,saved,minute,writes)
 SELECT ?,?,?,?,?,?,?,?,?,?,?,?
 WHERE EXISTS(SELECT 1 FROM tabs t WHERE t.id=? AND t.doc_id=? AND t.version=?)
 AND ${guard?.sql ?? "EXISTS(SELECT 1 FROM doc_members WHERE user_id=? AND doc_id=?) AND NOT EXISTS(SELECT 1 FROM active_page_sharing WHERE mode IN ('view','shared') AND " + bindingKey + ")"}
 AND EXISTS(SELECT 1 FROM pages WHERE id=? AND version=?)
 AND ${withinWriteLimit}
 AND (?=0 OR EXISTS(SELECT 1 FROM page_memory WHERE ${key}))
 AND (? > 0 OR (SELECT count(*) FROM page_memory WHERE user_id=?)<1000)
 ON CONFLICT DO UPDATE SET approved_version=excluded.approved_version, approved_digest=excluded.approved_digest,
 schema_hash=excluded.schema_hash,revision=excluded.revision,saved=excluded.saved,minute=excluded.minute,writes=excluded.writes
 WHERE page_memory.revision=excluded.revision-1`,
    )
    .bind(
      ...ids,
      pin.version,
      pin.sha256,
      schema,
      revision + 1,
      saved,
      minute,
      writes,
      pin.tabId,
      pin.docId,
      tab.version,
      ...(guard?.args ?? [userId, pin.docId, ...bindingIds(pin)]),
      pin.pageId,
      pin.version,
      userId,
      minute,
      userId,
      minute,
      revision,
      ...ids,
      revision,
      userId,
    )
    .run();
  if (!result.meta.changes) {
    const current = await db
      .prepare("SELECT revision FROM page_memory WHERE " + key)
      .bind(...ids)
      .first<Row>();
    if ((current?.revision ?? 0) !== revision) throw new Refusal(409, "conflict");
    throw new Refusal(429, "quota_or_binding_changed");
  }
  return {
    ...snapshot,
    approved: true,
    revision: revision + 1,
    values: JSON.parse(saved) as Values,
  };
}

export async function memoryResponse(
  req: Request,
  store: Store,
  userId: string,
  now: number,
): Promise<Response> {
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
  try {
    const body = await memoryBody(req);
    if (!dictionary(body) || !dictionary(body.pin) || Object.keys(body.pin).length !== 7)
      throw new Refusal(400, "invalid_request");
    const { pin, action, revision, values } = body;
    if (
      typeof action !== "string" ||
      !["read", "approve", "save", "clear"].includes(action) ||
      Object.keys(body).length !== (action === "read" ? 2 : action === "save" ? 4 : 3) ||
      (action !== "read" && !Number.isSafeInteger(revision))
    )
      throw new Refusal(400, "invalid_request");
    return reply(await apply(store, userId, pin as unknown as Pin, action, revision, values, now));
  } catch (e) {
    if (e instanceof Refusal) return reply({ error: e.message }, e.status);
    if (e instanceof SyntaxError || e instanceof TypeError)
      return reply({ error: "invalid_request" }, 400);
    throw e;
  }
}

export async function memoryBody(req: Request): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw new Refusal(400, "invalid_request");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0,
    text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 12288) {
      void reader.cancel();
      throw new Refusal(413, "too_large");
    }
    text += decoder.decode(value, { stream: true });
  }
  const body: unknown = JSON.parse(text + decoder.decode());
  return body;
}
