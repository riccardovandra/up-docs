import type { EmbedSnapshot } from "../shared/embeds.ts";
import { PUBLIC_COLLECTIONS, type PublicKind, type PublicLink } from "../shared/publicLinks.ts";
import type {
  DocMember,
  DocRole,
  DocView,
  EmailDelivery,
  Me,
  UserSummary,
} from "../shared/access.ts";
import type { DocAnchor, StructuredAnchor } from "../shared/anchors.ts";
import type { HomeLibrary, SearchHit } from "../shared/home.ts";
import type {
  ApiTokenSummary,
  Comment,
  DocStatus,
  DocSummary,
  DocThreadLink,
  DocWithTabs,
  Project,
  Tab,
  TabPlacement,
} from "../shared/protocol.ts";
import { MAX_VIDEO_BYTES, videoTypeOf } from "../shared/video.ts";

const PART_ATTEMPTS = 3;
const PART_RETRY_MS = 1000;

/** Stores one part, retrying network failures and server errors. Returns its etag. */
async function uploadVideoPart(url: string, part: Blob): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: "PUT",
        credentials: "same-origin",
        body: part,
      });
      const data = (await response.json().catch(() => ({}))) as {
        etag?: string;
        error?: string;
      };
      if (response.ok && data.etag) return data.etag;
      const failure = new ApiError(response.status, data);
      if (response.status < 500 || attempt === PART_ATTEMPTS) throw failure;
    } catch (cause) {
      if (cause instanceof ApiError || attempt === PART_ATTEMPTS) throw cause;
    }
    await new Promise((resolve) =>
      setTimeout(resolve, PART_RETRY_MS * attempt),
    );
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: { readonly error?: string; readonly tab?: Tab };

  constructor(status: number, body: ApiError["body"]) {
    super(body.error ?? `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

/** One JSON call to the API; a refusal throws ApiError with the response body. */
export async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method,
    ...(signal ? { signal } : {}),
    credentials: "same-origin",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new ApiError(response.status, data as ApiError["body"]);
  return data as T;
}

let libraryPrefetch: Promise<HomeLibrary> | null = null;

/** Identifies this page's writes, so the DocRoom echo of our own save is recognisable. */
export const clientId = crypto.randomUUID();

/** What a share panel lists people for. */
export interface ShareTarget {
  readonly kind: PublicKind | "plan";
  readonly id: string;
}

/** What can also have a public link; a plan is only for the people on it. */
export type PublicTarget = ShareTarget & { readonly kind: PublicKind };

const membersPath = (target: ShareTarget) =>
  `/api/${target.kind === "plan" ? "plans" : PUBLIC_COLLECTIONS[target.kind]}/${target.id}/members`;

const publicLinkPath = (target: PublicTarget) =>
  `/api/${PUBLIC_COLLECTIONS[target.kind]}/${target.id}/public-link`;

export const api = {
  /** The item's public link, or null. Owners only, from a browser session. */
  publicLink: (target: PublicTarget) =>
    request<{ link: PublicLink | null }>("GET", publicLinkPath(target)),
  /** Turns the public link on, or replaces it with a new one; the old one stops working. */
  createPublicLink: (target: PublicTarget) =>
    request<{ link: PublicLink }>("PUT", publicLinkPath(target)),
  /** Sheets only: what anyone with the link may do. */
  setPublicLinkAccess: (target: PublicTarget, access: PublicLink["access"]) =>
    request<{ link: PublicLink | null }>("PATCH", publicLinkPath(target), { access }),
  removePublicLink: (target: PublicTarget) =>
    request<{ link: null }>("DELETE", publicLinkPath(target)),
  me: () => request<Me>("GET", "/api/me"),
  setName: (name: string) => request<Me>("PATCH", "/api/me", { name }),
  /** People on any doc the caller is on, for the share picker. */
  people: () =>
    request<{ people: Array<Pick<UserSummary, "name" | "email">> }>(
      "GET",
      "/api/people",
    ),
  authConfig: () =>
    request<{ emailEnabled: boolean; passwordEnabled: boolean }>(
      "GET",
      "/api/auth/config",
    ),
  signInWithPassword: (password: string) =>
    request<{ email: string }>("POST", "/api/auth/password", { password }),
  requestCode: (email: string, link?: string) =>
    request<{ ok: true }>("POST", "/api/auth/request-code", { email, link }),
  verifyCode: (email: string, code: string, link?: string) =>
    request<{ email: string }>("POST", "/api/auth/verify", { email, code, link }),
  logout: () => request<{ ok: true }>("POST", "/api/auth/logout", {}),
  /** Starts the library request before the page asks; the next `library()` takes it. */
  prefetchLibrary: () => {
    libraryPrefetch = request<HomeLibrary>("GET", "/api/library");
    libraryPrefetch.catch(() => undefined);
  },
  dropLibraryPrefetch: () => {
    libraryPrefetch = null;
  },
  library: () => {
    const prefetched = libraryPrefetch;
    libraryPrefetch = null;
    const fresh = () => request<HomeLibrary>("GET", "/api/library");
    // A prefetch made while signed out failed; the signed-in page asks again.
    return prefetched ? prefetched.catch(fresh) : fresh();
  },
  /** Tabs whose Markdown contains `query`, in docs the caller is on. */
  search: (query: string, signal?: AbortSignal) =>
    request<{ hits: Array<SearchHit> }>(
      "GET",
      `/api/search?q=${encodeURIComponent(query)}`,
      undefined,
      signal,
    ),
  /** Admin only. Returns the existing project when one already has the key (or, without one, the name). */
  createProject: (name: string, key?: string) =>
    request<{ project: Project }>(
      "POST",
      "/api/projects",
      key ? { name, key } : { name },
    ),
  /** Admin only. The key stays, so T3 Code still finds the project. */
  renameProject: (projectId: string, name: string) =>
    request<{ project: Project }>("PATCH", `/api/projects/${projectId}`, {
      name,
    }),
  /** Admin only. Moves every doc in the project to `target`, or to no project when null. */
  moveProjectDocs: (projectId: string, target: string | null) =>
    request<{ moved: number }>("POST", `/api/projects/${projectId}/move-docs`, {
      projectId: target,
      clientId,
    }),
  /** Admin only. Refused with 409 project_not_empty while the project holds docs. */
  deleteProject: (projectId: string) =>
    request<{ ok: true }>("DELETE", `/api/projects/${projectId}`),
  createDoc: (
    projectId: string | null,
    title: string,
    group: string | null = null,
  ) =>
    request<DocWithTabs>("POST", "/api/docs", {
      projectId,
      title,
      ...(group ? { group } : {}),
    }),
  doc: (docId: string) => request<DocView>("GET", `/api/docs/${docId}`),
  /** People on a doc, or on a diagram: `kind` picks which. */
  members: (target: ShareTarget) =>
    request<{ members: Array<DocMember> }>("GET", membersPath(target)),
  /** Adds the person, or changes their role if they already have access. */
  share: (target: ShareTarget, input: { email: string; role: DocRole }) =>
    request<{
      member: DocMember;
      members: Array<DocMember>;
      /** Null when nobody new was added, so no email was due. */
      emailDelivery: EmailDelivery | null;
    }>("POST", membersPath(target), input),
  setMemberRole: (target: ShareTarget, memberId: string, role: DocRole) =>
    request<{ member: DocMember; members: Array<DocMember> }>(
      "PATCH",
      `${membersPath(target)}/${memberId}`,
      { role },
    ),
  removeMember: (target: ShareTarget, memberId: string) =>
    request<{ members: Array<DocMember> }>(
      "DELETE",
      `${membersPath(target)}/${memberId}`,
    ),
  setDocStatus: (docId: string, status: DocStatus) =>
    request<{ doc: DocSummary }>("PATCH", `/api/docs/${docId}`, {
      status,
      clientId,
    }),
  /** `null` moves the doc out of every project. */
  moveDoc: (docId: string, projectId: string | null) =>
    request<{ doc: DocSummary }>("PATCH", `/api/docs/${docId}`, {
      projectId,
      clientId,
    }),
  /** `null` takes the doc out of its group. */
  setDocGroup: (docId: string, group: string | null) =>
    request<{ doc: DocSummary }>("PATCH", `/api/docs/${docId}`, {
      group,
      clientId,
    }),
  renameDoc: (docId: string, title: string) =>
    request<{ doc: DocSummary }>("PATCH", `/api/docs/${docId}`, {
      title,
      clientId,
    }),
  /** Owner only; removes the doc, its tabs, comments, people, images and videos. */
  deleteDoc: (docId: string) =>
    request<{ ok: true }>(
      "DELETE",
      `/api/docs/${docId}?clientId=${encodeURIComponent(clientId)}`,
    ),
  /** The doc's saved copy of an embedded post, taken now if it has none. `refresh` needs an editor. */
  embed: async (
    docId: string,
    url: string,
    refresh = false,
  ): Promise<EmbedSnapshot> =>
    (
      await request<{ embed: EmbedSnapshot }>(
        "POST",
        `/api/docs/${docId}/embeds`,
        { url, refresh },
      )
    ).embed,
  uploadImage: async (docId: string, file: File): Promise<string> => {
    const response = await fetch(`/api/docs/${docId}/images`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": file.type },
      body: file,
    });
    const data = (await response.json().catch(() => ({}))) as {
      url?: string;
      error?: string;
    };
    if (!response.ok || !data.url) throw new ApiError(response.status, data);
    return data.url;
  },
  /** Copies an image link into the doc and returns the copy's URL. Editors only. */
  importImage: async (docId: string, url: string): Promise<string> =>
    (
      await request<{ url: string }>(
        "POST",
        `/api/docs/${docId}/images/import`,
        { url },
      )
    ).url,
  /** Uploads in parts and returns the video's URL. `onProgress` gets 0 to 1 as parts finish. */
  uploadVideo: async (
    docId: string,
    file: File,
    onProgress: (fraction: number) => void,
  ): Promise<string> => {
    const type = videoTypeOf(file);
    if (!type) throw new ApiError(415, { error: "unsupported_type" });
    if (file.size > MAX_VIDEO_BYTES)
      throw new ApiError(413, { error: "too_large" });
    const {
      file: name,
      uploadId,
      partBytes,
    } = await request<{ file: string; uploadId: string; partBytes: number }>(
      "POST",
      `/api/docs/${docId}/videos`,
      { type, size: file.size },
    );
    const path = `/api/docs/${docId}/videos/${name}`;
    const id = encodeURIComponent(uploadId);
    try {
      const count = Math.ceil(file.size / partBytes);
      const parts: Array<{ partNumber: number; etag: string }> = [];
      for (let index = 0; index < count; index += 1) {
        const partNumber = index + 1;
        const blob = file.slice(index * partBytes, partNumber * partBytes);
        const url = `${path}?uploadId=${id}&part=${partNumber}`;
        parts.push({ partNumber, etag: await uploadVideoPart(url, blob) });
        onProgress(partNumber / count);
      }
      const { url } = await request<{ url: string }>("POST", path, {
        uploadId,
        parts,
      });
      return url;
    } catch (cause) {
      void request("DELETE", `${path}?uploadId=${id}`).catch(() => undefined);
      throw cause;
    }
  },
  docThreads: (docId: string) =>
    request<{ threads: Array<DocThreadLink> }>(
      "GET",
      `/api/docs/${docId}/threads`,
    ),
  linkThread: (
    docId: string,
    input: { environmentId: string; threadId: string; title: string },
  ) =>
    request<{ threads: Array<DocThreadLink> }>(
      "POST",
      `/api/docs/${docId}/threads`,
      {
        ...input,
        clientId,
      },
    ),
  unlinkThread: (docId: string, linkId: string) =>
    request<{ threads: Array<DocThreadLink> }>(
      "DELETE",
      `/api/docs/${docId}/threads/${linkId}?clientId=${encodeURIComponent(clientId)}`,
    ),
  tab: (tabId: string) => request<{ tab: Tab }>("GET", `/api/tabs/${tabId}`),
  createTab: (
    docId: string,
    input: { title: string; parentTabId?: string | null },
  ) =>
    request<{ tab: Tab }>("POST", `/api/docs/${docId}/tabs`, {
      ...input,
      clientId,
    }),
  writeTab: (
    tabId: string,
    input: { baseVersion: number; markdown?: string; title?: string },
  ) =>
    request<{ tab: Tab }>("PATCH", `/api/tabs/${tabId}`, {
      ...input,
      clientId,
    }),
  moveTab: (
    tabId: string,
    input: { parentTabId: string | null; position: number },
  ) =>
    request<{ placements: Array<TabPlacement> }>(
      "POST",
      `/api/tabs/${tabId}/move`,
      {
        ...input,
        clientId,
      },
    ),
  deleteTab: (tabId: string) =>
    request<{ tabIds: Array<string> }>(
      "DELETE",
      `/api/tabs/${tabId}?clientId=${encodeURIComponent(clientId)}`,
    ),
  comments: (docId: string) =>
    request<{ comments: Array<Comment> }>("GET", `/api/docs/${docId}/comments`),
  createComment: (
    tabId: string,
    input: DocAnchor & { body: string; anchor?: StructuredAnchor | null },
  ) =>
    request<{ comment: Comment }>("POST", `/api/tabs/${tabId}/comments`, {
      ...input,
      clientId,
    }),
  replyComment: (commentId: string, body: string) =>
    request<{ comment: Comment }>(
      "POST",
      `/api/comments/${commentId}/replies`,
      {
        body,
        clientId,
      },
    ),
  setCommentResolved: (commentId: string, resolved: boolean) =>
    request<{ comment: Comment }>(
      "POST",
      `/api/comments/${commentId}/${resolved ? "resolve" : "reopen"}`,
      { clientId },
    ),
  deleteComment: (commentId: string) =>
    request<{ commentIds: Array<string> }>(
      "DELETE",
      `/api/comments/${commentId}?clientId=${encodeURIComponent(clientId)}`,
    ),
  tokens: () =>
    request<{ tokens: Array<ApiTokenSummary> }>("GET", "/api/tokens"),
  createToken: (name: string) =>
    request<{ id: string; token: string }>("POST", "/api/tokens", { name }),
  revokeToken: (id: string) =>
    request<{ ok: true }>("DELETE", `/api/tokens/${id}`),
};
