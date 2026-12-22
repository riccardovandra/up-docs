import { useEffect, useState } from "react";
import type { Binding, MemoryRoute, Pin, ShareMode, Sharing } from "../../../shared/pageMemory.ts";

export function requestMemory(
  body: object,
  signal: AbortSignal | undefined,
  token?: string,
  privateOnly = false,
) {
  return fetch(privateOnly ? "/api/page-memory" : "/api/page-memory/share", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Page-Memory": "1",
      ...(token ? { "X-Page-Link": token } : {}),
    },
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
    ...(signal ? { signal } : { keepalive: true }),
    body: JSON.stringify(body),
  });
}

export function useRoute(
  binding: Binding,
  signal: AbortSignal,
  token: string | undefined,
  editing: { current: boolean },
) {
  const [route, setRoute] = useState<MemoryRoute | null>();
  useEffect(() => {
    let pending = false;
    let retries = 0;
    let retry: number | undefined;
    async function check() {
      if (pending || signal.aborted) return;
      pending = true;
      try {
        const res = await requestMemory({ pin: binding, action: "open" }, signal, token);
        if (res.status === 409 && retries++ < 2) {
          retry = window.setTimeout(check, 1200);
          return;
        }
        if (!res.ok && ![401, 403, 404].includes(res.status)) {
          if (!signal.aborted) setRoute((old) => old ?? null);
          return;
        }
        const next: MemoryRoute | null = res.ok ? await res.json() : null;
        if (!signal.aborted)
          setRoute((old) => {
            if (
              editing.current &&
              old &&
              next &&
              old.scope === next.scope &&
              old.grant === next.grant &&
              old.pin.userId === next.pin.userId &&
              old.pin.version !== next.pin.version
            )
              return old;
            return JSON.stringify(old) === JSON.stringify(next) ? old : next;
          });
      } catch {
        if (!signal.aborted) setRoute((old) => old ?? null);
      } finally {
        pending = false;
      }
    }
    void check();
    const timer = window.setInterval(check, 60000);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      clearTimeout(retry);
      window.removeEventListener("focus", check);
    };
  }, [signal, binding, token, editing]);
  return route;
}

const labels = {
  off: "Off",
  view: "View only",
  personal: "Personal progress",
  shared: "Shared progress",
};
export function Controls({
  sharing: s,
  pin,
  signal,
}: {
  sharing: Sharing;
  pin: Pin;
  signal: AbortSignal;
}) {
  const [mode, setMode] = useState<ShareMode>(s.mode === "off" ? "view" : s.mode);
  const [writers, setWriters] = useState(s.writers);
  const [status, setStatus] = useState("");
  async function submit(action: string) {
    setStatus("Updating…");
    try {
      const res = await requestMemory(
        { pin, action, grant: s.grant, mode, writers: mode === "shared" ? writers : [] },
        signal,
      );
      if (!res.ok) throw Error();
      location.reload();
    } catch {
      setStatus("Could not update sharing. Reload to review access.");
    }
  }
  const busy = status === "Updating…";
  return (
    <details>
      <summary>
        Page sharing · {labels[s.mode]}
        {s.mode !== "off" && !s.active ? " · Pending approval" : ""}
      </summary>
      <p>
        Applies to this version in this document. Anyone with a document link can see the checklist
        when both owners approve. Manage the link separately.
      </p>
      {s.docOwner ? (
        <>
          <label>
            Checklist access
            <select value={mode} onChange={(e) => setMode(e.target.value as ShareMode)}>
              <option value="view">View only</option>
              <option value="personal">Personal progress</option>
              <option value="shared">Shared progress</option>
            </select>
          </label>
          {mode === "personal" && (
            <p>Guests can try the checklist. Signed-in visitors can save privately.</p>
          )}
          {mode === "shared" && (
            <>
              <p>
                Only selected document members can read and change shared answers. New writers
                inherit existing shared answers. Everyone else sees blank, locked controls.
              </p>
              {s.members.map((m) => (
                <label key={m.id}>
                  <input
                    type="checkbox"
                    checked={writers.includes(m.id)}
                    onChange={(e) =>
                      setWriters(
                        e.target.checked ? [...writers, m.id] : writers.filter((id) => id !== m.id),
                      )
                    }
                  />
                  {m.name}
                </label>
              ))}
            </>
          )}
          <button
            disabled={busy || (mode === "shared" && !writers.length)}
            onClick={() => void submit("configure")}
          >
            {s.pageOwner ? "Approve as document and Page owner" : "Request Page owner approval"}
          </button>
        </>
      ) : (
        s.mode !== "off" &&
        !s.active && (
          <>
            {s.mode === "shared" && (
              <p>
                Existing and future shared answers available to{" "}
                {s.members.map((m) => m.name).join(", ")}
              </p>
            )}
            <button disabled={busy} onClick={() => void submit("endorse")}>
              Approve {labels[s.mode]} as Page owner
            </button>
          </>
        )
      )}
      {s.mode !== "off" && (
        <button disabled={busy} onClick={() => void submit("revoke")}>
          Turn off sharing
        </button>
      )}
      <small role="status">{status}</small>
    </details>
  );
}
