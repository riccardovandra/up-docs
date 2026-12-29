import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { planPath } from "../shared/plans.ts";
import { api } from "./api.ts";
import { diagramsApi } from "./diagrams/diagramsApi.ts";
import { useEmbedProject } from "./embedContext.ts";
import { DiagramIcon, DocIcon, PlusIcon, SearchIcon } from "./home/icons.tsx";
import { rememberTab, type OpenTab, type OpenTabKind } from "./openTabs.ts";
import { PlanIcon } from "./plans/PlanIcon.tsx";
import { plansApi } from "./plans/plansApi.ts";
import { docPath, navigate } from "./router.ts";
import { SheetIcon } from "./sheets/SheetIcon.tsx";
import { sheetPath, sheetsApi } from "./sheets/sheetsApi.ts";
import { paletteEntries, type PaletteTarget } from "./tabPalette.ts";

function KindIcon(props: { readonly kind: OpenTabKind }) {
  if (props.kind === "diagram") return <DiagramIcon size={15} />;
  if (props.kind === "sheet") return <SheetIcon size={15} />;
  if (props.kind === "plan") return <PlanIcon size={15} />;
  return <DocIcon size={15} />;
}

/** Every doc, diagram, sheet and plan the person can open, from every project. */
async function loadTargets(projectKey: string | null): Promise<{
  readonly targets: ReadonlyArray<PaletteTarget>;
  readonly projectId: string | null;
}> {
  const [library, diagrams, sheets, plans] = await Promise.allSettled([
    api.library(),
    diagramsApi.list(),
    sheetsApi.list(),
    plansApi.list(),
  ]);
  const projects = library.status === "fulfilled" ? library.value.projects : [];
  const names = new Map(projects.map((project) => [project.id, project.name]));
  const projectId = projects.find((project) => project.key === projectKey)?.id ?? null;
  const target = (
    kind: OpenTabKind,
    id: string,
    path: string,
    title: string,
    inProject: string | null,
  ): PaletteTarget => ({
    key: `${kind}:${id}`,
    path,
    title,
    kind,
    projectName: inProject === null ? null : (names.get(inProject) ?? null),
    here: projectKey === null ? inProject === null : inProject !== null && inProject === projectId,
  });
  const docs =
    library.status === "fulfilled"
      ? [...projects.flatMap((project) => project.docs), ...library.value.noProjectDocs]
      : [];
  return {
    projectId,
    targets: [
      ...docs.map((doc) => target("doc", doc.id, docPath(doc.id), doc.title, doc.projectId)),
      ...(diagrams.status === "fulfilled" ? diagrams.value : []).map((diagram) =>
        target("diagram", diagram.id, `/diagrams/${diagram.id}`, diagram.title, diagram.projectId),
      ),
      ...(sheets.status === "fulfilled" ? sheets.value : []).map((sheet) =>
        target("sheet", sheet.id, sheetPath(sheet.id), sheet.title, sheet.projectId),
      ),
      ...(plans.status === "fulfilled" ? plans.value : []).map((plan) =>
        target("plan", plan.id, planPath(plan.id), plan.title, plan.projectId),
      ),
    ],
  };
}

/**
 * Opens anything in a tab: pinned and open tabs first, then this project, and
 * every project once you type. Enter opens, Cmd/Ctrl+Enter opens in the
 * background, and the last row creates a doc in this project.
 */
