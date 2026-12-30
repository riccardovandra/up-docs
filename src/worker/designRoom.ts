// One Durable Object per design, addressed by design id: it holds the open
// editor's agent socket and forwards agent commands to it. Owner: S3. The
// protocol and the tickets are in designBridge.ts.

import { DurableObject } from "cloudflare:workers";

import {
  admitDesignTicket,
  clearDesignRefusal,
  DESIGN_RECONNECT_WAIT_MS,
  DesignBridge,
  editorMayReconnect,
  designEditorOpening,
  issueDesignTicket,
  lastDesignRefusal,
  noteDesignRefusal,
  type DesignBridgeAnswer,
  type DesignSocketRefusal,
  type EditorSeen,
} from "./designBridge.ts";
import { closedDesignBatch, designRenderer, type ClosedBatch, type ClosedResult } from "./closedDesign.ts";
import { d1ImageStore, r2ImageStore } from "./images.ts";
import type { Env } from "./env.ts";

const EDITOR_TAG = "editor";
const SEEN_KEY = "editor:seen";
const POLL_MS = 250;

export interface EditorAttachment {
  /** Order of connection: the highest is the newest, the one commands go to. */
  readonly seq: number;
  /** This connection, never reused: what a batch checks it still talks to. */
  readonly id: string;
}

/** A new connection's attachment: after every open one, and its own id. */
export function newEditorAttachment(
  openSeqs: ReadonlyArray<number>,
  now: number,
  newId: () => string = () => crypto.randomUUID(),
): EditorAttachment {
  return { seq: Math.max(now, ...openSeqs.map((seq) => seq + 1)), id: newId() };
}

export class DesignRoom extends DurableObject<Env> {
  private connections = 0;

  async closedBatch(input: ClosedBatch): Promise<ClosedResult> {
    const { DB, IMAGES, DESIGN_RUNNER_URL, DESIGN_RUNNER_TOKEN } = this.env;
    if (!DESIGN_RUNNER_URL || !DESIGN_RUNNER_TOKEN) return { error: "runner_failed" };
    const generation = this.connections;
    if (this.newestEditor() || await designEditorOpening(this.ctx.storage, Date.now())) {
      return { error: "editor_changed" };
    }
    return closedDesignBatch(input, {
      db: DB,
      images: IMAGES ? r2ImageStore(IMAGES) : d1ImageStore(DB),
      render: designRenderer(DESIGN_RUNNER_URL, DESIGN_RUNNER_TOKEN),
      commit: (save) => this.ctx.blockConcurrencyWhile(async (): Promise<ClosedResult> => {
        if (generation !== this.connections || this.newestEditor() ||
            await designEditorOpening(this.ctx.storage, Date.now())) {
          return { error: "editor_changed" };
        }
        return save();
      }),
    }).catch(() => ({ error: "runner_failed" as const }));
  }

  private readonly bridge = new DesignBridge({
    editor: () => {
      const newest = this.newestEditor();
      return newest ? { socket: newest.socket, id: newest.id } : null;
    },
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    newId: () => crypto.randomUUID(),
  });

  private sockets(): ReadonlyArray<{ socket: WebSocket } & EditorAttachment> {
    return this.ctx
      .getWebSockets(EDITOR_TAG)
      .filter((socket) => socket.readyState === WebSocket.OPEN)
      .map((socket) => {
        const attachment = socket.deserializeAttachment() as EditorAttachment | null;
        return { socket, seq: attachment?.seq ?? 0, id: attachment?.id ?? "" };
      });
  }

  private newestEditor(): ({ socket: WebSocket } & EditorAttachment) | null {
    let newest: ({ socket: WebSocket } & EditorAttachment) | null = null;
    for (const entry of this.sockets()) if (!newest || entry.seq > newest.seq) newest = entry;
    return newest;
  }

