// Owner: S3 (agent tools). The design page asks here for the agent bridge's
// WebSocket address and passes it to the editor: `socketURL` in
// `up-designer:load`, and `up-designer:connect {socketURL}` to reconnect.
//
// Each address holds a one-use ticket (src/worker/designAgent.ts). The editor
// reconnects to the same address after a drop, which the room lets it do while
// no other editor holds the socket (designBridge.ts). As a fallback, the page
// checks now and then whether an editor still holds the socket, and hands it a
// fresh address when none does. It never takes the socket from
// another editor (`ifDisconnected`), so two open tabs do not fight over it.
//
// Every check also reports what it found (AgentStatus), so the page can say
// whether agents reach this design, and why not.

/** How often an open editor's page checks the agent socket. */
export const AGENT_SOCKET_CHECK_MS = 15_000;
/** The first check after the editor opens: soon, to report whether it connected. */
export const AGENT_SOCKET_FIRST_CHECK_MS = 4_000;

/** Whether agents reach the design open on this page. */
export type AgentStatus =
  | { readonly kind: "connecting" }
  | { readonly kind: "connected" }
  | { readonly kind: "disconnected"; readonly reason: string };

/** The ticket route's answer, or why there is none. */
export type TicketAnswer =
  | {
      readonly ok: true;
      readonly connected: boolean;
      readonly socketURL?: string;
      readonly refusal?: { readonly reason: string; readonly at: string | number };
    }
  | { readonly ok: false; readonly reason: string };

async function askTicket(designId: string, ifDisconnected: boolean): Promise<TicketAnswer> {
  try {
    const response = await fetch(`/api/designs/${encodeURIComponent(designId)}/agent-ticket`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(ifDisconnected ? { ifDisconnected: true } : {}),
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const error = typeof body.error === "string" ? body.error : "no answer";
      const reason = `the ticket request was refused (${response.status} ${error})`;
      console.warn(`[UP Docs] Agent socket: ${reason}`);
      return { ok: false, reason };
    }
    return { ok: true, ...(body as { connected: boolean }) };
  } catch (cause) {
    const reason = `the ticket request failed (${cause instanceof Error ? cause.message : String(cause)})`;
    console.warn(`[UP Docs] Agent socket: ${reason}`);
    return { ok: false, reason };
  }
}

/** The one-use agent socket address for the open design, or why there is none. */
export async function getAgentSocketURL(
  designId: string,
): Promise<{ readonly socketURL: string } | { readonly socketURL: null; readonly reason: string }> {
  const answer = await askTicket(designId, false);
  if (!answer.ok) return { socketURL: null, reason: answer.reason };
  return answer.socketURL
    ? { socketURL: answer.socketURL }
    : { socketURL: null, reason: "the server sent no socket address" };
}

/**
 * What one check found: the status to show, and whether the editor needs the
 * fresh address. `handedBefore` says an address went to the editor already:
 * no editor holding the socket since then means that one did not connect.
 */
export function readCheck(
  answer: TicketAnswer,
  handedBefore: boolean,
): { readonly status: AgentStatus; readonly send: string | null } {
  if (!answer.ok) return { status: { kind: "disconnected", reason: answer.reason }, send: null };
  if (answer.connected) return { status: { kind: "connected" }, send: null };
  if (!answer.socketURL) {
    return {
      status: { kind: "disconnected", reason: "the server sent no socket address" },
      send: null,
    };
  }
  if (!handedBefore) return { status: { kind: "connecting" }, send: answer.socketURL };
  const reason = answer.refusal
    ? `the server refused the editor: ${answer.refusal.reason}`
    : "the editor did not connect (no handshake reached the server)";
  return { status: { kind: "disconnected", reason }, send: answer.socketURL };
}

/**
 * Keeps the editor's agent socket up: soon after it starts, every
 * AGENT_SOCKET_CHECK_MS after that, and when the page becomes visible again,
 * `send` gets a fresh address if no editor holds the socket. It checks while
 * the page reports itself hidden too: T3 Code's panels can, while on screen.
 * `onStatus` hears what each check found. Returns what stops it.
 */
export function keepAgentSocket(
  designId: string,
  send: (socketURL: string) => void,
  onStatus: (status: AgentStatus) => void,
  input: { readonly handed: boolean } = { handed: true },
): () => void {
  let stopped = false;
  let checking = false;
  let handed = input.handed;
  const check = async () => {
    if (stopped || checking) return;
    checking = true;
    try {
      const found = readCheck(await askTicket(designId, true), handed);
      if (stopped) return;
      if (found.status.kind === "disconnected") {
        console.warn(`[UP Docs] Agent socket not connected: ${found.status.reason}`);
      }
      onStatus(found.status);
      if (found.send) {
        send(found.send);
        handed = true;
      }
    } finally {
      checking = false;
    }
  };
  const first = window.setTimeout(() => void check(), AGENT_SOCKET_FIRST_CHECK_MS);
  const timer = window.setInterval(() => void check(), AGENT_SOCKET_CHECK_MS);
  const onVisible = () => {
    if (document.visibilityState === "visible") void check();
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    stopped = true;
    window.clearTimeout(first);
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
