import { ScheduleView } from "./Schedule.tsx";
import { useEffect, useState, useRef, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Controls, requestMemory, useRoute } from "./Sharing.tsx";
import type { Binding, MemoryRoute, Snapshot, Values } from "../../../shared/pageMemory.ts";

const styles = `
.schedule-settings{font-size:13px;margin-top:8px}.schedule-settings summary{cursor:pointer}.schedule-settings[open]>summary{margin-bottom:8px}
:host{display:block;color:#182f33;background:#f7faf9;font:15px/1.5 system-ui;user-select:none}
article:has(.schedule){padding:8px;background:white}article{--ink:#155643;--wash:#e0f3e8;padding:clamp(12px,4%,32px)}
.ocean{--ink:#154575;--wash:#e1efff}.plum{--ink:#632964;--wash:#f6e8fa}
h2,h3{margin:0;color:var(--ink);overflow-wrap:anywhere}h2{font-size:23px}h3{font-size:16px;margin-bottom:8px}
progress{width:100%;accent-color:var(--ink)}
section{border:1px solid #dfe6e5;background:white;padding:16px;border-radius:12px;margin:14px 0}
label,footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
label{padding:10px 0;overflow-wrap:anywhere}label+label{border-top:1px solid #edf2f2}
input,select,button{font:inherit;accent-color:var(--ink);max-width:100%;box-sizing:border-box}
input[type=checkbox]{width:19px;height:19px}section label:has(:checked[type=checkbox]){text-decoration:line-through;color:#527168}
input[type=number],select{margin-left:auto;border:1px solid #aebfbd;border-radius:6px;padding:5px;width:10em}
button{border:none;cursor:pointer;background:var(--wash);color:var(--ink);font-weight:600;padding:7px 12px;border-radius:7px}
button:first-of-type{background:var(--ink);color:white}button:disabled{opacity:.55}
small{display:block;color:var(--ink)}footer{font-size:14px}
`;

type Action = "read" | "approve" | "save" | "clear";
const messages: Record<string, string> = {
  conflict: "Another session saved changes. Reload to discard your unsaved edits.",
  binding_changed: "Save the document first. Each copy needs its own memory ID.",
  version_changed: "A new version is available. Reload to review it.",
  incompatible_fields:
    "The fields changed. Your previous progress is preserved. Restore a compatible version to continue.",
  invalid_layout: "This version needs a valid up-memory-v1 checklist.",
  rate_limit: "Too many saves. Retry in a minute.",
  quota_or_binding_changed: "Save limit reached or the document changed. Reload and retry.",
  invalid_values: "Check the values and the 8 KiB limit.",
};