  /** A one-use ticket for the design page to hand the editor. */
  async issueTicket(): Promise<{ readonly ticket: string; readonly expiresAt: number }> {
    return issueDesignTicket(this.ctx.storage, Date.now());
  }

  async status(): Promise<{ readonly connected: boolean; readonly refusal?: DesignSocketRefusal }> {
    if (this.newestEditor() !== null) return { connected: true };
    const refusal = await lastDesignRefusal(this.ctx.storage);
    return refusal ? { connected: false, refusal } : { connected: false };
  }

  /** Records a handshake the Worker refused before it reached this room (its Origin). */
  async noteRefusal(reason: string): Promise<void> {
    await noteDesignRefusal(this.ctx.storage, reason, Date.now());
  }

  async command(
    command: string,
    args: unknown,
    expectedEditor?: string | null,
  ): Promise<DesignBridgeAnswer> {
    if (!this.newestEditor()) await this.awaitReconnect();
    return this.bridge.command(command, args, expectedEditor);
  }

  /** An editor that just dropped reconnects in seconds on its own: give it that long. */
  private async awaitReconnect(): Promise<void> {
    const seen = (await this.ctx.storage.get<EditorSeen>(SEEN_KEY)) ?? {};
    if (!editorMayReconnect(seen, Date.now())) return;
    const until = Date.now() + DESIGN_RECONNECT_WAIT_MS;
    while (!this.newestEditor() && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  private async noteSeen(change: EditorSeen): Promise<void> {
    const seen = (await this.ctx.storage.get<EditorSeen>(SEEN_KEY)) ?? {};
    await this.ctx.storage.put(SEEN_KEY, { ...seen, ...change });
  }

  /** The editor's socket handshake; the Worker checked its path, method and Origin. */
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const ticket = new URL(request.url).searchParams.get("ticket") ?? "";
    // A spent ticket reconnects its editor only while no other holds the socket.
    const editorOpen = this.sockets().length > 0;
    const refused = await admitDesignTicket(this.ctx.storage, ticket, Date.now(), editorOpen);
    if (refused !== null) {
      await noteDesignRefusal(this.ctx.storage, refused, Date.now());
      return new Response("Ticket refused", { status: 403 });
    }
    await clearDesignRefusal(this.ctx.storage);
    await this.noteSeen({ connectedAt: Date.now() });
    const older = this.sockets();
    const { 0: client, 1: server } = new WebSocketPair();
    this.connections++;
    this.ctx.acceptWebSocket(server, [EDITOR_TAG]);
    server.serializeAttachment(
      newEditorAttachment(
        older.map((entry) => entry.seq),
        Date.now(),
      ),
    );
    // The newest editor wins. 1000 tells the older one not to reconnect.
    for (const { socket } of older) {
      this.bridge.dropped(socket);
      try {
        socket.close(1000, "replaced by a newer editor");
      } catch {
        // Already closing.
      }
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    this.bridge.receive(socket, message);
  }

  override async webSocketClose(socket: WebSocket, code: number): Promise<void> {
    this.bridge.dropped(socket);
    // A replaced editor (closed by the room with 1000) leaves a newer one open.
    if (this.sockets().every((entry) => entry.socket === socket)) {
      await this.noteSeen({ droppedAt: Date.now() });
    }
    // 1005, 1006 and 1015 describe a close and may not be sent in one.
    try {
      socket.close(code === 1005 || code === 1006 || code === 1015 ? 1000 : code, "closing");
    } catch {
      // Already closed.
    }
  }

  override async webSocketError(socket: WebSocket): Promise<void> {
    this.bridge.dropped(socket);
    if (this.sockets().every((entry) => entry.socket === socket)) {
      await this.noteSeen({ droppedAt: Date.now() });
    }
  }
}

export function designRoom(env: Env, designId: string): DurableObjectStub<DesignRoom> {
  return env.DESIGN_ROOM.get(env.DESIGN_ROOM.idFromName(designId));
}
