import { handleApi, type ApiDeps } from "./api.ts";
import { withAssetCaching } from "./assets.ts";
import { parseOwnerEmails } from "./auth.ts";
import { parseEmbedOrigins } from "../shared/embed.ts";
import type { CommentOpResult } from "./comments.ts";
import { docRoom, SOCKET_USER_HEADER } from "./docRoom.ts";
import { sheetRoom, SHEET_SOCKET_USER_HEADER } from "./sheetRoom.ts";
import type { SheetEditResult } from "./sheets.ts";
import { reviveError, type TabWriteResult } from "./docs.ts";
import { resolvePublicOrigin, type Env } from "./env.ts";
import { withEmbedPolicy } from "./embed.ts";
import { d1ImageStore, r2ImageStore } from "./images.ts";
import {
  designerOrigin,
  designerResponse,
  isDesignerHost,
  isDesignerPath,
  refuseDesignerOriginRequest,
} from "./designerHost.ts";
import {
  allowedDesignTools,
  handleDesignAgentSocket,
  handleDesignAgentTicket,
  loadDesignTools,
  type DesignAgentPort,
} from "./designAgent.ts";
import { designRoom } from "./designRoom.ts";
import { handleDrawioLink, handleMcp, handlePageLink } from "./mcp.ts";
import { PUBLIC_HEADERS } from "./publicLinks.ts";
import { r2VideoStore } from "./videos.ts";
import { emailEnabled, isLocalRequest, sendDocInvite, sendLoginCode } from "./email.ts";

export { DocRoom } from "./docRoom.ts";
export { SheetRoom } from "./sheetRoom.ts";
export { DesignRoom } from "./designRoom.ts";

/** What the MCP design tools reach open editors through (designAgent.ts). */
function designAgentPort(request: Request, env: Env): DesignAgentPort {
  const isolated = designerOrigin(env) !== null;
  return {
    room: (designId) => designRoom(env, designId),
    isolatedEditor: isolated,
    ...(env.DESIGN_RUNNER_URL && env.DESIGN_RUNNER_TOKEN ? {
      closedBatch: (input) => designRoom(env, input.designId).closedBatch(input),
    } : {}),
    tools: async () =>
      allowedDesignTools(await loadDesignTools(env.ASSETS, new URL(request.url).origin), isolated),
  };
}

async function revive<A>(call: PromiseLike<A>): Promise<A> {
  try {
    return await call;
  } catch (cause) {
    throw reviveError(cause);
  }
}

function apiDeps(request: Request, env: Env, ctx: ExecutionContext): ApiDeps {
  const local = isLocalRequest(request);
  return {
    db: env.DB,
    publicOrigin: resolvePublicOrigin(env.PUBLIC_ORIGIN, request.url),
    owners: parseOwnerEmails(env.OWNER_EMAILS),
    rooms: {
      createTab: (docId, input) => revive(docRoom(env, docId).createTab({ docId, ...input })),
      writeTab: (docId, input) => revive<TabWriteResult>(docRoom(env, docId).writeTab(input)),
      moveTab: (docId, input) => revive(docRoom(env, docId).moveTab(input)),
      deleteTab: (docId, input) => revive(docRoom(env, docId).deleteTab(input)),
      setDocStatus: (docId, input) => revive(docRoom(env, docId).setDocStatus({ docId, ...input })),
      renameDoc: (docId, input) => revive(docRoom(env, docId).renameDoc({ docId, ...input })),
      deleteDoc: (docId, input) => revive(docRoom(env, docId).deleteDoc({ docId, ...input })),
      setDocGroup: (docId, input) =>
        revive(docRoom(env, docId).setDocGroup({ docId, ...input })),
      setDocProject: (docId, input) =>
        revive(docRoom(env, docId).setDocProject({ docId, ...input })),
      commentOp: (docId, input) => revive<CommentOpResult>(docRoom(env, docId).commentOp(input)),
      threadOp: (docId, input) => revive(docRoom(env, docId).threadOp({ docId, ...input })),
      openSocket: (docId, request, userId) => {
        const headers = new Headers(request.headers);
        headers.set(SOCKET_USER_HEADER, userId);
        return docRoom(env, docId).fetch(new Request(request, { headers }));
      },
      closeSockets: (docId, userId) => docRoom(env, docId).closeSockets(userId),
    },
    sheetRooms: {
      applyEdits: (sheetId, input) =>
        revive<SheetEditResult>(sheetRoom(env, sheetId).applyEdits({ sheetId, ...input })),
      restore: (sheetId, input) => revive(sheetRoom(env, sheetId).restore({ sheetId, ...input })),
      updateMeta: (sheetId, input) => revive(sheetRoom(env, sheetId).updateMeta({ sheetId, ...input })),
      deleteSheet: (sheetId, input) =>
        revive(sheetRoom(env, sheetId).deleteSheet({ sheetId, ...input })),
      openSocket: (sheetId, request, userId) => {
        const headers = new Headers(request.headers);
        headers.set(SHEET_SOCKET_USER_HEADER, userId);
        return sheetRoom(env, sheetId).fetch(new Request(request, { headers }));
      },
      closeSockets: (sheetId, userId) => sheetRoom(env, sheetId).closeSockets(userId),
    },
    images: env.IMAGES ? r2ImageStore(env.IMAGES) : d1ImageStore(env.DB),
    videos: env.IMAGES ? r2VideoStore(env.IMAGES) : null,
    fetchRemote: (request) => fetch(request),
    emailEnabled: emailEnabled(env, local),
    adminPassword: env.ADMIN_PASSWORD,
    sendLoginCode: (email, code) => sendLoginCode(env, local, email, code),
    sendDocInvite: (invite) => sendDocInvite(env, local, invite),
    waitUntil: (promise) => ctx.waitUntil(promise),
    now: () => Date.now(),
    frameAncestors: parseEmbedOrigins(env.FRAME_ANCESTORS),
    designerOrigin: designerOrigin(env),
  };
}

function withPublicPageHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(PUBLIC_HEADERS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, headers });
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    // The design editor's host serves its files and nothing else: no API, no session.
    const designer = designerOrigin(env);
    if (isDesignerHost(request, designer)) {
      return designerResponse(request, {
        assets: env.ASSETS,
        appOrigin: resolvePublicOrigin(env.PUBLIC_ORIGIN, request.url),
        frameAncestors: parseEmbedOrigins(env.FRAME_ANCESTORS),
      });
    }
    // The editor's code never reaches the app with the app's cookie (see designerHost.ts).
    const fromEditor = refuseDesignerOriginRequest(request, designer);
    if (fromEditor) return fromEditor;
    // The design agent socket: a one-use ticket is its only credential, never the cookie.
    const agentSocket = await handleDesignAgentSocket(request, {
      editorOrigin: designer ?? resolvePublicOrigin(env.PUBLIC_ORIGIN, request.url),
      room: (designId) => designRoom(env, designId),
    });
    if (agentSocket) return agentSocket;
    if (isDesignerPath(pathname)) {
      // With an editor origin of its own, the app's origin never serves the editor.
      if (designer) return new Response("Not found", { status: 404 });
      return designerResponse(request, {
        assets: env.ASSETS,
        appOrigin: null,
        frameAncestors: parseEmbedOrigins(env.FRAME_ANCESTORS),
      });
    }
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      const deps = apiDeps(request, env, ctx);
      const ticket = await handleDesignAgentTicket(request, {
        ...deps,
        now: deps.now,
        room: (designId) => designRoom(env, designId),
      });
      if (ticket) return ticket;
      // Before the API's own auth: the one-time link is the credential.
      return (
        (await handleDrawioLink(request, deps)) ??
        (await handlePageLink(request, deps)) ??
        handleApi(request, deps)
      );
    }
    if (pathname === "/mcp" || pathname.startsWith("/mcp/")) {
      return handleMcp(request, apiDeps(request, env, ctx), designAgentPort(request, env));
    }
    const page = withAssetCaching(
      await withEmbedPolicy(
        await env.ASSETS.fetch(request),
        parseEmbedOrigins(env.FRAME_ANCESTORS),
        resolvePublicOrigin(env.PUBLIC_ORIGIN, request.url),
      ),
      pathname,
    );
    // A public link's page: the token in its URL must not leak as a Referer,
    // and search engines must not index it.
    return pathname.startsWith("/p/") ? withPublicPageHeaders(page) : page;
  },
} satisfies ExportedHandler<Env>;
