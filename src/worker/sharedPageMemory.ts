import {
  bound,
  dictionary,
  validBinding,
  validValues,
  type Binding,
  type Pin,
  type Values,
  type MemoryRoute,
  type ShareMode,
} from "../shared/pageMemory.ts";
import type { ApiDeps } from "./api.ts";
import { apply, inspectLayout, memoryBody, Refusal } from "./pageMemory.ts";
import {
  withinWriteLimit,
  bindingIds,
  bindingKey,
  grantGuard,
  privatePageVersion,
} from "./pageMemoryPolicy.ts";
import { resolvePublicToken } from "./publicLinks.ts";
import { getVersion } from "./htmlPages.ts";

type Store = Pick<ApiDeps, "db" | "images">;
type Grant = {
  grant_id: string;
  version: number;
  digest: string;
  mode: ShareMode;
  writers: string;
  doc_owner: string;
  page_owner: string;
};
function deny(): never {
  throw new Refusal(403, "access");
}
async function route(db: D1Database, user: string, b: Binding, token: string) {
  const ids = bindingIds(b);
  if (token) {
    const target = await resolvePublicToken(db, token);
    if (target?.kind !== "doc" || target.id !== b.docId) deny();
  } else if (!user) deny();
  const active = await db
    .prepare(
      "SELECT grant_id,version,digest,mode,writers FROM active_page_sharing WHERE " + bindingKey,
    )
    .bind(...ids)
    .first<Grant>();
  if (token && !active) deny();
  const version = token ? active!.version : await privatePageVersion(db, user, b);
  const tab = await db
    .prepare("SELECT markdown FROM tabs WHERE id=? AND doc_id=?")
    .bind(b.tabId, b.docId)
    .first<{ markdown: string }>();
  if (!tab || !bound(tab.markdown, b)) throw new Refusal(409, "binding_changed");
  const meta = await getVersion(db, b.pageId, version);
  if (!meta) deny();
  const pin: Pin = {
    docId: b.docId,
    tabId: b.tabId,
    pageId: b.pageId,
    instanceId: b.instanceId,
    userId: user,
    version,
    sha256: meta.sha256,
  };
  const member = user
    ? await db
        .prepare("SELECT id,role FROM doc_members WHERE doc_id=? AND user_id=?")
        .bind(b.docId, user)
        .first<{ id: string; role: string }>()
    : null;
  const writer =
    active?.mode === "shared" && member && JSON.parse(active.writers).includes(member.id);
  const result: MemoryRoute = {
    pin,
    scope: writer
      ? "shared"
      : active?.mode === "view" || active?.mode === "shared"
        ? "view"
        : !token
          ? "private"
          : active?.mode === "personal"
            ? user
              ? "personal"
              : "temporary"
            : "view",
  };
  if (result.scope !== "private") result.grant = active!.grant_id;
  let docOwner = "",
    pageOwner = "";
  if (!token) {
    docOwner = member?.role === "owner" ? member.id : "";
    pageOwner =
      (
        await db
          .prepare("SELECT id FROM page_members WHERE page_id=? AND user_id=? AND role='owner'")
          .bind(b.pageId, user)
          .first<{ id: string }>()
      )?.id ?? "";
    if (docOwner || pageOwner) {
      const row = await db
        .prepare(
          "SELECT grant_id,mode,writers,version,digest,doc_owner,page_owner FROM page_sharing WHERE " +
            bindingKey,
        )
        .bind(...ids)
        .first<Grant>();
      const current = row?.version === version && row.digest === pin.sha256;
      const writers: string[] = current ? JSON.parse(row.writers) : [];
      const { results } = await db
        .prepare(
          "SELECT m.id,u.name,u.email FROM doc_members m JOIN users u ON u.id=m.user_id WHERE m.doc_id=?",
        )
        .bind(b.docId)
        .all<{ id: string; name: string; email: string | null }>();
      result.sharing = {
        grant: row?.grant_id ?? "",
        mode: current ? row.mode : "off",
        writers,
        active: !!active,
        docOwner: !!docOwner,
        pageOwner: !!pageOwner,
        members: results
          .filter((m) => docOwner || writers.includes(m.id))
          .map((m) => ({ id: m.id, name: m.email || m.name || "Owner" })),
      };
    }
  }
  return { result, docOwner, pageOwner };
}

async function configure(
  store: Store,
  routeInfo: Awaited<ReturnType<typeof route>>,
  body: Record<string, unknown>,
) {
  const {
    result: { pin, sharing },
    docOwner,
    pageOwner,
  } = routeInfo;
  if (!sharing || sharing.grant !== body.grant) deny();
  const { action, mode, writers } = body;
  const ids = bindingIds(pin);
  const { db } = store;
  if (action === "revoke") {
    if (!docOwner && !pageOwner) deny();
    return db
      .prepare(
        "UPDATE page_sharing SET mode='off',grant_id=?,writers='[]',page_owner=NULL WHERE grant_id=?",
      )
      .bind(crypto.randomUUID(), sharing.grant)
      .run();
  }
  await inspectLayout(store, pin.userId, pin);
  if (action === "endorse") {
    if (!pageOwner || sharing.mode === "off") deny();
    return db
      .prepare("UPDATE page_sharing SET page_owner=? WHERE grant_id=? AND version=? AND digest=?")
      .bind(pageOwner, sharing.grant, pin.version, pin.sha256)
      .run();
  }
  if (
    !docOwner ||
    !(mode === "shared" || mode === "view" || mode === "personal") ||
    !Array.isArray(writers) ||
    writers.length > 64 ||
    (mode === "shared") !== !!writers.length ||
    writers.some((id) => !sharing.members.some((m) => m.id === id))
  )
    deny();
  return db
    .prepare(
      `INSERT INTO page_sharing(doc_id,tab_id,page_id,instance_id,grant_id,version,digest,mode,doc_owner,page_owner,writers)
 SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ?='' OR EXISTS(SELECT 1 FROM page_sharing WHERE grant_id=?)
 ON CONFLICT(doc_id,tab_id,page_id,instance_id) DO UPDATE SET grant_id=excluded.grant_id,version=excluded.version,digest=excluded.digest,mode=excluded.mode,doc_owner=excluded.doc_owner,page_owner=excluded.page_owner,writers=excluded.writers WHERE page_sharing.grant_id=?`,
    )
    .bind(
      ...ids,
      crypto.randomUUID(),
      pin.version,
      pin.sha256,
      mode,
      docOwner,
      pageOwner || null,
      JSON.stringify(writers),
      sharing.grant,
      sharing.grant,
      sharing.grant,
    )
    .run();
}