export function TabPalette(props: {
  readonly pinned: ReadonlyArray<OpenTab>;
  readonly open: ReadonlyArray<OpenTab>;
  readonly onClose: () => void;
}) {
  const embedProject = useEmbedProject();
  const projectKey = embedProject?.key ?? null;
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof loadTargets>> | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    void loadTargets(projectKey).then((next) => {
      if (live) setLoaded(next);
    });
    return () => {
      live = false;
    };
  }, [projectKey]);

  const entries = useMemo(
    () => paletteEntries(query, props.pinned, props.open, loaded?.targets ?? []),
    [query, props.pinned, props.open, loaded],
  );
  // The create row sits after the entries.
  const count = entries.length + 1;
  const active = Math.min(highlight, count - 1);

  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const openPath = (path: string, background: boolean) => {
    props.onClose();
    if (background) rememberTab(path);
    else navigate(path);
  };

  const createDoc = async () => {
    if (creating) return;
    setCreating(true);
    try {
      // A T3 Code project with no docs yet has no UP Docs project; make it, as home does.
      const projectId =
        loaded?.projectId ??
        (embedProject && projectKey && !embedProject.locked
          ? (await api.createProject(embedProject.name, projectKey)).project.id
          : null);
      const created = await api.createDoc(projectId, query.trim() || "Untitled");
      props.onClose();
      navigate(docPath(created.doc.id));
    } catch {
      setCreating(false);
    }
  };

  const choose = (index: number, background: boolean) => {
    const entry = entries[index];
    if (entry) openPath(entry.path, background);
    else void createDoc();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : -1;
      setHighlight((active + step + count) % count);
    } else if (event.key === "Enter") {
      choose(active, event.metaKey || event.ctrlKey);
    } else if (event.key === "Escape") {
      props.onClose();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const here = embedProject?.name ?? "No project";
  let section = "";
  return (
    <div className="tab-palette-scrim" onPointerDown={props.onClose}>
      <div
        className="tab-palette"
        role="dialog"
        aria-label="Open in a tab"
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <label className="tab-palette-search">
          <SearchIcon size={16} />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="tab-palette-list"
            aria-activedescendant={`tab-palette-${active}`}
            placeholder="Open a doc, diagram, sheet or plan…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlight(0);
            }}
          />
        </label>
        <div ref={list} id="tab-palette-list" role="listbox" className="tab-palette-list">
          {entries.map((entry, index) => {
            const group =
              entry.state === "pinned"
                ? "Pinned"
                : entry.state === "open"
                  ? "Open tabs"
                  : query.trim()
                    ? "Results"
                    : here;
            const heading = group !== section ? group : null;
            section = group;
            return (
              <div key={entry.key}>
                {heading ? <div className="tab-palette-label">{heading}</div> : null}
                <button
                  type="button"
                  id={`tab-palette-${index}`}
                  role="option"
                  data-index={index}
                  aria-selected={index === active}
                  className="tab-palette-item"
                  onPointerMove={() => setHighlight(index)}
                  onClick={(event) => choose(index, event.metaKey || event.ctrlKey)}
                >
                  <KindIcon kind={entry.kind} />
                  <span className="tab-palette-title">{entry.title}</span>
                  {entry.here ? null : (
                    <span className="tab-palette-project">{entry.projectName ?? "No project"}</span>
                  )}
                </button>
              </div>
            );
          })}
          {loaded === null ? <div className="tab-palette-empty">Loading…</div> : null}
          {loaded !== null && entries.length === 0 ? (
            <div className="tab-palette-empty">Nothing matches.</div>
          ) : null}
          <div className="tab-palette-label">Create</div>
          <button
            type="button"
            id={`tab-palette-${entries.length}`}
            role="option"
            data-index={entries.length}
            aria-selected={active === entries.length}
            className="tab-palette-item"
            disabled={creating}
            onPointerMove={() => setHighlight(entries.length)}
            onClick={() => void createDoc()}
          >
            <PlusIcon size={15} />
            <span className="tab-palette-title">
              {query.trim() ? `New doc “${query.trim()}”` : "New doc"}
            </span>
            <span className="tab-palette-project">in {here}</span>
          </button>
        </div>
        <div className="tab-palette-foot">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>Enter</kbd> open
          </span>
          <span>
            <kbd>⌘</kbd> <kbd>Enter</kbd> background tab
          </span>
          <span>
            <kbd>Esc</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}