type Props = { signal: AbortSignal; token?: string | undefined };
function Memory({ binding, signal, token }: Props & { binding: Binding }) {
  const editing = useRef(false);
  const route = useRoute(binding, signal, token, editing);
  if (!route)
    return (
      <p>
        {route === null
          ? "Interactive Page unavailable. Check access or reload after saving the document."
          : "Loading page…"}
      </p>
    );
  return (
    <Checklist
      key={JSON.stringify([route.pin, route.scope, route.grant])}
      editing={editing}
      route={route}
      signal={signal}
      token={token}
    />
  );
}
function Checklist({
  route,
  signal,
  token,
  editing,
}: Props & { route: MemoryRoute; editing: { current: boolean } }) {
  const { pin, scope, grant, sharing } = route;
  const temporary = scope === "temporary",
    view = scope === "view",
    shared = scope === "shared";
  const [state, setState] = useState<Snapshot>();
  const [draft, setDraft] = useState<Values>({});
  const [busy, setBusy] = useState<Action | null>(null);
  const [failed, setFailed] = useState<{ action: Action; code: string }>();
  const [dirty, setDirty] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [invalid, setInvalid] = useState(false);

  const retries = useRef(0);
  const edits = useRef(0);
  useEffect(() => {
    editing.current = dirty;
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => {
    if (failed?.action !== "read" || failed.code !== "binding_changed" || retries.current >= 2)
      return;
    const timer = setTimeout(() => {
      retries.current++;
      void send("read");
    }, 1200);
    return () => clearTimeout(timer);
  }, [failed]);
  async function send(action: Action, values = draft) {
    if (signal.aborted || busy) return;
    const submitted = edits.current;
    setBusy(action);
    setFailed(undefined);
    try {
      const res = await requestMemory(
        {
          pin,
          action,
          ...(grant ? { grant, scope } : {}),
          revision: action === "read" ? undefined : state?.revision,
          values: action === "save" ? values : undefined,
        },
        // A schedule choice is submitted synchronously and may outlive the tab.
        action === "save" && schedule ? undefined : signal,
        token,
        scope === "private",
      );
      if (signal.aborted) return;
      if (!res.ok) {
        if ([400, 401, 403, 404].includes(res.status)) {
          setState(undefined);
          setDraft({});
          setDirty(false);
          setFailed({ action: "read", code: "access" });
          return;
        }
        setFailed({ action, code: (await res.json()).error });
        return;
      }
      const next: Snapshot = await res.json();
      if (signal.aborted) return;
      setState(next);
      if (edits.current === submitted) {
        setInvalid(false);
        setDraft(next.values ?? {});
        setDirty(false);
      }
    } catch {
      if (!signal.aborted) setFailed({ action, code: "offline" });
    } finally {
      if (!signal.aborted) setBusy(null);
    }
  }
  useEffect(() => {
    void send("read");
  }, []);
  useEffect(() => {
    if (!dirty || invalid || busy || failed) return;
    const timer = setTimeout(() => void send("save"), 500);
    return () => clearTimeout(timer);
  }, [draft, dirty, invalid, busy, failed]);
  function change(key: string, v: Values[string] | undefined) {
    edits.current++;
    const next = { ...draft };
    if (v === undefined) delete next[key];
    else next[key] = v;
    setDraft(next);
    setDirty(!temporary);
    if (schedule && !temporary) void send("save", next);
    setFailed(undefined);
  }
  const checks =
    state?.layout.sections.flatMap((s) => s.fields).filter((f) => f.type === "boolean") ?? [];
  const done = checks.filter((f) => draft[f.key] === true).length;
  const approved = state?.approved;
  const schedule = state?.layout.schedule;
  const clearButton = (
    <button
      disabled={!!busy}
      onClick={() => {
        if (
          confirm(
            shared
              ? "Clear shared progress for everyone?"
              : schedule
                ? "Clear your private progress for this schedule?"
                : "Clear your private progress for this checklist?",
          )
        ) {
          void send("clear");
        }
      }}
    >
      Clear progress
    </button>
  );
  const controls = (
    <footer>
      <span role="status">
        {failed
          ? (messages[failed.code] ??
            (failed.code === "access" ? "Access unavailable." : "Could not reach UP Docs."))
          : busy === "save"
            ? "Saving…"
            : busy
              ? "Working…"
              : invalid
                ? "Enter a number in range."
                : dirty
                  ? "Unsaved changes"
                  : approved
                    ? temporary
                      ? "Changes disappear on reload"
                      : view
                        ? ""
                        : shared
                          ? "Saved for named writers"
                          : "Saved privately"
                    : ""}
      </span>
      {failed ? (
        <>
          {failed.code !== "conflict" && (
            <button onClick={() => void send(failed.action)}>Retry</button>
          )}
          <button onClick={() => location.reload()}>Reload</button>
        </>
      ) : state && !approved ? (
        <>
          <button disabled={!!busy} onClick={() => void send("approve")}>
            {schedule ? "Enable saving" : "Approve v" + pin.version}
          </button>
          {!declined && (
            <button disabled={!!busy} onClick={() => setDeclined(true)}>
              Not now
            </button>
          )}
        </>
      ) : (
        approved && !view && !temporary && !schedule && clearButton
      )}
    </footer>
  );
  const metadata = (
    <>
      <small>
        {temporary
          ? "Temporary · Sign in and reload to save"
          : view
            ? "View only"
            : shared
              ? "Shared progress"
              : "Private progress"}{" "}
        · v{pin.version} · {pin.sha256.slice(0, 12)}
      </small>
      {sharing && <Controls key={sharing.grant} sharing={sharing} pin={pin} signal={signal} />}
    </>
  );
  return (
    <>
      <style>{styles}</style>
      <article className={state?.layout.theme}>
        {!schedule && metadata}
        {schedule && (temporary || view || shared) && (
          <small>
            {temporary
              ? "Temporary · Sign in and reload to save"
              : view
                ? "View only"
                : "Shared progress"}
          </small>
        )}
        {state && !approved && (
          <p>
            {declined
              ? "Progress stays private and unchanged."
              : "Allow this version to restore and save your answers in this document? Only the controls shown here use them."}
          </p>
        )}
        {(!approved || failed) && controls}
        {state && (
          <>
            {state.layout.schedule ? (
              <ScheduleView
                layout={state.layout}
                schedule={state.layout.schedule}
                values={draft}
                change={change}
                disabled={view || !approved || failed?.code === "conflict" || !!busy}
              />
            ) : (
              <>
                <h2>{state.layout.title}</h2>
                {!!checks.length && (
                  <>
                    <small>
                      {done} of {checks.length} complete
                    </small>
                    <progress max={checks.length} value={done} />
                  </>
                )}
                {state.layout.sections.map((s, i) => (
                  <section key={i}>
                    <h3>{s.title}</h3>
                    {s.fields.map((f) => {
                      const value = draft[f.key];
                      const disabled =
                        view ||
                        !approved ||
                        (!!failed && failed.code === "conflict") ||
                        (!!busy && busy !== "save");
                      return (
                        <label key={f.key}>
                          {f.type === "boolean" && (
                            <input
                              type="checkbox"
                              disabled={disabled}
                              checked={value === true}
                              onChange={(e) => change(f.key, e.target.checked)}
                            />
                          )}
                          {f.label}
                          {f.type === "choice" && (
                            <select
                              disabled={disabled}
                              value={String(value ?? "")}
                              onChange={(e) => change(f.key, e.target.value || undefined)}
                            >
                              <option value="">Choose…</option>
                              {f.options.map((o) => (
                                <option key={o}>{o}</option>
                              ))}
                            </select>
                          )}
                          {f.type === "number" && (
                            <input
                              type="number"
                              step="any"
                              min={f.min}
                              max={f.max}
                              disabled={disabled}
                              placeholder={f.min + " – " + f.max}
                              value={typeof value === "number" ? value : ""}
                              onChange={(e) => {
                                const el = e.currentTarget;
                                setInvalid(!!el.closest("article")?.querySelector("input:invalid"));
                                change(f.key, el.value === "" ? undefined : el.valueAsNumber);
                              }}
                            />
                          )}
                        </label>
                      );
                    })}
                  </section>
                ))}
              </>
            )}
          </>
        )}
        {approved && !failed && controls}
        {schedule && (
          <ScheduleSettings
            route={route}
            metadata={metadata}
            clear={approved && !failed && clearButton}
          />
        )}
      </article>
    </>
  );
}

// A read-only owner can manage sharing without permission to edit progress.
export function ScheduleSettings({
  route,
  metadata,
  clear,
}: {
  route: Pick<MemoryRoute, "scope" | "sharing">;
  metadata: ReactNode;
  clear: ReactNode;
}) {
  const view = route.scope === "view";
  if (route.scope === "temporary" || (view && !route.sharing)) return null;
  return (
    <details className="schedule-settings">
      <summary>Settings</summary>
      {metadata}
      {!view && clear}
    </details>
  );
}

// A closed tree keeps the controls out of editor serialization. No script, HTML,
// style, URL or message from the uploaded file participates in this view.
export function mountMemory(host: HTMLElement, binding: Binding, token?: string): () => void {
  const controller = new AbortController();
  const root = createRoot(host.attachShadow({ mode: "closed" }));
  root.render(<Memory binding={binding} token={token} signal={controller.signal} />);
  return () => {
    controller.abort();
    queueMicrotask(() => root.unmount());
  };
}