async function shared(
  store: Store,
  pin: Pin,
  grant: string,
  token: string,
  body: Record<string, unknown>,
  now: number,
) {
  const guard = grantGuard(grant, token, pin.userId, "shared");
  const { fields, schema, layout, tab } = await inspectLayout(store, pin.userId, pin, guard);
  const { db } = store;
  const row = await db
    .prepare(
      "SELECT revision,saved,schema_hash,minute,writes FROM page_sharing WHERE grant_id=? AND " +
        bindingKey +
        " AND " +
        guard.sql,
    )
    .bind(grant, ...bindingIds(pin), ...guard.args)
    .first<{
      revision: number;
      saved: string;
      schema_hash: string;
      minute: number;
      writes: number;
    }>();
  if (!row) deny();
  const values: unknown = JSON.parse(row.saved);
  if ((row.saved !== "{}" && schema !== row.schema_hash) || !validValues(fields, values))
    throw new Refusal(409, "incompatible_fields");
  const snapshot = { layout, approved: true, revision: row.revision, values };
  if (body.action === "read") return snapshot;
  if (body.action !== "save" && body.action !== "clear") deny();
  if (body.revision !== row.revision) throw new Refusal(409, "conflict");
  const next = body.action === "clear" ? {} : body.values;
  if (!validValues(fields, next)) throw new Refusal(422, "invalid_values");
  const minute = Math.floor(now / 60000);
  if (row.minute === minute && row.writes >= 30) throw new Refusal(429, "rate_limit");
  const updated = await db
    .prepare(
      `UPDATE page_sharing SET saved=?,schema_hash=?,revision=revision+1,minute=?,writes=?,last_writer=?
 WHERE grant_id=? AND revision=? AND EXISTS(SELECT 1 FROM tabs WHERE id=? AND version=?) AND ${guard.sql} AND ${withinWriteLimit}`,
    )
    .bind(
      JSON.stringify(next),
      schema,
      minute,
      row.minute === minute ? row.writes + 1 : 1,
      pin.userId,
      grant,
      row.revision,
      pin.tabId,
      tab.version,
      ...guard.args,
      pin.userId,
      minute,
      pin.userId,
      minute,
    )
    .run();
  if (!updated.meta.changes) {
    if (
      !(await db
        .prepare("SELECT 1 WHERE " + withinWriteLimit)
        .bind(pin.userId, minute, pin.userId, minute)
        .first())
    )
      throw new Refusal(429, "rate_limit");
    throw new Refusal(409, "conflict");
  }
  return { ...snapshot, values: next, revision: row.revision + 1 };
}

export async function readSharedMemory(
  store: Store,
  userId: string,
  pin: Pin,
): Promise<{ values: Values; revision: number }> {
  if (!userId || pin.userId !== userId || !validBinding(pin)) deny();
  const { result } = await route(store.db, userId, pin, "");
  if (
    result.scope !== "shared" ||
    !result.grant ||
    result.pin.version !== pin.version ||
    result.pin.sha256 !== pin.sha256
  )
    deny();
  const { values, revision } = await shared(store, pin, result.grant, "", { action: "read" }, 0);
  return { values, revision };
}

export async function sharingResponse(
  req: Request,
  store: Store,
  user: string,
  now: number,
): Promise<Response> {
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
  try {
    const body = await memoryBody(req);
    if (!dictionary(body) || !dictionary(body.pin) || !validBinding(body.pin as unknown as Binding))
      deny();
    const pin = body.pin as unknown as Pin;
    const token = req.headers.get("X-Page-Link") ?? "";
    const info = await route(store.db, user, pin, token);
    const { result } = info;
    if (body.action === "open") return reply(result);
    if (
      pin.userId !== user ||
      pin.version !== result.pin.version ||
      pin.sha256 !== result.pin.sha256
    )
      deny();
    if (body.action === "configure" || body.action === "endorse" || body.action === "revoke") {
      if (token) deny();
      const changed = await configure(store, info, body);
      if (!changed.meta.changes) throw new Refusal(409, "conflict");
      return reply({ ok: true });
    }
    if (!result.grant || result.grant !== body.grant || body.scope !== result.scope) deny();
    const grant = result.grant;
    if (result.scope === "shared") return reply(await shared(store, pin, grant, token, body, now));
    const guard = grantGuard(grant, token, user, result.scope);
    if (result.scope === "personal") {
      const { action, revision, values } = body;
      if (action !== "read" && action !== "approve" && action !== "save" && action !== "clear")
        deny();
      return reply(await apply(store, user, pin, action, revision, values, now, guard));
    }
    if (body.action !== "read") deny();
    const { layout } = await inspectLayout(store, user, pin, guard);
    return reply({ layout, approved: true, revision: 0, values: {} });
  } catch (e) {
    if (e instanceof Refusal) return reply({ error: e.message }, e.status);
    return reply({ error: "access" }, 403);
  }
}
