import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AGENT_SOCKET_CHECK_MS,
  AGENT_SOCKET_FIRST_CHECK_MS,
  getAgentSocketURL,
  keepAgentSocket,
  readCheck,
  type AgentStatus,
} from "./agentBridge.ts";

const URL_A = "wss://docs.test/api/designs/d1/agent?ticket=a";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A page with `visibilityState`, timers, and a fetch that answers from `answers` in turn. */
function stubPage(visibility: "visible" | "hidden", answers: Array<() => Response>) {
  vi.useFakeTimers();
  const listeners = new Map<string, () => void>();
  vi.stubGlobal("window", {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  });
  vi.stubGlobal("document", {
    visibilityState: visibility,
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
  });
  const calls: Array<unknown> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      calls.push(JSON.parse(init.body));
      const next = answers.shift();
      if (!next) throw new Error("no more answers");
      return next();
    }),
  );
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  return { calls };
}

describe("readCheck", () => {
  it("says why the agent is not connected", () => {
    expect(readCheck({ ok: false, reason: "the ticket request was refused (401 unauthorized)" }, true))
      .toEqual({
        status: { kind: "disconnected", reason: "the ticket request was refused (401 unauthorized)" },
        send: null,
      });
    expect(readCheck({ ok: true, connected: true }, true)).toEqual({
      status: { kind: "connected" },
      send: null,
    });
    // Nothing handed yet: the editor gets its first address.
    expect(readCheck({ ok: true, connected: false, socketURL: URL_A }, false)).toEqual({
      status: { kind: "connecting" },
      send: URL_A,
    });
    // An address went out and no editor holds the socket: the server's refusal, if it kept one.
    expect(
      readCheck(
        {
          ok: true,
          connected: false,
          socketURL: URL_A,
          refusal: { reason: "the editor's ticket expired before it connected", at: 1 },
        },
        true,
      ),
    ).toEqual({
      status: {
        kind: "disconnected",
        reason: "the server refused the editor: the editor's ticket expired before it connected",
      },
      send: URL_A,
    });
    expect(readCheck({ ok: true, connected: false, socketURL: URL_A }, true).status).toEqual({
      kind: "disconnected",
      reason: "the editor did not connect (no handshake reached the server)",
    });
  });
});

describe("getAgentSocketURL", () => {
  it("returns the refusal's reason instead of failing silently", async () => {
    stubPage("visible", [() => Response.json({ error: "unauthorized" }, { status: 401 })]);
    expect(await getAgentSocketURL("d1")).toEqual({
      socketURL: null,
      reason: "the ticket request was refused (401 unauthorized)",
    });
  });
});

describe("keepAgentSocket", () => {
  it("checks while the page reports itself hidden (a T3 Code panel), and reports each check", async () => {
    const { calls } = stubPage("hidden", [
      () => Response.json({ connected: false, socketURL: URL_A }),
      () => Response.json({ connected: true }),
    ]);
    const sent: Array<string> = [];
    const statuses: Array<AgentStatus> = [];
    const stop = keepAgentSocket(
      "d1",
      (url) => sent.push(url),
      (status) => statuses.push(status),
      { handed: false },
    );
    await vi.advanceTimersByTimeAsync(AGENT_SOCKET_FIRST_CHECK_MS);
    expect(calls).toEqual([{ ifDisconnected: true }]);
    expect(sent).toEqual([URL_A]);
    expect(statuses).toEqual([{ kind: "connecting" }]);

    await vi.advanceTimersByTimeAsync(AGENT_SOCKET_CHECK_MS);
    expect(statuses.at(-1)).toEqual({ kind: "connected" });
    stop();
    await vi.advanceTimersByTimeAsync(AGENT_SOCKET_CHECK_MS * 2);
    expect(calls).toHaveLength(2);
  });
});
